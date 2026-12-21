"""Set-of-Mark UIA grounding, multi-format normalization, and perceptual hashing."""

from __future__ import annotations

import hashlib
import io
import logging
import re
from pathlib import Path
from typing import Any

from . import computer_uia_skills

logger = logging.getLogger(__name__)

_COORDINATE_PAIRS: tuple[tuple[str, str], ...] = (
    ("x", "y"),
    ("start_x", "start_y"),
    ("end_x", "end_y"),
)
_PAIR_RE = re.compile(r"\(?\s*(\d{1,4})\s*,\s*(\d{1,4})\s*\)?")


def _flatten_uia_elements(node: dict[str, Any], out: list[dict[str, Any]], cap: int) -> None:
    if not isinstance(node, dict):
        return
    center = node.get("center")
    rect = node.get("rect")
    # Presentation limits never discard known private field boundaries.
    # A private node without a rectangle must also survive so the privacy
    # pass can reject the frame, not silently send it without a mask.
    if node.get("is_password"):
        out.append(
            {
                "index": len(out) + 1,
                "name": "",
                "automation_id": "",
                "control_type": "Edit",
                "enabled": False,
                "is_password": True,
                "center": {},
                "rect": rect,
            }
        )
        return
    name = str(node.get("name") or "").strip()
    ctrl_type = str(node.get("control_type") or "").replace("Control", "").strip()
    if (
        len(out) < cap
        and isinstance(center, dict)
        and "x" in center
        and "y" in center
        and (name or ctrl_type)
    ):
        out.append(
            {
                "index": len(out) + 1,
                "name": name[:60],
                "automation_id": str(node.get("automation_id") or "")[:120],
                "enabled": bool(node.get("enabled", True)),
                "offscreen": bool(node.get("offscreen", False)),
                "is_password": bool(node.get("is_password", False)),
                "control_type": ctrl_type[:24] or "Control",
                "center": {"x": int(center["x"]), "y": int(center["y"])},
                "rect": rect if isinstance(rect, dict) else None,
            }
        )
    for child in node.get("children") or []:
        _flatten_uia_elements(child, out, cap)


def build_uia_grounding_prompt(*, max_elements: int = 30) -> tuple[str, list[dict[str, Any]]]:
    """Query the foreground UIA tree and return a compact grounding prompt + elements."""
    try:
        tree_res = computer_uia_skills._computer_uia_tree(
            root="foreground",
            max_depth=4,
            max_nodes=120,
            max_children=120,
            include_offscreen=False,
        )
    except (OSError, RuntimeError, ValueError, TypeError):
        return "", []
    root = tree_res.get("tree") if isinstance(tree_res, dict) else None
    if not isinstance(root, dict):
        return "", []
    elements: list[dict[str, Any]] = []
    _flatten_uia_elements(root, elements, max(1, min(max_elements, 60)))
    return format_uia_elements(elements), elements


def format_uia_elements(elements: list[dict[str, Any]], *, coordinates: bool = True) -> str:
    if not elements:
        return ""
    lines = [
        "Interactive UIA elements (native screen coordinates):"
        if coordinates
        else "Interactive UIA elements (use the number after #):"
    ]
    for elem in elements:
        if elem.get("is_password") or (
            not coordinates and (not elem.get("enabled", True) or elem.get("offscreen"))
        ):
            continue
        label = " ".join(str(elem.get("name") or "<unnamed>").split())[:60]
        kind = elem.get("control_type", "Control")
        line = f"[#{elem['index']}] {kind} '{label}'"
        if coordinates:
            line += f" @({elem['center']['x']},{elem['center']['y']})"
        lines.append(line)
    return "\n".join(lines) if len(lines) > 1 else ""


def screenshot_dimensions(screenshot_path: str) -> tuple[int, int]:
    """Return ``(width, height)`` of a PNG screenshot or ``(0, 0)`` if unreadable."""
    try:
        from PIL import Image

        with Image.open(screenshot_path) as img:
            return int(img.width), int(img.height)
    except (ImportError, OSError, ValueError):
        return 0, 0


