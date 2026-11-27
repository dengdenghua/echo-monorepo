"""Local image semantic search + face grouping over a persisted index.

Mirrors the read-only self-gating pattern of :mod:`semantic_code_index` —
but for a **local image library**. Built on the CLIP dual-tower:

  * ``Qdrant/clip-ViT-B-32-text``   (text encoder, dim 512)
  * ``Qdrant/clip-ViT-B-32-vision`` (image encoder, dim 512)

Both towers share the same 512-dim latent space, so a text query and an image
query can be compared by cosine against the same stored image vectors — giving
"text→image" and "image→image" search without any external service.

Face grouping is layered on top via insightface (``buffalo_l``): when a face
detector is available, each indexed image also records its face embeddings
(512-dim ArcFace), and grouping clusters those embeddings into "people" — the
same idea as a NAS AI-album's person grouping. Face tagging is optional and
self-gated: if insightface isn't installed or the model can't load, the module
still does CLIP semantic search and simply reports face capability as off.

Persistence: a caller-selected SQLite library (legacy default
``data/image_index.db``), created lazily. It stores CLIP/face vectors,
metadata, OCR/tags, perceptual hashes, sharpness, trained category and named
person prototypes, and the library root. Names survive rebuilds; numeric
face-group IDs describe only the current snapshot.

Self-gating: no images, no CLIP tower, or ``ECHO_IMAGE_SEMANTIC=0`` →
``None`` / empty results so callers degrade to filesystem listing.
"""

from __future__ import annotations

import contextlib
import math
import os
import sqlite3
import threading
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from runtime.platform.io.sqlite import connect_wal

from ._image_analysis import (
    _person_paths as _person_paths,
)
from ._image_analysis import (
    _scene_matches as _scene_matches,
)
from ._image_analysis import (
    classify_image as classify_image,
)
from ._image_analysis import (
    filter_meta as filter_meta,
)
from ._image_analysis import (
    find_blurry as find_blurry,
)
from ._image_analysis import (
    find_duplicates as find_duplicates,
)
from ._image_analysis import (
    ocr_image as ocr_image,
)
from ._image_analysis import (
    sensitive_scan as sensitive_scan,
)
from ._image_analysis import (
    train_category as train_category,
)
from ._image_index_state import index_job_receipt as index_job_receipt
from ._image_inference_gate import (
    _DEFAULT_IMAGE_EMBED_BATCH_SIZE as _DEFAULT_IMAGE_EMBED_BATCH_SIZE,
)
from ._image_inference_gate import (
    _DEFAULT_INFERENCE_LIMIT as _DEFAULT_INFERENCE_LIMIT,
)
from ._image_inference_gate import (
    _DEFAULT_INFERENCE_WAIT_SECONDS as _DEFAULT_INFERENCE_WAIT_SECONDS,
)
from ._image_inference_gate import (
    _INFERENCE_ACTIVE as _INFERENCE_ACTIVE,
)
from ._image_inference_gate import (
    _INFERENCE_CONDITION as _INFERENCE_CONDITION,
)
from ._image_inference_gate import (
    _INFERENCE_WAITERS as _INFERENCE_WAITERS,
)
from ._image_inference_gate import (
    _MAX_IMAGE_EMBED_BATCH_SIZE as _MAX_IMAGE_EMBED_BATCH_SIZE,
)
from ._image_inference_gate import (
    _MAX_INFERENCE_LIMIT as _MAX_INFERENCE_LIMIT,
)
from ._image_inference_gate import (
    _MAX_INFERENCE_WAIT_SECONDS as _MAX_INFERENCE_WAIT_SECONDS,
)
from ._image_inference_gate import (
    ImageInferenceCancelled as ImageInferenceCancelled,
)
from ._image_inference_gate import (
    ImageInferencePaused as ImageInferencePaused,
)
from ._image_inference_gate import (
    ImageInferenceResourceBusy as ImageInferenceResourceBusy,
)
from ._image_inference_gate import (
    _acquire_process_slot as _acquire_process_slot,
)
from ._image_inference_gate import (
    _inference_gate_directory as _inference_gate_directory,
)
from ._image_inference_gate import (
    _inference_limit as _inference_limit,
)
from ._image_inference_gate import (
    _inference_wait_seconds as _inference_wait_seconds,
)
from ._image_inference_gate import (
    _InferenceGateUnavailable as _InferenceGateUnavailable,
)
from ._image_inference_gate import (
    _InferenceProcessLease as _InferenceProcessLease,
)
from ._image_inference_gate import (
    _InferenceSlotBusy as _InferenceSlotBusy,
)
from ._image_inference_gate import (
    _lock_error_is_busy as _lock_error_is_busy,
)
from ._image_inference_gate import (
    _try_process_slot as _try_process_slot,
)
from ._image_inference_gate import (
    image_embed_batch_size as image_embed_batch_size,
)
from ._image_inference_gate import (
    image_inference_status as image_inference_status,
)
from ._image_inference_gate import (
    inference_slot,
)
from ._image_model_runtime import (
    ImageModelConfigurationError,
    clip_options,
    mark_failed,
    mark_loaded,
    mark_loading,
    model_states,
)
from ._image_model_runtime import (
    model_index_identity as _model_index_identity,
)
from ._image_prototype_identity import (
    bind_prototype,
    face_identity,
    forget_prototype,
    read_face_snapshot,
)
from ._image_prototype_identity import (
    read_category_prototypes as read_category_prototypes,
)
from ._image_semantic_vectors import (
    _blob_to_vec,
    _cosine,
    _vec_to_blob,
)
from ._image_semantic_vectors import _compute_dhash as _compute_dhash
from ._image_semantic_vectors import _decoded_image_fingerprint as _decoded_image_fingerprint
from ._image_semantic_vectors import _ham_dist as _ham_dist
from ._image_semantic_vectors import _laplacian_sharpness as _laplacian_sharpness

