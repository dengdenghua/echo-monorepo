"""Classification, OCR, deduplication, quality, sensitive scan, and metadata filters."""

from __future__ import annotations

import contextlib
import math
import sqlite3
from pathlib import Path
from typing import Any


def classify_image(
    image_path: str = "",
    labels: list[str] | None = None,
    *,
    db_path: str | Path | None = None,
    top_k: int = 5,
) -> list[dict[str, Any]] | None:
    """Rank labels by text similarity and trained categories by their prototypes.

    A trained prototype takes precedence over a label of the same name. Cached
    prototypes can still be used if the optional text encoder is unavailable.
    """
    from . import image_semantic_index as index

    if not image_path or index._disabled():
        return None
    img_model = index._image_model()
    text_model = index._text_model()
    if img_model is None:
        return None
    pil = index._load_image(index._index_source_path(image_path, db_path))
    if pil is None:
        return None
    try:
        img_vec = index._valid_vector(index._embed(img_model, [pil])[0])
    except Exception:  # noqa: BLE001
        return None
    if img_vec is None:
        return None
    label_list = (
        list(labels)
        if labels
        else [
            "风景",
            "人物",
            "食物",
            "动物",
            "文档",
            "截图",
            "建筑",
            "夜景",
            "旅行",
            "其他",
        ]
    )
    prototypes: dict[str, list[float]] = {}
    for name, blob in index.read_category_prototypes(
        Path(db_path) if db_path is not None else index._DEFAULT_DB,
        index._model_index_identity(img_model, kind="vision"),
    ):
        with contextlib.suppress(TypeError, ValueError):
            vector = index._valid_vector(index._blob_to_vec(blob))
            if vector and len(vector) == len(img_vec):
                prototypes[str(name)] = vector
    scores = {name: index._cosine(img_vec, vector) for name, vector in prototypes.items()}
    text_labels = list(dict.fromkeys(label for label in label_list if label not in prototypes))
    if text_model is not None and text_labels:
        try:
            text_vecs = index._embed(text_model, text_labels)
            for label, value in zip(text_labels, text_vecs, strict=False):
                vector = index._valid_vector(value)
                if vector and len(vector) == len(img_vec):
                    scores[label] = index._cosine(img_vec, vector)
        except Exception:  # noqa: BLE001 - valid trained prototypes remain usable
            pass
    if not scores:
        return None
    scored = sorted(
        ((score, label) for label, score in scores.items()), key=lambda t: (-t[0], t[1])
    )
    return [{"label": label, "score": round(s, 4)} for s, label in scored[: max(1, int(top_k))]]


def ocr_image(
    image_path: str = "",
    *,
    db_path: str | Path | None = None,
) -> dict[str, Any] | None:
    """OCR an image via ``rapidocr_onnxruntime`` and persist the text.

    Returns ``{"text", "boxes", "confidence"}`` where ``text`` joins all
    recognized lines with ``\\n``. When OCR succeeds, the text is written to the
    ``image_ocr`` table (keyed by ``image_path``). Returns ``None`` when the
    OCR package is missing or recognition fails (self-gated — never raises)."""
    from . import image_semantic_index as index

    if not image_path or index._disabled():
        return None
    try:
        from rapidocr_onnxruntime import RapidOCR
    except ImportError:
        return None
    try:
        engine = RapidOCR()
        source_path = index._index_source_path(image_path, db_path)
        out = engine(str(source_path))
    except Exception:  # noqa: BLE001
        return None
    # RapidOCR returns ``(result, elapse)``; result is the list of
    # ``[box, text, score]`` detections (or None when no text found).
    if not out:
        return None
    result = out[0] if isinstance(out, (tuple, list)) and out and isinstance(out[0], list) else out
    if not result:
        return None
    pieces: list[str] = []
    boxes: list[Any] = []
    confs: list[float] = []
    for item in result:
        if not item or len(item) < 3:
            continue
        boxes.append(item[0])
        text = str(item[1])
        if text:
            pieces.append(text)
        with contextlib.suppress(TypeError, ValueError):
            confs.append(float(item[2]))
    text = "\n".join(pieces)
    confidence = sum(confs) / len(confs) if confs else 0.0
    if text:
        path = Path(db_path) if db_path is not None else index._DEFAULT_DB
        cache_key = image_path
        root = index._read_db(db_path, table="image_index_settings", columns="root")
        if root:
            with contextlib.suppress(ValueError):
                cache_key = source_path.resolve().relative_to(Path(root[0][0])).as_posix()
        try:
            conn = index._open(path)
            try:
                conn.execute(
                    "INSERT OR REPLACE INTO image_ocr VALUES (?, ?)",
                    (cache_key, text),
                )
                conn.commit()
            finally:
                conn.close()
        except sqlite3.Error:  # noqa: BLE001 — OCR result remains valid if cache persistence fails
            pass
    return {"text": text, "boxes": boxes, "confidence": round(confidence, 4)}


