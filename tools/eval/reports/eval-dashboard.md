# Echo E2E Agent Eval Dashboard

- **Generated**: `2026-12-07T06:13:18.492265+00:00`
- **Mode / Model**: `deterministic` / `deterministic-reference` (`in-process`)
- **Sandbox Posture**: `windows-appcontainer` (`hard=True`, `enforcement=full`)

## Executive Scorecard

| Metric | Value |
| --- | --- |
| Tasks | `40` (`k=2`) |
| Pass@1 | `100.00%` |
| Pass^k | `100.00%` |
| TTFT p50 / p95 | `0.56 ms` / `1.21 ms` |
| Avg Task Latency | `21.55 ms` |
| Tokens (in / out / cached) | `47460` / `14736` / `0` |
| Total Cost (USD) | `$0.000000` (`$0.000000`/task) |

## Category Breakdown

| Category | Tasks | Pass@1 | Pass^k | TTFT p50 (ms) | Avg Latency (ms) | Cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `browser_automation` | 10 | 100.00% | 100.00% | 0.15 | 0.20 | $0.000000 |
| `code_fix` | 10 | 100.00% | 100.00% | 0.74 | 79.28 | $0.000000 |
| `engineering_mcp` | 10 | 100.00% | 100.00% | 0.47 | 2.01 | $0.000000 |
| `file_organization` | 10 | 100.00% | 100.00% | 1.00 | 4.71 | $0.000000 |

## Runtime Invariant Checks

- Invariants passed: `10/10`

## Baseline Comparison (`PASS`)

- **Baseline Timestamp**: `2026-12-07T05:50:34.156980+00:00`
- **Delta Pass@1**: `+0.00%` | **Delta Pass^k**: `+0.00%`
- **Delta TTFT p50 / p95**: `-0.21 ms` / `-0.37 ms`
- **Delta Cost**: `$+0.000000`
- **Newly Failed**: `[]` | **Newly Fixed**: `[]`

## Failing Tasks

_None — all tasks passed._

## Recent Trend History

| Timestamp | Mode / Model | Sandbox | Pass@1 | TTFT p50 / p95 | Cost (USD) |
| --- | --- | --- | ---: | ---: | ---: |
| 2026-12-07 06:13:18 | `deterministic` / `deterministic-reference` | `windows-appcontainer` (full) | 100.00% | 0.56 / 1.21 ms | $0.000000 |
| 2026-12-07 05:50:34 | `deterministic` / `deterministic-reference` | `windows-appcontainer` (full) | 100.00% | 0.77 / 1.58 ms | $0.000000 |