_IMAGE_EXTS = frozenset({".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tiff", ".tif"})
_DEFAULT_DB = Path("data/image_index.db")

# Lazy, module-level singletons (loaded once, never unloaded).
_CLIP_TEXT: Any = None
_CLIP_IMAGE: Any = None
_FACE_APP: Any = None
_LOCK = threading.Lock()


def _embed(
    model: Any,
    values: Sequence[Any],
    *,
    should_cancel: Callable[[], bool] | None = None,
    should_pause: Callable[[], bool] | None = None,
):
    with inference_slot(should_cancel=should_cancel, should_pause=should_pause):
        return list(model.embed(values))


def _detect_faces(
    app: Any,
    value: Any,
    *,
    should_cancel: Callable[[], bool] | None = None,
    should_pause: Callable[[], bool] | None = None,
):
    with inference_slot(should_cancel=should_cancel, should_pause=should_pause):
        return app.get(value)


def _disabled() -> bool:
    return os.environ.get("ECHO_IMAGE_SEMANTIC", "auto").strip().lower() in (
        "0",
        "false",
        "no",
        "off",
    )


def ort_providers() -> list[str]:
    """ONNX Runtime execution providers for the CLIP towers & face model.

    Read from ``ECHO_ORT_PROVIDERS`` (comma-separated provider names, e.g.
    ``CUDAExecutionProvider,TensorrtExecutionProvider,CPUExecutionProvider``).
    Falls back to ``["CPUExecutionProvider"]`` when unset. GPU acceleration
    (CUDA / TensorRT) is only exercised when the matching ``onnxruntime-gpu``
    build is installed. The locked FastEmbed implementation rejects unavailable
    providers; a GPU request is not evidence that inference ran on a GPU.
    """
    raw = os.environ.get("ECHO_ORT_PROVIDERS", "").strip()
    if not raw:
        return ["CPUExecutionProvider"]
    providers = [p.strip() for p in raw.split(",") if p.strip()]
    return providers or ["CPUExecutionProvider"]