def find_duplicates(
    *,
    db_path: str | Path | None = None,
    hash_threshold: int = 4,
) -> list[dict[str, Any]] | None:
    """Group near-duplicate images by dHash Hamming distance.

    Two images are duplicates when their dHash bit distance is
    ``<= hash_threshold``. Returns ``[{"group", "images", "representative"}]``
    only for groups of at least 2 images. Listing only — never deletes.
    ``None`` when the hashes table is missing or unavailable."""
    from . import image_semantic_index as index

    rows = index._read_db(db_path, table="image_hashes", columns="path, dhash")
    if rows is None:
        return None
    entries = [(str(p), str(h)) for p, h in rows if h]
    if not entries:
        return []
    groups: list[list[str]] = []
    for path, h in entries:
        placed = False
        for g in groups:
            if index._ham_dist(
                h, entries[next(i for i, (p, _) in enumerate(entries) if p == g[0])][1]
            ) <= int(hash_threshold):
                g.append(path)
                placed = True
                break
        if not placed:
            groups.append([path])
    out: list[dict[str, Any]] = []
    for idx, g in enumerate(groups):
        if len(g) >= 2:
            out.append({"group": idx, "images": g, "representative": g[0]})
    return out


def find_blurry(
    *,
    db_path: str | Path | None = None,
    threshold: float = 50.0,
) -> list[dict[str, Any]] | None:
    """List images whose Laplacian sharpness is below ``threshold``.

    Returns ``[{"path", "sharpness"}]`` sorted ascending by sharpness (blurriest
    first). Listing only — never deletes. ``None`` when the quality table is
    missing or unavailable."""
    from . import image_semantic_index as index

    rows = index._read_db(db_path, table="image_quality", columns="path, sharpness")
    if rows is None:
        return None
    out = [
        {"path": str(p), "sharpness": round(float(s), 4)}
        for p, s in rows
        if s is not None and float(s) < float(threshold)
    ]
    out.sort(key=lambda d: d["sharpness"])
    return out


def sensitive_scan(
    *,
    db_path: str | Path | None = None,
    top_k: int = 5,
) -> list[dict[str, Any]] | None:
    """Zero-shot score all indexed images against NSFW semantic labels.

    Uses the CLIP text tower to flag potentially sensitive content. Returns
    ``[{"path", "score", "label"}]`` with the highest-scoring NSFW label per
    image, sorted by score. Flagging only — never deletes or modifies anything.
    ``None`` when the text tower is unavailable or no index exists."""
    from . import image_semantic_index as index

    if index._disabled():
        return None
    text_model = index._text_model()
    if text_model is None:
        return None
    rows = index._read_db(db_path, table="image_clip", columns="path, clip_embedding")
    if not rows:
        return None
    try:
        vecs = [(str(p), index._blob_to_vec(blob)) for p, blob in rows]
    except (TypeError, ValueError):
        return None
    if not vecs:
        return None
    labels = ["nsfw", "explicit", "violence", "gore", "drugs", "blood", "nudity"]
    try:
        label_vecs = index._embed(text_model, labels)
    except Exception:  # noqa: BLE001
        return None
    out: list[dict[str, Any]] = []
    for path, vec in vecs:
        best_score = 0.0
        best_label = ""
        for label, lv in zip(labels, label_vecs, strict=False):
            s = index._cosine(vec, lv)
            if s > best_score:
                best_score = s
                best_label = label
        if best_score > 0:
            out.append({"path": path, "score": round(best_score, 4), "label": best_label})
    out.sort(key=lambda d: -d["score"])
    return out[: max(1, int(top_k))] or None


def _person_paths(person: str, db_path, threshold: float = 0.45) -> set[str]:
    from . import image_semantic_index as index

    selector = str(person).strip()
    snapshot = index.read_face_snapshot(Path(db_path) if db_path is not None else index._DEFAULT_DB)
    if snapshot is None:
        return set()
    face_rows, people = snapshot
    if selector.casefold() in {"*", "any"}:
        return {str(row[0]) for row in face_rows}
    if selector.isdecimal():
        groups = index._cluster_face_rows(face_rows, threshold)
        idx = int(selector)
        return set(groups[idx]["images"]) if idx < len(groups) else set()
    for name, blob, threshold in people:
        if str(name).casefold() != selector.casefold():
            continue
        with contextlib.suppress(TypeError, ValueError):
            prototype = index._valid_vector(index._blob_to_vec(blob))
            if prototype:
                paths = set()
                for path, _face_index, face_blob in face_rows:
                    with contextlib.suppress(TypeError, ValueError):
                        vec = index._valid_vector(index._blob_to_vec(face_blob))
                        if (
                            vec
                            and len(vec) == len(prototype)
                            and index._cosine(vec, prototype) >= threshold
                        ):
                            paths.add(str(path))
                return paths
    return set()


