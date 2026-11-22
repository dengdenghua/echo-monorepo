# Echo AI × Echo OS Monorepo Convergence Audit

- Generated at: `2026-11-22T06:18:38.378330+00:00`
- Source `echo-ai`: `E:\AGENT\echo-ai` (11589 tracked files)
- Source `echo-os`: `E:\AGENT\echo-os` (9356 tracked files)

## 1. Dual-Repo Baseline Summary

- Shared paths: **5593** (`2942` identical, **2651** diverged)
- `runtime/`: 2456 shared (`1771` identical, `23` format/comment-only, `14` non-py, **276** ai-newer, **44** os-newer, **328** both-recent <=14d)
- `echo-os` only `runtime/`: **721** (`668` redundant `all_skills`, **53** core modules migrated into Monorepo `packages/echo-runtime/runtime`)
- `echo-ai` only `runtime/`: **437**
- `frontend/src/`: 1119 shared (`392` identical, **727** diverged; `646` os-only, `802` ai-only)
- `tests/`: 1098 shared (**871** diverged)

## 2. Pre-Convergence `appliance/agent_api/contract.py` Probe Against `echo-ai/runtime`

- Result before convergence: **38 / 51** symbols compatible (**13** gaps)

| Domain | Label | Module.Symbol | Gap Reason |
|---|---|---|---|
| `auth` | `password_hash` | `runtime.adapters.integrations.local_auth.passwords.hash_password` | `ModuleNotFoundError: No module named 'runtime.adapters.integrations.local_auth.passwords'` |
| `auth` | `password_verify` | `runtime.adapters.integrations.local_auth.passwords.verify_password` | `ModuleNotFoundError: No module named 'runtime.adapters.integrations.local_auth.passwords'` |
| `auth` | `legacy_session_cookie` | `runtime.safety.auth.principal.LEGACY_SESSION_COOKIE_NAME` | `AttributeError: module 'runtime.safety.auth.principal' has no attribute 'LEGACY_SESSION_COOKIE_NAME'` |
| `tasks` | `approval_block_reason` | `runtime.platform.process._task_approval_identity.approval_block_reason` | `AttributeError: module 'runtime.platform.process._task_approval_identity' has no attribute 'approval_block_reason'` |
| `images` | `build_index` | `runtime.memory.hemolymph.image_semantic_index.build_index` | `TypeError: Descriptors cannot be created directly.
If this call came from a _pb2.py file, your generated code is out of date and must be regenerated with protoc >= 3.19.0.
If you cannot immediately regenerate your protos, some other possible workarounds are:
 1. Downgrade the protobuf package to 3.20.x or lower.
 2. Set PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION=python (but this will use pure-Python parsing and will be much slower).

More information: https://developers.google.com/protocol-buffers/docs/news/2022-05-06#python-updates` |
| `images` | `search` | `runtime.memory.hemolymph.image_semantic_index.search_by_text` | `TypeError: Descriptors cannot be created directly.
If this call came from a _pb2.py file, your generated code is out of date and must be regenerated with protoc >= 3.19.0.
If you cannot immediately regenerate your protos, some other possible workarounds are:
 1. Downgrade the protobuf package to 3.20.x or lower.
 2. Set PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION=python (but this will use pure-Python parsing and will be much slower).

More information: https://developers.google.com/protocol-buffers/docs/news/2022-05-06#python-updates` |
| `images` | `safe_iterator_seam` | `runtime.memory.hemolymph.image_semantic_index._iter_images` | `TypeError: Descriptors cannot be created directly.
If this call came from a _pb2.py file, your generated code is out of date and must be regenerated with protoc >= 3.19.0.
If you cannot immediately regenerate your protos, some other possible workarounds are:
 1. Downgrade the protobuf package to 3.20.x or lower.
 2. Set PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION=python (but this will use pure-Python parsing and will be much slower).

More information: https://developers.google.com/protocol-buffers/docs/news/2022-05-06#python-updates` |
| `images` | `safe_image_loader` | `runtime.memory.hemolymph.image_semantic_index._load_image` | `TypeError: Descriptors cannot be created directly.
If this call came from a _pb2.py file, your generated code is out of date and must be regenerated with protoc >= 3.19.0.
If you cannot immediately regenerate your protos, some other possible workarounds are:
 1. Downgrade the protobuf package to 3.20.x or lower.
 2. Set PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION=python (but this will use pure-Python parsing and will be much slower).

More information: https://developers.google.com/protocol-buffers/docs/news/2022-05-06#python-updates` |
| `images` | `safe_mtime` | `runtime.memory.hemolymph.image_semantic_index._mtime` | `TypeError: Descriptors cannot be created directly.
If this call came from a _pb2.py file, your generated code is out of date and must be regenerated with protoc >= 3.19.0.
If you cannot immediately regenerate your protos, some other possible workarounds are:
 1. Downgrade the protobuf package to 3.20.x or lower.
 2. Set PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION=python (but this will use pure-Python parsing and will be much slower).

More information: https://developers.google.com/protocol-buffers/docs/news/2022-05-06#python-updates` |
| `documents` | `extraction_budget` | `runtime.execution.misc.document_extraction.DocumentExtractionBudget` | `ModuleNotFoundError: No module named 'runtime.execution.misc.document_extraction'` |
| `documents` | `extraction_cleanup_error` | `runtime.execution.misc.document_extraction.DocumentWorkerCleanupError` | `ModuleNotFoundError: No module named 'runtime.execution.misc.document_extraction'` |
| `documents` | `extract_isolated` | `runtime.execution.misc.document_extraction.extract_document_isolated` | `ModuleNotFoundError: No module named 'runtime.execution.misc.document_extraction'` |
| `storage` | `desktop_file_manager` | `runtime.storage.desktop_provider.desktop_file_manager` | `ModuleNotFoundError: No module named 'runtime.storage'` |