def embed_quantization() -> str | None:
    """Quantization mode for the CLIP ONNX models, or ``None`` to keep default.

    Read from ``ECHO_EMBED_QUANTIZE``. The locked CLIP wrappers do not implement
    int8/uint8 quantization; explicit requests are rejected during loading,
    rather than silently running full precision. Empty/float32 uses the default.
    """
    raw = os.environ.get("ECHO_EMBED_QUANTIZE", "").strip().lower()
    if raw in ("int8", "uint8", "float32"):
        return raw
    if not raw:
        return None
    raise ImageModelConfigurationError("invalid_model_configuration")


def image_model_status() -> dict[str, dict[str, str]]:
    """Observe prior loading attempts; never initialize a model from status."""
    return model_states(
        {
            "text": _CLIP_TEXT is not None,
            "vision": _CLIP_IMAGE is not None,
            "faces": _FACE_APP is not None,
        }
    )


def _text_model() -> Any:
    global _CLIP_TEXT
    if _CLIP_TEXT is not None:
        return _CLIP_TEXT
    with _LOCK:
        if _CLIP_TEXT is not None:
            return _CLIP_TEXT
        mark_loading("text")
        try:
            options = clip_options(providers=ort_providers(), quantization=embed_quantization())
            from fastembed import TextEmbedding

            _CLIP_TEXT = TextEmbedding(model_name="Qdrant/clip-ViT-B-32-text", **options)
            mark_loaded("text")
        except Exception as exc:  # noqa: BLE001 - optional models remain unavailable
            _CLIP_TEXT = None
            mark_failed("text", exc)
        return _CLIP_TEXT


def _image_model() -> Any:
    global _CLIP_IMAGE
    if _CLIP_IMAGE is not None:
        return _CLIP_IMAGE
    with _LOCK:
        if _CLIP_IMAGE is not None:
            return _CLIP_IMAGE
        mark_loading("vision")
        try:
            options = clip_options(providers=ort_providers(), quantization=embed_quantization())
            from fastembed import ImageEmbedding

            _CLIP_IMAGE = ImageEmbedding(model_name="Qdrant/clip-ViT-B-32-vision", **options)
            _model_index_identity(_CLIP_IMAGE, kind="vision")
            mark_loaded("vision")
        except Exception as exc:  # noqa: BLE001 - optional models remain unavailable
            _CLIP_IMAGE = None
            mark_failed("vision", exc)
        return _CLIP_IMAGE


def _face_app() -> Any:
    """Lazy insightface FaceAnalysis (``buffalo_l``); ``None`` when unavailable."""
    global _FACE_APP
    if _FACE_APP is not None:
        return _FACE_APP
    with _LOCK:
        if _FACE_APP is not None:
            return _FACE_APP
        mark_loading("faces")
        try:
            from runtime.safety.privacy import privacy_enabled

            if privacy_enabled() and not (Path.home() / ".insightface" / "models" / "buffalo_l").is_dir():
                raise RuntimeError("privacy_model_assets_missing")
            from insightface.app import FaceAnalysis

            app = FaceAnalysis(name="buffalo_l", providers=ort_providers())
            app.prepare(ctx_id=0, det_size=(640, 640))
            _FACE_APP = app
            _model_index_identity(app, kind="faces")
            mark_loaded("faces")
        except Exception as exc:  # noqa: BLE001 - optional models remain unavailable
            _FACE_APP = None
            mark_failed("faces", exc)
        return _FACE_APP


def face_capable() -> bool:
    """True when a face detector is loaded (face grouping is available)."""
    return _face_app() is not None


