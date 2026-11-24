"""Media filename parser, NFO XML reader, sidecar scanner, and WebVTT subtitle converter."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from pathlib import Path, PurePosixPath
import re
from typing import Any
import xml.etree.ElementTree as ET

VIDEO_EXTENSIONS: frozenset[str] = frozenset(
    {".mp4", ".mkv", ".mov", ".webm", ".m4v", ".avi", ".ts", ".m2ts", ".flv", ".wmv"}
)
SUBTITLE_EXTENSIONS: frozenset[str] = frozenset({".srt", ".ass", ".ssa", ".vtt"})
IMAGE_EXTENSIONS: frozenset[str] = frozenset({".jpg", ".jpeg", ".png", ".webp"})

_SEASON_EP_RE = re.compile(
    r"(?:^|[\s._\-\[\(])(?:S(?P<season>\d{1,2})[\s._\-]*E(?P<ep>\d{1,3})(?:[-–]E?\d{1,3})?"
    r"|(?P<alt_season>\d{1,2})x(?P<alt_ep>\d{1,3}))(?=$|[\s._\-\]\)])",
    re.IGNORECASE,
)
_CN_EP_RE = re.compile(
    r"(?:第\s*(?P<cn_ep>\d{1,4})\s*[集话期]"
    r"|(?:^|[\s._\-\[\(])(?:EP)(?P<ep_only>\d{1,3})(?=$|[\s._\-\]\)]))",
    re.IGNORECASE,
)
_CN_SEASON_RE = re.compile(
    r"(?:^|[\s._\-\[\(/\\])(?:Season[\s._\-]*(?P<en>\d{1,2})|S(?P<short>\d{1,2})|第\s*(?P<cn>\d{1,2})\s*季)(?=$|[\s._\-\]\)/\\])",
    re.IGNORECASE,
)
_YEAR_RE = re.compile(r"(?:^|[\s._\-\[\(])(?P<year>(?:19|20)\d{2})(?=$|[\s._\-\]\)])")

_BADGE_PATTERNS: list[tuple[str, re.Pattern[str], str]] = [
    ("resolution", re.compile(r"(?:^|[\s._\-\[\(])(?:4320p|8k)(?=$|[\s._\-\]\)])", re.I), "8K"),
    ("resolution", re.compile(r"(?:^|[\s._\-\[\(])(?:2160p|4k|uhd)(?=$|[\s._\-\]\)])", re.I), "4K"),
    ("resolution", re.compile(r"(?:^|[\s._\-\[\(])(?:1080p|fhd)(?=$|[\s._\-\]\)])", re.I), "1080P"),
    ("resolution", re.compile(r"(?:^|[\s._\-\[\(])720p(?=$|[\s._\-\]\)])", re.I), "720P"),
    (
        "hdr",
        re.compile(r"(?:^|[\s._\-\[\(])(?:dolby[\s._\-]*vision|dovi|dv)(?=$|[\s._\-\]\)])", re.I),
        "Dolby Vision",
    ),
    ("hdr", re.compile(r"(?:^|[\s._\-\[\(])hdr10\+(?=$|[\s._\-\]\)])", re.I), "HDR10+"),
    ("hdr", re.compile(r"(?:^|[\s._\-\[\(])(?:hdr10|hdr|hlg)(?=$|[\s._\-\]\)])", re.I), "HDR"),
    (
        "codec",
        re.compile(r"(?:^|[\s._\-\[\(])(?:hevc|h\.?265|x265)(?=$|[\s._\-\]\)])", re.I),
        "HEVC",
    ),
    ("codec", re.compile(r"(?:^|[\s._\-\[\(])av1(?=$|[\s._\-\]\)])", re.I), "AV1"),
    (
        "codec",
        re.compile(r"(?:^|[\s._\-\[\(])(?:avc|h\.?264|x264)(?=$|[\s._\-\]\)])", re.I),
        "H.264",
    ),
    ("audio", re.compile(r"(?:^|[\s._\-\[\(])atmos(?=$|[\s._\-\]\)])", re.I), "Atmos"),
    ("audio", re.compile(r"(?:^|[\s._\-\[\(])truehd(?=$|[\s._\-\]\)])", re.I), "TrueHD"),
    ("audio", re.compile(r"(?:^|[\s._\-\[\(])dts[\s._\-]*hd(?=$|[\s._\-\]\)])", re.I), "DTS-HD"),
    ("audio", re.compile(r"(?:^|[\s._\-\[\(])dts(?=$|[\s._\-\]\)])", re.I), "DTS"),
    ("audio", re.compile(r"(?:^|[\s._\-\[\(])aac(?=$|[\s._\-\]\)])", re.I), "AAC"),
    ("audio", re.compile(r"(?:^|[\s._\-\[\(])flac(?=$|[\s._\-\]\)])", re.I), "FLAC"),
    ("source", re.compile(r"(?:^|[\s._\-\[\(])remux(?=$|[\s._\-\]\)])", re.I), "REMUX"),
    (
        "source",
        re.compile(r"(?:^|[\s._\-\[\(])(?:blu[\s._\-]*ray|bdrip)(?=$|[\s._\-\]\)])", re.I),
        "BluRay",
    ),
    (
        "source",
        re.compile(r"(?:^|[\s._\-\[\(])(?:web[\s._\-]*dl|webrip)(?=$|[\s._\-\]\)])", re.I),
        "WEB-DL",
    ),
]

_TAG_CUT_PATTERNS: tuple[re.Pattern[str], ...] = (
    _SEASON_EP_RE,
    _CN_EP_RE,
    _YEAR_RE,
    *(pattern for _, pattern, _ in _BADGE_PATTERNS),
)

_LANG_LABELS: dict[str, tuple[str, str]] = {
    "zh": ("zh", "中文"),
    "chi": ("zh", "中文"),
    "zho": ("zh", "中文"),
    "chs": ("zh-Hans", "简体中文"),
    "sc": ("zh-Hans", "简体中文"),
    "zh-cn": ("zh-Hans", "简体中文"),
    "zh-hans": ("zh-Hans", "简体中文"),
    "cht": ("zh-Hant", "繁体中文"),
    "tc": ("zh-Hant", "繁体中文"),
    "zh-tw": ("zh-Hant", "繁体中文"),
    "zh-hk": ("zh-Hant", "繁体中文"),
    "zh-hant": ("zh-Hant", "繁体中文"),
    "en": ("en", "English"),
    "eng": ("en", "English"),
    "en-us": ("en", "English"),
    "ja": ("ja", "日本語"),
    "jpn": ("ja", "日本語"),
    "ko": ("ko", "한국어"),
    "kor": ("ko", "한국어"),
    "default": ("zh", "默认字幕"),
    "forced": ("zh", "强制字幕"),
}

_CN_DIGIT_MAP = {
    "一": 1,
    "二": 2,
    "三": 3,
    "四": 4,
    "五": 5,
    "六": 6,
    "七": 7,
    "八": 8,
    "九": 9,
    "十": 10,
}


@dataclass(slots=True)
class ParsedMediaInfo:
    """Structured metadata extracted from a media path and filename."""

    original_name: str
    title: str
    media_type: str = "movie"
    structured: bool = False
    year: int | None = None
    season: int | None = None
    episode: int | None = None
    series_title: str | None = None
    badges: list[str] = field(default_factory=list)
    resolution: str | None = None
    hdr: str | None = None
    codec: str | None = None
    audio: str | None = None

    def to_dict(self) -> dict[str, Any]:
        """Serialize to plain JSON-compatible dictionary."""
        return asdict(self)


def _clean_separators(raw: str) -> str:
    text = re.sub(r"[\[\(]\s*[\]\)]", " ", raw)
    text = text.replace(".", " ").replace("_", " ")
    text = re.sub(r"\s*-\s*$", "", text)
    text = re.sub(r"\s{2,}", " ", text)
    return text.strip(" -._[]()")


def _extract_season_from_folder(folder_name: str) -> int | None:
    match = _CN_SEASON_RE.search(folder_name)
    if match:
        digits = match.group("en") or match.group("short") or match.group("cn")
        if digits and digits.isdigit():
            return int(digits)
    cn_match = re.search(r"第([一二三四五六七八九十])季", folder_name)
    if cn_match:
        return _CN_DIGIT_MAP.get(cn_match.group(1))
    return None


def parse_media_filename(name_or_path: str) -> ParsedMediaInfo:
    """Parse movie or series metadata from a filename or relative path.

    Plain filenames without structured release/episode/year tags keep ``structured=False``
    and preserve the exact filename so simple personal clips remain intact.
    """
    normalized = name_or_path.replace("\\", "/").strip("/")
    posix = PurePosixPath(normalized or name_or_path)
    original_name = posix.name or name_or_path
    stem = posix.stem or original_name
    parts = [p for p in posix.parts[:-1] if p and p != "."]

    badges: list[str] = []
    category_values: dict[str, str] = {}
    for category, pattern, label in _BADGE_PATTERNS:
        if pattern.search(stem):
            if label not in badges:
                badges.append(label)
            category_values.setdefault(category, label)

    year: int | None = None
    year_match = _YEAR_RE.search(stem)
    if year_match:
        year = int(year_match.group("year"))

    season: int | None = None
    episode: int | None = None
    ep_match = _SEASON_EP_RE.search(stem)
    if ep_match:
        s_str = ep_match.group("season") or ep_match.group("alt_season")
        e_str = ep_match.group("ep") or ep_match.group("alt_ep")
        season = int(s_str)
        episode = int(e_str)
    else:
        cn_ep = _CN_EP_RE.search(stem)
        if cn_ep:
            e_str = cn_ep.group("cn_ep") or cn_ep.group("ep_only")
            episode = int(e_str)

    folder_season: int | None = None
    series_folder: str | None = None
    if parts:
        last_folder = parts[-1]
        folder_season = _extract_season_from_folder(last_folder)
        if folder_season is not None and len(parts) >= 2:
            series_folder = parts[-2]
        elif episode is not None:
            series_folder = last_folder

    if episode is not None and season is None:
        season = folder_season if folder_season is not None else 1

    cut_positions: list[int] = []
    for pat in _TAG_CUT_PATTERNS:
        m = pat.search(stem)
        if m:
            pos = m.start()
            # Keep prefix starting right after leading separator matched by lookaround-free group.
            matched_text = m.group(0)
            if matched_text and matched_text[0] in " ._-[(":
                pos += 1
            if pos > 0:
                cut_positions.append(pos)

    structured = bool(badges or year is not None or episode is not None)
    if not structured:
        return ParsedMediaInfo(
            original_name=original_name,
            title=original_name,
            media_type="movie",
            structured=False,
        )

    title_raw = stem[: min(cut_positions)] if cut_positions else stem
    cleaned_title = _clean_separators(title_raw) or _clean_separators(stem) or stem

    media_type = "episode" if episode is not None else "movie"
    series_title: str | None = None
    if media_type == "episode":
        candidate_series = cleaned_title
        if not candidate_series or candidate_series.lower().startswith(("ep", "e0", "第")):
            candidate_series = series_folder or cleaned_title
        elif series_folder and len(_clean_separators(series_folder)) >= 2:
            cleaned_folder = _clean_separators(_YEAR_RE.sub("", series_folder))
            if cleaned_folder and cleaned_folder.lower() in cleaned_title.lower():
                candidate_series = cleaned_folder
            elif cleaned_title.isdigit():
                candidate_series = cleaned_folder or series_folder
        series_title = _clean_separators(_YEAR_RE.sub("", candidate_series)) or cleaned_title
        title = series_title
    else:
        title = cleaned_title

    return ParsedMediaInfo(
        original_name=original_name,
        title=title,
        media_type=media_type,
        structured=True,
        year=year,
        season=season,
        episode=episode,
        series_title=series_title,
        badges=badges,
        resolution=category_values.get("resolution"),
        hdr=category_values.get("hdr"),
        codec=category_values.get("codec"),
        audio=category_values.get("audio"),
    )


def _strip_xml_doctype(xml_text: str) -> str:
    return re.sub(r"<!DOCTYPE[^>\[]*(?:\[[^\]]*\])?\s*>", "", xml_text, flags=re.IGNORECASE | re.DOTALL)


def _first_text(root: ET.Element, *tags: str) -> str | None:
    for tag in tags:
        node = root.find(tag)
        if node is not None and node.text:
            val = node.text.strip()
            if val:
                return val
    return None


def parse_nfo_xml(xml_text: str) -> dict[str, Any]:
    """Parse Kodi/Emby/Jellyfin ``.nfo`` metadata XML safely."""
    sanitized = _strip_xml_doctype(xml_text.lstrip("\ufeff \r\n\t"))
    if not sanitized:
        return {}
    try:
        root = ET.fromstring(sanitized)
    except ET.ParseError:
        return {}

    year_raw = _first_text(root, "year")
    premiered = _first_text(root, "premiered", "aired", "releasedate")
    year: int | None = None
    if year_raw and year_raw.isdigit():
        year = int(year_raw)
    elif premiered and len(premiered) >= 4 and premiered[:4].isdigit():
        year = int(premiered[:4])

    rating: float | None = None
    rating_node = root.find("./ratings/rating/value")
    if rating_node is not None and rating_node.text:
        try:
            rating = round(float(rating_node.text.strip()), 1)
        except ValueError:
            rating = None
    if rating is None:
        rating_raw = _first_text(root, "rating")
        if rating_raw:
            try:
                rating = round(float(rating_raw), 1)
            except ValueError:
                rating = None

    runtime_min: int | None = None
    runtime_raw = _first_text(root, "runtime")
    if runtime_raw:
        digits = re.match(r"(\d+)", runtime_raw)
        if digits:
            runtime_min = int(digits.group(1))

    season_raw = _first_text(root, "season")
    episode_raw = _first_text(root, "episode")

    tmdb_id = _first_text(root, "tmdbid")
    imdb_id = _first_text(root, "imdbid", "id")
    for uid in root.findall("uniqueid"):
        uid_type = (uid.attrib.get("type") or "").strip().lower()
        uid_val = (uid.text or "").strip()
        if not uid_val:
            continue
        if uid_type == "tmdb" and not tmdb_id:
            tmdb_id = uid_val
        elif uid_type == "imdb" and not imdb_id:
            imdb_id = uid_val

    genres = [g.text.strip() for g in root.findall("genre") if g.text and g.text.strip()]
    directors = [d.text.strip() for d in root.findall("director") if d.text and d.text.strip()]
    actors: list[dict[str, str]] = []
    for actor_node in root.findall("actor"):
        name = _first_text(actor_node, "name")
        role = _first_text(actor_node, "role") or ""
        if name:
            actors.append({"name": name, "role": role})
        if len(actors) >= 12:
            break

    return {
        "kind": root.tag.lower(),
        "title": _first_text(root, "title"),
        "original_title": _first_text(root, "originaltitle"),
        "show_title": _first_text(root, "showtitle"),
        "overview": _first_text(root, "plot", "outline"),
        "tagline": _first_text(root, "tagline"),
        "year": year,
        "premiered": premiered,
        "rating": rating,
        "mpaa": _first_text(root, "mpaa"),
        "runtime_minutes": runtime_min,
        "genres": genres,
        "directors": directors,
        "cast": actors,
        "tmdb_id": tmdb_id,
        "imdb_id": imdb_id,
        "season": int(season_raw) if season_raw and season_raw.isdigit() else None,
        "episode": int(episode_raw) if episode_raw and episode_raw.isdigit() else None,
    }


def _subtitle_lang_from_filename(sub_name: str, video_stem: str) -> tuple[str, str]:
    sub_stem = Path(sub_name).stem
    suffix_part = ""
    if sub_stem.lower().startswith(video_stem.lower() + "."):
        suffix_part = sub_stem[len(video_stem) + 1 :]
    elif "." in sub_stem:
        suffix_part = sub_stem.split(".")[-1]
    token = suffix_part.split(".")[0].strip().lower()
    if token in _LANG_LABELS:
        return _LANG_LABELS[token]
    if token:
        return (token[:12], token)
    return ("zh", "外挂字幕")


subtitle_lang_from_filename = _subtitle_lang_from_filename


def discover_local_sidecars(
    file_path: Path,
    folder_files: list[Path] | None = None,
    parent_files: list[Path] | None = None,
) -> dict[str, Any]:
    """Find local poster, fanart/backdrop, NFO, and subtitle sidecar paths for a video file."""
    stem_lower = file_path.stem.lower()
    siblings = folder_files
    if siblings is None:
        try:
            siblings = [p for p in file_path.parent.iterdir() if p.is_file()]
        except OSError:
            siblings = []

    parent_siblings = parent_files
    if parent_siblings is None and file_path.parent.parent != file_path.parent:
        if _extract_season_from_folder(file_path.parent.name) is not None:
            try:
                parent_siblings = [p for p in file_path.parent.parent.iterdir() if p.is_file()]
            except OSError:
                parent_siblings = []
    parent_siblings = parent_siblings or []

    sibling_map = {p.name.lower(): p for p in siblings}
    parent_map = {p.name.lower(): p for p in parent_siblings}

    poster: Path | None = None
    backdrop: Path | None = None
    for ext in (".jpg", ".jpeg", ".png", ".webp"):
        for candidate in (f"{stem_lower}-poster{ext}", f"{stem_lower}{ext}"):
            if candidate in sibling_map and poster is None:
                poster = sibling_map[candidate]
        for candidate in (f"poster{ext}", f"folder{ext}", f"cover{ext}"):
            if candidate in sibling_map and poster is None:
                poster = sibling_map[candidate]
            if candidate in parent_map and poster is None:
                poster = parent_map[candidate]
        for candidate in (f"{stem_lower}-fanart{ext}", f"{stem_lower}-backdrop{ext}"):
            if candidate in sibling_map and backdrop is None:
                backdrop = sibling_map[candidate]
        for candidate in (f"fanart{ext}", f"backdrop{ext}"):
            if candidate in sibling_map and backdrop is None:
                backdrop = sibling_map[candidate]
            if candidate in parent_map and backdrop is None:
                backdrop = parent_map[candidate]

    episode_nfo: Path | None = sibling_map.get(f"{stem_lower}.nfo")
    movie_nfo: Path | None = episode_nfo or sibling_map.get("movie.nfo")
    show_nfo: Path | None = sibling_map.get("tvshow.nfo") or parent_map.get("tvshow.nfo")

    subtitles: list[dict[str, str]] = []
    for candidate in sorted(siblings, key=lambda p: p.name.lower()):
        ext = candidate.suffix.lower()
        if ext not in SUBTITLE_EXTENSIONS:
            continue
        c_stem = candidate.stem.lower()
        if c_stem == stem_lower or c_stem.startswith(stem_lower + "."):
            lang, label = _subtitle_lang_from_filename(candidate.name, file_path.stem)
            subtitles.append(
                {
                    "path": str(candidate),
                    "name": candidate.name,
                    "lang": lang,
                    "label": label,
                    "format": ext.lstrip("."),
                }
            )

    return {
        "poster": poster,
        "backdrop": backdrop,
        "nfo": movie_nfo,
        "episode_nfo": episode_nfo,
        "show_nfo": show_nfo,
        "subtitles": subtitles,
    }


def _decode_subtitle_bytes(raw_bytes: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "utf-16", "gb18030", "big5", "cp1252"):
        try:
            return raw_bytes.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _ass_time_to_vtt(ts: str) -> str:
    match = re.match(r"^\s*(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,3})\s*$", ts)
    if not match:
        return "00:00:00.000"
    hours = int(match.group(1))
    minutes = int(match.group(2))
    seconds = int(match.group(3))
    frac = match.group(4)
    millis = int(frac.ljust(3, "0")[:3])
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}.{millis:03d}"


def _convert_ass_to_vtt(text: str) -> str:
    lines = ["WEBVTT", ""]
    in_events = False
    format_cols: list[str] = []
    start_idx = 1
    end_idx = 2
    text_idx = 9

    for raw_line in text.splitlines():
        stripped = raw_line.strip()
        if stripped.startswith("["):
            in_events = stripped.lower() == "[events]"
            continue
        if not in_events or not stripped:
            continue
        lower = stripped.lower()
        if lower.startswith("format:"):
            cols = [c.strip().lower() for c in stripped.split(":", 1)[1].split(",")]
            format_cols = cols
            if "start" in cols:
                start_idx = cols.index("start")
            if "end" in cols:
                end_idx = cols.index("end")
            if "text" in cols:
                text_idx = cols.index("text")
            continue
        if lower.startswith("dialogue:"):
            payload = stripped.split(":", 1)[1].lstrip()
            max_split = max(text_idx, len(format_cols) - 1 if format_cols else 9)
            parts = payload.split(",", max_split)
            if len(parts) <= max(start_idx, end_idx, text_idx):
                continue
            start_vtt = _ass_time_to_vtt(parts[start_idx])
            end_vtt = _ass_time_to_vtt(parts[end_idx])
            body = parts[text_idx]
            body = re.sub(r"\{[^}]*\}", "", body)
            body = body.replace("\\N", "\n").replace("\\n", "\n").replace("\\h", " ").strip()
            if body:
                lines.append(f"{start_vtt} --> {end_vtt}")
                lines.append(body)
                lines.append("")

    return "\n".join(lines).rstrip() + "\n"


_MAX_SUBTITLE_BYTES = 4 * 1024 * 1024


def convert_subtitle_to_webvtt(raw_bytes: bytes, ext: str) -> str:
    """Convert ``.srt``, ``.ass``, ``.ssa``, or ``.vtt`` subtitle bytes to UTF-8 WebVTT."""
    if len(raw_bytes) > _MAX_SUBTITLE_BYTES:
        raise ValueError("字幕文件过大，超出 4MB 上限")
    text = _decode_subtitle_bytes(raw_bytes).replace("\r\n", "\n").replace("\r", "\n")
    norm_ext = ext.lower().lstrip(".")
    if norm_ext == "vtt":
        stripped = text.lstrip("\ufeff \n")
        if not stripped.startswith("WEBVTT"):
            return f"WEBVTT\n\n{stripped}\n"
        return stripped + ("\n" if not stripped.endswith("\n") else "")
    if norm_ext in {"ass", "ssa"}:
        return _convert_ass_to_vtt(text)

    # SRT -> WebVTT: normalize timestamps (including 1/2-digit ms) and strip ASS override tags.
    ts_re = re.compile(
        r"^\s*(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})(.*)$"
    )
    out_lines: list[str] = ["WEBVTT", ""]
    for line in text.split("\n"):
        ts_match = ts_re.match(line.strip())
        if ts_match:
            s_h = int(ts_match.group(1))
            s_m, s_s, s_ms = ts_match.group(2), ts_match.group(3), ts_match.group(4)
            e_h = int(ts_match.group(5))
            e_m, e_s, e_ms = ts_match.group(6), ts_match.group(7), ts_match.group(8)
            tail = ts_match.group(9) or ""
            out_lines.append(
                f"{s_h:02d}:{s_m}:{s_s}.{s_ms.ljust(3, '0')} --> {e_h:02d}:{e_m}:{e_s}.{e_ms.ljust(3, '0')}{tail}"
            )
        else:
            out_lines.append(re.sub(r"\{[^}]*\}", "", line))
    return "\n".join(out_lines).rstrip() + "\n"