## 3. All 53 Non-Skill `echo-os`-Only `runtime/` Additions

- `runtime/adapters/integrations/local_auth/desktop_owner.py`
- `runtime/adapters/integrations/local_auth/passwords.py`
- `runtime/core/cerebrum/react_approval_checkpoint.py`
- `runtime/execution/agent_policy.py`
- `runtime/execution/agents/context_contracts.py`
- `runtime/execution/codex_backend/timeouts.py`
- `runtime/execution/misc/document_extraction.py`
- `runtime/execution/misc/document_process_limits.py`
- `runtime/execution/misc/document_worker.py`
- `runtime/execution/misc/notebook_extractor.py`
- `runtime/execution/parallel_agents/_batch_host.py`
- `runtime/execution/suckers/resource_refs.py`
- `runtime/execution/suckers/work_computer_skills.py`
- `runtime/execution/tool_engine/_native_tool_approval.py`
- `runtime/memory/hemolymph/_image_index_builder.py`
- `runtime/memory/hemolymph/_image_index_state.py`
- `runtime/memory/hemolymph/_image_model_runtime.py`
- `runtime/memory/hemolymph/_image_prototype_identity.py`
- `runtime/memory/runtime_state/_file_rollback_io.py`
- `runtime/platform/observability/crash_reporter.py`
- `runtime/platform/plugins/bundled/clip_studio/readiness.py`
- `runtime/platform/process/task_execution.py`
- `runtime/platform/resource_identity.py`
- `runtime/platform/system_memory.py`
- `runtime/platform/ui/_app_reset.py`
- `runtime/platform/work_computer.py`
- `runtime/projectos/cowork_bridge.py`
- `runtime/safety/privacy.py`
- `runtime/safety/storage_privacy.py`
- `runtime/sensing/gateway/_agents_endpoints_local_partners.py`
- `runtime/sensing/gateway/_config_endpoints_local_setup.py`
- `runtime/sensing/gateway/_fs_router_content.py`
- `runtime/sensing/gateway/_observability_crashes.py`
- `runtime/sensing/gateway/_observability_rollback_scope.py`
- `runtime/sensing/gateway/agent_market_sources/hardware-startup/agent-plugins/patent-fto-screener/skills/claim-extract/SKILL.md`
- `runtime/sensing/gateway/agent_market_sources/hardware-startup/agent-plugins/patent-fto-screener/skills/fto-compare/SKILL.md`
- `runtime/sensing/gateway/agent_market_sources/hardware-startup/agent-plugins/patent-fto-screener/skills/patent-import-xlsx/SKILL.md`
- `runtime/sensing/gateway/agent_market_sources/hardware-startup/agent-plugins/patent-fto-screener/skills/patent-risk-register/SKILL.md`
- `runtime/sensing/gateway/agent_market_sources/hardware-startup/agent-plugins/patent-fto-screener/skills/patent-search/SKILL.md`
- `runtime/sensing/gateway/agents_local_partner.py`
- `runtime/sensing/gateway/organizations_router.py`
- `runtime/sensing/gateway/realtime_execution_evidence.py`
- `runtime/sensing/gateway/work_computer_router.py`
- `runtime/sensing/model_router/local_ai_deployment.py`
- `runtime/sensing/model_router/local_model_setup.py`
- `runtime/sensing/model_router/managed_ollama.py`
- `runtime/sensing/model_router/managed_rknn.py`
- `runtime/storage/__init__.py`
- `runtime/storage/desktop_provider.py`
- `runtime/storage/service.py`
- `runtime/storage/text_documents.py`
- `runtime/tentacle/dashboard_support.py`
- `runtime/workspace/cowork_bridge.py`