def _open(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = connect_wal(str(path))
    conn.execute(
        "CREATE TABLE IF NOT EXISTS image_clip (path TEXT PRIMARY KEY, clip_embedding BLOB)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS image_faces (path TEXT, face_index INTEGER, face_embedding BLOB)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS image_meta (path TEXT PRIMARY KEY, width INTEGER, height INTEGER, "
        "mtime REAL, exif_time TEXT, file_type TEXT, location TEXT)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS image_tags (path TEXT, tag TEXT, score REAL, "
        "PRIMARY KEY (path, tag))"
    )
    conn.execute("CREATE TABLE IF NOT EXISTS image_ocr (path TEXT PRIMARY KEY, text TEXT)")
    conn.execute("CREATE TABLE IF NOT EXISTS image_hashes (path TEXT PRIMARY KEY, dhash TEXT)")
    conn.execute("CREATE TABLE IF NOT EXISTS image_quality (path TEXT PRIMARY KEY, sharpness REAL)")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS image_categories (name TEXT PRIMARY KEY, prototype BLOB)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS image_people "
        "(name TEXT PRIMARY KEY, prototype BLOB, threshold REAL NOT NULL)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS image_index_settings (key TEXT PRIMARY KEY, value TEXT)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS image_fingerprints (path TEXT PRIMARY KEY, fingerprint TEXT NOT NULL)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS image_face_sources "
        "(path TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, model_identity TEXT NOT NULL)"
    )
    return conn


def _iter_images(root: Path, max_files: int = 4000) -> list[Path]:
    def scan_error(error: OSError) -> None:
        raise error

    out: list[Path] = []
    for dirpath, _dirnames, filenames in os.walk(root, onerror=scan_error):
        for name in filenames:
            if Path(name).suffix.lower() in _IMAGE_EXTS:
                out.append(Path(dirpath) / name)
                if len(out) >= max_files:
                    return out
    return out


def _load_image(path: Path):
    try:
        from PIL import Image

        return Image.open(str(path)).convert("RGB")
    except Exception:  # noqa: BLE001
        return None


def _read_exif(pil) -> tuple[str, str]:
    """Extract ``(exif_time, location)`` from a PIL image's EXIF metadata.

    ``exif_time`` is the DateTimeOriginal tag (36867) as ``YYYY:MM:DD HH:MM:SS``.
    ``location`` is a rough ``"lat,lon"`` string parsed from GPSInfo (34853).
    Missing values fall back to empty strings — never raises."""
    exif_time = ""
    location = ""
    try:
        exif = pil.getexif()
        if exif:
            dt = exif.get(36867)
            if dt:
                exif_time = str(dt).strip()
            gps = exif.get(34853)
            if gps:
                lat = _read_gps_coord(gps, "lat")
                lon = _read_gps_coord(gps, "lon")
                if lat is not None and lon is not None:
                    location = f"{lat},{lon}"
    except Exception:  # noqa: BLE001
        pass
    return exif_time, location


def _read_gps_coord(gps, axis: str):
    """Decode a single GPS latitude/longitude coordinate from a GPSInfo dict.

    ``axis`` is ``"lat"`` or ``"lon"``. Returns a float or ``None``."""
    try:
        if axis == "lat":
            tag_ref, tag_val = 1, 2
        else:
            tag_ref, tag_val = 3, 4
        ref = (gps.get(tag_ref) or "").strip().upper()
        val = gps.get(tag_val)
        if not val or len(val) != 3:
            return None
        deg, mn, sec = (float(v) for v in val)
        coord = deg + mn / 60.0 + sec / 3600.0
        if ref in ("S", "W"):
            coord = -coord
        return round(coord, 5)
    except Exception:  # noqa: BLE001
        return None


def build_index(
    root: str | Path = ".",
    *,
    db_path: str | Path | None = None,
    include_faces: bool = True,
    max_files: int = 4000,
    job_id: str | None = None,
    plan_id: str | None = None,
    should_cancel: Callable[[], bool] | None = None,
    should_pause: Callable[[], bool] | None = None,
    empty_only: bool = False,
) -> dict[str, Any]:
    """Atomically index a snapshot with content/model-verified reuse and cancellation."""
    from ._image_index_builder import build_index as build_snapshot

    return build_snapshot(
        root,
        db_path=db_path,
        include_faces=include_faces,
        max_files=max_files,
        job_id=job_id,
        plan_id=plan_id,
        should_cancel=should_cancel,
        should_pause=should_pause,
        empty_only=empty_only,
    )


