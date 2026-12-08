"""SVG artwork generators and brand color themes for Cinema plugins, channels, and showcase films."""

from __future__ import annotations

import html
import re
from typing import Any

_OPEN_ART_THEMES: dict[str, dict[str, Any]] = {
    "sintel": {
        "title": "辛特尔 · 寻龙记",
        "subtitle": "SINTEL",
        "year": "2010",
        "bg0": "#120914",
        "bg1": "#3b1322",
        "accent": "#f59e0b",
        "accent2": "#fb7185",
        "motif": "peaks",
    },
    "tears-of-steel": {
        "title": "钢铁之泪",
        "subtitle": "TEARS OF STEEL",
        "year": "2012",
        "bg0": "#060d1c",
        "bg1": "#0f2c4a",
        "accent": "#22d3ee",
        "accent2": "#ec4899",
        "motif": "rings",
    },
    "big-buck-bunny": {
        "title": "大雄兔",
        "subtitle": "BIG BUCK BUNNY",
        "year": "2008",
        "bg0": "#071811",
        "bg1": "#144732",
        "accent": "#a3e635",
        "accent2": "#34d399",
        "motif": "canopy",
    },
    "elephants-dream": {
        "title": "大象之梦",
        "subtitle": "ELEPHANTS DREAM",
        "year": "2006",
        "bg0": "#0b0d24",
        "bg1": "#291c4a",
        "accent": "#fbbf24",
        "accent2": "#818cf8",
        "motif": "gears",
    },
    "spring": {
        "title": "春之灵",
        "subtitle": "SPRING",
        "year": "2019",
        "bg0": "#08141c",
        "bg1": "#123b4f",
        "accent": "#38bdf8",
        "accent2": "#4ade80",
        "motif": "aurora",
    },
    "cosmos-laundromat": {
        "title": "宇宙洗衣店",
        "subtitle": "COSMOS LAUNDROMAT",
        "year": "2015",
        "bg0": "#090f24",
        "bg1": "#1f2e63",
        "accent": "#60a5fa",
        "accent2": "#f472b6",
        "motif": "aurora",
    },
    "charge": {
        "title": "充能时刻",
        "subtitle": "CHARGE",
        "year": "2022",
        "bg0": "#140b09",
        "bg1": "#451b0e",
        "accent": "#fb923c",
        "accent2": "#fde047",
        "motif": "eclipse",
    },
    "for-bigger-escapes": {
        "title": "极境逃逸",
        "subtitle": "FOR BIGGER ESCAPES",
        "year": "2015",
        "bg0": "#071322",
        "bg1": "#0d3b5c",
        "accent": "#38bdf8",
        "accent2": "#7dd3fc",
        "motif": "aurora",
    },
    "for-bigger-blazes": {
        "title": "烈焰交响",
        "subtitle": "FOR BIGGER BLAZES",
        "year": "2015",
        "bg0": "#160a08",
        "bg1": "#4c1a0e",
        "accent": "#fb923c",
        "accent2": "#fde047",
        "motif": "eclipse",
    },
}


