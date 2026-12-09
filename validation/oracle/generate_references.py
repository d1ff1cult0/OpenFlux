#!/usr/bin/env python3
"""Generate reference power-flow solutions for the OpenFlux validation corpus.

Primary oracle: PYPOWER (BSD-3-Clause), a Python port of MATPOWER 4.1 that
operates directly on the MATPOWER case format, so no model conversion sits
between the case file and the reference solution.

Cross-check: pandapower (BSD-3-Clause). The MATPOWER case is converted with
``from_ppc`` and solved independently. The largest voltage discrepancy between
the two oracles is recorded in the reference file. It is informational: the
conversion to pandapower's element model can itself introduce differences, so
it is never used to decide whether OpenFlux passes.

Case files are parsed with matpowercaseframes, an implementation that is
independent of the OpenFlux MATPOWER parser, so a parser bug in either is
detected as a discrepancy instead of being reproduced in the reference.

Usage (from the repository root):

    python3 -m venv .venv-oracle
    .venv-oracle/bin/pip install -r validation/oracle/requirements.txt
    .venv-oracle/bin/python -I validation/oracle/generate_references.py [--only ID ...]

The script writes validation/references/<case id>.json.
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import io
import json
import platform
import sys
import time
import warnings
from importlib import metadata
from pathlib import Path

import numpy as np

# Oracle solver settings. The tolerance is far tighter than MATPOWER's default
# (1e-8 pu) so that the reference is limited by floating-point conditioning,
# not by where Newton's method happened to stop.
PF_TOL = 1e-10
PF_MAX_IT = 30

SCHEMA = "openflux.reference/v0"

# MATPOWER column indices (0-based), see MATPOWER caseformat.
BUS_I, BUS_TYPE, VM, VA = 0, 1, 7, 8
GEN_BUS, PG, QG, GEN_STATUS = 0, 1, 2, 7
PF_COL, QF_COL, PT_COL, QT_COL = 13, 14, 15, 16


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_ppc(path: Path) -> dict:
    from matpowercaseframes import CaseFrames

    cf = CaseFrames(str(path))
    return {
        "version": "2",
        "baseMVA": float(cf.baseMVA),
        "bus": cf.bus.values.astype(float).copy(),
        "gen": cf.gen.values.astype(float).copy(),
        "branch": cf.branch.values.astype(float).copy(),
    }


def bus_aggregate_gen(bus_ids: np.ndarray, gen: np.ndarray, col: int) -> list[float]:
    """Sum a generator column over in-service generators at each bus.

    Per-generator reactive power at buses with several generators is a
    convention (MATPOWER splits by reactive range), so the validator compares
    bus totals, which are uniquely defined by the network solution.
    """
    index = {int(b): i for i, b in enumerate(bus_ids)}
    total = np.zeros(len(bus_ids))
    for row in gen:
        if row[GEN_STATUS] > 0:
            total[index[int(row[GEN_BUS])]] += row[col]
    return total.tolist()


def run_pypower(ppc: dict, dc: bool) -> dict:
    from pypower.api import ppoption, rundcpf, runpf

    opt = ppoption(VERBOSE=0, OUT_ALL=0, PF_TOL=PF_TOL, PF_MAX_IT=PF_MAX_IT, ENFORCE_Q_LIMS=0)
    start = time.perf_counter()
    with contextlib.redirect_stdout(io.StringIO()):
        res, success = (rundcpf if dc else runpf)(
            {k: (v.copy() if isinstance(v, np.ndarray) else v) for k, v in ppc.items()}, opt
        )
    elapsed = time.perf_counter() - start
    out = {"converged": bool(success), "oracle_runtime_s": elapsed}
    if not success:
        return out
    bus, gen, branch = res["bus"], res["gen"], res["branch"]
    out["bus"] = {
        "id": bus[:, BUS_I].astype(int).tolist(),
        "va_deg": bus[:, VA].tolist(),
        "pg_mw": bus_aggregate_gen(bus[:, BUS_I], gen, PG),
    }
    out["branch"] = {"pf_mw": branch[:, PF_COL].tolist()}
    if not dc:
        out["bus"]["vm_pu"] = bus[:, VM].tolist()
        out["bus"]["qg_mvar"] = bus_aggregate_gen(bus[:, BUS_I], gen, QG)
        out["branch"]["qf_mvar"] = branch[:, QF_COL].tolist()
        out["branch"]["pt_mw"] = branch[:, PT_COL].tolist()
        out["branch"]["qt_mvar"] = branch[:, QT_COL].tolist()
    return out


def cross_check_pandapower(ppc: dict, primary: dict) -> dict:
    """Solve with pandapower and report the largest voltage difference."""
    import pandapower as pp
    from pandapower.converter.pypower.from_ppc import from_ppc

    result = {"oracle": "pandapower", "version": metadata.version("pandapower")}
    try:
        with warnings.catch_warnings(), contextlib.redirect_stdout(io.StringIO()):
            warnings.simplefilter("ignore")
            net = from_ppc({k: (v.copy() if isinstance(v, np.ndarray) else v) for k, v in ppc.items()},
                           f_hz=60, validate_conversion=False)
            pp.runpp(net, algorithm="nr", tolerance_mva=1e-9, max_iteration=PF_MAX_IT,
                     calculate_voltage_angles=True, trafo_model="pi", enforce_q_lims=False,
                     numba=False)
    except Exception as exc:  # noqa: BLE001 - recorded, not fatal
        result["converged"] = False
        result["error"] = f"{type(exc).__name__}: {exc}"
        return result
    result["converged"] = bool(net.converged)
    if not (net.converged and primary.get("converged")):
        return result
    # from_ppc keeps the bus row order; map by position.
    vm = net.res_bus.vm_pu.to_numpy()
    va = net.res_bus.va_degree.to_numpy()
    result["max_abs_vm_diff_pu"] = float(np.max(np.abs(vm - np.array(primary["bus"]["vm_pu"]))))
    result["max_abs_va_diff_deg"] = float(np.max(np.abs(va - np.array(primary["bus"]["va_deg"]))))
    return result


def generate(repo_root: Path, entry: dict) -> dict:
    case_path = repo_root / "validation" / entry["path"]
    ppc = load_ppc(case_path)
    ac = run_pypower(ppc, dc=False)
    dc = run_pypower(ppc, dc=True)
    return {
        "schema": SCHEMA,
        "case_id": entry["id"],
        "case_path": entry["path"],
        "case_sha256": sha256(case_path),
        "base_mva": ppc["baseMVA"],
        "oracle": {
            "name": "PYPOWER",
            "version": metadata.version("PYPOWER"),
            "numpy": np.__version__,
            "python": platform.python_version(),
            "options": {"pf_tol_pu": PF_TOL, "pf_max_it": PF_MAX_IT, "enforce_q_lims": False,
                        "algorithm": "newton-raphson (polar, full Jacobian)"},
        },
        "conventions": {
            "bus_order": "case file row order",
            "branch_order": "case file row order; out-of-service branches report zero flow",
            "pg_mw/qg_mvar": "sum over in-service generators at the bus",
        },
        "ac": ac,
        "dc": dc,
        "cross_check": cross_check_pandapower(ppc, ac),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--only", nargs="*", help="case ids to (re)generate")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parents[2]
    manifest = json.loads((repo_root / "validation" / "corpus.json").read_text())
    selected = [c for c in manifest["cases"] if not args.only or c["id"] in args.only]
    for entry in selected:
        ref = generate(repo_root, entry)
        out = repo_root / "validation" / entry["reference"]
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(ref, indent=1) + "\n")
        cc = ref["cross_check"]
        print(f"{entry['id']:<28} ac={'ok ' if ref['ac']['converged'] else 'NC '}"
              f"dc={'ok ' if ref['dc']['converged'] else 'NC '}"
              f"pandapower: conv={cc.get('converged')} "
              f"dVm={cc.get('max_abs_vm_diff_pu', float('nan')):.2e} "
              f"dVa={cc.get('max_abs_va_diff_deg', float('nan')):.2e}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
