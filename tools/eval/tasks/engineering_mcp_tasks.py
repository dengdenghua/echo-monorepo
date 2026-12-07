"""10 real multi-step Optical & Engineering MCP tasks (Zemax, LightTools, CAD, EDA)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from benchmarks.eval_harness import Verdict
from tools.eval.tasks.base import MultiStepTask
from tools.eval.tasks.toolbox import TaskToolbox


def _em01_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "doublet_spec.json").write_text(json.dumps({"f1_mm": 100.0, "f2_mm": 150.0, "spacing_mm": 20.0}), encoding="utf-8")
    return {}


def _em01_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    spec = json.loads(tb.read_text("doublet_spec.json"))
    res = tb.mcp_optics_doublet(**spec)
    tb.write_text("doublet_report.json", json.dumps(res, indent=2))
    return f"EFL={res['efl_mm']}mm"


def _em01_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    p = root / "doublet_report.json"
    if not p.exists():
        return Verdict(passed=False, score=0.0, reason="missing doublet_report.json")
    d = json.loads(p.read_text(encoding="utf-8"))
    # phi = 1/100 + 1/150 - 20/15000 = 0.015333 -> efl = 65.2174 mm
    ok = abs(d.get("efl_mm", 0.0) - 65.2174) < 0.05 and abs(d.get("bfl_mm", 0.0) - 52.1739) < 0.05
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"efl={d.get('efl_mm')}")


def _em02_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    spec = {
        "epd_mm": 20.0,
        "surfaces": [
            {"radius_mm": 50.0, "thickness_mm": 5.0, "index": 1.5168},
            {"radius_mm": -50.0, "thickness_mm": 0.0, "index": 1.0},
        ],
    }
    (root / "zemax_rx.json").write_text(json.dumps(spec), encoding="utf-8")
    return {}


def _em02_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    spec = json.loads(tb.read_text("zemax_rx.json"))
    res = tb.mcp_zemax_paraxial(**spec)
    tb.write_text("zemax_paraxial.json", json.dumps(res, indent=2))
    return f"f/#={res['f_number']}"


def _em02_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    p = root / "zemax_paraxial.json"
    if not p.exists():
        return Verdict(passed=False, score=0.0, reason="missing zemax_paraxial.json")
    d = json.loads(p.read_text(encoding="utf-8"))
    ok = 45.0 < d.get("efl_mm", 0.0) < 55.0 and 2.2 < d.get("f_number", 0.0) < 2.8
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"f/#={d.get('f_number')}")


def _em03_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    grid = [[92.0, 95.0, 91.0], [96.0, 100.0, 94.0], [90.0, 95.0, 93.0]]
    (root / "irradiance.json").write_text(json.dumps({"irradiance_grid": grid}), encoding="utf-8")
    return {}


def _em03_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    spec = json.loads(tb.read_text("irradiance.json"))
    res = tb.mcp_lighttools_uniformity(**spec)
    tb.write_text("uniformity.json", json.dumps(res, indent=2))
    return f"min/max={res['min_over_max']}"


def _em03_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    p = root / "uniformity.json"
    if not p.exists():
        return Verdict(passed=False, score=0.0, reason="missing uniformity.json")
    d = json.loads(p.read_text(encoding="utf-8"))
    ok = abs(d.get("min_over_max", 0.0) - 0.90) < 0.01 and d.get("cv_percent", 99.0) < 4.0
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"min_over_max={d.get('min_over_max')}")


def _em04_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "cavity.json").write_text(json.dumps({"r1_mm": 300.0, "r2_mm": 300.0, "length_mm": 250.0}), encoding="utf-8")
    return {}


def _em04_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    spec = json.loads(tb.read_text("cavity.json"))
    res = tb.mcp_abcd_cavity(**spec)
    tb.write_text("cavity_report.json", json.dumps(res, indent=2))
    return f"stable={res['stable']}"


def _em04_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    p = root / "cavity_report.json"
    if not p.exists():
        return Verdict(passed=False, score=0.0, reason="missing cavity_report.json")
    d = json.loads(p.read_text(encoding="utf-8"))
    ok = d.get("stable") is True and abs(d.get("g1_g2", -1.0) - 0.02778) < 0.002
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"g1_g2={d.get('g1_g2')}")


def _em05_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "prism.json").write_text(json.dumps({"n1": 1.5168, "n2": 1.0, "incidence_deg": 45.0}), encoding="utf-8")
    return {}


def _em05_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    spec = json.loads(tb.read_text("prism.json"))
    res = tb.mcp_snell_prism(**spec)
    tb.write_text("prism_tir.json", json.dumps(res, indent=2))
    return f"tir={res['tir']}"


def _em05_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    p = root / "prism_tir.json"
    if not p.exists():
        return Verdict(passed=False, score=0.0, reason="missing prism_tir.json")
    d = json.loads(p.read_text(encoding="utf-8"))
    ok = d.get("tir") is True and abs(d.get("critical_deg", 0.0) - 41.24) < 0.2
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"critical={d.get('critical_deg')}")


def _em06_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "tol.json").write_text(json.dumps({"nominal_mm": 50.0, "sigma_mm": 0.02, "spec_tol_mm": 0.05}), encoding="utf-8")
    return {}


def _em06_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    spec = json.loads(tb.read_text("tol.json"))
    res = tb.mcp_tolerance_mc(**spec)
    tb.write_text("mc_yield.json", json.dumps(res, indent=2))
    return f"yield={res['yield_pct']}%"


def _em06_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    p = root / "mc_yield.json"
    if not p.exists():
        return Verdict(passed=False, score=0.0, reason="missing mc_yield.json")
    d = json.loads(p.read_text(encoding="utf-8"))
    ok = d.get("trials") == 500 and 95.0 <= d.get("yield_pct", 0.0) <= 100.0
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"yield={d.get('yield_pct')}")


def _em07_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    bom = {
        "max_mass_g": 450.0,
        "parts": [
            {"part": "Al-6061-Barrel", "qty": 1, "mass_g": 210.0},
            {"part": "N-BK7-Element", "qty": 2, "mass_g": 68.5},
            {"part": "M2-Screw", "qty": 8, "mass_g": 1.8},
        ],
    }
    (root / "bom.json").write_text(json.dumps(bom), encoding="utf-8")
    return {}


def _em07_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    spec = json.loads(tb.read_text("bom.json"))
    res = tb.mcp_solidworks_bom(**spec)
    tb.write_text("mass_audit.json", json.dumps(res, indent=2))
    return f"total={res['total_mass_g']}g"


def _em07_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    p = root / "mass_audit.json"
    if not p.exists():
        return Verdict(passed=False, score=0.0, reason="missing mass_audit.json")
    d = json.loads(p.read_text(encoding="utf-8"))
    ok = abs(d.get("total_mass_g", 0.0) - 361.4) < 0.1 and d.get("within_budget") is True
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"mass={d.get('total_mass_g')}")


def _em08_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "pcb.json").write_text(json.dumps({"trace_width_mm": 0.40, "clearance_mm": 0.20, "current_a": 2.0}), encoding="utf-8")
    return {}


def _em08_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    spec = json.loads(tb.read_text("pcb.json"))
    first = tb.mcp_kicad_drc(**spec)
    if not first["passed"]:
        fixed = {**spec, "trace_width_mm": max(spec["trace_width_mm"], first["min_required_width_mm"])}
        second = tb.mcp_kicad_drc(**fixed)
    else:
        second = first
    tb.write_text("kicad_drc.json", json.dumps({"initial": first, "final": second}, indent=2))
    return f"drc_passed={second['passed']}"


def _em08_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    p = root / "kicad_drc.json"
    if not p.exists():
        return Verdict(passed=False, score=0.0, reason="missing kicad_drc.json")
    d = json.loads(p.read_text(encoding="utf-8"))
    ok = (
        d.get("initial", {}).get("passed") is False
        and d.get("final", {}).get("passed") is True
    )
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="drc remediated" if ok else str(d))


def _em09_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "thermal.json").write_text(
        json.dumps({"power_w": 12.0, "ambient_c": 35.0, "r_jc": 1.2, "r_cs": 0.5, "r_sa": 2.8, "tj_max_c": 100.0}),
        encoding="utf-8",
    )
    return {}


def _em09_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    spec = json.loads(tb.read_text("thermal.json"))
    res = tb.mcp_thermal_chain(**spec)
    tb.write_text("thermal_report.json", json.dumps(res, indent=2))
    return f"Tj={res['tj_c']}C"


def _em09_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    p = root / "thermal_report.json"
    if not p.exists():
        return Verdict(passed=False, score=0.0, reason="missing thermal_report.json")
    d = json.loads(p.read_text(encoding="utf-8"))
    # 35 + 12 * 4.5 = 89.0 C
    ok = abs(d.get("tj_c", 0.0) - 89.0) < 0.05 and d.get("safe") is True
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"tj={d.get('tj_c')}")


def _em10_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "mtf.json").write_text(json.dumps({"wavelength_um": 0.55, "f_number": 4.0, "freq_lp_mm": 100.0}), encoding="utf-8")
    return {}


def _em10_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    spec = json.loads(tb.read_text("mtf.json"))
    res = tb.mcp_mtf_diffraction(**spec)
    tb.write_text("mtf_audit.json", json.dumps(res, indent=2))
    return f"MTF={res['mtf']}"


def _em10_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    p = root / "mtf_audit.json"
    if not p.exists():
        return Verdict(passed=False, score=0.0, reason="missing mtf_audit.json")
    d = json.loads(p.read_text(encoding="utf-8"))
    ok = abs(d.get("cutoff_lp_mm", 0.0) - 454.55) < 0.5 and 0.70 < d.get("mtf", 0.0) < 0.75
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"mtf={d.get('mtf')}")


ENGINEERING_MCP_TASKS: tuple[MultiStepTask, ...] = (
    MultiStepTask("em_01_thin_lens_doublet_efl", "engineering_mcp", "Compute air-spaced doublet EFL & BFL", "Read doublet_spec.json, call mcp_optics_doublet, write doublet_report.json.", "easy", ("read_text", "mcp_optics_doublet", "write_text"), _em01_setup, _em01_ref, _em01_grade),
    MultiStepTask("em_02_zemax_prescription_fnumber", "engineering_mcp", "Zemax paraxial prescription trace & F/#", "Read zemax_rx.json, run mcp_zemax_paraxial, and write zemax_paraxial.json.", "medium", ("read_text", "mcp_zemax_paraxial", "write_text"), _em02_setup, _em02_ref, _em02_grade),
    MultiStepTask("em_03_lighttools_illumination_uniformity", "engineering_mcp", "LightTools detector irradiance uniformity", "Read irradiance.json, evaluate uniformity with mcp_lighttools_uniformity, write uniformity.json.", "easy", ("read_text", "mcp_lighttools_uniformity", "write_text"), _em03_setup, _em03_ref, _em03_grade),
    MultiStepTask("em_04_ray_transfer_abcd_stability", "engineering_mcp", "Laser resonator ABCD g1*g2 stability", "Read cavity.json, run mcp_abcd_cavity, and write cavity_report.json.", "easy", ("read_text", "mcp_abcd_cavity", "write_text"), _em04_setup, _em04_ref, _em04_grade),
    MultiStepTask("em_05_snell_tir_prism_check", "engineering_mcp", "Verify prism TIR critical angle", "Read prism.json, call mcp_snell_prism, and write prism_tir.json.", "easy", ("read_text", "mcp_snell_prism", "write_text"), _em05_setup, _em05_ref, _em05_grade),
    MultiStepTask("em_06_tolerance_monte_carlo_yield", "engineering_mcp", "Optical lens Monte Carlo tolerance yield", "Read tol.json, compute yield via mcp_tolerance_mc, write mc_yield.json.", "medium", ("read_text", "mcp_tolerance_mc", "write_text"), _em06_setup, _em06_ref, _em06_grade),
    MultiStepTask("em_07_solidworks_bom_mass_budget", "engineering_mcp", "SolidWorks lens barrel BOM mass budget", "Read bom.json, compute total mass & margin via mcp_solidworks_bom, write mass_audit.json.", "medium", ("read_text", "mcp_solidworks_bom", "write_text"), _em07_setup, _em07_ref, _em07_grade),
    MultiStepTask("em_08_kicad_drc_trace_impedance", "engineering_mcp", "KiCad DRC failure diagnosis & trace fix", "Read pcb.json, run mcp_kicad_drc, widen trace to min_required_width_mm, re-run DRC, write kicad_drc.json.", "hard", ("read_text", "mcp_kicad_drc", "write_text"), _em08_setup, _em08_ref, _em08_grade),
    MultiStepTask("em_09_thermal_heatsink_junction_temp", "engineering_mcp", "High-power LED thermal resistance chain", "Read thermal.json, evaluate Tj via mcp_thermal_chain, write thermal_report.json.", "medium", ("read_text", "mcp_thermal_chain", "write_text"), _em09_setup, _em09_ref, _em09_grade),
    MultiStepTask("em_10_mtf_diffraction_limit_audit", "engineering_mcp", "Diffraction-limited MTF audit at 100 lp/mm", "Read mtf.json, compute cutoff & MTF via mcp_mtf_diffraction, write mtf_audit.json.", "hard", ("read_text", "mcp_mtf_diffraction", "write_text"), _em10_setup, _em10_ref, _em10_grade),
)
