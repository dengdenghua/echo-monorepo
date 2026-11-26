---
implementation_status: implemented
implemented_in:
  - runtime/platform/echo_package.py
  - runtime/sensing/gateway/deployments_router.py
  - tests/test_echo_package_v1.py
last_verified: 2026-11-26
---

# Echo Unified Asset Package Protocol (`echo.package.v1`)

`echo.package.v1` defines a single canonical interchange envelope for user-facing interactive apps, mini-apps, plugins, skills, and execution engines across **Echo Desktop (Electron/OS)**, **Echo Web**, **Echo TV**, and **Echo Mobile (Android)**.

---

## 1. Canonical Envelope

```json
{
  "schema": "echo.package.v1",
  "source_schema": "echo.app.v1",
  "id": "pomodoro-timer",
  "name": "Pomodoro Timer",
  "version": "1.0.0",
  "description": "Focus intervals synced with tasks.",
  "kind": "app",
  "platforms": ["desktop", "web", "tv", "mobile"],
  "entry": "index.html",
  "entry_url": "/api/deployments/dep-123/index.html",
  "permissions": ["app.storage", "task.request"],
  "capabilities": {
    "allow_hosts": [],
    "allow_tools": ["task.request"],
    "allow_device": ["storage"],
    "allow_pay": false
  },
  "icon": {
    "icon": "kanban",
    "tone": "violet"
  }
}
```

### Field Constraints

- `schema`: MUST equal `"echo.package.v1"`.
- `id`: Lowercase slug matching `^[a-z][a-z0-9_-]{0,63}$`.
- `name`: Non-empty display title (1..120 chars).
- `version`: Semantic version matching `^\d+\.\d+\.\d+$`.
- `kind`: One of `"app" | "mini-app" | "plugin" | "skill" | "engine"`.
- `platforms`: Non-empty subset of `["desktop", "web", "tv", "mobile"]`.
- `entry`: Safe relative entrypoint inside the package bundle (e.g. `"index.html"`). Path traversal (`..`), Windows backslashes, leading slashes, and URI schemes (`javascript:`, `file:`, `http:`) are rejected.
- `entry_url`: Optional host-served launch URL when exported from an owned deployment.
- `icon`: Optional `EchoGlassIcon` hint (`design-tokens/echo-icons.json`).

---

## 2. Bidirectional Bridge: `echo.app.v1` ↔ Mobile `PluginManifest (type="mini-app")`

| Concept | Web/Desktop `echo.app.v1` | Canonical `echo.package.v1` | Android `PluginManifest` |
|---|---|---|---|
| Format marker | `"schema": "echo.app.v1"` | `"schema": "echo.package.v1"`, `"source_schema": "echo.app.v1"` | `"type": "mini-app"` |
| Identity | `"id"` | `"id"` | `"id"` |
| Title | `"name"` | `"name"` | `"name"` |
| Version | `"version"` | `"version"` | `"version"` |
| Summary | `"description"` | `"description"` | `"description"` |
| Entry page | `"entry": "index.html"` | `"entry": "index.html"` | `"page": "index.html"` |
| App KV storage | `"app.storage"` in `permissions` | `permissions` + `capabilities.allow_device=["storage"]` | `"app.storage"` in `permissions`, `"storage"` in `allow_device` |
| Task request bridge | `"task.request"` in `permissions` | `permissions` + `capabilities.allow_tools=["task.request"]` | `"task.request"` in `permissions`, `"task.request"` in `allow_tools` |

### Capability Clamping & Safety Rules

1. **Web / Personal App Sandbox** (`deployments_router.py`) executes agent-built HTML inside an opaque CSP sandbox (`allow-scripts`, never `allow-same-origin`). It ONLY recognizes `app.storage` and `task.request`.
2. When projecting a **Mobile `mini-app` → `echo.app.v1`**:
   - In non-strict mode (`strict=False`), unsupported mobile-only authorities (`allow_pay`, external `allow_hosts`, hardware `allow_device` entries other than `storage`, raw tools other than `task.request`) are stripped/clamped rather than leaked.
   - In strict mode (`strict=True`), unsupported mobile authorities fail validation loudly.
3. When ingesting an **`echo.app.v1` → Mobile `PluginManifest`**:
   - `type` is locked to `"mini-app"`.
   - `allow_pay` is locked to `false`, `allow_hosts` is `[]`, and only mapped `allow_device` / `allow_tools` grants are enabled.
