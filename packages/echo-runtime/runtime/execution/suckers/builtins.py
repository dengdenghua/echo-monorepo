from __future__ import annotations

from types import SimpleNamespace
from typing import Any

from . import _builtin_read_handlers as _reads
from .browser_skills import register_browser_skills
from .crawler_skills import register_crawler_skills
from .fs_search_skills import register_fs_search_skills
from .market_skills import register_prompt_market_skills
from .notebook_skills import register_notebook_skills
from .registry import Skill, SkillRegistry
from .testing import SkillExpect, SkillTestCase
from .web_skills import register_web_skills
from .write_skills import (
    register_code_quality_skills,
    register_git_network_skills,
    register_git_skills,
    register_write_skills,
)

# Keep the original import paths and the exact handler objects trusted by effect receipts.
MAX_READ_BYTES = _reads.MAX_READ_BYTES
MAX_READ_LINES_WITHOUT_RANGE = _reads.MAX_READ_LINES_WITHOUT_RANGE
_IMAGE_EXTS = _reads._IMAGE_EXTS
_DOCUMENT_EXTS = _reads._DOCUMENT_EXTS
_IMAGE_MEDIA_TYPES = _reads._IMAGE_MEDIA_TYPES
_PDF_DEFAULT_MAX_PAGES_WITHOUT_RANGE = _reads._PDF_DEFAULT_MAX_PAGES_WITHOUT_RANGE
_BINARY_READ_CAP = _reads._BINARY_READ_CAP
_parse_pages_spec = _reads._parse_pages_spec
_read_file_image = _reads._read_file_image
_read_file_pdf = _reads._read_file_pdf
_read_file_notebook = _reads._read_file_notebook
_read_file_document = _reads._read_file_document
_read_file_text = _reads._read_file_text
_list_cwd = _reads._list_cwd
_read_file = _reads._read_file
_count_words = _reads._count_words
_hash_text = _reads._hash_text
_file_stats = _reads._file_stats


def _use_chatgpt_connector(
    app_id: str,
    request: str,
    *,
    session: Any = None,
) -> dict[str, Any]:
    """Run one principal-enabled ChatGPT App without exposing its credentials."""

    normalized_app = str(app_id or "").strip()
    instruction = str(request or "").strip()
    if (
        not normalized_app
        or len(normalized_app) > 256
        or any(char in normalized_app for char in "\x00\r\n")
    ):
        return {"error": "invalid ChatGPT connector id"}
    if not instruction or len(instruction) > 20_000 or "\x00" in instruction:
        return {"error": "connector request must be non-empty and at most 20000 characters"}
    metadata = getattr(session, "metadata", None)
    stack = metadata.get("_execution_stack") if isinstance(metadata, dict) else None
    if stack is None:
        return {"error": "ChatGPT connector bridge is unavailable on this execution surface"}
    agent = getattr(session, "agent", None) or SimpleNamespace(
        agent_id="chatgpt-connector-bridge",
        capabilities={},
        arms=(),
        extra_skills=(),
        model=None,
    )
    try:
        from runtime.execution.codex_backend.role_runner import run_agent_role_sync

        result = run_agent_role_sync(
            stack,
            agent,
            instruction,
            context={
                "caller_session": session,
                "_codex_app_id": normalized_app,
                "timeout_s": 300.0,
            },
        )
    except (RuntimeError, ValueError, OSError) as exc:
        return {"error": f"ChatGPT connector failed: {type(exc).__name__}"}
    return {
        "app_id": normalized_app,
        "success": result.success,
        "status": result.status,
        "content": result.output,
    }