def _rel(p: Path, root: Path) -> str:
    try:
        return p.relative_to(root).as_posix()
    except ValueError:
        return p.as_posix()


def _mtime(p: Path) -> float:
    try:
        return p.stat().st_mtime
    except OSError:
        return 0.0


def _load_clip_rows(
    db_path: Path, *, allowed_paths: Sequence[str] | None = None
) -> list[tuple[str, list[float]]]:
    if not db_path.exists():
        return []
    try:
        conn = connect_wal(str(db_path))
        try:
            if allowed_paths is None:
                rows = conn.execute("SELECT path, clip_embedding FROM image_clip").fetchall()
            else:
                paths = sorted(set(allowed_paths))
                rows = []
                # Keep within SQLite's bind limit without widening the candidate set.
                for start in range(0, len(paths), 400):
                    batch = paths[start : start + 400]
                    placeholders = ",".join("?" for _ in batch)
                    rows.extend(
                        conn.execute(
                            "SELECT path, clip_embedding FROM image_clip "
                            f"WHERE path IN ({placeholders})",  # nosec B608 # noqa: S608
                            batch,
                        ).fetchall()
                    )
        finally:
            conn.close()
    except sqlite3.Error:
        return []
    out: list[tuple[str, list[float]]] = []
    for path, blob in rows:
        try:
            out.append((str(path), _blob_to_vec(blob)))
        except (TypeError, ValueError):
            continue
    return out


def search_by_text(
    query: str,
    *,
    top_k: int = 10,
    db_path: str | Path | None = None,
    allowed_paths: Sequence[str] | None = None,
) -> list[dict[str, Any]] | None:
    """Top-k images semantically closest to a text description. ``None`` when
    the semantic layer is unavailable (no index / no text tower).

    When supplied, ``allowed_paths`` restricts candidates before ranking; the
    caller owns path authorization. An empty scope never expands to the full index.
    """
    query = (query or "").strip()
    if not query or _disabled():
        return None
    if allowed_paths is not None and not allowed_paths:
        return []
    text_model = _text_model()
    if text_model is None:
        return None
    path = Path(db_path) if db_path is not None else _DEFAULT_DB
    rows = _load_clip_rows(path, allowed_paths=allowed_paths)
    if not rows:
        return None
    try:
        q = _embed(text_model, [query])[0]
    except Exception:  # noqa: BLE001
        return None
    scored = [(_cosine(q, vec), p) for p, vec in rows]
    scored.sort(key=lambda t: -t[0])
    return [{"path": p, "score": round(s, 4)} for s, p in scored[: max(1, int(top_k))]]


def search_by_image(
    image_path: str = "",
    *,
    top_k: int = 10,
    db_path: str | Path | None = None,
) -> list[dict[str, Any]] | None:
    """Top-k images visually closest to a given image file. ``None`` when the
    semantic layer is unavailable."""
    if not image_path or _disabled():
        return None
    img_model = _image_model()
    if img_model is None:
        return None
    pil = _load_image(_index_source_path(image_path, db_path))
    if pil is None:
        return None
    try:
        q = _embed(img_model, [pil])[0]
    except Exception:  # noqa: BLE001
        return None
    path = Path(db_path) if db_path is not None else _DEFAULT_DB
    rows = _load_clip_rows(path)
    if not rows:
        return None
    scored = [(_cosine(q, vec), p) for p, vec in rows]
    scored.sort(key=lambda t: -t[0])
    return [{"path": p, "score": round(s, 4)} for s, p in scored[: max(1, int(top_k))]]


def _face_groups(db_path, threshold: float) -> list[dict[str, Any]]:
    snapshot = read_face_snapshot(Path(db_path) if db_path is not None else _DEFAULT_DB)
    return _cluster_face_rows(snapshot[0] if snapshot is not None else [], threshold)


