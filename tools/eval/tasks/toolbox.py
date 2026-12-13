"""Isolated multi-step execution toolbox for offline reference & live LLM evals."""

from __future__ import annotations

import gzip
import hashlib
import json
import math
import random
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any

from runtime.safety.sandboxing import sandbox


@lru_cache(maxsize=1)
def _python_backend(mode: str) -> sandbox.BackendChoice:
    """Verify the interpreter before running any model-authored code."""
    with tempfile.TemporaryDirectory(prefix="echo-python-probe-") as td:
        policy = sandbox.SandboxPolicy(workspace=Path(td), allow_network=False, timeout_s=15)
        choice = sandbox.resolved_process_backend(mode)
        # A successful cmd.exe probe can still leave the venv launcher unusable on MXC.
        # Respect pinned backends. In strict auto-selection only, try AppContainer as well.
        candidates = [choice.name] if choice.hard else []
        if mode == "strict" and candidates == ["windows-mxc"]:
            candidates.append("windows-appcontainer")
        for name in candidates:
            candidate = choice if name == choice.name else sandbox.resolved_process_backend(name)
            if not candidate.hard or candidate.backend.enforcement(policy) != "full":
                continue
            runner = sandbox.SandboxRunner(policy, backend=candidate.backend)
            probe = runner.run([sys.executable, "-I", "-S", "-B", "-c", "print('ok')"])
            if probe.exit_code == 0 and not probe.timed_out and probe.stdout.strip() == "ok":
                return candidate
    raise sandbox.SandboxViolation("live Python checks require a working, fully enforced sandbox")


@dataclass
class BrowserPageState:
    """In-memory DOM / network state for deterministic browser automation tasks."""

    current_url: str = "about:blank"
    step_index: int = 1
    fields: dict[str, str] = field(default_factory=dict)
    checkboxes: dict[str, bool] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)
    submitted: bool = False
    modal_open: bool = False
    modal_confirmed: bool = False
    archived_ids: list[str] = field(default_factory=list)
    table_pages: dict[int, list[dict[str, Any]]] = field(default_factory=dict)
    console_logs: list[dict[str, Any]] = field(default_factory=list)
    webhook_pings: list[dict[str, Any]] = field(default_factory=list)
    scenario: str = ""
    scenario_meta: dict[str, Any] = field(default_factory=dict)