def render_open_cinema_artwork_svg(slug: str, kind: str = "poster") -> str | None:
    """Generate bespoke same-origin SVG poster or backdrop artwork for an open cinema film."""
    theme = _OPEN_ART_THEMES.get(slug)
    if not theme:
        return None
    is_backdrop = kind.lower() == "backdrop"
    w, h = (1280, 720) if is_backdrop else (480, 720)
    cx = int(w * (0.76 if is_backdrop else 0.5))
    cy = int(h * (0.44 if is_backdrop else 0.38))
    title = html.escape(theme["title"])
    subtitle = html.escape(theme["subtitle"])
    year = html.escape(theme["year"])
    bg0, bg1 = theme["bg0"], theme["bg1"]
    acc, acc2 = theme["accent"], theme["accent2"]
    motif = theme["motif"]

    if motif == "peaks":
        art = (
            f'<path d="M0 {h} L{int(w*0.24)} {int(h*0.48)} L{int(w*0.48)} {int(h*0.72)} '
            f'L{int(w*0.78)} {int(h*0.36)} L{w} {int(h*0.64)} L{w} {h} Z" fill="rgba(6,8,15,0.68)"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{int(min(w,h)*0.21)}" fill="{acc}" fill-opacity="0.22"/>'
        )
    elif motif == "rings":
        art = (
            f'<circle cx="{cx}" cy="{cy}" r="{int(min(w,h)*0.27)}" stroke="{acc}" stroke-width="3" stroke-opacity="0.45" fill="none"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{int(min(w,h)*0.19)}" stroke="{acc2}" stroke-width="2" stroke-opacity="0.55" fill="none"/>'
            f'<path d="M0 {int(h*0.8)} L{w} {int(h*0.58)} L{w} {h} L0 {h} Z" fill="rgba(5,9,18,0.62)"/>'
        )
    elif motif == "canopy":
        art = (
            f'<circle cx="{cx}" cy="{cy}" r="{int(min(w,h)*0.24)}" fill="{acc}" fill-opacity="0.18"/>'
            f'<ellipse cx="{int(w*0.28)}" cy="{int(h*0.86)}" rx="{int(w*0.45)}" ry="{int(h*0.22)}" fill="rgba(7,22,16,0.75)"/>'
            f'<ellipse cx="{int(w*0.78)}" cy="{int(h*0.92)}" rx="{int(w*0.4)}" ry="{int(h*0.24)}" fill="rgba(6,16,12,0.85)"/>'
        )
    elif motif == "gears":
        art = (
            f'<circle cx="{cx}" cy="{cy}" r="{int(min(w,h)*0.25)}" stroke="{acc}" stroke-dasharray="14 10" stroke-width="10" stroke-opacity="0.32" fill="none"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{int(min(w,h)*0.15)}" stroke="{acc2}" stroke-width="4" stroke-opacity="0.45" fill="none"/>'
        )
    elif motif == "aurora":
        art = (
            f'<path d="M0 {int(h*0.42)} Q {int(w*0.4)} {int(h*0.18)} {w} {int(h*0.46)} L{w} {int(h*0.64)} '
            f'Q {int(w*0.45)} {int(h*0.34)} 0 {int(h*0.58)} Z" fill="{acc}" fill-opacity="0.22"/>'
            f'<path d="M0 {h} L{int(w*0.35)} {int(h*0.55)} L{int(w*0.65)} {int(h*0.74)} L{w} {int(h*0.48)} L{w} {h} Z" fill="rgba(5,12,20,0.72)"/>'
        )
    else:
        art = (
            f'<circle cx="{cx}" cy="{cy}" r="{int(min(w,h)*0.24)}" fill="{acc}" fill-opacity="0.26"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{int(min(w,h)*0.17)}" fill="#09070a"/>'
        )

    title_block = (
        ""
        if is_backdrop
        else (
            f'<text x="36" y="{h-112}" fill="rgba(255,255,255,0.68)" font-family="system-ui,Segoe UI,sans-serif" '
            f'font-size="14" font-weight="700" letter-spacing="3">{subtitle} · {year}</text>'
            f'<text x="36" y="{h-66}" fill="#ffffff" font-family="system-ui,Microsoft YaHei,sans-serif" '
            f'font-size="34" font-weight="800">{title}</text>'
            f'<text x="36" y="{h-36}" fill="{acc}" font-family="system-ui,Segoe UI,sans-serif" '
            f'font-size="12" font-weight="700" letter-spacing="2">ECHO OPEN CINEMA</text>'
        )
    )

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">'
        f"<defs>"
        f'<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">'
        f'<stop offset="0%" stop-color="{bg1}"/><stop offset="100%" stop-color="{bg0}"/></linearGradient>'
        f'<radialGradient id="glow" cx="{cx/w:.2f}" cy="{cy/h:.2f}" r="0.58">'
        f'<stop offset="0%" stop-color="{acc2}" stop-opacity="0.45"/>'
        f'<stop offset="100%" stop-color="{bg0}" stop-opacity="0"/></radialGradient>'
        f'<linearGradient id="topCalm" x1="0" y1="0" x2="0" y2="1">'
        f'<stop offset="0%" stop-color="rgba(6,9,16,0.65)"/><stop offset="100%" stop-color="rgba(6,9,16,0)"/></linearGradient>'
        f'<linearGradient id="bottomFade" x1="0" y1="0" x2="0" y2="1">'
        f'<stop offset="0%" stop-color="rgba(6,9,16,0)"/><stop offset="100%" stop-color="rgba(6,9,16,0.92)"/></linearGradient>'
        f"</defs>"
        f'<rect width="{w}" height="{h}" fill="url(#bg)"/>'
        f'<rect width="{w}" height="{h}" fill="url(#glow)"/>'
        f"{art}"
        f'<rect width="{w}" height="{int(h*0.18)}" fill="url(#topCalm)"/>'
        f'<rect y="{int(h*0.52)}" width="{w}" height="{int(h*0.48)}" fill="url(#bottomFade)"/>'
        f"{title_block}"
        f"</svg>"
    )