def screenshot_fingerprint(screenshot_path: str) -> str:
    """Compute a fast perceptual hash (or content hash fallback) for stuck detection."""
    try:
        raw = Path(screenshot_path).read_bytes()
    except OSError:
        return ""
    try:
        from PIL import Image

        with Image.open(io.BytesIO(raw)) as opened:
            gray = opened.convert("L").resize((16, 16), Image.Resampling.BILINEAR)
            pixels = list(
                gray.get_flattened_data() if hasattr(gray, "get_flattened_data") else gray.getdata()
            )
        mean = sum(pixels) / max(1, len(pixels))
        bits = 0
        for px in pixels:
            bits = (bits << 1) | (1 if px >= mean else 0)
        return f"ahash:{bits:064x}"
    except (ImportError, OSError, ValueError):
        return "sha:" + hashlib.sha256(raw).hexdigest()[:32]


def _clamp_box(
    center_x: int,
    center_y: int,
    width: int,
    height: int,
    img_w: int,
    img_h: int,
) -> tuple[int, int, int, int]:
    w = max(1, min(int(width), img_w))
    h = max(1, min(int(height), img_h))
    left = max(0, min(img_w - w, int(center_x) - w // 2))
    top = max(0, min(img_h - h, int(center_y) - h // 2))
    return left, top, left + w, top + h


def _mask_native_pixels(image: Any, regions: list[dict[str, Any]] | None) -> None:
    if regions:
        from PIL import ImageDraw

        mask = ImageDraw.Draw(image)
        for region in regions:
            mask.rectangle(region["rect"], fill=(11, 15, 25))


def crop_zoom_screenshot(
    screenshot_path: str,
    center_x: int,
    center_y: int,
    *,
    box_size: int = 320,
    scale: float = 2.0,
    output_path: str | None = None,
    private_regions: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Crop a region around ``(center_x, center_y)`` and zoom it for precision VLM grounding.

    Returns crop metadata so ``map_zoom_to_screen`` converts clicks inside the zoomed image
    back into exact native screen coordinates.
    """
    try:
        from PIL import Image, ImageDraw
    except ImportError as exc:
        return {"ok": False, "error": f"PIL unavailable: {exc}"}

    try:
        raw_bytes = Path(screenshot_path).read_bytes()
        with Image.open(io.BytesIO(raw_bytes)) as opened:
            img = opened.convert("RGB")
    except (OSError, ValueError) as exc:
        return {"ok": False, "error": f"screenshot unreadable for zoom: {exc}"}

    orig_w, orig_h = img.size
    if orig_w <= 0 or orig_h <= 0:
        return {"ok": False, "error": "empty screenshot dimensions"}

    zoom_scale = max(1.5, min(4.0, float(scale)))
    left, top, right, bottom = _clamp_box(
        int(center_x),
        int(center_y),
        max(64, int(box_size)),
        max(64, int(box_size)),
        orig_w,
        orig_h,
    )
    # The foreground can move while the model plans. Cover the *captured*
    # pixels in native coordinates before cropping, resizing or saving them.
    _mask_native_pixels(img, private_regions)
    patch = img.crop((left, top, right, bottom))
    crop_w, crop_h = patch.size
    zoom_w = max(1, int(round(crop_w * zoom_scale)))
    zoom_h = max(1, int(round(crop_h * zoom_scale)))
    zoomed = patch.resize((zoom_w, zoom_h), Image.Resampling.LANCZOS)

    # Subtle reticle showing the initial guess center + native origin metadata.
    draw = ImageDraw.Draw(zoomed)
    cx_z = int(round((int(center_x) - left) * zoom_scale))
    cy_z = int(round((int(center_y) - top) * zoom_scale))
    draw.line([(cx_z - 10, cy_z), (cx_z + 10, cy_z)], fill=(56, 189, 248), width=1)
    draw.line([(cx_z, cy_z - 10), (cx_z, cy_z + 10)], fill=(56, 189, 248), width=1)
    draw.rectangle([2, 2, min(zoom_w - 2, 165), min(zoom_h - 2, 18)], fill=(15, 23, 42))
    draw.text((6, 4), f"ZOOM {zoom_scale:.1f}x ({left},{top})", fill=(248, 250, 252))

    buf = io.BytesIO()
    zoomed.save(buf, format="PNG")
    png_bytes = buf.getvalue()
    if output_path:
        out = Path(output_path)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(png_bytes)

    return {
        "ok": True,
        "path": output_path or "",
        "image_bytes": png_bytes,
        "crop_box": [left, top, right, bottom],
        "scale": zoom_scale,
        "zoom_width": zoom_w,
        "zoom_height": zoom_h,
        "native_width": orig_w,
        "native_height": orig_h,
    }


def map_zoom_to_screen(
    zoom_x: float,
    zoom_y: float,
    crop_meta: dict[str, Any],
) -> tuple[int, int]:
    """Convert zoomed crop coordinates back to native screen pixel coordinates."""
    crop_box = crop_meta.get("crop_box") or [0, 0, 1, 1]
    left, top, right, bottom = (
        int(crop_box[0]),
        int(crop_box[1]),
        int(crop_box[2]),
        int(crop_box[3]),
    )
    scale = float(crop_meta.get("scale") or 1.0)
    if scale <= 0:
        scale = 1.0
    screen_x = int(round(left + float(zoom_x) / scale))
    screen_y = int(round(top + float(zoom_y) / scale))
    clamped_x = max(left, min(max(left, right - 1), screen_x))
    clamped_y = max(top, min(max(top, bottom - 1), screen_y))
    return clamped_x, clamped_y


def screenshot_diff_ratio(
    before_path: str,
    after_path: str,
    *,
    roi_center: tuple[int, int] | None = None,
    roi_radius: int = 120,
    pixel_threshold: int = 12,
) -> dict[str, Any]:
    """Compare before/after screenshots across both full frame and local ROI around cursor/click."""
    try:
        raw_before = Path(before_path).read_bytes()
        raw_after = Path(after_path).read_bytes()
    except OSError as exc:
        return {
            "full_diff_ratio": 1.0,
            "roi_diff_ratio": None,
            "changed": True,
            "method": "io_error",
            "error": str(exc),
        }

    try:
        from PIL import Image

        with (
            Image.open(io.BytesIO(raw_before)) as img_a,
            Image.open(io.BytesIO(raw_after)) as img_b,
        ):
            a_rgb = img_a.convert("L")
            b_rgb = img_b.convert("L")
            thumb_a = a_rgb.resize((160, 90), Image.Resampling.BILINEAR)
            thumb_b = b_rgb.resize((160, 90), Image.Resampling.BILINEAR)
            px_a = list(
                thumb_a.get_flattened_data()
                if hasattr(thumb_a, "get_flattened_data")
                else thumb_a.getdata()
            )
            px_b = list(
                thumb_b.get_flattened_data()
                if hasattr(thumb_b, "get_flattened_data")
                else thumb_b.getdata()
            )
            diff_count = sum(
                1 for u, v in zip(px_a, px_b, strict=True) if abs(u - v) >= pixel_threshold
            )
            full_ratio = diff_count / float(max(1, len(px_a)))

            roi_ratio: float | None = None
            if roi_center is not None and a_rgb.size == b_rgb.size:
                w, h = a_rgb.size
                r = max(16, int(roi_radius))
                box = _clamp_box(int(roi_center[0]), int(roi_center[1]), r * 2, r * 2, w, h)
                crop_a = a_rgb.crop(box)
                crop_b = b_rgb.crop(box)
                c_a = list(
                    crop_a.get_flattened_data()
                    if hasattr(crop_a, "get_flattened_data")
                    else crop_a.getdata()
                )
                c_b = list(
                    crop_b.get_flattened_data()
                    if hasattr(crop_b, "get_flattened_data")
                    else crop_b.getdata()
                )
                roi_diff = sum(
                    1 for u, v in zip(c_a, c_b, strict=True) if abs(u - v) >= pixel_threshold
                )
                roi_ratio = roi_diff / float(max(1, len(c_a)))

        changed = (full_ratio >= 0.002) or (roi_ratio is not None and roi_ratio >= 0.005)
        return {
            "full_diff_ratio": round(full_ratio, 5),
            "roi_diff_ratio": round(roi_ratio, 5) if roi_ratio is not None else None,
            "changed": changed,
            "method": "pil",
        }
    except (ImportError, OSError, ValueError):
        changed = raw_before != raw_after
        ratio = 1.0 if changed else 0.0
        return {
            "full_diff_ratio": ratio,
            "roi_diff_ratio": ratio if roi_center is not None else None,
            "changed": changed,
            "method": "bytes",
        }


def prepare_vision_screenshot(
    screenshot_path: str,
    elements: list[dict[str, Any]] | None = None,
    *,
    max_edge: int = 1280,
    private_regions: list[dict[str, Any]] | None = None,
) -> tuple[bytes, float, float]:
    """Downscale large screenshots cleanly and optionally draw Set-of-Mark indices."""
    raw_bytes = Path(screenshot_path).read_bytes()
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        if private_regions:
            raise OSError("cannot mask private regions") from None
        return raw_bytes, 1.0, 1.0

    try:
        with Image.open(io.BytesIO(raw_bytes)) as opened:
            img = opened.convert("RGB")
    except (OSError, ValueError):
        if private_regions:
            raise OSError("cannot mask private regions") from None
        return raw_bytes, 1.0, 1.0

    # Cover the source before filtering so a resize cannot blend sensitive
    # pixels into the unmasked border.
    _mask_native_pixels(img, private_regions)
    orig_w, orig_h = img.size
    if orig_w <= 0 or orig_h <= 0:
        return raw_bytes, 1.0, 1.0

    longest = max(orig_w, orig_h)
    if max_edge > 0 and longest > max_edge:
        ratio = max_edge / float(longest)
        new_w = max(1, int(round(orig_w * ratio)))
        new_h = max(1, int(round(orig_h * ratio)))
        img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)
    else:
        new_w, new_h = orig_w, orig_h

    if elements:
        draw = ImageDraw.Draw(img)
        for elem in elements[:30]:
            if elem.get("is_password"):
                continue
            center = elem.get("center") or {}
            cx = int(round(int(center.get("x", -1)) * (new_w / orig_w)))
            cy = int(round(int(center.get("y", -1)) * (new_h / orig_h)))
            if 0 <= cx < new_w and 0 <= cy < new_h:
                tag = str(elem.get("index", ""))
                # Keep the center of a wide, text-bearing button readable.
                # Client crops and full desktop images have different origins.
                from .computer_privacy_mask import _valid_rect

                if rect := _valid_rect(elem.get("_client_box", elem.get("rect"))):
                    left = round(rect[0] * new_w / orig_w)
                    right = round(rect[2] * new_w / orig_w)
                    if 0 <= left <= cx < right <= new_w and right - left >= 100:
                        cx = left + 14
                box = [
                    max(0, cx - 10),
                    max(0, cy - 10),
                    min(new_w - 1, cx + 14),
                    min(new_h - 1, cy + 6),
                ]
                draw.rectangle(box, fill=(18, 22, 28), outline=(56, 189, 248), width=1)
                draw.text((box[0] + 2, box[1] + 1), tag, fill=(248, 250, 252))

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue(), orig_w / float(new_w), orig_h / float(new_h)


def rescale_action_coordinates(
    action: dict[str, Any],
    scale_x: float,
    scale_y: float,
) -> dict[str, Any]:
    """Scale vision-model pixel coordinates back into native screen pixels."""
    if not isinstance(action, dict) or (scale_x == 1.0 and scale_y == 1.0):
        return action
    scaled = dict(action)
    for kx, ky in _COORDINATE_PAIRS:
        if kx in scaled and ky in scaled and scaled[kx] is not None and scaled[ky] is not None:
            try:
                scaled[kx] = int(round(float(scaled[kx]) * scale_x))
                scaled[ky] = int(round(float(scaled[ky]) * scale_y))
            except (TypeError, ValueError):
                continue
    return scaled


def resolve_element_id_action(
    action: dict[str, Any],
    elements: list[dict[str, Any]] | None,
) -> dict[str, Any]:
    """Translate ``click_element`` (or ``element_id``) into native-pixel ``click``."""
    kind = action.get("action")
    if kind != "click_element" and not (
        kind == "click" and "element_id" in action and "x" not in action
    ):
        return action
    raw_id = action.get("element_id")
    if isinstance(raw_id, str) and re.fullmatch("[1-9][0-9]{0,3}", raw_id):
        raw_id = int(raw_id)
    if type(raw_id) is not int or not 1 <= raw_id <= 10000:
        return {"action": "fail", "reason": "click_element requires integer element_id"}
    eid = raw_id
    matches = [el for el in (elements or []) if el.get("index") == eid]
    if len(matches) != 1 or not isinstance(matches[0].get("center"), dict):
        return {"action": "fail", "reason": f"unknown element_id: {eid}"}
    match = matches[0]
    if match.get("is_password") or match.get("offscreen") or not match.get("enabled", True):
        return {"action": "fail", "reason": "control is not interactive"}
    if any(type(match["center"].get(axis)) is not int for axis in ("x", "y")):
        return {"action": "fail", "reason": "invalid control coordinates"}
    return {
        "action": "click",
        "x": int(match["center"]["x"]),
        "y": int(match["center"]["y"]),
        "button": str(action.get("button") or "left"),
        "clicks": action.get("clicks", 1),
        "element_id": eid,
    }


def _from_norm_1000(val: float, span: int, fallback_scale: float) -> int:
    if span > 0:
        return int(round((val / 1000.0) * span))
    return int(round(val * fallback_scale))


def normalize_grounder_action(
    action: dict[str, Any],
    *,
    screen_width: int,
    screen_height: int,
    scale_x: float = 1.0,
    scale_y: float = 1.0,
    elements: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Normalize Set-of-Mark, Qwen-VL ``box_2d``, ``normalized_1000``, ``batch``, or pixel actions."""
    if not isinstance(action, dict):
        return action
    if action.get("action") == "batch" and isinstance(action.get("steps"), list):
        if any(
            not isinstance(step, dict) or step.get("action") == "batch" for step in action["steps"]
        ):
            return {"action": "fail", "reason": "malformed or nested batch"}
        normalized_steps = [
            normalize_grounder_action(
                step,
                screen_width=screen_width,
                screen_height=screen_height,
                scale_x=scale_x,
                scale_y=scale_y,
                elements=elements,
            )
            for step in action["steps"]
        ]
        return {"action": "batch", "steps": normalized_steps}
    resolved = resolve_element_id_action(action, elements)
    if resolved is not action and resolved.get("element_id") is not None:
        if elements:
            from .computer_use_guard import control_identity

            target = next(
                el for el in elements if int(el.get("index", -1)) == resolved["element_id"]
            )
            if target.get("name") or target.get("automation_id"):
                resolved["_control_identity"] = control_identity(target)
        return resolved

    # Only a fresh resolution above can supply a trusted control identity.
    out = {
        k: v
        for k, v in resolved.items()
        if k not in ("_control_identity", "resolved_x", "resolved_y")
    }
    coord_space = str(out.pop("coord_space", "") or "").strip().lower()
    box = out.pop("box_2d", None)
    if isinstance(box, (list, tuple)) and len(box) == 4:
        try:
            x1, y1, x2, y2 = (float(v) for v in box)
            out["x"] = _from_norm_1000((x1 + x2) / 2.0, screen_width, scale_x)
            out["y"] = _from_norm_1000((y1 + y2) / 2.0, screen_height, scale_y)
            return out
        except (TypeError, ValueError) as exc:
            logger.debug("Ignoring invalid box_2d payload: %s", exc)

    point = out.pop("point", None)
    if isinstance(point, (list, tuple)) and len(point) >= 2:
        try:
            px, py = float(point[0]), float(point[1])
            if coord_space == "normalized_1000":
                out["x"] = _from_norm_1000(px, screen_width, scale_x)
                out["y"] = _from_norm_1000(py, screen_height, scale_y)
                return out
            out["x"] = px
            out["y"] = py
        except (TypeError, ValueError) as exc:
            logger.debug("Ignoring invalid point payload: %s", exc)

    if coord_space == "normalized_1000":
        for kx, ky in _COORDINATE_PAIRS:
            if out.get(kx) is not None and out.get(ky) is not None:
                try:
                    out[kx] = _from_norm_1000(float(out[kx]), screen_width, scale_x)
                    out[ky] = _from_norm_1000(float(out[ky]), screen_height, scale_y)
                except (TypeError, ValueError):
                    continue
        return out
    return rescale_action_coordinates(out, scale_x, scale_y)


def _extract_box_pair(expr: str, name: str) -> tuple[int, int] | None:
    match = re.search(rf"{name}\s*=\s*['\"]?([^'\"]+)['\"]?", expr)
    if not match:
        return None
    nums = _PAIR_RE.search(match.group(1))
    return (int(nums.group(1)), int(nums.group(2))) if nums else None


def parse_uitars_action_text(
    text: str,
    *,
    screen_width: int,
    screen_height: int,
) -> dict[str, Any] | None:
    """Parse UI-TARS style DSL calls (0-1000 normalized coords) into an Echo action dict."""
    cleaned = text.strip()
    m = re.search(r"([a-zA-Z_][a-zA-Z0-9_]*)\s*\((.*)\)", cleaned, re.DOTALL)
    if not m:
        return None
    fn, args = m.group(1).lower(), m.group(2)
    start = _extract_box_pair(args, "start_box")
    end = _extract_box_pair(args, "end_box")
    if fn in {"click", "left_single", "left_double", "right_single"} and start:
        return {
            "action": "click",
            "x": _from_norm_1000(start[0], screen_width, 1.0),
            "y": _from_norm_1000(start[1], screen_height, 1.0),
            "button": "right" if fn == "right_single" else "left",
            "clicks": 2 if fn == "left_double" else 1,
        }
    if fn == "drag" and start and end:
        return {
            "action": "drag",
            "start_x": _from_norm_1000(start[0], screen_width, 1.0),
            "start_y": _from_norm_1000(start[1], screen_height, 1.0),
            "end_x": _from_norm_1000(end[0], screen_width, 1.0),
            "end_y": _from_norm_1000(end[1], screen_height, 1.0),
        }
    if fn == "scroll":
        dir_m = re.search(r"direction\s*=\s*['\"](up|down|left|right)['\"]", args, re.I)
        d = dir_m.group(1).lower() if dir_m else "down"
        act: dict[str, Any] = {
            "action": "scroll",
            "clicks": 360 if d in {"up", "right"} else -360,
            "direction": "horizontal" if d in {"left", "right"} else "vertical",
        }
        if start:
            act["x"] = _from_norm_1000(start[0], screen_width, 1.0)
            act["y"] = _from_norm_1000(start[1], screen_height, 1.0)
        return act
    if fn == "type":
        cm = re.search(r"content\s*=\s*['\"](.*?)['\"]", args, re.DOTALL)
        return {"action": "type", "text": cm.group(1)} if cm else None
    if fn == "hotkey":
        km = re.search(r"key\s*=\s*['\"]([^'\"]+)['\"]", args)
        if km:
            return {"action": "key", "keys": [k for k in re.split(r"[\s+]+", km.group(1)) if k]}
    if fn == "wait":
        return {"action": "wait", "ms": 1000}
    if fn == "finished":
        cm = re.search(r"content\s*=\s*['\"](.*?)['\"]", args, re.DOTALL)
        return {"action": "done", "summary": cm.group(1) if cm else "finished"}
    if fn == "call_user":
        return {"action": "ask_user", "reason": "UI-TARS requested human takeover"}
    return None
