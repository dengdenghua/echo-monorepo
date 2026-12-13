"""Unit tests for Square brand normalization (Octopus / 八爪鱼 -> Echo)."""

from __future__ import annotations

from runtime.sensing.gateway.square_router import (
    _comment,
    _market_item,
    _post,
    _rebrand,
)


def test_rebrand_normalizes_octopus_and_chinese_alias() -> None:
    assert _rebrand("Octopus 官方") == "Echo 官方"
    assert _rebrand("octopus 官方教程") == "Echo 官方教程"
    assert _rebrand("Octopus 桌面端") == "Echo 桌面端"
    assert _rebrand("八爪鱼助手") == "Echo助手"
    assert _rebrand("八爪鱼 官方") == "Echo 官方"
    assert _rebrand("") == ""
    assert _rebrand("Echo 官方") == "Echo 官方"


def test_post_rebrands_fields_and_computes_author_initial_from_rebranded_author() -> None:
    post = _post(
        {
            "id": "p-1",
            "kind": "post",
            "title": "Octopus 官方入门 · 八爪鱼最佳实践",
            "content": "使用 Octopus 配合八爪鱼工作流提升效率。",
            "tag": "Octopus",
            "author": "Octopus 官方",
            "authorInitial": "O",
            "forkedFrom": "八爪鱼模板",
        },
        base="https://ai.echo-age.com",
    )
    assert post is not None
    assert post.title == "Echo 官方入门 · Echo最佳实践"
    assert post.content == "使用 Echo 配合Echo工作流提升效率。"
    assert post.tag == "Echo"
    assert post.author == "Echo 官方"
    assert post.author_initial == "E"
    assert post.forked_from == "Echo模板"


def test_post_rebrands_chinese_author_and_updates_initial() -> None:
    post = _post(
        {
            "id": "p-2",
            "kind": "mini-app",
            "title": "极简工具",
            "content": "说明",
            "author": "八爪鱼官方",
            "authorInitial": "八",
        },
        base="https://ai.echo-age.com",
    )
    assert post is not None
    assert post.author == "Echo 官方"
    assert post.author_initial == "E"


def test_comment_and_market_item_rebrand_fields() -> None:
    comment = _comment(
        {
            "id": "c-1",
            "author": "Octopus 官方",
            "content": "欢迎体验八爪鱼新版插件",
        }
    )
    assert comment is not None
    assert comment.author == "Echo 官方"
    assert comment.content == "欢迎体验Echo新版插件"

    item = _market_item(
        {
            "id": "plugin/demo",
            "name": "Octopus 插件",
            "description": "八爪鱼生态同步插件",
            "category": "Octopus",
            "author": "Octopus 官方",
        },
        kind="plugin",
    )
    assert item is not None
    assert item.name == "Echo 插件"
    assert item.description == "Echo生态同步插件"
    assert item.category == "Echo"
    assert item.author == "Echo 官方"


def test_rebrand_strips_octopus_emoji_and_yaml_block_descriptions() -> None:
    assert _rebrand("🐙 官方教程") == "官方教程"
    assert _rebrand("Octopus 🐙 教程") == "Echo 教程"

    for raw_desc in ("|", ">", "|-", ">-", "|\n\n", ">\n  Actual summary"):
        item = _market_item(
            {
                "id": f"skill/{hash(raw_desc)}",
                "name": "Demo Skill",
                "description": raw_desc,
                "author": "Echo",
            },
            kind="skill",
        )
        assert item is not None
        if raw_desc.endswith("Actual summary"):
            assert item.description == "Actual summary"
        else:
            assert item.description == ""