_CHANNEL_ART_THEMES: dict[str, dict[str, str]] = {
    "iqiyi": {
        "name": "爱奇艺",
        "en": "iQIYI",
        "tag": "正版 4K 剧场",
        "bg0": "#05190d",
        "bg1": "#0a3b1c",
        "accent": "#00be06",
        "accent2": "#4ade80",
    },
    "tencent_video": {
        "name": "腾讯视频",
        "en": "TENCENT VIDEO",
        "tag": "杜比视界 · 热剧同步",
        "bg0": "#1a0c05",
        "bg1": "#451e08",
        "accent": "#ff6a00",
        "accent2": "#fbbf24",
    },
    "youku": {
        "name": "优酷视频",
        "en": "YOUKU",
        "tag": "帧享影音 · 港剧悬疑",
        "bg0": "#061124",
        "bg1": "#0c2d5c",
        "accent": "#1890ff",
        "accent2": "#38bdf8",
    },
    "mgtv": {
        "name": "芒果TV",
        "en": "MANGO TV",
        "tag": "热播综艺 · 独播剧场",
        "bg0": "#1f0b05",
        "bg1": "#521d08",
        "accent": "#ff5e00",
        "accent2": "#fb923c",
    },
    "bilibili": {
        "name": "哔哩哔哩",
        "en": "BILIBILI",
        "tag": "弹幕番剧 · 纪录片",
        "bg0": "#1d0914",
        "bg1": "#4a1230",
        "accent": "#fb7299",
        "accent2": "#60a5fa",
    },
    "cctv": {
        "name": "央视影音",
        "en": "CCTV",
        "tag": "正版直播 · 央视精选",
        "bg0": "#1b060d",
        "bg1": "#4c0d1f",
        "accent": "#e11d48",
        "accent2": "#f87171",
    },
    "iptv_default": {
        "name": "IPTV 直播台",
        "en": "LIVE M3U / HLS",
        "tag": "Kodi PVR 兼容订阅",
        "bg0": "#07131e",
        "bg1": "#10324d",
        "accent": "#38bdf8",
        "accent2": "#22d3ee",
    },
    "stremio_default": {
        "name": "Stremio 插件",
        "en": "STREMIO ADDON",
        "tag": "开放扩展片单协议",
        "bg0": "#110a24",
        "bg1": "#2e1a59",
        "accent": "#a78bfa",
        "accent2": "#38bdf8",
    },
    "netflix": {
        "name": "Netflix",
        "en": "NETFLIX 4K HDR",
        "tag": "海外正版剧场 · 全球精选",
        "bg0": "#190608",
        "bg1": "#4f0a11",
        "accent": "#e50914",
        "accent2": "#fb7185",
    },
    "youtube": {
        "name": "YouTube",
        "en": "YOUTUBE 4K",
        "tag": "海外 4K 频道 · 纪录片与直播",
        "bg0": "#1b0609",
        "bg1": "#4c0b14",
        "accent": "#ff0033",
        "accent2": "#f87171",
    },
    "disney_plus": {
        "name": "Disney+",
        "en": "DISNEY+ IMAX",
        "tag": "漫威 · 皮克斯 · 国家地理",
        "bg0": "#050d24",
        "bg1": "#0c2463",
        "accent": "#3b82f6",
        "accent2": "#38bdf8",
    },
    "apple_tv_plus": {
        "name": "Apple TV+",
        "en": "APPLE ORIGINALS",
        "tag": "杜比全景声 · 高分原创剧集",
        "bg0": "#0d111a",
        "bg1": "#262f42",
        "accent": "#cbd5e1",
        "accent2": "#93c5fd",
    },
    "prime_video": {
        "name": "Prime Video",
        "en": "AMAZON PRIME HDR10+",
        "tag": "海外原创大片 · HDR10+",
        "bg0": "#041624",
        "bg1": "#0a395c",
        "accent": "#00a8e1",
        "accent2": "#38bdf8",
    },
    "crunchyroll": {
        "name": "Crunchyroll",
        "en": "ANIME SIMULCAST",
        "tag": "海外正版番剧 · 同步追更",
        "bg0": "#1c0d04",
        "bg1": "#542407",
        "accent": "#f47521",
        "accent2": "#fb923c",
    },
    "max_hbo": {
        "name": "Max (HBO)",
        "en": "HBO ORIGINALS",
        "tag": "HBO 美剧 · 华纳院线",
        "bg0": "#080c24",
        "bg1": "#152163",
        "accent": "#3b82f6",
        "accent2": "#818cf8",
    },
    "tubi": {
        "name": "Tubi",
        "en": "FREE OVERSEAS TV",
        "tag": "海外免费正版电影与剧集",
        "bg0": "#1f0807",
        "bg1": "#591411",
        "accent": "#fa382f",
        "accent2": "#fbbf24",
    },
    "open_cinema": {
        "name": "Blender 开源影院",
        "en": "OPEN 4K HDR",
        "tag": "零配置内置 6 部开源大片",
        "bg0": "#120a1f",
        "bg1": "#2f1954",
        "accent": "#a855f7",
        "accent2": "#38bdf8",
    },
    "iptv_m3u": {
        "name": "IPTV / M3U8",
        "en": "LIVE M3U / HLS",
        "tag": "Kodi PVR 兼容全球公开台",
        "bg0": "#07131e",
        "bg1": "#10324d",
        "accent": "#38bdf8",
        "accent2": "#22d3ee",
    },
    "stremio_addon": {
        "name": "Stremio 插件",
        "en": "STREMIO PROTOCOL",
        "tag": "开放 manifest.json 扩展协议",
        "bg0": "#130b29",
        "bg1": "#361e6b",
        "accent": "#8b5cf6",
        "accent2": "#60a5fa",
    },
    "jellyfin": {
        "name": "Jellyfin",
        "en": "QUICK CONNECT 6-PIN",
        "tag": "家庭开源影音库 · 扫码免输密码",
        "bg0": "#0a0e24",
        "bg1": "#1f2a66",
        "accent": "#7c3aed",
        "accent2": "#38bdf8",
    },
    "emby": {
        "name": "Emby",
        "en": "MEDIA SERVER",
        "tag": "原盘直通 · 字幕与断点续播",
        "bg0": "#061b12",
        "bg1": "#0e4229",
        "accent": "#22c55e",
        "accent2": "#4ade80",
    },
    "plex": {
        "name": "Plex",
        "en": "PLEX / DLNA",
        "tag": "家庭个人媒体库 :32400",
        "bg0": "#1c1204",
        "bg1": "#4f3209",
        "accent": "#eab308",
        "accent2": "#fbbf24",
    },
    "nas_media": {
        "name": "家用 NAS 影院",
        "en": "FNOS · SYNO · ZSPACE",
        "tag": "飞牛 / 群晖 / 极空间 / 威联通",
        "bg0": "#091524",
        "bg1": "#163357",
        "accent": "#3b82f6",
        "accent2": "#60a5fa",
    },
    "alist": {
        "name": "Alist / OpenList",
        "en": "ALL-IN-ONE CLOUD",
        "tag": "全网盘原画串流聚合网关",
        "bg0": "#061724",
        "bg1": "#0e3b5c",
        "accent": "#0ea5e9",
        "accent2": "#67e8f9",
    },
    "aliyun_pan": {
        "name": "阿里云盘",
        "en": "ALIYUN DRIVE",
        "tag": "预填 /dav/阿里云盘 · 4K 直连",
        "bg0": "#091026",
        "bg1": "#1a2a66",
        "accent": "#6366f1",
        "accent2": "#818cf8",
    },
    "quark_pan": {
        "name": "夸克网盘",
        "en": "QUARK DRIVE",
        "tag": "高码率原盘 · 大屏追剧精选",
        "bg0": "#071226",
        "bg1": "#103266",
        "accent": "#2563eb",
        "accent2": "#38bdf8",
    },
    "pan_115": {
        "name": "115 网盘",
        "en": "115 CLOUD",
        "tag": "原盘直连 · 大容量家庭片库",
        "bg0": "#071524",
        "bg1": "#0f385c",
        "accent": "#0284c7",
        "accent2": "#7dd3fc",
    },
    "baidu_pan": {
        "name": "百度网盘",
        "en": "BAIDU NETDISK",
        "tag": "预填 /dav/百度网盘 · 历史归档",
        "bg0": "#091229",
        "bg1": "#152b63",
        "accent": "#3b82f6",
        "accent2": "#93c5fd",
    },
    "pan_123": {
        "name": "123 云盘",
        "en": "123PAN DRIVE",
        "tag": "高速无损 · 4K 蓝光原盘直看",
        "bg0": "#071426",
        "bg1": "#113561",
        "accent": "#0ea5e9",
        "accent2": "#38bdf8",
    },
    "pikpak": {
        "name": "PikPak",
        "en": "OVERSEAS CLOUD",
        "tag": "海外热门片库 · 秒存原画串流",
        "bg0": "#051924",
        "bg1": "#0b415c",
        "accent": "#06b6d4",
        "accent2": "#67e8f9",
    },
    "google_drive": {
        "name": "Google Drive",
        "en": "OVERSEAS WEBDAV",
        "tag": "海外个人片库 WebDAV 直连",
        "bg0": "#071724",
        "bg1": "#0f3b4a",
        "accent": "#10b981",
        "accent2": "#38bdf8",
    },
    "onedrive": {
        "name": "OneDrive",
        "en": "MICROSOFT CLOUD",
        "tag": "海外 / 世纪互联个人云盘挂载",
        "bg0": "#061226",
        "bg1": "#0e2f66",
        "accent": "#2563eb",
        "accent2": "#60a5fa",
    },
    "webdav_nas": {
        "name": "WebDAV",
        "en": "NEXTCLOUD · OWNCLOUD",
        "tag": "标准开放云盘挂载协议",
        "bg0": "#0c1424",
        "bg1": "#1e3357",
        "accent": "#64748b",
        "accent2": "#94a3b8",
    },
    "tvmaze_scraper": {
        "name": "免 Key 智能刮削",
        "en": "CINEMETA · BANGUMI",
        "tag": "免申请 Key 自动补全高清真海报",
        "bg0": "#061b1c",
        "bg1": "#0d4547",
        "accent": "#14b8a6",
        "accent2": "#5eead4",
    },
    "tmdb_scraper": {
        "name": "TMDB 中文刮削",
        "en": "TMDB V3 & V4 BEARER",
        "tag": "4K 剧照 · 完整演职员与中文简介",
        "bg0": "#051a24",
        "bg1": "#0b4259",
        "accent": "#0ea5e9",
        "accent2": "#2dd4bf",
    },
}


