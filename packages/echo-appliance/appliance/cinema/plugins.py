"""Zero-config built-in Cinema source plugins, preset templates, and key-free TVMaze scraper."""

from __future__ import annotations

from datetime import datetime, timezone
import html
import re
from typing import Any
from urllib.parse import quote

import httpx

_SAMPLE_BASE = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample"

STREAMING_CHANNEL_PLUGINS: list[dict[str, Any]] = [
    {
        "id": "iqiyi",
        "name": "爱奇艺",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "正版大屏剧场 · 内置扫码登录持久化（4K/杜比自账号直看）+ 全网聚合搜片直达。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://www.iqiyi.com/",
        "search_url_template": "https://so.iqiyi.com/so/q_{query}",
        "accent": "#00be06",
        "badge": "正版 4K",
        "native_app_hints": ["iqiyi", "爱奇艺", "qiyi"],
        "quick_links": [
            {"label": "电影", "url": "https://www.iqiyi.com/dianying/"},
            {"label": "电视剧", "url": "https://www.iqiyi.com/dianshiju/"},
            {"label": "综艺", "url": "https://www.iqiyi.com/zongyi/"},
            {"label": "动漫", "url": "https://www.iqiyi.com/dongman/"},
        ],
    },
    {
        "id": "tencent_video",
        "name": "腾讯视频",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "正版大屏剧场 · 适配腾讯云视听内容体系，支持一键直达追剧单与全网搜片。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://v.qq.com/",
        "search_url_template": "https://v.qq.com/x/search/?q={query}",
        "accent": "#ff6a00",
        "badge": "杜比视界",
        "native_app_hints": ["qqlive", "tencent", "腾讯视频"],
        "quick_links": [
            {"label": "电影", "url": "https://v.qq.com/channel/movie"},
            {"label": "电视剧", "url": "https://v.qq.com/channel/tv"},
            {"label": "综艺", "url": "https://v.qq.com/channel/variety"},
            {"label": "动漫", "url": "https://v.qq.com/channel/cartoon"},
        ],
    },
    {
        "id": "youku",
        "name": "优酷视频",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "正版大屏剧场 · 支持帧享影音与经典港剧/悬疑剧场一站式大屏直达。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://www.youku.com/",
        "search_url_template": "https://so.youku.com/search_video/q_{query}",
        "accent": "#1890ff",
        "badge": "帧享影音",
        "native_app_hints": ["youku", "优酷"],
        "quick_links": [
            {"label": "电影", "url": "https://movie.youku.com/"},
            {"label": "剧集", "url": "https://tv.youku.com/"},
            {"label": "综艺", "url": "https://zy.youku.com/"},
            {"label": "动漫", "url": "https://comic.youku.com/"},
        ],
    },
    {
        "id": "mgtv",
        "name": "芒果TV",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "正版大屏剧场 · 热门综艺、卫视独播剧一键切换与追更收藏。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://www.mgtv.com/",
        "search_url_template": "https://so.mgtv.com/so?k={query}",
        "accent": "#ff5e00",
        "badge": "热播综艺",
        "native_app_hints": ["mgtv", "芒果"],
        "quick_links": [
            {"label": "综艺", "url": "https://www.mgtv.com/show/"},
            {"label": "电视剧", "url": "https://www.mgtv.com/tv/"},
            {"label": "电影", "url": "https://www.mgtv.com/movie/"},
            {"label": "动漫", "url": "https://www.mgtv.com/cartoon/"},
        ],
    },
    {
        "id": "bilibili",
        "name": "哔哩哔哩",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "正版大屏剧场 · 番剧、纪录片、影视解说与大会员 4K/弹幕独立会话持久登录。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://www.bilibili.com/",
        "search_url_template": "https://search.bilibili.com/all?keyword={query}",
        "accent": "#fb7299",
        "badge": "弹幕番剧",
        "native_app_hints": ["bilibili", "哔哩哔哩", "b站"],
        "quick_links": [
            {"label": "番剧", "url": "https://www.bilibili.com/anime/"},
            {"label": "电影", "url": "https://www.bilibili.com/movie/"},
            {"label": "纪录片", "url": "https://www.bilibili.com/documentary/"},
            {"label": "电视剧", "url": "https://www.bilibili.com/tv/"},
        ],
    },
    {
        "id": "cctv",
        "name": "央视影音",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "正版大屏剧场 · 央视全频道正版直播、体育赛事与高清纪录片栏目直达。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://tv.cctv.com/live/",
        "search_url_template": "https://search.cctv.com/search.php?qtext={query}&type=video",
        "accent": "#e11d48",
        "badge": "正版直播",
        "native_app_hints": ["cbox", "cctv", "央视影音"],
        "quick_links": [
            {"label": "电视频道", "url": "https://tv.cctv.com/live/"},
            {"label": "纪录片", "url": "https://jishi.cctv.com/"},
            {"label": "电视剧", "url": "https://dianshiju.cctv.com/"},
            {"label": "体育", "url": "https://sports.cctv.com/"},
        ],
    },
]