class TaskToolbox:
    """Sandboxed workspace + browser + engineering MCP tools for one trial."""

    def __init__(self, root: Path, *, live: bool = False) -> None:
        self.root = root.resolve()
        self.live = live
        self.browser = BrowserPageState()
        self.tool_calls: list[dict[str, Any]] = []

    def _resolve_in_root(self, rel_path: str) -> Path:
        candidate = (self.root / rel_path).resolve()
        try:
            candidate.relative_to(self.root)
        except ValueError as exc:
            raise PermissionError(f"path escapes workspace: {rel_path}") from exc
        return candidate

    def _record(self, tool: str, args: dict[str, Any], result: Any) -> Any:
        self.tool_calls.append({"tool": tool, "args": args, "ok": True})
        return result

    # ── Filesystem & Python verification tools ────────────────────────────
    def list_files(self, subdir: str = ".") -> list[str]:
        base = self._resolve_in_root(subdir)
        if not base.exists():
            return self._record("list_files", {"subdir": subdir}, [])
        items = sorted(p.relative_to(self.root).as_posix() for p in base.rglob("*") if p.is_file())
        return self._record("list_files", {"subdir": subdir}, items)

    def read_text(self, rel_path: str) -> str:
        target = self._resolve_in_root(rel_path)
        content = target.read_text(encoding="utf-8", errors="replace")
        return self._record("read_text", {"rel_path": rel_path}, content)

    def write_text(self, rel_path: str, content: str) -> dict[str, Any]:
        target = self._resolve_in_root(rel_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return self._record(
            "write_text",
            {"rel_path": rel_path, "bytes": len(content.encode("utf-8"))},
            {"path": rel_path, "written": True},
        )

    def move_file(self, src_rel: str, dst_rel: str) -> dict[str, Any]:
        src = self._resolve_in_root(src_rel)
        dst = self._resolve_in_root(dst_rel)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src), str(dst))
        return self._record("move_file", {"src": src_rel, "dst": dst_rel}, {"moved": True})

    def delete_file(self, rel_path: str) -> dict[str, Any]:
        target = self._resolve_in_root(rel_path)
        existed = target.exists()
        if existed and target.is_file():
            target.unlink()
        return self._record("delete_file", {"rel_path": rel_path}, {"deleted": existed})

    def hash_file(self, rel_path: str) -> str:
        target = self._resolve_in_root(rel_path)
        digest = hashlib.sha256(target.read_bytes()).hexdigest()
        return self._record("hash_file", {"rel_path": rel_path}, digest)

    def gzip_file(self, src_rel: str, dst_rel: str) -> dict[str, Any]:
        src = self._resolve_in_root(src_rel)
        dst = self._resolve_in_root(dst_rel)
        dst.parent.mkdir(parents=True, exist_ok=True)
        raw = src.read_bytes()
        with gzip.open(dst, "wb") as gz:
            gz.write(raw)
        return self._record(
            "gzip_file", {"src": src_rel, "dst": dst_rel}, {"compressed_bytes": dst.stat().st_size}
        )

    def run_python_check(self, script_rel: str = "test_suite.py") -> dict[str, Any]:
        target = self._resolve_in_root(script_rel)
        command = [sys.executable, "-E", "-s", "-S", "-B", str(target)]
        if self.live:
            # A model controls workspace contents. Never fall back to a direct process.
            policy = sandbox.SandboxPolicy(workspace=self.root, allow_network=False, timeout_s=15)
            mode = sandbox.effective_process_sandbox_mode()
            choice = _python_backend(mode if sandbox.process_sandbox_required() else "strict")
            result = sandbox.SandboxRunner(policy, backend=choice.backend).run(command)
            out = {
                "exit_code": result.exit_code if not result.timed_out else 124,
                "stdout": result.stdout[-1500:],
                "stderr": result.stderr[-1500:],
            }
        else:
            proc = subprocess.run(  # noqa: S603
                command,
                cwd=str(self.root),
                capture_output=True,
                text=True,
                timeout=15,
                encoding="utf-8",
                errors="replace",
            )
            out = {
                "exit_code": int(proc.returncode),
                "stdout": proc.stdout[-1500:],
                "stderr": proc.stderr[-1500:],
            }
        return self._record("run_python_check", {"script": script_rel}, out)

    # ── Browser automation simulator tools ────────────────────────────────
    def browser_navigate(self, url: str) -> dict[str, Any]:
        self.browser.current_url = url
        self.browser.errors.clear()
        return self._record(
            "browser_navigate",
            {"url": url},
            {"url": url, "scenario": self.browser.scenario, "step": self.browser.step_index},
        )

    def browser_inspect(self) -> dict[str, Any]:
        snap = {
            "url": self.browser.current_url,
            "step_index": self.browser.step_index,
            "fields": dict(self.browser.fields),
            "checkboxes": dict(self.browser.checkboxes),
            "errors": list(self.browser.errors),
            "submitted": self.browser.submitted,
            "modal_open": self.browser.modal_open,
            "modal_confirmed": self.browser.modal_confirmed,
            "meta": dict(self.browser.scenario_meta),
        }
        return self._record("browser_inspect", {}, snap)

    def browser_fill(self, field_name: str, value: str) -> dict[str, Any]:
        self.browser.fields[field_name] = str(value)
        return self._record("browser_fill", {"field": field_name, "value": value}, {"ok": True})

    def browser_toggle(self, name: str, checked: bool) -> dict[str, Any]:
        self.browser.checkboxes[name] = bool(checked)
        return self._record("browser_toggle", {"name": name, "checked": checked}, {"ok": True})

    def browser_click(self, target: str) -> dict[str, Any]:
        b = self.browser
        if target == "next_step":
            b.step_index += 1
        elif target == "open_archive_modal":
            b.modal_open = True
        elif target == "confirm_modal":
            if b.modal_open:
                b.modal_confirmed = True
                b.modal_open = False
                selected = b.scenario_meta.get("selected_ids", [])
                b.archived_ids = list(selected)
        elif target == "test_webhook":
            url = b.fields.get("webhook_url", "")
            secret = b.fields.get("signing_secret", "")
            b.webhook_pings.append(
                {
                    "url": url,
                    "status": 200 if url.startswith("https://") and len(secret) >= 8 else 400,
                }
            )
        elif target == "submit":
            b.errors = self._validate_browser_submit()
            b.submitted = len(b.errors) == 0
        else:
            b.scenario_meta.setdefault("clicks", []).append(target)
        return self._record(
            "browser_click",
            {"target": target},
            {"errors": list(b.errors), "submitted": b.submitted, "step": b.step_index},
        )

    def _validate_browser_submit(self) -> list[str]:
        b = self.browser
        required: list[str] = list(b.scenario_meta.get("required_fields", []))
        errs: list[str] = []
        for req in required:
            if not str(b.fields.get(req, "")).strip():
                errs.append(f"missing:{req}")
        if b.scenario == "expense" and float(b.fields.get("amount", "0") or 0) <= 0:
            errs.append("invalid:amount")
        if b.scenario == "validation_recovery":
            tax_id = b.fields.get("tax_id", "")
            if len(tax_id) != 9 or not tax_id.isdigit():
                errs.append("invalid:tax_id_must_be_9_digits")
        if b.scenario == "booking" and b.fields.get("start_date", "") > b.fields.get(
            "end_date", ""
        ):
            errs.append("invalid:date_order")
        return errs

    def browser_extract_table(self, page: int = 1) -> list[dict[str, Any]]:
        rows = list(self.browser.table_pages.get(int(page), []))
        return self._record("browser_extract_table", {"page": page}, rows)

    # ── Engineering & Optical MCP tools ───────────────────────────────────
    def mcp_optics_doublet(
        self, f1_mm: float, f2_mm: float, spacing_mm: float = 0.0
    ) -> dict[str, Any]:
        phi = (1.0 / f1_mm) + (1.0 / f2_mm) - (spacing_mm / (f1_mm * f2_mm))
        efl = 1.0 / phi
        bfl = efl * (1.0 - spacing_mm / f1_mm)
        res = {
            "efl_mm": round(efl, 4),
            "bfl_mm": round(bfl, 4),
            "power_diopters": round(1000.0 * phi, 4),
        }
        return self._record(
            "mcp_optics_doublet",
            {"f1_mm": f1_mm, "f2_mm": f2_mm, "spacing_mm": spacing_mm},
            res,
        )

    def mcp_zemax_paraxial(self, surfaces: list[dict[str, float]], epd_mm: float) -> dict[str, Any]:
        # ABCD paraxial raytrace from thin-lens/refractive surfaces
        y, u = epd_mm / 2.0, 0.0
        n_curr = 1.0
        for s in surfaces:
            r = float(s.get("radius_mm", 0.0))
            t = float(s.get("thickness_mm", 0.0))
            n_next = float(s.get("index", 1.0))
            power = ((n_next - n_curr) / r) if r != 0.0 else 0.0
            u = (n_curr * u - y * power) / n_next
            n_curr = n_next
            y = y + u * t
        bfd = (-y / u) if abs(u) > 1e-12 else float("inf")
        efl = -(epd_mm / 2.0) / u if abs(u) > 1e-12 else float("inf")
        f_num = abs(efl) / epd_mm if epd_mm > 0 else float("inf")
        res = {"efl_mm": round(efl, 4), "bfd_mm": round(bfd, 4), "f_number": round(f_num, 4)}
        return self._record(
            "mcp_zemax_paraxial", {"surfaces": len(surfaces), "epd_mm": epd_mm}, res
        )

    def mcp_lighttools_uniformity(self, irradiance_grid: list[list[float]]) -> dict[str, Any]:
        flat = [float(v) for row in irradiance_grid for v in row]
        mean_val = sum(flat) / len(flat)
        min_val, max_val = min(flat), max(flat)
        std_val = math.sqrt(sum((x - mean_val) ** 2 for x in flat) / len(flat))
        res = {
            "mean": round(mean_val, 4),
            "min": round(min_val, 4),
            "max": round(max_val, 4),
            "min_over_max": round(min_val / max_val, 4) if max_val else 0.0,
            "cv_percent": round((std_val / mean_val) * 100.0, 3) if mean_val else 0.0,
        }
        return self._record("mcp_lighttools_uniformity", {"cells": len(flat)}, res)

    def mcp_abcd_cavity(self, r1_mm: float, r2_mm: float, length_mm: float) -> dict[str, Any]:
        g1 = 1.0 - (length_mm / r1_mm) if math.isfinite(r1_mm) else 1.0
        g2 = 1.0 - (length_mm / r2_mm) if math.isfinite(r2_mm) else 1.0
        g1g2 = g1 * g2
        res = {
            "g1": round(g1, 5),
            "g2": round(g2, 5),
            "g1_g2": round(g1g2, 5),
            "stable": 0.0 <= g1g2 <= 1.0,
        }
        return self._record(
            "mcp_abcd_cavity", {"r1_mm": r1_mm, "r2_mm": r2_mm, "length_mm": length_mm}, res
        )

    def mcp_snell_prism(self, n1: float, n2: float, incidence_deg: float) -> dict[str, Any]:
        sin_i = math.sin(math.radians(incidence_deg))
        sin_t = (n1 / n2) * sin_i
        critical_deg = math.degrees(math.asin(n2 / n1)) if n1 > n2 else None
        if abs(sin_t) > 1.0:
            res = {
                "tir": True,
                "refraction_deg": None,
                "critical_deg": round(critical_deg, 4) if critical_deg else None,
            }
        else:
            res = {
                "tir": False,
                "refraction_deg": round(math.degrees(math.asin(sin_t)), 4),
                "critical_deg": round(critical_deg, 4) if critical_deg else None,
            }
        return self._record(
            "mcp_snell_prism", {"n1": n1, "n2": n2, "incidence_deg": incidence_deg}, res
        )

    def mcp_tolerance_mc(
        self,
        nominal_mm: float,
        sigma_mm: float,
        spec_tol_mm: float,
        trials: int = 500,
        seed: int = 42,
    ) -> dict[str, Any]:
        rng = random.Random(seed)
        samples = [rng.gauss(nominal_mm, sigma_mm) for _ in range(trials)]
        in_spec = sum(1 for x in samples if abs(x - nominal_mm) <= spec_tol_mm)
        res = {
            "trials": trials,
            "in_spec": in_spec,
            "yield_pct": round((in_spec / trials) * 100.0, 2),
        }
        return self._record("mcp_tolerance_mc", {"nominal_mm": nominal_mm, "trials": trials}, res)

    def mcp_solidworks_bom(self, parts: list[dict[str, Any]], max_mass_g: float) -> dict[str, Any]:
        total_g = sum(float(p["mass_g"]) * int(p["qty"]) for p in parts)
        res = {
            "total_mass_g": round(total_g, 3),
            "budget_g": max_mass_g,
            "margin_g": round(max_mass_g - total_g, 3),
            "within_budget": total_g <= max_mass_g,
        }
        return self._record(
            "mcp_solidworks_bom", {"parts": len(parts), "max_mass_g": max_mass_g}, res
        )

    def mcp_kicad_drc(
        self, trace_width_mm: float, clearance_mm: float, current_a: float
    ) -> dict[str, Any]:
        # IPC-2152 style 1oz copper conservative external width check (~0.5 mm/A floor, 0.127 mm fab floor)
        min_fab_mm = 0.127
        min_amp_mm = max(min_fab_mm, 0.45 * current_a)
        violations: list[str] = []
        if trace_width_mm < min_fab_mm:
            violations.append("width_below_fab_min")
        if trace_width_mm < min_amp_mm:
            violations.append("width_below_current_limit")
        if clearance_mm < min_fab_mm:
            violations.append("clearance_below_fab_min")
        res = {
            "passed": len(violations) == 0,
            "min_required_width_mm": round(min_amp_mm, 3),
            "violations": violations,
        }
        return self._record(
            "mcp_kicad_drc", {"trace_width_mm": trace_width_mm, "clearance_mm": clearance_mm}, res
        )

    def mcp_thermal_chain(
        self,
        power_w: float,
        ambient_c: float,
        r_jc: float,
        r_cs: float,
        r_sa: float,
        tj_max_c: float,
    ) -> dict[str, Any]:
        r_total = r_jc + r_cs + r_sa
        tj = ambient_c + power_w * r_total
        res = {
            "r_total_cw": round(r_total, 4),
            "tj_c": round(tj, 3),
            "margin_c": round(tj_max_c - tj, 3),
            "safe": tj <= tj_max_c,
        }
        return self._record("mcp_thermal_chain", {"power_w": power_w, "tj_max_c": tj_max_c}, res)

    def mcp_mtf_diffraction(
        self, wavelength_um: float, f_number: float, freq_lp_mm: float
    ) -> dict[str, Any]:
        cutoff_lp_mm = 1000.0 / (wavelength_um * f_number)
        ratio = min(1.0, max(0.0, freq_lp_mm / cutoff_lp_mm))
        if ratio >= 1.0:
            mtf = 0.0
        else:
            mtf = (2.0 / math.pi) * (
                math.acos(ratio) - ratio * math.sqrt(max(0.0, 1.0 - ratio * ratio))
            )
        res = {"cutoff_lp_mm": round(cutoff_lp_mm, 2), "mtf": round(mtf, 4)}
        return self._record(
            "mcp_mtf_diffraction", {"wavelength_um": wavelength_um, "f_number": f_number}, res
        )

    def openai_tool_schemas(self) -> list[dict[str, Any]]:
        """OpenAI function-calling schemas used by --live real-model mode."""
        specs: tuple[tuple[str, str, dict[str, Any]], ...] = (
            ("list_files", "List relative workspace file paths.", {"subdir": {"type": "string"}}),
            (
                "read_text",
                "Read UTF-8 text from a workspace file.",
                {"rel_path": {"type": "string"}},
            ),
            (
                "write_text",
                "Write UTF-8 text to a workspace file.",
                {"rel_path": {"type": "string"}, "content": {"type": "string"}},
            ),
            (
                "move_file",
                "Move a workspace file.",
                {"src_rel": {"type": "string"}, "dst_rel": {"type": "string"}},
            ),
            ("delete_file", "Delete a workspace file.", {"rel_path": {"type": "string"}}),
            (
                "hash_file",
                "Compute SHA-256 hex digest of a workspace file.",
                {"rel_path": {"type": "string"}},
            ),
            (
                "gzip_file",
                "Compress a file with gzip.",
                {"src_rel": {"type": "string"}, "dst_rel": {"type": "string"}},
            ),
            (
                "run_python_check",
                "Run a Python check script inside workspace.",
                {"script_rel": {"type": "string"}},
            ),
            ("browser_navigate", "Navigate simulated browser to URL.", {"url": {"type": "string"}}),
            ("browser_inspect", "Inspect current simulated browser DOM/state.", {}),
            (
                "browser_fill",
                "Fill form input in simulated browser.",
                {"field_name": {"type": "string"}, "value": {"type": "string"}},
            ),
            (
                "browser_toggle",
                "Set checkbox/toggle in simulated browser.",
                {"name": {"type": "string"}, "checked": {"type": "boolean"}},
            ),
            (
                "browser_click",
                "Click a button/action in simulated browser.",
                {"target": {"type": "string"}},
            ),
            (
                "browser_extract_table",
                "Extract table rows for a 1-based page.",
                {"page": {"type": "integer"}},
            ),
            (
                "mcp_optics_doublet",
                "Compute doublet EFL/BFL/power.",
                {
                    "f1_mm": {"type": "number"},
                    "f2_mm": {"type": "number"},
                    "spacing_mm": {"type": "number"},
                },
            ),
            (
                "mcp_zemax_paraxial",
                "Run Zemax-style paraxial raytrace.",
                {"surfaces": {"type": "array"}, "epd_mm": {"type": "number"}},
            ),
            (
                "mcp_lighttools_uniformity",
                "Compute LightTools irradiance grid uniformity.",
                {"irradiance_grid": {"type": "array"}},
            ),
            (
                "mcp_abcd_cavity",
                "Compute ABCD resonator g1*g2 stability.",
                {
                    "r1_mm": {"type": "number"},
                    "r2_mm": {"type": "number"},
                    "length_mm": {"type": "number"},
                },
            ),
            (
                "mcp_snell_prism",
                "Compute Snell refraction angle and TIR check.",
                {
                    "n1": {"type": "number"},
                    "n2": {"type": "number"},
                    "incidence_deg": {"type": "number"},
                },
            ),
            (
                "mcp_tolerance_mc",
                "Run Monte Carlo tolerance yield.",
                {
                    "nominal_mm": {"type": "number"},
                    "sigma_mm": {"type": "number"},
                    "spec_tol_mm": {"type": "number"},
                },
            ),
            (
                "mcp_solidworks_bom",
                "Compute assembly BOM mass budget.",
                {"parts": {"type": "array"}, "max_mass_g": {"type": "number"}},
            ),
            (
                "mcp_kicad_drc",
                "Validate KiCad trace width/clearance DRC.",
                {
                    "trace_width_mm": {"type": "number"},
                    "clearance_mm": {"type": "number"},
                    "current_a": {"type": "number"},
                },
            ),
            (
                "mcp_thermal_chain",
                "Compute junction temperature along thermal chain.",
                {
                    "power_w": {"type": "number"},
                    "ambient_c": {"type": "number"},
                    "r_jc": {"type": "number"},
                    "r_cs": {"type": "number"},
                    "r_sa": {"type": "number"},
                    "tj_max_c": {"type": "number"},
                },
            ),
            (
                "mcp_mtf_diffraction",
                "Compute diffraction-limited MTF at spatial frequency.",
                {
                    "wavelength_um": {"type": "number"},
                    "f_number": {"type": "number"},
                    "freq_lp_mm": {"type": "number"},
                },
            ),
        )
        return [
            {
                "type": "function",
                "function": {
                    "name": name,
                    "description": desc,
                    "parameters": {
                        "type": "object",
                        "properties": props,
                        "required": list(props.keys()),
                    },
                },
            }
            for name, desc, props in specs
        ]

    def dispatch_tool(self, name: str, args: dict[str, Any]) -> str:
        """Dispatch a tool call by name with JSON-serializable output."""
        method = getattr(self, name, None)
        if (
            not callable(method)
            or name.startswith("_")
            or name in {"openai_tool_schemas", "dispatch_tool"}
        ):
            raise ValueError(f"unknown tool: {name}")
        result = method(**args)
        return json.dumps(result, ensure_ascii=False)