_STREAMING_BADGE_MARKS: dict[str, str] = {
    "iqiyi": "iQ",
    "tencent_video": "▶",
    "youku": "YK",
    "mgtv": "M",
    "bilibili": "B",
    "cctv": "CCTV",
    "netflix": "N",
    "disney_plus": "D+",
    "apple_tv_plus": "tv+",
    "prime_video": "prime",
    "crunchyroll": "CR",
    "max_hbo": "MAX",
    "tubi": "tubi",
}


def _artwork_emblem_svg(channel_id: str, kind: str, acc: str, acc2: str) -> str:
    """Return a clean vector graphic emblem or brand monogram centered at (320, 180)."""
    if channel_id == "youtube":
        return (
            f'<rect x="266" y="144" width="108" height="72" rx="20" fill="{acc}" fill-opacity="0.92"/>'
            '<polygon points="308,162 346,180 308,198" fill="#ffffff"/>'
        )
    if channel_id in _STREAMING_BADGE_MARKS:
        mark = html.escape(_STREAMING_BADGE_MARKS[channel_id])
        font_size = 34 if len(mark) >= 4 else 42 if len(mark) == 3 else 52
        return (
            f'<text x="320" y="182" text-anchor="middle" dominant-baseline="central" '
            f'fill="#ffffff" font-family="system-ui,-apple-system,Segoe UI,sans-serif" '
            f'font-size="{font_size}" font-weight="800" letter-spacing="-0.5">{mark}</text>'
        )
    if channel_id in {"iptv_m3u", "iptv_default"} or kind == "iptv":
        return (
            f'<path d="M276 144a62 62 0 0 0 0 72M364 144a62 62 0 0 1 0 72" '
            f'stroke="{acc2}" stroke-width="6" stroke-linecap="round" fill="none" opacity="0.72"/>'
            '<path d="M292 158a40 40 0 0 0 0 44M348 158a40 40 0 0 1 0 44" '
            'stroke="#ffffff" stroke-width="6" stroke-linecap="round" fill="none" opacity="0.9"/>'
            f'<circle cx="320" cy="180" r="12" fill="{acc}"/>'
            '<circle cx="320" cy="180" r="5" fill="#ffffff"/>'
        )
    if channel_id in {"stremio_addon", "stremio_default"} or kind == "stremio":
        return (
            '<polygon points="320,130 364,155 364,205 320,230 276,205 276,155" '
            f'fill="{acc}" fill-opacity="0.34" stroke="rgba(255,255,255,0.88)" stroke-width="4.5" stroke-linejoin="round"/>'
            '<polygon points="309,162 344,180 309,198" fill="#ffffff"/>'
        )
    if channel_id in {"jellyfin", "emby", "plex", "nas_media"} or kind in {"jellyfin", "emby"}:
        return (
            '<rect x="274" y="140" width="92" height="32" rx="10" fill="rgba(255,255,255,0.16)" '
            'stroke="rgba(255,255,255,0.86)" stroke-width="4"/>'
            '<rect x="274" y="186" width="92" height="32" rx="10" fill="rgba(255,255,255,0.12)" '
            'stroke="rgba(255,255,255,0.72)" stroke-width="4"/>'
            f'<circle cx="294" cy="156" r="5" fill="{acc2}"/>'
            '<circle cx="348" cy="156" r="4" fill="rgba(255,255,255,0.75)"/>'
            f'<circle cx="294" cy="202" r="5" fill="{acc}"/>'
            '<circle cx="348" cy="202" r="4" fill="rgba(255,255,255,0.75)"/>'
        )
    if channel_id in {"tvmaze_scraper", "tmdb_scraper"}:
        return (
            '<rect x="282" y="138" width="54" height="76" rx="10" fill="rgba(255,255,255,0.14)" '
            'stroke="rgba(255,255,255,0.85)" stroke-width="4"/>'
            f'<path d="M352 132l6 15 15 6-15 6-6 15-6-15-15-6 15-6z" fill="{acc2}"/>'
            f'<circle cx="309" cy="168" r="10" fill="{acc}"/>'
            '<path d="M292 200l13-14 10 9 10-7v12z" fill="rgba(255,255,255,0.86)"/>'
        )
    if channel_id == "open_cinema" or kind == "channel":
        return (
            f'<circle cx="320" cy="180" r="44" fill="{acc}" fill-opacity="0.28" '
            'stroke="rgba(255,255,255,0.9)" stroke-width="4.5"/>'
            '<polygon points="308,160 344,180 308,200" fill="#ffffff"/>'
        )
    if channel_id in {"pan_115", "pan_123"}:
        num = "115" if channel_id == "pan_115" else "123"
        return (
            '<path d="M276 210h88a20 20 0 0 0 3.5-39.6 32 32 0 0 0-62-8 24 24 0 0 0-29.5 47.6z" '
            'fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.75)" stroke-width="3.5" stroke-linejoin="round"/>'
            '<text x="320" y="187" text-anchor="middle" dominant-baseline="central" '
            'fill="#ffffff" font-family="system-ui,-apple-system,Segoe UI,sans-serif" '
            f'font-size="30" font-weight="800">{num}</text>'
        )
    if channel_id == "alist":
        return (
            '<line x1="320" y1="150" x2="290" y2="202" stroke="rgba(255,255,255,0.78)" stroke-width="4"/>'
            '<line x1="320" y1="150" x2="350" y2="202" stroke="rgba(255,255,255,0.78)" stroke-width="4"/>'
            '<line x1="290" y1="202" x2="350" y2="202" stroke="rgba(255,255,255,0.78)" stroke-width="4"/>'
            f'<circle cx="320" cy="150" r="12" fill="{acc2}" stroke="#ffffff" stroke-width="3"/>'
            f'<circle cx="290" cy="202" r="11" fill="{acc}" stroke="#ffffff" stroke-width="3"/>'
            '<circle cx="350" cy="202" r="11" fill="#ffffff" fill-opacity="0.9"/>'
        )
    if channel_id == "pikpak":
        return (
            '<path d="M276 206h84a22 22 0 0 0 4-43.5 34 34 0 0 0-66.5-8.5A26 26 0 0 0 276 206z" '
            'fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.9)" stroke-width="4.2" stroke-linejoin="round"/>'
            f'<polygon points="325,156 306,184 320,184 313,206 336,176 321,176" fill="{acc2}"/>'
        )
    if channel_id == "google_drive":
        return (
            '<polygon points="310,144 330,144 358,194 338,194" fill="rgba(255,255,255,0.88)"/>'
            f'<polygon points="282,194 302,158 320,190 300,214" fill="{acc2}"/>'
            f'<polygon points="300,214 320,190 358,194 346,214" fill="{acc}"/>'
        )
    if channel_id == "onedrive":
        return (
            '<path d="M294 196h64a17 17 0 0 0 3-33.5 26 26 0 0 0-50-7 20 20 0 0 0-17 40.5z" '
            f'fill="{acc2}" fill-opacity="0.45" stroke="rgba(255,255,255,0.72)" stroke-width="3.5"/>'
            '<path d="M272 206h74a19 19 0 0 0 3-37.5 29 29 0 0 0-56-7.5 22 22 0 0 0-21 45z" '
            'fill="rgba(255,255,255,0.22)" stroke="#ffffff" stroke-width="4" stroke-linejoin="round"/>'
        )
    if channel_id == "quark_pan":
        return (
            '<ellipse cx="320" cy="180" rx="46" ry="20" transform="rotate(-24 320 180)" '
            'fill="none" stroke="rgba(255,255,255,0.86)" stroke-width="4"/>'
            '<ellipse cx="320" cy="180" rx="46" ry="20" transform="rotate(24 320 180)" '
            f'fill="none" stroke="{acc2}" stroke-width="4" opacity="0.85"/>'
            '<circle cx="320" cy="180" r="12" fill="#ffffff"/>'
        )
    if channel_id == "aliyun_pan":
        return (
            '<path d="M276 206h84a22 22 0 0 0 4-43.5 34 34 0 0 0-66.5-8.5A26 26 0 0 0 276 206z" '
            'fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.9)" stroke-width="4.2" stroke-linejoin="round"/>'
            f'<polygon points="320,164 336,180 320,196 304,180" fill="{acc2}"/>'
        )
    if channel_id == "baidu_pan":
        return (
            '<path d="M276 206h84a22 22 0 0 0 4-43.5 34 34 0 0 0-66.5-8.5A26 26 0 0 0 276 206z" '
            'fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.9)" stroke-width="4.2" stroke-linejoin="round"/>'
            f'<circle cx="305" cy="182" r="5.5" fill="{acc2}"/>'
            '<circle cx="320" cy="172" r="6" fill="#ffffff"/>'
            f'<circle cx="335" cy="182" r="5.5" fill="{acc2}"/>'
        )
    if channel_id == "webdav_nas":
        return (
            '<path d="M276 206h84a22 22 0 0 0 4-43.5 34 34 0 0 0-66.5-8.5A26 26 0 0 0 276 206z" '
            'fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.9)" stroke-width="4.2" stroke-linejoin="round"/>'
            f'<path d="M306 177h28l-6-6M334 189h-28l6 6" stroke="{acc2}" stroke-width="3.6" '
            'stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
        )
    # Default: Cloud / WebDAV clean vector cloud + luminous play core
    return (
        '<path d="M276 206h84a22 22 0 0 0 4-43.5 34 34 0 0 0-66.5-8.5A26 26 0 0 0 276 206z" '
        'fill="rgba(255,255,255,0.18)" stroke="rgba(255,255,255,0.92)" stroke-width="4.5" stroke-linejoin="round"/>'
        f'<polygon points="312,170 338,184 312,198" fill="{acc2}"/>'
    )