def _cluster_face_rows(rows, threshold: float) -> list[dict[str, Any]]:
    if not math.isfinite(threshold) or not -1.0 <= threshold <= 1.0:
        raise ValueError("face threshold must be between -1 and 1")
    faces = []
    for p, fi, blob in rows:
        with contextlib.suppress(TypeError, ValueError):
            vec = _valid_vector(_blob_to_vec(blob))
            if vec:
                faces.append((str(p), int(fi), vec))
    if not faces:
        return []

    # Greedy incremental clustering: each face joins the first group whose
    # running centroid is within ``threshold`` (cosine), else starts a new one.
    groups: list[list[tuple[str, int]]] = []
    centers: list[list[float]] = []
    for path, fi, vec in faces:
        placed = False
        for gi, center in enumerate(centers):
            if len(vec) == len(center) and _cosine(vec, center) >= threshold:
                groups[gi].append((path, fi))
                # nudge centroid toward the new member (running mean)
                n = len(groups[gi])
                centers[gi] = [(c * (n - 1) + x) / n for c, x in zip(center, vec, strict=False)]
                placed = True
                break
        if not placed:
            groups.append([(path, fi)])
            centers.append(list(vec))
    return [
        {
            "person": idx,
            "faces": len(g),
            "images": sorted({p for p, _ in g}),
            "prototype": centers[idx],
        }
        for idx, g in enumerate(groups)
        if g
    ]


def group_faces(
    db_path: str | Path | None = None,
    *,
    threshold: float = 0.45,
) -> list[dict[str, Any]] | None:
    """Group faces; numeric person IDs identify only the current sorted snapshot.

    Names are durable and match saved prototypes, not these transient IDs.
    """
    if _disabled():
        return None
    snapshot = read_face_snapshot(Path(db_path) if db_path is not None else _DEFAULT_DB)
    if snapshot is None:
        return None
    face_rows, people = snapshot
    groups = _cluster_face_rows(face_rows, threshold)
    for group in groups:
        matches = []
        for name, blob, cutoff in people:
            with contextlib.suppress(TypeError, ValueError):
                score = _cosine(group["prototype"], _blob_to_vec(blob))
                if score >= float(cutoff):
                    matches.append((score, str(name)))
        group.pop("prototype")
        if matches:
            group["name"] = max(matches)[1]
    return groups


def name_face_group(
    person: int | str = 0,
    name: str = "",
    *,
    db_path: str | Path | None = None,
    threshold: float = 0.45,
) -> dict[str, Any] | None:
    """Save a current group's name/prototype; return None if its ID is absent.

    Repeating a name replaces its prototype. Naming needs cached vectors only.
    IDs are temporary; persist and query the name across future index rebuilds.
    """
    name = name.strip()
    if not name or len(name) > 120 or name.casefold() in {"*", "any"} or name.isdecimal():
        raise ValueError("person name must be 1-120 characters and not a group ID or wildcard")
    raw_id = str(person).strip()
    if not raw_id.isdecimal():
        raise ValueError("person must be a non-negative integer group ID")
    if _disabled():
        return None
    person_id = int(raw_id)
    path = Path(db_path) if db_path is not None else _DEFAULT_DB
    if not path.is_file():
        return None
    conn = _open(path)
    try:
        # The selected group, model identity and saved prototype belong to one
        # snapshot. A concurrent rebuild must not bind old vectors to a new model.
        conn.execute("BEGIN IMMEDIATE")
        rows = conn.execute(
            "SELECT path,face_index,face_embedding FROM image_faces ORDER BY path,face_index"
        ).fetchall()
        groups = _cluster_face_rows(rows, threshold)
        if person_id >= len(groups):
            return None
        group = groups[person_id]
        for (existing,) in conn.execute("SELECT name FROM image_people").fetchall():
            if existing.casefold() == name.casefold():
                conn.execute("DELETE FROM image_people WHERE name=?", (existing,))
                forget_prototype(conn, kind="person", name=existing)
        conn.execute(
            "INSERT OR REPLACE INTO image_people VALUES (?, ?, ?)",
            (name, _vec_to_blob(group["prototype"]), threshold),
        )
        bind_prototype(conn, kind="person", name=name, identity=face_identity(conn))
        conn.commit()
    finally:
        conn.close()
    return {key: value for key, value in group.items() if key != "prototype"} | {"name": name}