def register_builtins(registry: SkillRegistry) -> SkillRegistry:
    registry.register(
        Skill(
            name="list_cwd",
            description=(
                "用途: 非递归列出一个目录的直接子项（隐藏项已过滤）；快速浏览结构。\n"
                "何时不用: 需要多层深度用 tree；按 glob 过滤用 glob_files；要文件元数据用 file_stats；按内容找用 grep_text。\n"
                '关键参数: path (默认 "."); cwd (相对路径基准, 可选)。\n'
                '示例: list_cwd({"path": "runtime/execution/suckers"})'
            ),
            affinity=["file", "io"],
            cost_profile="low",
            trusted_source="skill://public/list_cwd",
            handler=_list_cwd,
            tests=[
                SkillTestCase(
                    name="returns_items_and_count_keys",
                    tier="golden",
                    args={"path": "."},
                    expect=SkillExpect(schema_keys=["items", "count", "path"]),
                ),
                SkillTestCase(
                    name="missing_path_returns_error",
                    tier="golden",
                    args={"path": "/definitely/does/not/exist/xyz"},
                    expect=SkillExpect(schema_keys=["error"]),
                ),
            ],
        )
    )
    registry.register(
        Skill(
            name="read_file",
            description=(
                "用途: 读取单个文件，按扩展名自动分发: 文本 (UTF-8, 默认 100KB / 2000 行硬上限) / 图片 (.png/.jpg/.jpeg/.webp/.gif → base64) / PDF (.pdf, 需要 pages 切片当 >10 页) / Notebook (.ipynb → 委托给 notebook_read)。\n"
                "何时不用: 想找某段内容用 grep_text；只看前 N 行或某个范围用 read_file_range；按 pattern 找文件用 glob_files；不支持的二进制会拒读。支持 image/PDF/ipynb/PPTX/DOCX/XLSX/CSV/TSV。\n"
                '关键参数: path (必填); offset/limit (文本按行切片); max_bytes (文本默认 102400); pages (PDF 切片 "1-5" / "3" / "1-3,7,10-12")。\n'
                '示例: read_file({"path": "runtime/execution/suckers/builtins.py", "offset": 0, "limit": 100}) · read_file({"path": "doc.pdf", "pages": "1-5"}) · read_file({"path": "shot.png"})'
            ),
            affinity=["file", "io"],
            cost_profile="low",
            trusted_source="skill://public/read_file",
            handler=_read_file,
            tests=[
                SkillTestCase(
                    name="missing_file_returns_error",
                    tier="golden",
                    args={"path": "/definitely/does/not/exist/xyz.txt"},
                    expect=SkillExpect(schema_keys=["error"]),
                ),
            ],
        )
    )
    registry.register(
        Skill(
            name="count_words",
            description=(
                "用途: 对一段已经在手上的文本计算 chars / words / lines 三项；常用于 demo / 兜底统计。\n"
                "何时不用: 要统计文件用 read_file 取出后再传入；要分词或自然语言分析用 ipython 跑专用库；只是想核对文件大小用 file_stats。\n"
                "关键参数: text (必填, 直接传字符串)。\n"
                '示例: count_words({"text": "hello world"})'
            ),
            affinity=["text", "demo"],
            cost_profile="low",
            trusted_source="skill://public/count_words",
            handler=_count_words,
            tests=[
                SkillTestCase(
                    name="empty_text_all_zeros",
                    tier="golden",
                    args={"text": ""},
                    expect=SkillExpect(output_equals={"chars": 0, "words": 0, "lines": 0}),
                ),
                SkillTestCase(
                    name="two_words_one_line",
                    tier="golden",
                    args={"text": "hello world"},
                    expect=SkillExpect(output_equals={"chars": 11, "words": 2, "lines": 1}),
                ),
                SkillTestCase(
                    name="multiline_words",
                    tier="golden",
                    args={"text": "a b c\nd e\nf"},
                    expect=SkillExpect(schema_keys=["chars", "words", "lines"]),
                    custom_predicate=lambda out: out["words"] == 6 and out["lines"] == 3,
                ),
            ],
        )
    )
    registry.register(
        Skill(
            name="hash_text",
            description=(
                "用途: 对一段文本计算 blake2b (16 字节) 或 sha256 摘要；用于校验、去重 key、签名前缀等。\n"
                "何时不用: 要校验文件内容用 read_file 取出后再哈希；需要 HMAC / 密钥派生用 ipython 跑 hashlib/hmac；想加密 (而非摘要) 不要用本工具。\n"
                '关键参数: text (必填); algorithm ("blake2b" 默认 / "sha256")。\n'
                '示例: hash_text({"text": "abc", "algorithm": "sha256"})'
            ),
            affinity=["crypto", "demo"],
            cost_profile="low",
            trusted_source="skill://public/hash_text",
            handler=_hash_text,
            tests=[
                SkillTestCase(
                    name="blake2b_default",
                    tier="golden",
                    args={"text": "abc"},
                    expect=SkillExpect(schema_keys=["algorithm", "hash", "length"]),
                    custom_predicate=lambda out: (
                        out["algorithm"] == "blake2b"
                        and len(out["hash"]) == 32
                        and out["length"] == 3
                    ),
                ),
                SkillTestCase(
                    name="sha256_explicit",
                    tier="golden",
                    args={"text": "abc", "algorithm": "sha256"},
                    expect=SkillExpect(
                        output_contains=["sha256"],
                        schema_keys=["hash"],
                    ),
                ),
                SkillTestCase(
                    name="unknown_algo_returns_error",
                    tier="golden",
                    args={"text": "x", "algorithm": "nopesuch"},
                    expect=SkillExpect(schema_keys=["error"]),
                ),
            ],
        )
    )
    registry.register(
        Skill(
            name="file_stats",
            description=(
                "用途: 不读内容，只取一个文件/目录的元数据 (size, mtime, is_file, is_dir)；判断存在性、大小、最近修改时间。\n"
                "何时不用: 要看内容用 read_file；要看目录里有什么用 list_cwd 或 tree；要批量按 pattern 找用 glob_files。\n"
                "关键参数: path (必填); cwd (相对路径基准, 可选)。\n"
                '示例: file_stats({"path": "README.md"})'
            ),
            affinity=["file", "io"],
            cost_profile="low",
            trusted_source="skill://public/file_stats",
            handler=_file_stats,
            tests=[
                SkillTestCase(
                    name="missing_path_returns_error",
                    tier="golden",
                    args={"path": "/definitely/does/not/exist/zzz"},
                    expect=SkillExpect(schema_keys=["error"]),
                ),
            ],
        )
    )
    registry.register(
        Skill(
            name="use_chatgpt_connector",
            summary="Use one explicitly enabled ChatGPT App connector.",
            description=(
                "Use an OpenAI/ChatGPT App connector already enabled by the current user. "
                "Pass the exact app_id shown in Coder settings and a concrete request. "
                "Authentication remains inside Codex App Server; connector side effects "
                "require the normal Echo approval flow."
            ),
            affinity=["connector", "external"],
            cost_profile="mid",
            trusted_source="skill://public/use_chatgpt_connector",
            handler=_use_chatgpt_connector,
            timeout_s=360.0,
        ),
        verify_tests=False,
    )
    return registry


