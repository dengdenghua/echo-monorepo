"""Zero-config built-in Cinema source plugins, preset templates, share codec, and key-free TVMaze scraper."""

from __future__ import annotations

import base64
from datetime import datetime, timezone
import html
import json
import re
from typing import Any
from urllib.parse import quote

import httpx

from .plugin_artwork import (
    _CHANNEL_ART_THEMES,
    _OPEN_ART_THEMES,
    _STREAMING_BADGE_MARKS,
    _artwork_emblem_svg,
    _render_artwork_svg,
    render_channel_artwork_svg,
    render_custom_plugin_artwork_svg,
    render_open_cinema_artwork_svg,
)
from .plugin_catalog import (
    CINEMA_SOURCE_PLUGINS,
    STREAMING_CHANNEL_PLUGINS,
    _PLUGIN_COMMUNITY_META,
)

SHARE_CODE_PREFIX = "echo-cinema://v1/"
_MAX_SHARE_PAYLOAD_BYTES = 16384
_CREDENTIAL_FIELDS = frozenset({"password", "api_key", "token", "secret", "tmdb_api_key"})

_SAMPLE_BASE = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample"

_OPEN_STREAM_TARGETS: dict[str, str] = {
    "sintel": "https://media.w3.org/2010/05/sintel/trailer.mp4",
    "tears-of-steel": "https://download.blender.org/demo/movies/ToS/tears_of_steel_720p.mov",
    "big-buck-bunny": "https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_320x180.mp4",
    "elephants-dream": "https://archive.org/download/ElephantsDream/ed_1024_512kb.mp4",
    "cosmos-laundromat": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
    "spring": "https://media.w3.org/2010/05/video/movie_300.mp4",
    "charge": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
    "for-bigger-escapes": "https://media.w3.org/2010/05/video/movie_300.mp4",
    "for-bigger-blazes": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
}


def _art_proxy_url(raw_url: str, slug: str, kind: str) -> str:
    return (
        f"/api/appliance/cinema/art-proxy?url={quote(raw_url, safe='')}"
        f"&fallback_slug={quote(slug, safe='')}&kind={quote(kind, safe='')}"
    )


