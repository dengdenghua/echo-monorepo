"""Zero-config built-in Cinema source plugins, preset templates, and key-free TVMaze scraper."""

from __future__ import annotations

import base64
from datetime import datetime, timezone
import html
import json
import re
from typing import Any
from urllib.parse import quote

import httpx

SHARE_CODE_PREFIX = "echo-cinema://v1/"
_MAX_SHARE_PAYLOAD_BYTES = 16384
_CREDENTIAL_FIELDS = frozenset({"password", "api_key", "token", "secret", "tmdb_api_key"})

_SAMPLE_BASE = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample"

STREAMING_CHANNEL_PLUGINS: list[dict[str, Any]] = [
    {
        "id": "iqiyi",
        "name": "爱奇艺",
        "region": "cn",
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
        "region": "cn",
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
        "region": "cn",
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
        "region": "cn",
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
        "region": "cn",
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
        "region": "cn",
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
    {
        "id": "netflix",
        "name": "Netflix",
        "region": "global",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "海外正版剧场 · 全球剧集/电影 4K HDR 持久会话登录，支持全网直达搜片与追剧单。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://www.netflix.com/",
        "search_url_template": "https://www.netflix.com/search?q={query}",
        "accent": "#e50914",
        "badge": "海外 4K",
        "native_app_hints": ["netflix"],
        "quick_links": [
            {"label": "电影", "url": "https://www.netflix.com/browse/genre/34399"},
            {"label": "剧集", "url": "https://www.netflix.com/browse/genre/83"},
            {"label": "最新热门", "url": "https://www.netflix.com/latest"},
        ],
    },
    {
        "id": "youtube",
        "name": "YouTube",
        "region": "global",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "海外 4K 视频与纪录片、科技频道、电影预告与公开高清片源直达大屏剧场。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://www.youtube.com/",
        "search_url_template": "https://www.youtube.com/results?search_query={query}",
        "accent": "#ff0033",
        "badge": "4K 频道",
        "native_app_hints": ["youtube"],
        "quick_links": [
            {"label": "电影", "url": "https://www.youtube.com/feed/storefront?bp=ogUCKAU%3D"},
            {"label": "纪录片", "url": "https://www.youtube.com/results?search_query=4k+documentary"},
            {"label": "直播", "url": "https://www.youtube.com/live"},
        ],
    },
    {
        "id": "disney_plus",
        "name": "Disney+",
        "region": "global",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "海外正版剧场 · 迪士尼、皮克斯、漫威、星战与国家地理 IMAX 增强片库直达。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://www.disneyplus.com/",
        "search_url_template": "https://www.disneyplus.com/search?q={query}",
        "accent": "#113ccf",
        "badge": "IMAX 增强",
        "native_app_hints": ["disney", "disney+"],
        "quick_links": [
            {"label": "电影", "url": "https://www.disneyplus.com/movies"},
            {"label": "剧集", "url": "https://www.disneyplus.com/series"},
            {"label": "漫威", "url": "https://www.disneyplus.com/brand/marvel"},
        ],
    },
    {
        "id": "apple_tv_plus",
        "name": "Apple TV+",
        "region": "global",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "海外正版剧场 · Apple Originals 科幻/悬疑高分剧集与杜比全景声大屏直看。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://tv.apple.com/",
        "search_url_template": "https://tv.apple.com/search?term={query}",
        "accent": "#94a3b8",
        "badge": "杜比全景声",
        "native_app_hints": ["apple tv"],
        "quick_links": [
            {"label": "原创剧集", "url": "https://tv.apple.com/"},
            {"label": "原创电影", "url": "https://tv.apple.com/movies"},
        ],
    },
    {
        "id": "prime_video",
        "name": "Prime Video",
        "region": "global",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "海外正版剧场 · Amazon MGM 原创剧集与 HDR10+ 院线大片一键直达搜片。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://www.primevideo.com/",
        "search_url_template": "https://www.primevideo.com/search/ref=atv_nb_sr?phrase={query}",
        "accent": "#00a8e1",
        "badge": "HDR10+",
        "native_app_hints": ["prime video", "amazon"],
        "quick_links": [
            {"label": "电影", "url": "https://www.primevideo.com/movie"},
            {"label": "剧集", "url": "https://www.primevideo.com/tv"},
        ],
    },
    {
        "id": "crunchyroll",
        "name": "Crunchyroll",
        "region": "global",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "海外正版番剧剧场 · 全球同步热番与剧场版动画大屏直达。",
        "zero_config": True,
        "default_enabled": True,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://www.crunchyroll.com/",
        "search_url_template": "https://www.crunchyroll.com/search?q={query}",
        "accent": "#f47521",
        "badge": "海外番剧",
        "native_app_hints": ["crunchyroll"],
        "quick_links": [
            {"label": "热门新番", "url": "https://www.crunchyroll.com/videos/popular"},
            {"label": "剧场版", "url": "https://www.crunchyroll.com/videos/alphabetical"},
        ],
    },
    {
        "id": "max_hbo",
        "name": "Max (HBO)",
        "region": "global",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "可选海外正版剧场 · HBO 高分美剧、华纳院线与 DC 宇宙大屏直达。",
        "zero_config": True,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://www.max.com/",
        "search_url_template": "https://www.max.com/search?q={query}",
        "accent": "#002be7",
        "badge": "HBO 原创",
        "native_app_hints": ["max", "hbo"],
        "quick_links": [
            {"label": "HBO 剧集", "url": "https://www.max.com/series"},
            {"label": "华纳电影", "url": "https://www.max.com/movies"},
        ],
    },
    {
        "id": "tubi",
        "name": "Tubi 免费海外影院",
        "region": "global",
        "category": "streaming",
        "source_kind": "channel",
        "summary": "可选免费正版海外流媒体 · 无需订阅即可在线观看海内外正版经典影视（视网络地区可用）。",
        "zero_config": True,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "",
        "preset_base_path": "/",
        "default_ports": [],
        "preset_urls": [],
        "home_url": "https://tubitv.com/",
        "search_url_template": "https://tubitv.com/search/{query}",
        "accent": "#fa382f",
        "badge": "海外免费",
        "native_app_hints": ["tubi"],
        "quick_links": [
            {"label": "免费电影", "url": "https://tubitv.com/movies"},
            {"label": "经典剧集", "url": "https://tubitv.com/tv-shows"},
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
            {"label": "开源免费英语国际台 (iptv-org EN)", "url": "https://iptv-org.github.io/iptv/languages/eng.m3u"},
            {"label": "全球电影与纪录片公开台 (iptv-org Movies)", "url": "https://iptv-org.github.io/iptv/categories/movies.m3u"},
            {"label": "港澳台与海外华语台 (iptv-org ZHO)", "url": "https://iptv-org.github.io/iptv/languages/zho.m3u"},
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
        "name": "飞牛 / 群晖 / 极空间 / 威联通 NAS",
        "category": "server",
        "source_kind": "webdav",
        "summary": "针对主流国产与家用 NAS 的 WebDAV 快捷模板（5005 / 5244 / 5050 一键选地址）。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5005",
        "preset_base_path": "/video",
        "default_ports": [5005, 5006, 5244, 5050],
        "preset_urls": [
            {"label": "群晖 / 通用 WebDAV :5005", "url": "http://127.0.0.1:5005"},
            {"label": "飞牛 fnOS Alist :5244", "url": "http://127.0.0.1:5244"},
            {"label": "极空间 / 绿联 WebDAV :5050", "url": "http://127.0.0.1:5050"},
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
        "id": "pan_123",
        "name": "123 云盘（Alist WebDAV）",
        "category": "cloud",
        "source_kind": "webdav",
        "summary": "预填 /dav/123云盘 挂载目录，不限速直连 4K 高码率影音原盘。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5244",
        "preset_base_path": "/dav/123云盘",
        "default_ports": [5244],
        "preset_urls": [
            {"label": "Alist 123云盘默认", "url": "http://127.0.0.1:5244"},
        ],
    },
    {
        "id": "pikpak",
        "name": "PikPak 海外云盘（Alist WebDAV）",
        "category": "cloud",
        "source_kind": "webdav",
        "summary": "海外热门云盘聚合 · 预填 /dav/PikPak 挂载目录，海外影片秒存原画串流。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5244",
        "preset_base_path": "/dav/PikPak",
        "default_ports": [5244],
        "preset_urls": [
            {"label": "Alist PikPak 默认", "url": "http://127.0.0.1:5244"},
        ],
    },
    {
        "id": "google_drive",
        "name": "Google Drive 海外云盘（Alist WebDAV）",
        "category": "cloud",
        "source_kind": "webdav",
        "summary": "海外云盘挂载 · 预填 /dav/GoogleDrive 挂载目录，直连海外个人片库。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5244",
        "preset_base_path": "/dav/GoogleDrive",
        "default_ports": [5244],
        "preset_urls": [
            {"label": "Alist GoogleDrive 默认", "url": "http://127.0.0.1:5244"},
        ],
    },
    {
        "id": "onedrive",
        "name": "OneDrive 海外云盘（Alist WebDAV）",
        "category": "cloud",
        "source_kind": "webdav",
        "summary": "海外云盘挂载 · 预填 /dav/OneDrive 挂载目录，兼容微软个人/世纪互联云盘。",
        "zero_config": False,
        "default_enabled": False,
        "supports_quick_connect": False,
        "preset_url": "http://127.0.0.1:5244",
        "preset_base_path": "/dav/OneDrive",
        "default_ports": [5244],
        "preset_urls": [
            {"label": "Alist OneDrive 默认", "url": "http://127.0.0.1:5244"},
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

_PLUGIN_COMMUNITY_META: dict[str, dict[str, Any]] = {
    "open_cinema": {"author": "Blender Foundation", "version": "1.2.0", "tags": ["4K HDR", "免配置", "动画科幻"], "community_origin": "community"},
    "iptv_m3u": {"author": "ECHO · iptv-org", "version": "2.0.0", "tags": ["直播", "M3U8", "海内外公开台"], "community_origin": "community"},
    "stremio_addon": {"author": "Stremio Community", "version": "1.4.0", "tags": ["Addon", "Cinemeta", "海外片单"], "community_origin": "community"},
    "jellyfin": {"author": "ECHO 官方", "version": "1.5.0", "tags": ["NAS", "6位码配对", "字幕"], "community_origin": "official"},
    "emby": {"author": "ECHO 官方", "version": "1.5.0", "tags": ["NAS", "原盘直通", "断点续播"], "community_origin": "official"},
    "plex": {"author": "ECHO 官方", "version": "1.1.0", "tags": ["NAS", "DLNA", ":32400"], "community_origin": "official"},
    "nas_media": {"author": "ECHO · NAS 适配组", "version": "1.3.0", "tags": ["飞牛 fnOS", "群晖", "极空间"], "community_origin": "official"},
    "alist": {"author": "Alist / OpenList 社区", "version": "2.2.0", "tags": ["全网盘聚合", "WebDAV", "NAS"], "community_origin": "community"},
    "aliyun_pan": {"author": "ECHO 官方", "version": "1.2.0", "tags": ["阿里云盘", "4K 原盘"], "community_origin": "official"},
    "quark_pan": {"author": "ECHO 官方", "version": "1.2.0", "tags": ["夸克网盘", "大屏追剧"], "community_origin": "official"},
    "pan_115": {"author": "ECHO 官方", "version": "1.2.0", "tags": ["115 网盘", "原盘库"], "community_origin": "official"},
    "baidu_pan": {"author": "ECHO 官方", "version": "1.1.0", "tags": ["百度网盘", "归档"], "community_origin": "official"},
    "pan_123": {"author": "ECHO 官方", "version": "1.1.0", "tags": ["123 云盘", "不限速"], "community_origin": "official"},
    "pikpak": {"author": "ECHO 海外扩展", "version": "1.2.0", "tags": ["海外云盘", "秒存原画"], "community_origin": "community"},
    "google_drive": {"author": "ECHO 海外扩展", "version": "1.1.0", "tags": ["海外云盘", "Google"], "community_origin": "community"},
    "onedrive": {"author": "ECHO 海外扩展", "version": "1.1.0", "tags": ["海外云盘", "微软云"], "community_origin": "community"},
    "webdav_nas": {"author": "ECHO 官方", "version": "1.0.0", "tags": ["Nextcloud", "WebDAV"], "community_origin": "official"},
    "tvmaze_scraper": {"author": "Cinemeta · Bangumi", "version": "2.0.0", "tags": ["免 Key", "全自动", "中剧/动漫"], "community_origin": "community"},
    "tmdb_scraper": {"author": "TMDB 官方接口", "version": "2.1.0", "tags": ["v3/v4 Bearer", "中文高清", "可选"], "community_origin": "official"},
}

for _plugin_item in CINEMA_SOURCE_PLUGINS:
    _pid = _plugin_item["id"]
    _meta = _PLUGIN_COMMUNITY_META.get(_pid) or {}
    _is_global = _plugin_item.get("region") == "global"
    _plugin_item.setdefault("author", _meta.get("author") or ("ECHO 海外精选" if _is_global else "ECHO 官方认证"))
    _plugin_item.setdefault("version", _meta.get("version") or "1.0.0")
    _plugin_item.setdefault("verified", True)
    _plugin_item.setdefault("community_origin", _meta.get("community_origin") or "official")
    _plugin_item.setdefault("is_custom", False)
    _plugin_item.setdefault("art_url", f"/api/appliance/cinema/channel-art/{_pid}?v=2")
    if _pid in _CHANNEL_ART_THEMES:
        _plugin_item.setdefault("accent", _CHANNEL_ART_THEMES[_pid]["accent"])
    else:
        _plugin_item.setdefault("accent", "#38bdf8")
    if "tags" not in _plugin_item:
        if _meta.get("tags"):
            _plugin_item["tags"] = list(_meta["tags"])
        else:
            _default_tags = [str(_plugin_item.get("badge") or "正版剧场")]
            _default_tags.append("海外大屏" if _is_global else "扫码持久登录")
            _plugin_item["tags"] = _default_tags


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