def _render_artwork_svg(
    *,
    channel_id: str = "",
    kind: str = "",
    name: str,
    bg0: str,
    bg1: str,
    acc: str,
    acc2: str,
) -> str:
    w, h = 640, 360
    safe_name = html.escape(name)
    emblem = _artwork_emblem_svg(channel_id, kind, acc, acc2)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img">'
        f"<title>{safe_name}</title>"
        "<defs>"
        '<linearGradient id="cbg" x1="0" y1="0" x2="1" y2="1">'
        f'<stop offset="0%" stop-color="{bg1}"/><stop offset="100%" stop-color="{bg0}"/></linearGradient>'
        '<radialGradient id="cglow1" cx="0.78" cy="0.24" r="0.62">'
        f'<stop offset="0%" stop-color="{acc}" stop-opacity="0.56"/>'
        f'<stop offset="100%" stop-color="{bg0}" stop-opacity="0"/></radialGradient>'
        '<radialGradient id="cglow2" cx="0.22" cy="0.82" r="0.55">'
        f'<stop offset="0%" stop-color="{acc2}" stop-opacity="0.34"/>'
        f'<stop offset="100%" stop-color="{bg0}" stop-opacity="0"/></radialGradient>'
        '<linearGradient id="ctile" x1="0" y1="0" x2="1" y2="1">'
        f'<stop offset="0%" stop-color="{acc2}" stop-opacity="0.42"/>'
        '<stop offset="50%" stop-color="#ffffff" stop-opacity="0.14"/>'
        f'<stop offset="100%" stop-color="{acc}" stop-opacity="0.32"/></linearGradient>'
        "</defs>"
        f'<rect width="{w}" height="{h}" fill="url(#cbg)"/>'
        f'<rect width="{w}" height="{h}" fill="url(#cglow1)"/>'
        f'<rect width="{w}" height="{h}" fill="url(#cglow2)"/>'
        f'<circle cx="320" cy="180" r="142" stroke="{acc2}" stroke-opacity="0.14" stroke-width="1.5" fill="none"/>'
        f'<circle cx="320" cy="180" r="108" stroke="{acc}" stroke-opacity="0.22" stroke-width="1.5" fill="none"/>'
        '<rect x="244" y="104" width="152" height="152" rx="38" fill="url(#ctile)" '
        'stroke="rgba(255,255,255,0.34)" stroke-width="2"/>'
        f"{emblem}"
        "</svg>"
    )


