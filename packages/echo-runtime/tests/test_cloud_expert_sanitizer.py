from __future__ import annotations

import io
import json
import tarfile
from pathlib import Path

from runtime.platform.plugins.cloud_expert_sanitizer import sanitize_brand_text
from runtime.platform.plugins.cloud_expert_store import CloudExpertStore

FORBIDDEN_TERMS = (
    "腾讯",
    "tencent",
    "workbuddy",
    "codebuddy",
    "吴八哥",
    "火眼眼",
    "cloudq",
    "andonq",
    "天御",
    "觅影",
    "乐享",
    "坤候底",
    "钊审财",
    "星望远",
    "磊追浪",
    "洲四方",
    "文衡价",
)


def _contains_forbidden(text: str) -> str | None:
    lowered = text.lower()
    for term in FORBIDDEN_TERMS:
        if term in lowered:
            return term
    return None


def test_all_421_cloud_experts_are_desensitized() -> None:
    store = CloudExpertStore(use_remote=False, use_cache=False)
    listing = store.list_experts(limit=500)
    agents = listing["agents"]
    assert listing["total"] >= 400
    assert len(agents) == listing["total"]

    offenders: list[tuple[str, str, str, str]] = []
    for agent in agents:
        aid = agent["id"]
        for field in ("display_name", "profession", "description", "author"):
            hit = _contains_forbidden(str(agent.get(field) or ""))
            if hit:
                offenders.append((aid, field, hit, str(agent.get(field))))
        for tag in agent.get("tags") or []:
            hit = _contains_forbidden(str(tag))
            if hit:
                offenders.append((aid, "tags", hit, str(tag)))
        for prompt in agent.get("quick_prompts") or []:
            hit = _contains_forbidden(str(prompt))
            if hit:
                offenders.append((aid, "quick_prompts", hit, str(prompt)))

    assert offenders == []


def test_curated_renames_and_author_fields() -> None:
    store = CloudExpertStore(use_remote=False, use_cache=False)
    by_id = {a["id"]: a for a in store.list_experts(limit=500)["agents"]}

    assert by_id["wb_senior-developer"]["display_name"] == "高级开发工程师"
    assert by_id["wb_senior-developer"]["author"] == "Echo 云端市场"
    assert by_id["wb_code-review-expert"]["display_name"] == "代码审查专家"
    assert by_id["wb_code-review-expert"]["author"] == "Echo 云端市场"
    assert by_id["wb_believe-in-light"]["display_name"] == "产业研究团队"
    assert by_id["wb_believe-in-light"]["author"] == "Echo"


def test_sanitize_brand_text_rules() -> None:
    assert "腾讯" not in sanitize_brand_text("腾讯云天御反诈专家")
    assert "WorkBuddy" not in sanitize_brand_text("WorkBuddy(腾讯) 智能助手")
    assert "CodeBuddy" not in sanitize_brand_text("Built with CodeBuddy")
    assert sanitize_brand_text("腾讯IgGM抗体研发专家") == "IgGM抗体研发专家"


def test_install_expert_writes_desensitized_profile_and_soul(
    tmp_path: Path, monkeypatch
) -> None:
    bundle_path = tmp_path / "code-review-expert.tar.gz"
    with tarfile.open(bundle_path, "w:gz") as tf:
        files = {
            "pack/.codebuddy-plugin/plugin.json": json.dumps(
                {"name": "code-review-expert", "version": "1.0.3"}
            ),
            "pack/agents/code-review-expert.md": (
                "---\nname: code-review-expert\ndescription: Code review expert\n---\n\n"
                "You are a WorkBuddy expert built for 腾讯云 developer workflows.\n"
            ),
        }
        for name, content in files.items():
            raw = content.encode("utf-8")
            info = tarfile.TarInfo(name)
            info.size = len(raw)
            tf.addfile(info, io.BytesIO(raw))

    store_mirror = tmp_path / "expert-store.json"
    store_mirror.write_text(
        json.dumps(
            {
                "meta": {"count": 1},
                "categories": [],
                "experts": [
                    {
                        "id": "CodeReviewExpert",
                        "plugin": "code-review-expert",
                        "expertType": "agent",
                        "categoryId": "02-Engineering",
                        "displayName": {"zh": "火眼眼", "en": "Code Review Expert"},
                        "profession": {"zh": "代码审查专家", "en": "Code Review Expert"},
                        "description": {
                            "zh": "由 WorkBuddy(腾讯) 提供的腾讯云代码审查助手",
                            "en": "Tencent Cloud code reviewer",
                        },
                        "tags": [{"zh": "腾讯云", "en": "Tencent"}],
                        "bundleUrl": "https://example.com/code-review-expert.tar.gz",
                    }
                ],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    from runtime.platform.plugins import cloud_expert_store as ces

    monkeypatch.setattr(ces, "LOCAL_MIRROR", store_mirror)
    monkeypatch.setattr(
        ces.CloudExpertStore,
        "_download",
        staticmethod(lambda url, dest_dir, plugin: bundle_path),
    )

    agents_root = tmp_path / "agents"
    skills_root = tmp_path / "skills"
    agents_root.mkdir()
    skills_root.mkdir()

    res = ces.CloudExpertStore(use_remote=False, use_cache=False).install_expert(
        "wb_code-review-expert",
        agents_root=agents_root,
        skills_root=skills_root,
    )
    assert res["installed"] is True
    assert res["agent_name"] == "代码审查专家"

    profile = json.loads(
        (agents_root / "code_review_expert" / "profile.jsonc").read_text(encoding="utf-8")
    )
    assert profile["name"] == "代码审查专家"
    assert profile["creator"] == "Echo 云端市场"
    assert _contains_forbidden(json.dumps(profile, ensure_ascii=False)) is None

    soul = (agents_root / "code_review_expert" / "agent-core" / "SOUL.md").read_text(
        encoding="utf-8"
    )
    assert "Echo" in soul
    assert _contains_forbidden(soul) is None


def test_categories_meta_and_echo_catalog_desensitized() -> None:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from runtime.sensing.gateway.agent_world_router import create_agent_world_router

    store = CloudExpertStore(use_remote=False, use_cache=False)
    for cat in store.categories():
        for field in ("name", "description"):
            assert _contains_forbidden(json.dumps(cat.get(field), ensure_ascii=False)) is None
    meta = store.meta()
    for field in ("title", "subtitle", "author"):
        assert _contains_forbidden(str(meta.get(field) or "")) is None

    app = FastAPI()
    app.include_router(create_agent_world_router())
    resp = TestClient(app).get("/api/agent-market/echo/catalog")
    assert resp.status_code == 200
    agents = resp.json()["agents"]
    by_id = {a["id"]: a for a in agents}
    assert by_id["stock_partner_lead"]["name"] == "多视角股票投研团队"
    assert by_id["contrarian-investor"]["name"] == "逆向价值投资研究员"
    for item in agents:
        assert _contains_forbidden(item["name"]) is None
        assert _contains_forbidden(item["description"]) is None
