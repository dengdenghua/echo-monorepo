# Echo E2E Agent Eval Dashboard

- **Generated**: `2026-12-07T05:50:34.156980+00:00`
- **Mode / Model**: `deterministic` / `deterministic-reference` (`in-process`)
- **Sandbox Posture**: `windows-appcontainer` (`hard=True`, `enforcement=full`)

## Executive Scorecard

| Metric | Value |
| --- | --- |
| Tasks | `40` (`k=2`) |
| Pass@1 | `100.00%` |
| Pass^k | `100.00%` |
| TTFT p50 / p95 | `0.77 ms` / `1.58 ms` |
| Avg Task Latency | `23.92 ms` |
| Tokens (in / out / cached) | `47460` / `14736` / `0` |
| Total Cost (USD) | `$0.000000` (`$0.000000`/task) |

## Category Breakdown

| Category | Tasks | Pass@1 | Pass^k | TTFT p50 (ms) | Avg Latency (ms) | Cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `browser_automation` | 10 | 100.00% | 100.00% | 0.15 | 0.24 | $0.000000 |
| `code_fix` | 10 | 100.00% | 100.00% | 0.90 | 86.33 | $0.000000 |
| `engineering_mcp` | 10 | 100.00% | 100.00% | 0.65 | 3.01 | $0.000000 |
| `file_organization` | 10 | 100.00% | 100.00% | 1.47 | 6.10 | $0.000000 |

## Runtime Invariant Checks

- Invariants passed: `10/10`

## Baseline Comparison (`PASS`)

- **Baseline Timestamp**: `2026-12-07T05:29:03.542485+00:00`
- **Delta Pass@1**: `+0.00%` | **Delta Pass^k**: `+0.00%`
- **Delta TTFT p50 / p95**: `+0.04 ms` / `-0.26 ms`
- **Delta Cost**: `$+0.000000`
- **Newly Failed**: `[]` | **Newly Fixed**: `[]`

## Failing Tasks

_None — all tasks passed._

## Recent Trend History

| Timestamp | Mode / Model | Sandbox | Pass@1 | TTFT p50 / p95 | Cost (USD) |
| --- | --- | --- | ---: | ---: | ---: |
| 2026-12-07 05:50:34 | `deterministic` / `deterministic-reference` | `windows-appcontainer` (full) | 100.00% | 0.77 / 1.58 ms | $0.000000 |