_OPEN_CINEMA_CATALOG: tuple[dict[str, Any], ...] = (
    {
        "id": "plugin:open_cinema:sintel",
        "slug": "sintel",
        "imdb_id": "tt1727587",
        "title": "辛特尔 · 寻龙记",
        "original_title": "Sintel",
        "overview": "在风雪荒原寻找失散幼龙鳞片的孤独旅人辛特尔，穿过沙漠与古寺，揭开跨越时间的宿命秘密。Blender 基金会代表作之一。",
        "year": 2010,
        "rating": 8.4,
        "runtime_minutes": 15,
        "genres": ["奇幻", "动画", "冒险"],
        "directors": ["Colin Levy"],
        "cast": [{"name": "Halina Reijn", "role": "Sintel"}],
        "badges": ["4K", "HDR", "Atmos"],
        "poster_url": _art_proxy_url("https://images.metahub.space/poster/medium/tt1727587/img", "sintel", "poster"),
        "backdrop_url": _art_proxy_url("https://images.metahub.space/background/medium/tt1727587/img", "sintel", "backdrop"),
        "stream_url": "/api/appliance/cinema/open-stream/sintel",
    },
    {
        "id": "plugin:open_cinema:tears-of-steel",
        "slug": "tears-of-steel",
        "imdb_id": "tt2285752",
        "title": "钢铁之泪",
        "original_title": "Tears of Steel",
        "overview": "末世阿姆斯特丹的一群科学家与战士决定重建当年失控的关键记忆，试图阻止机械智能毁灭人类最后的防线。",
        "year": 2012,
        "rating": 8.1,
        "runtime_minutes": 12,
        "genres": ["科幻", "动作", "赛博朋克"],
        "directors": ["Ian Hubert"],
        "cast": [{"name": "Derek de Lint", "role": "Thom"}],
        "badges": ["4K", "HEVC", "Dolby Vision"],
        "poster_url": _art_proxy_url("https://images.metahub.space/poster/medium/tt2285752/img", "tears-of-steel", "poster"),
        "backdrop_url": _art_proxy_url("https://images.metahub.space/background/medium/tt2285752/img", "tears-of-steel", "backdrop"),
        "stream_url": "/api/appliance/cinema/open-stream/tears-of-steel",
    },
    {
        "id": "plugin:open_cinema:big-buck-bunny",
        "slug": "big-buck-bunny",
        "imdb_id": "tt1254207",
        "title": "大雄兔",
        "original_title": "Big Buck Bunny",
        "overview": "森林里性情温和的巨型白兔，在珍爱的蝴蝶朋友遭遇三只顽皮啮齿动物捉弄后，展开了一场机智又幽默的丛林反击战。",
        "year": 2008,
        "rating": 8.3,
        "runtime_minutes": 10,
        "genres": ["喜剧", "动画", "合家欢"],
        "directors": ["Sacha Goedegebure"],
        "cast": [],
        "badges": ["1080P", "HEVC"],
        "poster_url": _art_proxy_url("https://images.metahub.space/poster/medium/tt1254207/img", "big-buck-bunny", "poster"),
        "backdrop_url": _art_proxy_url("https://images.metahub.space/background/medium/tt1254207/img", "big-buck-bunny", "backdrop"),
        "stream_url": "/api/appliance/cinema/open-stream/big-buck-bunny",
    },
    {
        "id": "plugin:open_cinema:elephants-dream",
        "slug": "elephants-dream",
        "imdb_id": "tt0807840",
        "title": "大象之梦",
        "original_title": "Elephants Dream",
        "overview": "年迈的普鲁格与年轻的艾莫穿梭在不断自我生长、充满齿轮与电缆的奇异机械宇宙中，探讨自由意志与秩序的边界。",
        "year": 2006,
        "rating": 7.6,
        "runtime_minutes": 11,
        "genres": ["科幻", "实验动画"],
        "directors": ["Bassam Kurdali"],
        "cast": [{"name": "Cas Jansen", "role": "Emo"}],
        "badges": ["1080P", "HDR"],
        "poster_url": _art_proxy_url("https://images.metahub.space/poster/medium/tt0807840/img", "elephants-dream", "poster"),
        "backdrop_url": _art_proxy_url("https://images.metahub.space/background/medium/tt0807840/img", "elephants-dream", "backdrop"),
        "stream_url": "/api/appliance/cinema/open-stream/elephants-dream",
    },
    {
        "id": "plugin:open_cinema:spring",
        "slug": "spring",
        "title": "春之灵",
        "original_title": "Spring",
        "overview": "在高山云雾缭绕的古老森林深处，牧羊少女与灵犬唤醒沉睡的季节守护灵，带来万木复苏的春日生机。Blender 动画代表作。",
        "year": 2019,
        "rating": 8.0,
        "runtime_minutes": 8,
        "genres": ["奇幻", "动画", "治愈"],
        "directors": ["Andy Goralczyk"],
        "cast": [],
        "badges": ["4K", "Dolby Vision"],
        "poster_url": _art_proxy_url(
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/05/Spring2019PillarPosterBlender.jpg/500px-Spring2019PillarPosterBlender.jpg",
            "spring",
            "poster",
        ),
        "backdrop_url": _art_proxy_url(
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/05/Spring2019PillarPosterBlender.jpg/500px-Spring2019PillarPosterBlender.jpg",
            "spring",
            "backdrop",
        ),
        "stream_url": "/api/appliance/cinema/open-stream/spring",
    },
    {
        "id": "plugin:open_cinema:cosmos-laundromat",
        "slug": "cosmos-laundromat",
        "title": "宇宙洗衣店",
        "original_title": "Cosmos Laundromat",
        "overview": "在荒凉海岛上准备放弃一切的小羊弗兰克，意外遇见神秘推销员维克多，开启穿梭奇妙宇宙与人生重启的奇幻冒险。",
        "year": 2015,
        "rating": 7.5,
        "runtime_minutes": 12,
        "genres": ["科幻", "动画", "奇幻"],
        "directors": ["Mathieu Auvray"],
        "cast": [],
        "badges": ["4K", "HDR", "Atmos"],
        "poster_url": _art_proxy_url(
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c5/CosmosLaundromatPoster.jpg/500px-CosmosLaundromatPoster.jpg",
            "cosmos-laundromat",
            "poster",
        ),
        "backdrop_url": _art_proxy_url(
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c5/CosmosLaundromatPoster.jpg/500px-CosmosLaundromatPoster.jpg",
            "cosmos-laundromat",
            "backdrop",
        ),
        "stream_url": "/api/appliance/cinema/open-stream/cosmos-laundromat",
    },
)


def get_open_stream_url(slug: str) -> str | None:
    """Return upstream open media URL for a known showcase film slug."""
    return _OPEN_STREAM_TARGETS.get(slug)


def get_plugin_definition(plugin_id: str) -> dict[str, Any] | None:
    """Return plugin catalog entry by ID, if defined."""
    for entry in CINEMA_SOURCE_PLUGINS:
        if entry["id"] == plugin_id:
            return dict(entry)
    return None