def search_face(
    image_path: str = "",
    *,
    top_k: int = 10,
    db_path: str | Path | None = None,
) -> list[dict[str, Any]] | None:
    """Find indexed images that contain the same face(s) as a given image.
    ``None`` when face capability is off."""
    if not image_path or _disabled() or not face_capable():
        return None
    app = _face_app()
    pil = _load_image(_index_source_path(image_path, db_path))
    if pil is None:
        return None
    try:
        import numpy as np

        query_faces = _detect_faces(app, np.asarray(pil))
    except Exception:  # noqa: BLE001
        return None
    if not query_faces:
        return []
    path = Path(db_path) if db_path is not None else _DEFAULT_DB
    if not path.exists():
        return None
    try:
        conn = connect_wal(str(path))
        try:
            rows = conn.execute(
                "SELECT path, face_embedding FROM image_faces ORDER BY path"
            ).fetchall()
        finally:
            conn.close()
    except sqlite3.Error:
        return None
    if not rows:
        return None
    # For each query face, find the best-matching indexed face across all images.
    best: dict[str, float] = {}
    for qf in query_faces:
        qv = list(qf.normed_embedding)
        for im_path, blob in rows:
            try:
                iv = _blob_to_vec(blob)
            except (ValueError, TypeError):
                continue
            sim = _cosine(qv, iv)
            best[im_path] = max(best.get(im_path, 0.0), sim)
    ranked = sorted(best.items(), key=lambda kv: -kv[1])
    return [{"path": p, "score": round(s, 4)} for p, s in ranked[: max(1, int(top_k))]]


# ---------------------------------------------------------------------------
# Local AI-album data layer helpers (self-gating: return None / empty on miss)
# ---------------------------------------------------------------------------


_READ_DB_QUERIES = {
    ("image_categories", "name"): "SELECT name FROM image_categories",
    ("image_categories", "name, prototype"): "SELECT name, prototype FROM image_categories",
    (
        "image_people",
        "name, prototype, threshold",
    ): "SELECT name, prototype, threshold FROM image_people",
    ("image_index_settings", "root"): "SELECT value FROM image_index_settings WHERE key='root'",
    ("image_hashes", "path, dhash"): "SELECT path, dhash FROM image_hashes",
    ("image_quality", "path, sharpness"): "SELECT path, sharpness FROM image_quality",
    ("image_clip", "path, clip_embedding"): "SELECT path, clip_embedding FROM image_clip",
    (
        "image_meta",
        "path, width, height, mtime, exif_time, file_type, location",
    ): "SELECT path, width, height, mtime, exif_time, file_type, location FROM image_meta",
    ("image_faces", "path"): "SELECT path FROM image_faces",
    ("image_faces", "path, face_embedding"): "SELECT path, face_embedding FROM image_faces",
}


def _read_db(db_path, *, table: str, columns: str):
    """Read ``columns`` from ``table`` in a DB file, or ``None`` on any miss."""
    query = _READ_DB_QUERIES.get((table, columns))
    if query is None:
        raise ValueError(f"unsupported image index query: {table}.{columns}")
    path = Path(db_path) if db_path is not None else _DEFAULT_DB
    if not path.exists():
        return None
    try:
        conn = connect_wal(str(path))
        try:
            return conn.execute(query).fetchall()
        finally:
            conn.close()
    except sqlite3.Error:
        return None


def _valid_vector(value) -> list[float] | None:
    try:
        vector = [float(item) for item in value]
        return vector if vector and all(map(math.isfinite, vector)) and any(vector) else None
    except (TypeError, ValueError):
        return None


def _index_source_path(image_path: str, db_path) -> Path:
    path = Path(image_path)
    root = _read_db(db_path, table="image_index_settings", columns="root")
    if not path.is_absolute() and root:
        return Path(root[0][0]) / path
    return path