CINEMA_SOURCE_PLUGINS: list[dict[str, Any]] = [
    {
        "id": "open_cinema",
        "name": "Blender 开源 4K 示范影院",
        "category": "instant",
        "source_kind": "plugin",
        "summary": "即点即看 · 内置 6 部 Blender 基金会开源 4K/HDR 动画与科幻短片（含海报、简介与评分，零配置一键启用）。",
        "zero_config": True,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
    },
    *STREAMING_CHANNEL_PLUGINS,
    {
        "id": "iptv_m3u",
        "name": "IPTV / M3U8 直播与点播源",
        "category": "open",
        "source_kind": "iptv",
        "summary": "兼容 Kodi PVR IPTV 列表 · 支持 M3U/M3U8 公开直播台与点播流聚合进海报墙，内置 HLS/CORS 代理。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "/api/appliance/cinema/demo-iptv.m3u",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [
            {"label": "本机示范直播列表", "url": "/api/appliance/cinema/demo-iptv.m3u"},
            {"label": "开源免费中文 IPTV (iptv-org CN)", "url": "https://iptv-org.github.io/iptv/countries/cn.m3u"},
            {"label": "本机局域网列表 :8080/live.m3u", "url": "http://127.0.0.1:8080/live.m3u"},
        ],
    },
    {
        "id": "stremio_addon",
        "name": "Stremio 开放插件协议 (manifest.json)",
        "category": "open",
        "source_kind": "stremio",
        "summary": "标准 Stremio Addon 协议 · 连接任意合规 manifest.json 插件源，直接汇入目录、选集与播放流。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "/api/appliance/cinema/demo-stremio/manifest.json",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [
            {"label": "本机示范 Stremio 插件", "url": "/api/appliance/cinema/demo-stremio/manifest.json"},
            {"label": "Stremio 官方片单 Cinemeta", "url": "https://v3-cinemeta.strem.io/manifest.json"},
            {"label": "本机自建插件 :7000/manifest.json", "url": "http://127.0.0.1:7000/manifest.json"},
        ],
    },
    {
        "id": "jellyfin",
        "name": "Jellyfin 媒体库",
        "category": "server",
        "source_kind": "jellyfin",
        "summary": "支持 6 位电视快捷配对码（Quick Connect）免输密码，同步海报墙、字幕与观看进度。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": True,
        "preset_url": "http://127.0.0.1:8096",
        "preset_base_path": "/",
        "default_ports": [8096, 8920],
        "preset_urls": [
            {"label": "本机默认 :8096", "url": "http://127.0.0.1:8096"},
            {"label": "局域网默认 jellyfin.local:8096", "url": "http://jellyfin.local:8096"},
        ],
    },
    {
        "id": "emby",
        "name": "Emby 媒体库",
        "category": "server",
        "source_kind": "emby",
        "summary": "直连家庭 Emby 影音服务器，自动拉取原盘码率、外挂字幕与断点续播记录。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:8096",
        "preset_base_path": "/",
        "default_ports": [8096],
        "preset_urls": [
            {"label": "本机默认 :8096", "url": "http://127.0.0.1:8096"},
            {"label": "局域网 emby.local:8096", "url": "http://emby.local:8096"},
        ],
    },
    {
        "id": "plex",
        "name": "Plex 媒体库",
        "category": "server",
        "source_kind": "webdav",
        "summary": "一键预填常用 Plex / DLNA 服务端口（32400），自动发现局域网主机。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:32400",
        "preset_base_path": "/",
        "default_ports": [32400],
        "preset_urls": [
            {"label": "本机默认 :32400", "url": "http://127.0.0.1:32400"},
        ],
    },
    {
        "id": "nas_media",
        "name": "飞牛 / 群晖 / 极空间 NAS",
        "category": "server",
        "source_kind": "webdav",
        "summary": "针对国产/主流 NAS 的 WebDAV 快捷模板（5005 / 5244 / 5050 一键选地址）。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5005",
        "preset_base_path": "/video",
        "default_ports": [5005, 5006, 5244],
        "preset_urls": [
            {"label": "群晖 / 通用 WebDAV :5005", "url": "http://127.0.0.1:5005"},
            {"label": "飞牛 fnOS Alist :5244", "url": "http://127.0.0.1:5244"},
        ],
    },
    {
        "id": "alist",
        "name": "Alist / OpenList 全网盘聚合",
        "category": "cloud",
        "source_kind": "webdav",
        "summary": "一键挂载本机或 NAS 上的 Alist / OpenList，直接串流网盘原画视频与字幕。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5244",
        "preset_base_path": "/dav",
        "default_ports": [5244],
        "preset_urls": [
            {"label": "本机 Alist :5244", "url": "http://127.0.0.1:5244"},
            {"label": "NAS Alist alist.local:5244", "url": "http://alist.local:5244"},
        ],
    },
    {
        "id": "aliyun_pan",
        "name": "阿里云盘（Alist WebDAV）",
        "category": "cloud",
        "source_kind": "webdav",
        "summary": "预填 /dav/阿里云盘 挂载目录，免手输路径接入阿里云盘 4K 片源。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5244",
        "preset_base_path": "/dav/阿里云盘",
        "default_ports": [5244],
        "preset_urls": [
            {"label": "Alist 阿里云盘默认", "url": "http://127.0.0.1:5244"},
        ],
    },
    {
        "id": "quark_pan",
        "name": "夸克网盘（Alist WebDAV）",
        "category": "cloud",
        "source_kind": "webdav",
        "summary": "预填 /dav/夸克网盘 挂载目录，适合大屏追剧与高码率电影原盘。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5244",
        "preset_base_path": "/dav/夸克网盘",
        "default_ports": [5244],
        "preset_urls": [
            {"label": "Alist 夸克网盘默认", "url": "http://127.0.0.1:5244"},
        ],
    },
    {
        "id": "pan_115",
        "name": "115 网盘（Alist WebDAV）",
        "category": "cloud",
        "source_kind": "webdav",
        "summary": "预填 /dav/115 挂载目录，一键聚合 115 云端影音库与字幕文件。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5244",
        "preset_base_path": "/dav/115",
        "default_ports": [5244],
        "preset_urls": [
            {"label": "Alist 115 默认", "url": "http://127.0.0.1:5244"},
        ],
    },
    {
        "id": "baidu_pan",
        "name": "百度网盘（Alist WebDAV）",
        "category": "cloud",
        "source_kind": "webdav",
        "summary": "预填 /dav/百度网盘 挂载目录，直连家庭历史归档影片。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5244",
        "preset_base_path": "/dav/百度网盘",
        "default_ports": [5244],
        "preset_urls": [
            {"label": "Alist 百度网盘默认", "url": "http://127.0.0.1:5244"},
        ],
    },
    {
        "id": "webdav_nas",
        "name": "通用 WebDAV / Nextcloud",
        "category": "cloud",
        "source_kind": "webdav",
        "summary": "兼容 Nextcloud、OwnCloud 与任意标准 WebDAV 文件服务。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5005",
        "preset_base_path": "/",
        "default_ports": [5005, 8080],
        "preset_urls": [
            {"label": "本机 WebDAV :5005", "url": "http://127.0.0.1:5005"},
        ],
    },
    {
        "id": "tvmaze_scraper",
        "name": "全能免 Key 自动刮削（Cinemeta + Bangumi + TVMaze）",
        "category": "scraper",
        "source_kind": "plugin",
        "summary": "无需任何 API Key · 自动识别电影、剧集与动漫，补全高清真海报、横版剧照、中文简介与评分（入库自动触发）。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
    },
    {
        "id": "tmdb_scraper",
        "name": "TMDB 高清电影与中文刮削",
        "category": "scraper",
        "source_kind": "plugin",
        "summary": "可选增强 · 个人免费注册 TMDB 即可申请 Key；支持 v3 API Key 与 v4 读访问令牌 (Bearer)，优先获取中文简介与 4K 剧照。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
    },
]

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