def filter_meta(
    *,
    db_path: str | Path | None = None,
    year: int | None = None,
    month: int | None = None,
    file_type: str | None = None,
    location: str | None = None,
    min_width: int | None = None,
    min_height: int | None = None,
    person: str | None = None,
    person_threshold: float = 0.45,
    scene: str | None = None,
) -> list[dict[str, Any]] | None:
    """Filter the image library by metadata (all conditions must match).

    Supports ``year``/``month`` (from ``exif_time``), ``file_type``,
    ``location`` substring, ``min_width``/``min_height``, ``person`` (a saved
    name, current numeric group ID, or ``*`` for any face). ``person_threshold``
    must match the clustering threshold used to obtain numeric IDs; saved
    names use their persisted threshold. ``scene`` matches the top label.
    Returns ``[{"path", "width", "height", "mtime", "exif_time",
    "file_type", "location"}]``. ``None`` when there is no meta or no DB."""
    from . import image_semantic_index as index

    rows = index._read_db(
        db_path,
        table="image_meta",
        columns="path, width, height, mtime, exif_time, file_type, location",
    )
    if rows is None:
        return None
    face_paths: set[str] | None = None
    if person is not None:
        face_paths = index._person_paths(person, db_path, person_threshold)

    scene_cache: dict[str, bool] = {}
    month = None if month is None else int(month)
    year = None if year is None else int(year)
    out: list[dict[str, Any]] = []
    for row in rows:
        path, width, height, mtime, exif_time, ftype, loc = row
        path = str(path)
        width = int(width) if width is not None else None
        height = int(height) if height is not None else None
        exif_time = str(exif_time) if exif_time is not None else ""
        ftype = str(ftype) if ftype else ""
        loc = str(loc) if loc else ""
        if year is not None and not exif_time.startswith(str(year)):
            continue
        if month is not None:
            part = exif_time[5:7] if len(exif_time) >= 7 else ""
            if part.isdigit() and int(part) != month:
                continue
            if not part.isdigit():
                continue
        if file_type is not None and ftype.lower().lstrip(".") != str(file_type).lower().lstrip(
            "."
        ):
            continue
        if location is not None and location.lower() not in loc.lower():
            continue
        if min_width is not None and (width is None or width < int(min_width)):
            continue
        if min_height is not None and (height is None or height < int(min_height)):
            continue
        if person is not None and (face_paths is None or path not in face_paths):
            continue
        if scene is not None:
            if path not in scene_cache:
                scene_cache[path] = index._scene_matches(path, scene, db_path)
            if not scene_cache[path]:
                continue
        out.append(
            {
                "path": path,
                "width": width,
                "height": height,
                "mtime": mtime,
                "exif_time": exif_time,
                "file_type": ftype,
                "location": loc,
            }
        )
    return out


def _scene_matches(path: str, scene: str, db_path) -> bool:
    """Helper: does the CLIP top label for ``path`` contain ``scene``?"""
    from . import image_semantic_index as index

    try:
        top = index.classify_image(path, top_k=1, db_path=db_path)
        if not top:
            return False
        label = str(top[0]["label"]).lower()
        return scene.lower() in label
    except Exception:  # noqa: BLE001
        return False


def train_category(
    name: str = "",
    image_paths: list[str] | None = None,
    *,
    db_path: str | Path | None = None,
) -> dict[str, Any] | None:
    """Few-shot train a custom category from example images.

    Averages the CLIP image vectors of ``image_paths`` into a prototype vector
    (center of the class) and stores it in ``image_categories``. Returns
    ``{"name", "examples", "vector_dim"}``. ``None`` when the image tower is
    unavailable or no valid examples embed (self-gated — never raises)."""
    from . import image_semantic_index as index

    name = name.strip()
    if not name or not image_paths or index._disabled():
        return None
    img_model = index._image_model()
    if img_model is None:
        return None
    acc: list[list[float]] = []
    for p in image_paths:
        pil = index._load_image(index._index_source_path(p, db_path))
        if pil is None:
            continue
        try:
            vector = index._valid_vector(index._embed(img_model, [pil])[0])
            if vector is None or (acc and len(vector) != len(acc[0])):
                return None
            acc.append(vector)
        except Exception:  # noqa: BLE001
            continue
    if not acc:
        return None
    dim = len(acc[0])
    proto = [sum(v[i] for v in acc) / len(acc) for i in range(dim)]
    if index._valid_vector(proto) is None:
        return None
    path = Path(db_path) if db_path is not None else index._DEFAULT_DB
    try:
        conn = index._open(path)
        try:
            conn.execute(
                "INSERT OR REPLACE INTO image_categories VALUES (?, ?)",
                (name, index._vec_to_blob(proto)),
            )
            index.bind_prototype(
                conn,
                kind="category",
                name=name,
                identity=index._model_index_identity(img_model, kind="vision"),
            )
            conn.commit()
        finally:
            conn.close()
    except sqlite3.Error:
        return None
    return {"name": name, "examples": len(acc), "vector_dim": dim}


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
    from . import image_semantic_index as index

    query = _READ_DB_QUERIES.get((table, columns))
    if query is None:
        raise ValueError(f"unsupported image index query: {table}.{columns}")
    path = Path(db_path) if db_path is not None else index._DEFAULT_DB
    if not path.exists():
        return None
    try:
        conn = index.connect_wal(str(path))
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