def render_channel_artwork_svg(channel_id: str) -> str | None:
    """Render dark-glass brand SVG artwork for streaming channels, plugins, and open protocols."""
    theme = _CHANNEL_ART_THEMES.get(channel_id)
    if not theme:
        return None
    kind = ""
    from .plugin_catalog import CINEMA_SOURCE_PLUGINS

    for entry in CINEMA_SOURCE_PLUGINS:
        if entry["id"] == channel_id:
            kind = str(entry.get("source_kind") or "")
            break
    return _render_artwork_svg(
        channel_id=channel_id,
        kind=kind,
        name=theme["name"],
        bg0=theme["bg0"],
        bg1=theme["bg1"],
        acc=theme["accent"],
        acc2=theme["accent2"],
    )


def render_custom_plugin_artwork_svg(plugin: dict[str, Any]) -> str:
    """Render a matching dark-glass SVG cover for a custom or community-imported plugin."""
    raw_accent = str(plugin.get("accent") or "#38bdf8").strip()
    accent = raw_accent if re.match(r"^#[0-9a-fA-F]{6}$", raw_accent) else "#38bdf8"
    kind = str(plugin.get("source_kind") or "channel").lower()
    return _render_artwork_svg(
        channel_id="",
        kind=kind,
        name=str(plugin.get("name") or "社区影视插件")[:22],
        bg0="#090f1d",
        bg1="#16223c",
        acc=accent,
        acc2=accent,
    )


__all__ = [
    "_CHANNEL_ART_THEMES",
    "_OPEN_ART_THEMES",
    "_STREAMING_BADGE_MARKS",
    "_artwork_emblem_svg",
    "_render_artwork_svg",
    "render_channel_artwork_svg",
    "render_custom_plugin_artwork_svg",
    "render_open_cinema_artwork_svg",
]
