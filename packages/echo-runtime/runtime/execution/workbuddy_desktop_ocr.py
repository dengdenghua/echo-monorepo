"""Read a visibly open WorkBuddy profile card through Windows Graphics Capture and Windows OCR."""

from __future__ import annotations

import base64
import io
import json
import re
import subprocess
import unicodedata
from pathlib import Path
from typing import Any

from runtime.execution.window_capture import capture_wgc

_OCR_CARD = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function resolveAsync($operation, $t) {
    $task = $asTask.MakeGenericMethod($t).Invoke($null, @($operation))
    $task.Wait()
    $task.Result
}
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (!$engine) { return }
function readWords($base64) {
$stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
$out = $stream.GetOutputStreamAt(0)
$writer = [Windows.Storage.Streams.DataWriter]::new($out)
$writer.WriteBytes([Convert]::FromBase64String($base64))
$null = resolveAsync $writer.StoreAsync() ([uint32])
$writer.DetachStream().Dispose()
$writer.Dispose()
$stream.Seek(0)
$decoder = resolveAsync ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bmp = resolveAsync $decoder.GetSoftwareBitmapAsync() ([Windows.Graphics.Imaging.SoftwareBitmap])
$result = resolveAsync ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
@($result.Lines | ForEach-Object {
    foreach ($w in $_.Words) {
        @{ text=$w.Text; x=$w.BoundingRect.X; y=$w.BoundingRect.Y }
    }
})
$bmp.Dispose()
$stream.Dispose()
}
$images = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
@{labels=@(readWords $images.labels); numbers=@(readWords $images.numbers)} | ConvertTo-Json -Compress -Depth 4
"""


def _profile_anchor(frame: Any) -> tuple[int, int, float] | None:
    """Match the shape and colour of the upgrade button in the left profile popover."""
    import numpy as np

    top = max(0, frame.height - 1400)
    scan = np.asarray(frame.crop((0, top, min(frame.width, 590), frame.height)))
    mask = ((scan >= (96, 100, 229)) & (scan <= (120, 130, 255))).all(axis=2)

    def runs(bits):
        edges = np.flatnonzero(np.diff(np.pad(bits.astype("int8"), 1)))
        return zip(edges[::2], edges[1::2], strict=True)

    matches = []
    for y, bottom in runs(mask.sum(axis=1) >= 70):
        height = bottom - y
        if not 14 <= height <= 80:
            continue
        band = mask[y:bottom]
        for x, right in runs(band.sum(axis=0) >= max(3, height * 0.20)):
            width = right - x
            scale = width / 157
            if not 0.7 <= scale <= 2.8 or not 20 <= height / scale <= 28:
                continue
            if 18 <= x / scale <= 60 and band[:, x:right].mean() > 0.68:
                matches.append((int(x), int(y) + top, float(scale)))
    return matches[0] if len(matches) == 1 else None


def _encode(image: Any) -> str:
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def _profile_crops(frame: Any, anchor: tuple[int, int, float]) -> dict[str, str] | None:
    """Project only the name, three account labels and the numeric field at known card locations."""
    from PIL import Image, ImageOps

    left, top, scale = anchor
    if top < 130 * scale or left + 343 * scale > frame.width:
        return None

    def field(box: tuple[int, int, int, int]) -> Any:
        x1, y1, x2, y2 = box
        region = (
            round(left + x1 * scale),
            round(top + y1 * scale),
            round(left + x2 * scale),
            round(top + y2 * scale),
        )
        return frame.crop(region).convert("L")

    labels = Image.new("L", (1180, 1200), 255)
    boxes = [(46, -130, 240, -82), (169, -56, 340, -31), (7, 0, 152, 24), (185, 0, 337, 24)]
    for row, box in enumerate(boxes):
        crop = ImageOps.autocontrast(field(box))
        width, height = box[2] - box[0], box[3] - box[1]
        labels.paste(
            crop.resize((width * 5, height * 5), Image.Resampling.LANCZOS), (20, row * 300 + 20)
        )
    amount = field((171, -30, 337, -6))
    ink = amount.point(lambda p: 255 if p < 170 else 0).getbbox()
    if not ink:
        return None
    amount = amount.crop((0, 0, min(amount.width, ink[2] + round(18 * scale)), amount.height))
    width = max(1, round(amount.width * 5 / scale))
    numbers = Image.new("L", (max(430, width + 32), 250), 255)
    for row, kernel in enumerate((Image.Resampling.LANCZOS, Image.Resampling.NEAREST)):
        numbers.paste(amount.resize((width, 120), kernel), (15, row * 125))
    return {"labels": _encode(labels), "numbers": _encode(numbers)}


def _rows(words: list[dict], row_height: int, count: int) -> list[str]:
    rows: list[list[dict]] = [[] for _ in range(count)]
    for word in words:
        row = int(word["y"]) // row_height
        if not 0 <= row < count:
            raise ValueError("word outside the profile field")
        rows[row].append(word)
    return [
        unicodedata.normalize("NFKC", "".join(w["text"] for w in sorted(row, key=lambda w: w["x"])))
        for row in rows
    ]


def _validated_words(result: dict) -> dict[str, str] | None:
    try:
        account, balance_label, upgrade, buy = _rows(result["labels"], 300, 4)
        first, second = _rows(result["numbers"], 125, 2)
    except (KeyError, TypeError, ValueError, OverflowError):
        return None
    if [balance_label, upgrade, buy] != ["积分余额", "升级套餐", "购买积分"]:
        return None
    if not account.strip() or first != second or not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", first):
        return None
    return {"account_name": account, "amount": first}


def read_open_profile(
    shell: Path, pid: int, windows: list[int], *, explicit: bool
) -> dict[str, str] | None:
    """Capture authorized WorkBuddy HWNDs only. Never open a window or send input."""
    import win32gui
    import win32process

    results = []
    for hwnd in windows:
        if type(hwnd) is not int or not win32gui.IsWindow(hwnd) or win32gui.IsIconic(hwnd):
            continue
        if not explicit and hwnd != win32gui.GetForegroundWindow():
            continue
        if (
            win32process.GetWindowThreadProcessId(hwnd)[1] != pid
            or win32gui.GetWindowText(hwnd) != "WorkBuddy"
        ):
            continue
        with capture_wgc(hwnd) as frame:
            anchor = _profile_anchor(frame)
            crops = _profile_crops(frame, anchor) if anchor else None
        if crops is None:
            continue
        completed = subprocess.run(
            [str(shell), "-NoProfile", "-NonInteractive", "-Command", _OCR_CARD],
            input=json.dumps(crops).encode("ascii"),
            capture_output=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
            timeout=10,
            check=False,
        )
        if completed.returncode == 0 and completed.stdout:
            labels = _validated_words(json.loads(completed.stdout))
            if labels:
                results.append(labels)
    return results[0] if len(results) == 1 else None
