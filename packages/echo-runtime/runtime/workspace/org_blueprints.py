"""Prebuilt enterprise organization blueprint templates."""

from __future__ import annotations

from typing import Any

from runtime.workspace.org_store import OrgStore

ORG_BLUEPRINTS: tuple[dict[str, Any], ...] = (
    {
        "id": "engineering_team",
        "name": "全栈研发团队",
        "description": "研发/产品/运维三部门 + 核心协同频道 + 工程型 AI 角色分工",
        "departments": [
            {"name": "研发部"},
            {"name": "产品与设计"},
            {"name": "质量与运维"},
        ],
        "channels": [
            {"name": "研发总频道", "department": "研发部"},
            {"name": "架构与评审", "department": "研发部"},
            {"name": "线上运维", "department": "质量与运维"},
        ],
        "agents": [
            {
                "id": "engineer",
                "display_name": "Engineer",
                "department": "研发部",
                "title": "全栈工程师",
            },
            {
                "id": "architect",
                "display_name": "Architect",
                "department": "研发部",
                "title": "系统架构师",
            },
            {"id": "qa", "display_name": "QA", "department": "质量与运维", "title": "质量保障"},
        ],
    },
    {
        "id": "growth_studio",
        "name": "内容与增长工作室",
        "description": "策划/视觉/增长三部门 + 选题审核频道 + 内容增长 AI 班底",
        "departments": [
            {"name": "内容策划"},
            {"name": "视觉与媒体"},
            {"name": "增长运营"},
        ],
        "channels": [
            {"name": "选题排期", "department": "内容策划"},
            {"name": "内容审核", "department": "视觉与媒体"},
            {"name": "增长复盘", "department": "增长运营"},
        ],
        "agents": [
            {
                "id": "writer",
                "display_name": "Writer",
                "department": "内容策划",
                "title": "主笔策划",
            },
            {
                "id": "designer",
                "display_name": "Designer",
                "department": "视觉与媒体",
                "title": "视觉设计",
            },
            {
                "id": "analyst",
                "display_name": "Analyst",
                "department": "增长运营",
                "title": "增长分析",
            },
        ],
    },
    {
        "id": "solo_ai_company",
        "name": "一人 AI 超级公司",
        "description": "覆盖日程参谋、产品交付与商务客服的极简个人企业组织",
        "departments": [
            {"name": "战略与日程"},
            {"name": "产品与交付"},
            {"name": "商务与客服"},
        ],
        "channels": [
            {"name": "每日简报", "department": "战略与日程"},
            {"name": "自动化流水线", "department": "产品与交付"},
            {"name": "客户草稿审批", "department": "商务与客服"},
        ],
        "agents": [
            {
                "id": "echo",
                "display_name": "Echo",
                "department": "战略与日程",
                "title": "总参谋助理",
            },
            {
                "id": "engineer",
                "display_name": "Engineer",
                "department": "产品与交付",
                "title": "自动交付",
            },
        ],
    },
)


def list_org_blueprints() -> list[dict[str, Any]]:
    """Return UI-friendly metadata for all available organization blueprints."""
    return [
        {
            "id": bp["id"],
            "name": bp["name"],
            "description": bp["description"],
            "department_count": len(bp["departments"]),
            "channel_count": len(bp["channels"]),
            "agent_count": len(bp["agents"]),
            "departments": [d["name"] for d in bp["departments"]],
            "channels": [c["name"] for c in bp["channels"]],
        }
        for bp in ORG_BLUEPRINTS
    ]


def apply_org_blueprint(
    store: OrgStore,
    org_id: str,
    blueprint_id: str,
    *,
    actor_id: str = "",
    agent_ids: list[str] | None = None,
) -> dict[str, Any]:
    """Idempotently provision departments, channels, and AI members from a blueprint."""
    bp = next((item for item in ORG_BLUEPRINTS if item["id"] == blueprint_id), None)
    if bp is None:
        raise ValueError(f"unknown organization blueprint: {blueprint_id!r}")
    if store.get_organization(org_id) is None:
        raise ValueError(f"organization {org_id!r} does not exist")

    existing_depts = {d.name: d for d in store.list_departments(org_id)}
    dept_created = 0
    for dspec in bp["departments"]:
        dname = dspec["name"]
        if dname not in existing_depts:
            existing_depts[dname] = store.create_department(org_id=org_id, name=dname)
            dept_created += 1

    existing_channels = {c.name: c for c in store.list_channels(org_id)}
    chan_created = 0
    for cspec in bp["channels"]:
        cname = cspec["name"]
        dept = existing_depts.get(cspec.get("department", ""))
        if cname not in existing_channels:
            ch = store.create_channel(
                org_id=org_id,
                name=cname,
                department_id=dept.id if dept else None,
            )
            existing_channels[cname] = ch
            chan_created += 1
            if actor_id:
                store.add_channel_member(ch.id, actor_id, role="owner")

    existing_members = {m.member_id for m in store.list_org_members(org_id)}
    agent_specs: list[dict[str, str]] = (
        [
            {"id": aid.strip(), "display_name": aid.strip(), "department": "", "title": "AI 成员"}
            for aid in agent_ids
            if aid and aid.strip()
        ]
        if agent_ids is not None
        else list(bp["agents"])
    )

    agents_added = 0
    for aspec in agent_specs:
        aid = aspec["id"]
        dept = existing_depts.get(aspec.get("department", ""))
        if aid not in existing_members:
            store.add_org_member(
                org_id,
                aid,
                kind="agent",
                role="member",
                display_name=aspec.get("display_name") or aid,
                department_id=dept.id if dept else None,
                title=aspec.get("title") or "",
            )
            existing_members.add(aid)
            agents_added += 1
        for ch in existing_channels.values():
            if not dept or ch.department_id == dept.id:
                store.add_channel_member(ch.id, aid, role="member")

    return {
        "blueprint_id": bp["id"],
        "departments_created": dept_created,
        "channels_created": chan_created,
        "agents_added": agents_added,
    }


__all__ = ["ORG_BLUEPRINTS", "apply_org_blueprint", "list_org_blueprints"]
