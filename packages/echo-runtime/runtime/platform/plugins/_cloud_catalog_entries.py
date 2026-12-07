"""Built-in remote surface and workbench catalog entries."""

from typing import Any

_REMOTE_SURFACE_PLUGINS: tuple[dict[str, Any], ...] = (
    {
        "id": "codex_echo-android",
        "plugin": "echo-android",
        "source": "echo",
        "kind": "plugin",
        "name": "Android Control",
        "name_zh": "安卓控制",
        "description": "按需启用 30 项手机接口：截图、点击、输入及浏览器操作。需要连接 Echo Android 客户端。",
        "category": "Productivity",
        "author": "ECHO",
        "version": "1.0.0",
        "icon": "./assets/icon.svg",
        "capabilities": ["android"],
        "install": {"kind": "codex-plugin", "plugin_id": "echo-android"},
    },
    {
        "id": "codex_echo-ios",
        "plugin": "echo-ios",
        "source": "echo",
        "kind": "plugin",
        "name": "iOS Control",
        "name_zh": "iOS 控制",
        "description": "按需启用 13 项 iPhone/iPad 接口。需要已配置 WebDriverAgent 的设备。",
        "category": "Productivity",
        "author": "ECHO",
        "version": "1.0.0",
        "icon": "./assets/icon.svg",
        "capabilities": ["ios"],
        "install": {"kind": "codex-plugin", "plugin_id": "echo-ios"},
    },
)

_WORKBENCH_APPS: tuple[dict[str, Any], ...] = (
    {
        "id": "workbench_projects",
        "plugin": "projects",
        "source": "echo",
        "kind": "workbench",
        "name": "Project Management",
        "name_zh": "项目管理",
        "description": "里程碑、风险与项目协作",
        "category": "workbench",
        "author": "Echo",
        "version": "1.1.0",
        "release_summary": "1.1.0：ECHO 新视觉：状态、健康与优先级使用统一状态色，项目图标改为线条图标。",
        "removable": True,
        "data_policies": ["keep"],
    },
    {
        "id": "workbench_design",
        "plugin": "design",
        "source": "echo",
        "kind": "workbench",
        "name": "Design Canvas",
        "name_zh": "设计画布",
        "description": "视觉创作、素材编排与设计工作流",
        "category": "workbench",
        "author": "Echo",
        "version": "1.1.0",
        "release_summary": "1.1.0：ECHO 新视觉：设计画布、节点与轨道配色统一。",
    },
    {
        "id": "workbench_narrative",
        "plugin": "narrative_studio",
        "source": "echo",
        "kind": "workbench",
        "name": "Narrative Studio",
        "name_zh": "叙事工坊",
        "description": "角色、世界观、剧情线与叙事资产的统一创作工作台",
        "category": "workbench",
        "author": "Echo",
        "version": "0.3.0",
        "release_summary": "0.3.0：ECHO 新视觉：候选、错误与正典状态配色统一。",
        "runtime_plugin": "narrative_studio",
        "removable": True,
        "data_policies": ["keep", "trash"],
    },
    {
        "id": "workbench_intelligence",
        "plugin": "intelligence",
        "source": "echo",
        "kind": "workbench",
        "name": "Intelligence",
        "name_zh": "自动化",
        "description": "持续跟踪主题与情报",
        "category": "workbench",
        "author": "Echo",
        "version": "1.1.0",
        "release_summary": "1.1.0：ECHO 新视觉：统一配色、字号与加载样式。",
    },
    {
        "id": "workbench_community",
        "plugin": "community",
        "source": "echo",
        "kind": "workbench",
        "name": "Square",
        "name_zh": "广场",
        "description": "大家分享的玩法、技能与应用",
        "category": "workbench",
        "author": "Echo",
        "version": "1.1.0",
        "release_summary": "1.1.0：发现社区更名为广场，读取与手机相同的真实内容，不再显示示例帖。",
    },
)

_FACTORY_WORKBENCH_APPS_BY_ID = {
    str(item["id"]): item for item in _WORKBENCH_APPS if item.get("factory_seed")
}

_FACTORY_WORKBENCH_PLUGINS = frozenset(
    str(item["plugin"]) for item in _FACTORY_WORKBENCH_APPS_BY_ID.values()
)