## 4. All 44 `os-newer` Semantic Diffs (>14d)

- `runtime/__init__.py`
- `runtime/cloud_edge/shares.py`
- `runtime/core/cerebrum/ai_mode.py`
- `runtime/core/cerebrum/leader.py`
- `runtime/core/cerebrum/turn_complexity.py`
- `runtime/execution/codex_backend/_config_validation.py`
- `runtime/execution/codex_backend/approvals.py`
- `runtime/execution/codex_backend/responses_proxy.py`
- `runtime/execution/codex_backend/types.py`
- `runtime/execution/codex_backend/upstream_update.py`
- `runtime/execution/engines.py`
- `runtime/execution/model_services.py`
- `runtime/execution/request.py`
- `runtime/execution/suckers/agent_meta_skills.py`
- `runtime/execution/suckers/fs_search_skills.py`
- `runtime/memory/hemolymph/image_semantic_index.py`
- `runtime/memory/threads/_replay.py`
- `runtime/platform/config/schema.py`
- `runtime/platform/observability/redactor.py`
- `runtime/platform/plugins/bundled/mx2025_viewer/cloud_sync.py`
- `runtime/platform/plugins/marketplace_package.py`
- `runtime/platform/reach/channels/rss.py`
- `runtime/platform/ui/_app_routers.py`
- `runtime/platform/ui/_app_setup.py`
- `runtime/platform/ui/_chat_page_js_login.py`
- `runtime/platform/ui/app.py`
- `runtime/platform/ui/reach_router.py`
- `runtime/safety/auth/path_denylist.py`
- `runtime/safety/auth/path_guard.py`
- `runtime/safety/sandboxing/sandbox.py`
- `runtime/sensing/gateway/_config_endpoints.py`
- `runtime/sensing/gateway/_cowork_group_models.py`
- `runtime/sensing/gateway/_team_stream_group_fanout.py`
- `runtime/sensing/gateway/asset_registry_router.py`
- `runtime/sensing/gateway/realtime_engine_history.py`
- `runtime/sensing/gateway/realtime_execution.py`
- `runtime/sensing/gateway/realtime_execution_context.py`
- `runtime/sensing/gateway/realtime_thread_ops.py`
- `runtime/sensing/gateway/realtime_turn_input.py`
- `runtime/sensing/gateway/realtime_turn_outcome.py`
- `runtime/sensing/gateway/task_runs_router.py`
- `runtime/sensing/gateway/thread_share_store.py`
- `runtime/sensing/model_router/openai_router.py`
- `runtime/tentacle/mobile/apks/version.py`

## 5. Top `both-recent` Hotspots (Requiring Reconciliation)

- `runtime/sensing/gateway`: 64 files
- `runtime/execution/suckers`: 29 files
- `runtime/core/cerebrum`: 27 files
- `runtime/platform/plugins`: 16 files
- `runtime/platform/ui`: 15 files
- `runtime/memory/cowork`: 11 files
- `runtime/execution/codex_backend`: 10 files
- `runtime/execution/tool_engine`: 9 files
- `runtime/sensing/model_router`: 9 files
- `runtime/execution/misc`: 7 files
- `runtime/platform/process`: 7 files
- `runtime/safety/evolution`: 7 files
- `runtime/execution/parallel_agents`: 6 files
- `runtime/execution/subagents`: 6 files
- `runtime/adapters/channels`: 5 files

## 6. Top Frontend Diverged Buckets

- `frontend/src/components/workspace`: 317 diverged files
- `frontend/src/app/workspace`: 38 diverged files
- `frontend/src/components/browser`: 26 diverged files
- `frontend/src/components/ui`: 23 diverged files
- `frontend/src/core/realtime`: 19 diverged files
- `frontend/src/core/threads`: 19 diverged files
- `frontend/src/core/agents`: 16 diverged files
- `frontend/src/core/artifacts`: 14 diverged files
- `frontend/src/core/i18n`: 11 diverged files
- `frontend/src/core/workspace`: 11 diverged files
- `frontend/src/components/landing`: 10 diverged files
- `frontend/src/core/cowork`: 10 diverged files
- `frontend/src/components/store`: 9 diverged files
- `frontend/src/core/browser`: 9 diverged files
- `frontend/src/components/ai-elements`: 8 diverged files
- `frontend/src/core/auth`: 8 diverged files
- `frontend/src/core/modules`: 7 diverged files
- `frontend/src/core/settings`: 7 diverged files
- `frontend/src/core/workbench`: 6 diverged files
- `frontend/src/core/api`: 5 diverged files