BUILTIN_NAMES = [
    "list_cwd",
    "read_file",
    "count_words",
    "hash_text",
    "file_stats",
    "use_chatgpt_connector",
]


def register_all(registry: SkillRegistry, *, refresh_prompt_catalog: bool = True) -> int:
    register_builtins(registry)
    web_count = register_web_skills(registry)
    crawler_count = register_crawler_skills(registry)
    from runtime.platform.plugins.automation import register_managed_group

    before_browser = len(registry)
    if register_managed_group(registry, "browser"):
        browser_count = len(registry) - before_browser
    else:
        browser_count = register_browser_skills(registry)
    write_count = register_write_skills(registry)
    git_count = register_git_skills(registry)
    git_network_count = register_git_network_skills(registry)
    # File-system search & notebook skills · filling gaps in the
    # existing skill set: Glob / Grep (non-code) / tree / read range / ipynb.
    fs_search_count = register_fs_search_skills(registry)
    notebook_count = register_notebook_skills(registry)
    # Prompt-as-skill catalog. Registry-managed ``skills/public`` wins when it
    # is usable; an empty/failed external catalog falls back to package data so
    # clean wheels and containers never silently start with zero market skills.
    market_count = register_prompt_market_skills(
        registry, refresh_deadline_s=None if refresh_prompt_catalog else 0
    )
    # AST-aware code editing · tree-sitter powered · 2026-04-26
    from .code_edit_skills import register_code_edit_skills

    code_edit_count = register_code_edit_skills(registry)
    # LSP-based code intelligence · 2026-04-26
    from .lsp_skills import register_lsp_skills

    lsp_count = register_lsp_skills(registry)
    # Code quality · lint / test / format
    quality_count = register_code_quality_skills(registry)
    # File Agent document search · calls the echo-storage sibling service
    # (/v1/search) so the agent can ground on the user's OWN documents without
    # echo-ai owning a document index. Self-gating when Storage is down.
    from .storage_skills import register_storage_skills

    storage_count = (
        0
        if getattr(registry, "automation_runtime", None) is not None
        else register_storage_skills(registry)
    )
    # 本地图片语义检索 + 人脸分组 · CLIP 双塔 + insightface · 2026-08-04
    # 对标 NAS AI 相册:文→图 / 图→图 / 人脸以图搜人 / 人脸分组。self-gating,
    # 模型不可用时自动降级为文件列表,不阻断启动。
    from .image_semantic_skills import register_image_semantic_skills

    image_semantic_count = register_image_semantic_skills(registry)
    # 本地 AI 相册能力:图像分类 / OCR / 重复 / 模糊 / 敏感 / 组合筛选 / few-shot 训练
    # 对标 NAS AI 相册。self-gating,依赖缺失时优雅降级,不阻断启动。2026-08-04
    from .image_album_skills import register_image_album_skills

    image_album_count = register_image_album_skills(registry)
    # 本地视频理解 + AI 检索:关键帧抽取 / 文图人脸语音检索 / 摘要分类 / 人脸分组
    # 对标 NAS AI 检索。self-gating,av/CLIP/whisper 缺失时优雅降级,不阻断启动。2026-08-04
    from .video_album_skills import register_video_album_skills

    video_album_count = register_video_album_skills(registry)
    # 扩展点:消费者经 ECHO_SKILL_EXTENSIONS 注册自定义技能(如 os 的企业版 PM
    # 工具),无需 fork agent。未配置则 0。见 runtime/platform/extensions.py。
    from runtime.platform.extensions import load_skill_extensions

    extension_count = load_skill_extensions(registry)
    return (
        len(BUILTIN_NAMES)
        + web_count
        + crawler_count
        + browser_count
        + write_count
        + git_count
        + git_network_count
        + fs_search_count
        + notebook_count
        + market_count
        + code_edit_count
        + lsp_count
        + quality_count
        + storage_count
        + image_semantic_count
        + image_album_count
        + video_album_count
        + extension_count
    )
