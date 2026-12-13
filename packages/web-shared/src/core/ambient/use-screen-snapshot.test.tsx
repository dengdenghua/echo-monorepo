import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useLiveScreenWatch, useScreenSnapshot } from "./use-screen-snapshot";

describe("useScreenSnapshot", () => {
  const originalMediaDevices = navigator.mediaDevices;
  const originalCreateElement = document.createElement.bind(document);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: originalMediaDevices,
    });
  });

  it.each([
    ["zh-CN", "看屏截图", "屏幕画面"],
    ["en-US", "Screen snapshot", "current screen"],
    ["ja-JP", "スクリーンショット", "今の画面"],
    ["ko-KR", "화면 캡처", "현재 화면"],
  ])("delivers a localized %s frame without broadcasting", async (locale, sourceLabel, prompt) => {
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream;

    const getDisplayMedia = vi.fn().mockResolvedValue(fakeStream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });

    const drawImage = vi.fn();
    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      if (tagName === "video") {
        const video = originalCreateElement("video");
        Object.defineProperty(video, "videoWidth", { value: 1920 });
        Object.defineProperty(video, "videoHeight", { value: 1080 });
        Object.defineProperty(video, "readyState", { value: 2 });
        video.play = vi.fn().mockResolvedValue(undefined);
        return video;
      }
      if (tagName === "canvas") {
        const canvas = originalCreateElement("canvas");
        canvas.getContext = vi.fn(() => ({ drawImage }) as unknown as CanvasRenderingContext2D);
        canvas.toBlob = vi.fn((cb: BlobCallback) => {
          cb(new Blob(["png-bytes"], { type: "image/png" }));
        });
        return canvas;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    const events: CustomEvent[] = [];
    const listener = (e: Event) => events.push(e as CustomEvent);
    window.addEventListener("echo:inject-composer-images", listener);

    const onCaptured = vi.fn();
    const inject = vi.fn(() => true);
    const { result } = renderHook(() =>
      useScreenSnapshot({ locale, onCaptured, inject }),
    );

    let file: File | null = null;
    await act(async () => {
      file = await result.current.captureScreen();
    });

    window.removeEventListener("echo:inject-composer-images", listener);

    expect(getDisplayMedia).toHaveBeenCalledOnce();
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(drawImage).toHaveBeenCalledOnce();
    expect(file).toBeInstanceOf(File);
    expect(onCaptured).toHaveBeenCalledWith(file);
    expect(result.current.error).toBeNull();
    expect(events).toHaveLength(0);
    expect(inject).toHaveBeenCalledExactlyOnceWith({
      images: [file],
      sourceLabel,
      text: expect.stringContaining(prompt),
    });
  });

  it.each(["single", "live"])("releases late %s permission grants after close", async (mode) => {
    let grant!: (stream: MediaStream) => void;
    const permission = new Promise<MediaStream>((resolve) => { grant = resolve; });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia: vi.fn(() => permission) },
    });
    const inject = vi.fn(() => true);
    const { result, unmount } = renderHook(() => {
      const snapshot = useScreenSnapshot({ inject });
      const live = useLiveScreenWatch({ inject });
      return mode === "single" ? snapshot.captureScreen : live.startWatching;
    });
    let request!: Promise<unknown>;
    act(() => { request = result.current(); });
    unmount();
    const stop = vi.fn();
    grant({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    await request;
    expect(stop).toHaveBeenCalledOnce();
    expect(inject).not.toHaveBeenCalled();
  });

  it("releases the live stream if the video element cannot load", async () => {
    const stop = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia: vi.fn(async () => ({ getTracks: () => [{ stop }] })) },
    });
    vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockImplementation(function (
      this: HTMLVideoElement,
    ) {
      queueMicrotask(() => this.dispatchEvent(new Event("error")));
      return 0;
    });
    const { result } = renderHook(() => useLiveScreenWatch());
    await act(async () => { expect(await result.current.startWatching()).toBe(false); });
    expect(stop).toHaveBeenCalledOnce();
    expect(result.current.watching).toBe(false);
    expect(result.current.starting).toBe(false);
    expect(result.current.error).toBeTruthy();
  });

  it("returns null without error when user cancels screen picker", async () => {
    const cancelErr = new DOMException("Permission denied", "NotAllowedError");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getDisplayMedia: vi.fn().mockRejectedValue(cancelErr),
      },
    });

    const { result } = renderHook(() => useScreenSnapshot({ locale: "zh-CN" }));

    let file: File | null = null;
    await act(async () => {
      file = await result.current.captureScreen();
    });

    expect(file).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.capturing).toBe(false);
  });

  it("supports continuous live screen watch: start, grabCurrentFrameFile, and external track onended", async () => {
    const fakeTrack: { stop: ReturnType<typeof vi.fn>; onended: (() => void) | null } = {
      stop: vi.fn(),
      onended: null,
    };
    const fakeStream = {
      getTracks: () => [fakeTrack],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getDisplayMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    });

    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      if (tagName === "video") {
        const video = originalCreateElement("video");
        Object.defineProperty(video, "videoWidth", { value: 1280 });
        Object.defineProperty(video, "videoHeight", { value: 720 });
        Object.defineProperty(video, "readyState", { value: 2 });
        video.play = vi.fn().mockResolvedValue(undefined);
        return video;
      }
      if (tagName === "canvas") {
        const canvas = originalCreateElement("canvas");
        canvas.getContext = vi.fn(
          () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
        );
        canvas.toDataURL = vi.fn(() => "data:image/jpeg;base64,thumb");
        canvas.toBlob = vi.fn((cb: BlobCallback) => {
          cb(new Blob(["live-png"], { type: "image/png" }));
        });
        return canvas;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    const { result } = renderHook(() =>
      useLiveScreenWatch({ locale: "zh-CN", sampleIntervalMs: 60_000 }),
    );

    let started = false;
    await act(async () => {
      started = await result.current.startWatching();
    });
    expect(started).toBe(true);
    expect(result.current.watching).toBe(true);
    expect(result.current.thumbnailUrl).toBe("data:image/jpeg;base64,thumb");

    let grabbed: File | null = null;
    await act(async () => {
      grabbed = await result.current.grabCurrentFrameFile();
    });
    expect(grabbed).toBeInstanceOf(File);

    act(() => {
      fakeTrack.onended?.();
    });
    expect(result.current.watching).toBe(false);
    expect(result.current.thumbnailUrl).toBeNull();
    expect(fakeTrack.stop).toHaveBeenCalled();
  });
});