def get_plugin_definition(plugin_id: str) -> dict[str, Any] | None:
    """Return plugin catalog entry by ID, if defined."""
    for entry in CINEMA_SOURCE_PLUGINS:
        if entry["id"] == plugin_id:
            return dict(entry)
    return None


def get_streaming_channels(plugin_states: dict[str, bool] | None = None) -> list[dict[str, Any]]:
    """Return enabled official streaming platform channel definitions."""
    states = plugin_states or {}
    channels: list[dict[str, Any]] = []
    for entry in STREAMING_CHANNEL_PLUGINS:
        cid = entry["id"]
        if not bool(states.get(cid, entry.get("default_enabled", True))):
            continue
        channels.append(
            {
                "id": cid,
                "name": entry["name"],
                "summary": entry["summary"],
                "home_url": entry["home_url"],
                "search_url_template": entry["search_url_template"],
                "accent": entry["accent"],
                "badge": entry["badge"],
                "art_url": f"/api/appliance/cinema/channel-art/{cid}",
                "native_app_hints": list(entry.get("native_app_hints") or []),
                "quick_links": list(entry.get("quick_links") or []),
            }
        )
    return channels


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
}


def render_channel_artwork_svg(channel_id: str) -> str | None:
    """Render dark-glass brand SVG artwork for streaming channels and open protocols."""
    theme = _CHANNEL_ART_THEMES.get(channel_id)
    if not theme:
        return None
    w, h = 640, 360
    name = html.escape(theme["name"])
    en = html.escape(theme["en"])
    tag = html.escape(theme["tag"])
    bg0, bg1 = theme["bg0"], theme["bg1"]
    acc, acc2 = theme["accent"], theme["accent2"]
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">'
        f"<defs>"
        f'<linearGradient id="cbg" x1="0" y1="0" x2="1" y2="1">'
        f'<stop offset="0%" stop-color="{bg1}"/><stop offset="100%" stop-color="{bg0}"/></linearGradient>'
        f'<radialGradient id="cglow" cx="0.82" cy="0.28" r="0.62">'
        f'<stop offset="0%" stop-color="{acc}" stop-opacity="0.42"/>'
        f'<stop offset="100%" stop-color="{bg0}" stop-opacity="0"/></radialGradient>'
        f"</defs>"
        f'<rect width="{w}" height="{h}" fill="url(#cbg)"/>'
        f'<rect width="{w}" height="{h}" fill="url(#cglow)"/>'
        f'<circle cx="525" cy="112" r="88" stroke="{acc2}" stroke-opacity="0.28" stroke-width="2" fill="none"/>'
        f'<circle cx="525" cy="112" r="54" fill="{acc}" fill-opacity="0.16"/>'
        f'<polygon points="512,92 548,112 512,132" fill="{acc2}" fill-opacity="0.82"/>'
        f'<text x="44" y="132" fill="{acc2}" font-family="system-ui,Segoe UI,sans-serif" '
        f'font-size="18" font-weight="700" letter-spacing="4">{en}</text>'
        f'<text x="44" y="198" fill="#ffffff" font-family="system-ui,Microsoft YaHei,sans-serif" '
        f'font-size="52" font-weight="800">{name}</text>'
        f'<text x="44" y="252" fill="rgba(255,255,255,0.74)" font-family="system-ui,Microsoft YaHei,sans-serif" '
        f'font-size="22" font-weight="600">{tag}</text>'
        f"</svg>"
    )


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