def _clean_tags(raw: Any, fallback: list[str] | None = None) -> list[str]:
    if not isinstance(raw, list):
        return list(fallback or [])
    out: list[str] = []
    for item in raw:
        s = str(item or "").strip()
        if s and s not in out:
            out.append(s[:18])
        if len(out) >= 4:
            break
    return out


def build_plugin_share_manifest(plugin: dict[str, Any]) -> dict[str, Any]:
    """Build a credential-free portable manifest dictionary for sharing."""
    preset_urls_clean: list[dict[str, str]] = []
    for item in plugin.get("preset_urls") or []:
        if isinstance(item, dict) and item.get("url"):
            preset_urls_clean.append(
                {
                    "label": str(item.get("label") or item.get("url"))[:60],
                    "url": str(item["url"])[:500],
                }
            )
    return {
        "schema": "echo.cinema.plugin/v1",
        "name": str(plugin.get("name") or "自定义影视插件")[:80],
        "source_kind": str(plugin.get("source_kind") or "channel"),
        "category": str(plugin.get("category") or "streaming"),
        "region": "global" if plugin.get("region") == "global" else "cn",
        "summary": str(plugin.get("summary") or "")[:300],
        "author": str(plugin.get("author") or "ECHO 社区创作者")[:48],
        "version": str(plugin.get("version") or "1.0.0")[:24],
        "accent": str(plugin.get("accent") or "#38bdf8")[:16],
        "badge": str(plugin.get("badge") or "")[:24],
        "tags": _clean_tags(plugin.get("tags")),
        "home_url": str(plugin.get("home_url") or "")[:500],
        "search_url_template": str(plugin.get("search_url_template") or "")[:500],
        "preset_url": str(plugin.get("preset_url") or "")[:500],
        "preset_base_path": str(plugin.get("preset_base_path") or "/")[:200],
        "preset_urls": preset_urls_clean[:6],
    }


def encode_cinema_plugin_share_code(plugin: dict[str, Any]) -> str:
    """Encode a portable credential-free plugin share code (echo-cinema://v1/...)."""
    manifest = build_plugin_share_manifest(plugin)
    raw_bytes = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    encoded = base64.urlsafe_b64encode(raw_bytes).decode("ascii").rstrip("=")
    return f"{SHARE_CODE_PREFIX}{encoded}"


def decode_cinema_plugin_package(raw: str | dict[str, Any]) -> dict[str, Any]:
    """Decode an echo-cinema://v1/ share code or JSON/dict manifest and strip secrets."""
    parsed_obj: Any
    if isinstance(raw, dict):
        parsed_obj = raw
    else:
        text = str(raw or "").strip()
        if not text:
            raise ValueError("分享码或插件包内容不能为空")
        if len(text.encode("utf-8")) > _MAX_SHARE_PAYLOAD_BYTES:
            raise ValueError("插件分享包体积超出 16KB 限制")
        if text.startswith(SHARE_CODE_PREFIX):
            b64_part = text[len(SHARE_CODE_PREFIX) :].strip()
            if not b64_part:
                raise ValueError("分享码缺少有效载荷")
            padded = b64_part + ("=" * (-len(b64_part) % 4))
            try:
                decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
                parsed_obj = json.loads(decoded)
            except Exception as exc:  # noqa: BLE001
                raise ValueError("插件分享码损坏或无法解码") from exc
        else:
            try:
                parsed_obj = json.loads(text)
            except Exception as exc:  # noqa: BLE001
                raise ValueError("无法识别的分享码或 JSON 格式") from exc

    if not isinstance(parsed_obj, dict):
        raise ValueError("插件包必须是合法 JSON 对象")

    cleaned = {k: v for k, v in parsed_obj.items() if str(k).lower() not in _CREDENTIAL_FIELDS}
    return cleaned


