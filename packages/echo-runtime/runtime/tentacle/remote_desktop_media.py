"""Lazy WebRTC media engine; no capture, input or listener exists before authorization."""

from __future__ import annotations

import asyncio
import contextlib
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from typing import Any

from .remote_desktop_audio import SessionAudio
from .remote_desktop_config import VIDEO_PROFILES


class DesktopCapture:
    def __init__(self):
        import mss

        self.screen = mss.mss()
        self.geometry = dict(self.screen.monitors[1])
        self.max_edge = 1280

    def frame(self):
        from PIL import Image

        shot = self.screen.grab(self.geometry)
        image = Image.frombytes("RGB", shot.size, shot.rgb)
        image.thumbnail((self.max_edge, self.max_edge))
        # Video codecs require even dimensions. Preserve the screen's aspect ratio.
        return image.resize((max(2, image.width // 2 * 2), max(2, image.height // 2 * 2)))

    def close(self):
        self.screen.close()


class DesktopPeer:
    def configure_audio(self, enabled, on_status=None):
        self.audio.configure(enabled, on_status)

    def configure_video(self, quality):
        self.video_profile = VIDEO_PROFILES[quality]

    def __init__(
        self, servers, on_input, on_state, capture_factory=DesktopCapture, audio_factory=None
    ):
        from aiortc import RTCConfiguration, RTCIceServer, RTCPeerConnection

        self.pc = RTCPeerConnection(
            RTCConfiguration(iceServers=[RTCIceServer(**s) for s in servers])
        )
        self.channel = self.pc.createDataChannel("input", ordered=True)
        self.channel.on("message", on_input)
        self.pc.on("connectionstatechange", lambda: on_state(self.pc.connectionState))
        self.capture_factory = capture_factory
        self.worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="remote-screen")
        self.capture: Any = None
        self.track: Any = None
        self.closed = False
        self.capture_future = None
        self.video_profile = VIDEO_PROFILES["auto"]
        self.audio = SessionAudio(**({"capture_factory": audio_factory} if audio_factory else {}))

    async def prepare(self):
        from aiortc import VideoStreamTrack
        from av import VideoFrame

        loop = asyncio.get_running_loop()
        self.capture_future = loop.run_in_executor(self.worker, self.capture_factory)
        self.capture = await asyncio.shield(self.capture_future)
        self.capture.max_edge = self.video_profile[0]
        await loop.run_in_executor(self.worker, self.capture.frame)  # Permission/display preflight.
        capture, worker = self.capture, self.worker
        fps = self.video_profile[1]

        class Screen(VideoStreamTrack):
            def __init__(self):
                super().__init__()
                self.started = loop.time()
                self.index = 0

            async def recv(self):
                await asyncio.sleep(max(0, self.started + self.index / fps - loop.time()))
                image = await loop.run_in_executor(worker, capture.frame)
                frame = VideoFrame.from_image(image)
                frame.pts = round((loop.time() - self.started) * 90000)
                frame.time_base = Fraction(1, 90000)
                self.index += 1
                return frame

        self.track = Screen()
        self.pc.addTrack(self.track)
        if await self.audio.prepare():
            self.pc.addTrack(self.audio.create_track())
        return self.capture.geometry

    async def offer(self) -> dict:
        await self.pc.setLocalDescription(await self.pc.createOffer())
        return {"sdp": self.pc.localDescription.sdp, "type": "offer", "audio": self.audio.state}

    async def answer(self, sdp: str):
        from aiortc import RTCSessionDescription

        await self.pc.setRemoteDescription(RTCSessionDescription(sdp=sdp, type="answer"))

    async def candidate(self, data: dict):
        from aiortc.sdp import candidate_from_sdp

        candidate = candidate_from_sdp(data["candidate"].removeprefix("candidate:"))
        candidate.sdpMid = data.get("sdpMid")
        candidate.sdpMLineIndex = (
            int(data["sdpMLineIndex"]) if data.get("sdpMLineIndex") is not None else None
        )
        await self.pc.addIceCandidate(candidate)

    def send(self, message: str):
        if self.channel.readyState == "open":
            self.channel.send(message)

    async def close(self):
        if self.closed:
            return
        self.closed = True
        if self.track:
            self.track.stop()
        # Stop speaker capture before waiting for network transport teardown.
        await self.audio.close()
        await self.pc.close()
        try:
            if self.capture is None and self.capture_future is not None:
                with contextlib.suppress(Exception):
                    self.capture = await self.capture_future
            if self.capture:
                with contextlib.suppress(Exception, RuntimeError):
                    await asyncio.get_running_loop().run_in_executor(
                        self.worker, self.capture.close
                    )
        finally:
            self.worker.shutdown(wait=False, cancel_futures=True)


class RelayedDesktopPeer:
    """Bounded low-frame-rate fallback through the existing authenticated WSS gateway."""

    def configure_video(self, quality):
        self.video_profile = VIDEO_PROFILES[quality]

    def configure_audio(self, enabled, on_status=None):
        self.audio.configure(enabled, on_status)

    def __init__(self, emit, capture_factory=DesktopCapture, audio_factory=None):
        self.emit = emit
        self.capture_factory = capture_factory
        self.worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="remote-relay")
        self.capture = None
        self.capture_future = None
        self.task = None
        self.closed = False
        self.video_profile = VIDEO_PROFILES["auto"]
        self.audio_task = None
        self._send_tasks: set[asyncio.Task[Any]] = set()
        self.audio = SessionAudio(
            rate=24000, channels=1, **({"capture_factory": audio_factory} if audio_factory else {})
        )

    async def prepare(self):
        loop = asyncio.get_running_loop()
        self.capture_future = loop.run_in_executor(self.worker, self.capture_factory)
        self.capture = await asyncio.shield(self.capture_future)
        self.capture.max_edge = min(1280, self.video_profile[0])
        await loop.run_in_executor(self.worker, self.capture.frame)
        await self.audio.prepare()
        return self.capture.geometry

    def _frame(self):
        import base64
        import io

        image = self.capture.frame()
        for quality in (60, 40, 25):
            buffer = io.BytesIO()
            image.save(buffer, format="JPEG", quality=quality)
            if buffer.tell() <= 240000:
                return {
                    "jpeg": base64.b64encode(buffer.getvalue()).decode(),
                    "width": image.width,
                    "height": image.height,
                }
        return None

    async def offer(self):
        self.task = asyncio.create_task(self._stream())
        if self.audio.state == "enabled":
            self.audio_task = asyncio.create_task(self._audio_stream())
        return {"type": "relay", "audio": self.audio.state}

    async def _audio_stream(self):
        import base64

        deadline = asyncio.get_running_loop().time()
        sequence = 0
        while not self.closed and self.audio.state == "enabled":
            pcm = await self.audio.read()
            if self.audio.state != "enabled":
                return
            await self.emit(
                "remote_desktop/audio",
                {
                    "pcm": base64.b64encode(pcm).decode(),
                    "rate": 24000,
                    "channels": 1,
                    "seq": sequence,
                },
            )
            sequence += 1
            deadline = max(deadline + 0.02, asyncio.get_running_loop().time())
            await asyncio.sleep(max(0, deadline - asyncio.get_running_loop().time()))

    async def _stream(self):
        try:
            while not self.closed:
                frame = await asyncio.get_running_loop().run_in_executor(self.worker, self._frame)
                if frame:
                    await self.emit("remote_desktop/frame", frame)
                # Await every send: a slow gateway cannot accumulate stale frames.
                await asyncio.sleep(1 / self.video_profile[2])
        except asyncio.CancelledError:
            raise
        except Exception:
            await self.emit("remote_desktop/error", {"code": "capture_or_permission_failed"})

    def send(self, message):
        import json

        if self.closed:
            return
        task = asyncio.create_task(self.emit("remote_desktop/inputAck", json.loads(message)))
        self._send_tasks.add(task)
        task.add_done_callback(self._send_tasks.discard)

    async def close(self):
        import contextlib

        if self.closed:
            return
        self.closed = True
        for task in (self.task, self.audio_task):
            if task:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task
        for task in list(self._send_tasks):
            task.cancel()
        if self._send_tasks:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await asyncio.gather(*self._send_tasks, return_exceptions=True)
        try:
            await self.audio.close()
            if self.capture is None and self.capture_future is not None:
                with contextlib.suppress(Exception):
                    self.capture = await self.capture_future
            if self.capture:
                with contextlib.suppress(Exception, RuntimeError):
                    await asyncio.get_running_loop().run_in_executor(
                        self.worker, self.capture.close
                    )
        finally:
            self.worker.shutdown(wait=False, cancel_futures=True)