def get_streaming_channels(
    plugin_states: dict[str, bool] | None = None,
    custom_plugins: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Return enabled built-in and custom streaming platform channel definitions."""
    states = plugin_states or {}
    channels: list[dict[str, Any]] = []
    combined = [*STREAMING_CHANNEL_PLUGINS, *(p for p in (custom_plugins or []) if p.get("source_kind") == "channel")]
    for entry in combined:
        cid = entry["id"]
        if not bool(states.get(cid, entry.get("default_enabled", True))):
            continue
        channels.append(
            {
                "id": cid,
                "name": entry["name"],
                "region": entry.get("region", "cn"),
                "summary": entry.get("summary") or "",
                "home_url": entry.get("home_url") or "",
                "search_url_template": entry.get("search_url_template") or entry.get("home_url") or "",
                "accent": entry.get("accent") or "#38bdf8",
                "badge": entry.get("badge") or "社区插件",
                "art_url": f"/api/appliance/cinema/channel-art/{cid}?v=2",
                "native_app_hints": list(entry.get("native_app_hints") or []),
                "quick_links": list(entry.get("quick_links") or []),
            }
        )
    return channels


def get_open_cinema_items() -> list[dict[str, Any]]:
    """Return ready-to-play open-licensed 4K/HD showcase items when ``open_cinema`` plugin is enabled."""
    items: list[dict[str, Any]] = []
    for raw in _OPEN_CINEMA_CATALOG:
        items.append(
            {
                "id": raw["id"],
                "source_id": "plugin:open_cinema",
                "source_kind": "plugin",
                "source_name": "开源影院",
                "media_type": "movie",
                "structured": True,
                "title": raw["title"],
                "original_title": raw["original_title"],
                "overview": raw["overview"],
                "tagline": "Blender / 开源示范片源",
                "year": raw["year"],
                "rating": raw["rating"],
                "runtime_minutes": raw["runtime_minutes"],
                "genres": list(raw["genres"]),
                "directors": list(raw["directors"]),
                "cast": list(raw["cast"]),
                "tmdb_id": None,
                "imdb_id": raw.get("imdb_id"),
                "badges": list(raw["badges"]),
                "poster_url": raw["poster_url"],
                "backdrop_url": raw["backdrop_url"],
                "stream_url": raw["stream_url"],
                "fallback_stream_url": None,
                "subtitles": [],
                "duration_seconds": raw["runtime_minutes"] * 60,
                "resume_seconds": 0,
                "episode_count": 1,
                "episodes": [],
            }
        )
    return items


def _strip_html(text: str | None) -> str:
    if not text:
        return ""
    cleaned = re.sub(r"<[^>]+>", " ", html.unescape(text))
    return re.sub(r"\s{2,}", " ", cleaned).strip()


async def scrape_tvmaze_metadata(
    title: str,
    *,
    client: httpx.AsyncClient,
) -> dict[str, Any] | None:
    """Scrape TV series metadata without an API key using TVMaze public singlesearch."""
    cleaned = (title or "").strip()
    if not cleaned:
        return None
    resp = await client.get(
        f"https://api.tvmaze.com/singlesearch/shows?q={quote(cleaned)}&embed=cast"
    )
    if resp.status_code == 404:
        return None
    resp.raise_for_status()
    data = resp.json() or {}
    if not data.get("name"):
        return None
    image_obj = data.get("image") or {}
    poster = image_obj.get("original") or image_obj.get("medium")
    rating_val = (data.get("rating") or {}).get("average")
    premiered = str(data.get("premiered") or "")
    year = int(premiered[:4]) if len(premiered) >= 4 and premiered[:4].isdigit() else None
    cast_raw = ((data.get("_embedded") or {}).get("cast")) or []
    cast: list[dict[str, str]] = []
    for entry in cast_raw[:10]:
        person_name = ((entry.get("person") or {}).get("name")) or ""
        role_name = ((entry.get("character") or {}).get("name")) or ""
        if person_name:
            cast.append({"name": str(person_name), "role": str(role_name)})

    return {
        "tmdb_id": None,
        "tvmaze_id": str(data.get("id") or ""),
        "title": str(data.get("name")),
        "original_title": str(data.get("name")),
        "overview": _strip_html(data.get("summary")),
        "tagline": "",
        "rating": round(float(rating_val), 1) if rating_val else None,
        "year": year,
        "runtime_minutes": int(data["runtime"]) if data.get("runtime") else None,
        "genres": [str(g) for g in (data.get("genres") or [])],
        "directors": [],
        "cast": cast,
        "poster_path": poster,
        "backdrop_path": poster,
        "fetched_at": datetime.now(timezone.utc).isoformat(),
    }


__all__ = [
    "CINEMA_SOURCE_PLUGINS",
    "SHARE_CODE_PREFIX",
    "STREAMING_CHANNEL_PLUGINS",
    "build_plugin_share_manifest",
    "decode_cinema_plugin_package",
    "encode_cinema_plugin_share_code",
    "get_open_cinema_items",
    "get_open_stream_url",
    "get_plugin_definition",
    "get_streaming_channels",
    "render_channel_artwork_svg",
    "render_custom_plugin_artwork_svg",
    "render_open_cinema_artwork_svg",
    "scrape_tvmaze_metadata",
]
