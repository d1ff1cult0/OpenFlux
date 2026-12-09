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

Reactive limits: a second reference set holds the AC solution with generator
reactive limits enforced (MATPOWER ``ENFORCE_Q_LIMS = 1``). PYPOWER 5.1.21's
own implementation of that option fails as soon as a limit is violated (an
operator-precedence error and float indices in ``runpf``), so
``run_pypower_qlim`` runs MATPOWER's outer loop itself, step for step, around
PYPOWER's unmodified ``bustypes``, ``makeYbus``, ``makeSbus``, ``newtonpf`` and
``pfsoln``. pandapower's independent ``enforce_q_lims`` is the cross-check.

Usage (from the repository root):

    python3 -m venv .venv-oracle
    .venv-oracle/bin/pip install -r validation/oracle/requirements.txt
    .venv-oracle/bin/python -I validation/oracle/generate_references.py [--only ID ...] [--set main|qlim|all]

The script writes validation/references/<case id>.json (set "main") and
validation/references/qlim/<case id>.json (set "qlim").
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
QLIM_SCHEMA = "openflux.reference-qlim/v0"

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


def solution_fields(bus: np.ndarray, gen: np.ndarray, branch: np.ndarray) -> dict:
    """AC reference quantities in case-file order (see ``run_pypower``)."""
    return {
        "bus": {
            "id": bus[:, BUS_I].astype(int).tolist(),
            "va_deg": bus[:, VA].tolist(),
            "pg_mw": bus_aggregate_gen(bus[:, BUS_I], gen, PG),
            "vm_pu": bus[:, VM].tolist(),
            "qg_mvar": bus_aggregate_gen(bus[:, BUS_I], gen, QG),
        },
        "branch": {
            "pf_mw": branch[:, PF_COL].tolist(),
            "qf_mvar": branch[:, QF_COL].tolist(),
            "pt_mw": branch[:, PT_COL].tolist(),
            "qt_mvar": branch[:, QT_COL].tolist(),
        },
    }


def run_pypower_qlim(ppc: dict) -> dict:
    """AC power flow with generator reactive limits enforced.

    MATPOWER ``runpf`` with ``ENFORCE_Q_LIMS = 1`` (all violations at once),
    following PYPOWER's ``runpf`` line by line with three corrections: the
    test for remaining PV and slack generators is written with integer bus
    indices and explicit parentheses, the infeasibility test requires the
    violating and remaining generators to be the same set (MATPOWER's
    ``&&``), and after a slack bus moved the remaining PV buses are typed
    with the ``PV`` constant (PYPOWER writes their index list instead). As in MATPOWER 6 and
    later, a Newton pass that does not converge ends the loop as a failure.
    """
    from pypower.api import ppoption
    from pypower.bustypes import bustypes
    from pypower.ext2int import ext2int
    from pypower.idx_brch import PF, QF, PT, QT
    from pypower.idx_bus import BUS_TYPE, PD, PQ, PV, QD, REF
    from pypower.idx_gen import GEN_BUS, GEN_STATUS, QMAX, QMIN, VG
    from pypower.int2ext import int2ext
    from pypower.makeSbus import makeSbus
    from pypower.makeYbus import makeYbus
    from pypower.newtonpf import newtonpf
    from pypower.pfsoln import pfsoln

    opt = ppoption(VERBOSE=0, OUT_ALL=0, PF_TOL=PF_TOL, PF_MAX_IT=PF_MAX_IT)
    violation = opt["OPF_VIOLATION"]
    start = time.perf_counter()
    ppc = {k: (v.copy() if isinstance(v, np.ndarray) else v) for k, v in ppc.items()}
    if ppc["branch"].shape[1] < QT + 1:
        ppc["branch"] = np.c_[ppc["branch"],
                              np.zeros((ppc["branch"].shape[0], QT + 1 - ppc["branch"].shape[1]))]
    ppc = ext2int(ppc)
    base_mva, bus, gen, branch = ppc["baseMVA"], ppc["bus"], ppc["gen"], ppc["branch"]
    i2e = ppc["order"]["bus"]["i2e"]

    ref, pv, pq = bustypes(bus, gen)
    on = np.flatnonzero(gen[:, GEN_STATUS] > 0)
    gbus = gen[on, GEN_BUS].astype(int)
    v0 = bus[:, VM] * np.exp(1j * np.pi / 180 * bus[:, VA])
    vcb = np.ones(v0.shape)
    vcb[pq] = 0
    k = np.flatnonzero(vcb[gbus])
    v0[gbus[k]] = gen[on[k], VG] / abs(v0[gbus[k]]) * v0[gbus[k]]

    ref0 = ref.copy()
    va_ref0 = bus[ref0, VA].copy()
    limited = np.zeros(0, dtype=int)
    fixed_qg = np.zeros(gen.shape[0])
    ybus, yf, yt = makeYbus(base_mva, bus, branch)

    passes = 0
    failure = None
    with contextlib.redirect_stdout(io.StringIO()):
        while True:
            sbus = makeSbus(base_mva, bus, gen)
            v, success, _ = newtonpf(ybus, sbus, v0, ref, pv, pq, opt)
            passes += 1
            if not success:
                failure = f"Newton pass {passes} did not converge"
                break
            bus, gen, branch = pfsoln(base_mva, bus, gen, branch, ybus, yf, yt, v, ref, pv, pq)

            status = gen[:, GEN_STATUS] > 0
            mx = np.flatnonzero(status & (gen[:, QG] > gen[:, QMAX] + violation))
            mn = np.flatnonzero(status & (gen[:, QG] < gen[:, QMIN] - violation))
            if len(mx) == 0 and len(mn) == 0:
                break
            infeas = np.union1d(mx, mn)
            gen_bus_type = bus[gen[:, GEN_BUS].astype(int), BUS_TYPE]
            remaining = np.flatnonzero(status & ((gen_bus_type == PV) | (gen_bus_type == REF)))
            if len(infeas) == len(remaining) and np.all(infeas == remaining):
                failure = f"all {len(remaining)} remaining PV/slack generators exceed their Q limits"
                break

            fixed_qg[mx] = gen[mx, QMAX]
            fixed_qg[mn] = gen[mn, QMIN]
            mx = np.r_[mx, mn].astype(int)
            gen[mx, QG] = fixed_qg[mx]
            for g in mx:
                gen[g, GEN_STATUS] = 0
                bi = int(gen[g, GEN_BUS])
                bus[bi, [PD, QD]] = bus[bi, [PD, QD]] - gen[g, [PG, QG]]
            if len(ref) > 1 and np.any(bus[gen[mx, GEN_BUS].astype(int), BUS_TYPE] == REF):
                failure = "MATPOWER cannot enforce Q limits at a slack bus with several slack buses"
                break
            bus[gen[mx, GEN_BUS].astype(int), BUS_TYPE] = PQ
            ref_temp = ref
            ref, pv, pq = bustypes(bus, gen)
            if not np.array_equal(ref, ref_temp):
                bus[ref, BUS_TYPE] = REF
                bus[pv, BUS_TYPE] = PV
            limited = np.r_[limited, mx].astype(int)
    elapsed = time.perf_counter() - start
    out = {"converged": failure is None, "oracle_runtime_s": elapsed, "passes": passes}
    if failure is not None:
        out["reason"] = failure
        return out

    switched = sorted({int(i2e[int(b)]) for b in gen[limited, GEN_BUS]})
    gen[limited, QG] = fixed_qg[limited]
    for g in limited:
        bi = int(gen[g, GEN_BUS])
        bus[bi, [PD, QD]] = bus[bi, [PD, QD]] + gen[g, [PG, QG]]
        gen[g, GEN_STATUS] = 1
    if not np.array_equal(ref, ref0):
        bus[:, VA] = bus[:, VA] - bus[ref0, VA] + va_ref0

    ppc["bus"], ppc["gen"], ppc["branch"] = bus, gen, branch
    res = int2ext(ppc)
    off = res["order"]["gen"]["status"]["off"]
    if len(off) > 0:
        res["gen"][np.ix_(off, [PG, QG])] = 0
    off = res["order"]["branch"]["status"]["off"]
    if len(off) > 0:
        res["branch"][np.ix_(off, [PF, QF, PT, QT])] = 0
    out.update(solution_fields(res["bus"], res["gen"], res["branch"]))
    out["limited_generators"] = int(len(limited))
    out["pv_to_pq_buses"] = switched
    out["slack_bus"] = [int(i2e[int(r)]) for r in ref]
    return out


def cross_check_pandapower(ppc: dict, primary: dict, enforce_q_lims: bool = False) -> dict:
    """Solve with pandapower and report the largest voltage difference."""
    import pandapower as pp
    from pandapower.converter.pypower.from_ppc import from_ppc

    result = {"oracle": "pandapower", "version": metadata.version("pandapower"),
              "enforce_q_lims": enforce_q_lims}
    try:
        with warnings.catch_warnings(), contextlib.redirect_stdout(io.StringIO()):
            warnings.simplefilter("ignore")
            net = from_ppc({k: (v.copy() if isinstance(v, np.ndarray) else v) for k, v in ppc.items()},
                           f_hz=60, validate_conversion=False)
            pp.runpp(net, algorithm="nr", tolerance_mva=1e-9, max_iteration=PF_MAX_IT,
                     calculate_voltage_angles=True, trafo_model="pi", enforce_q_lims=enforce_q_lims,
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


def generate_qlim(repo_root: Path, entry: dict) -> dict:
    case_path = repo_root / "validation" / entry["path"]
    ppc = load_ppc(case_path)
    ac = run_pypower_qlim(ppc)
    return {
        "schema": QLIM_SCHEMA,
        "case_id": entry["id"],
        "case_path": entry["path"],
        "case_sha256": sha256(case_path),
        "base_mva": ppc["baseMVA"],
        "oracle": {
            "name": "PYPOWER",
            "version": metadata.version("PYPOWER"),
            "numpy": np.__version__,
            "python": platform.python_version(),
            "options": {"pf_tol_pu": PF_TOL, "pf_max_it": PF_MAX_IT, "enforce_q_lims": 1,
                        "q_violation_mvar": 5e-6,
                        "algorithm": "newton-raphson (polar, full Jacobian); MATPOWER runpf "
                                     "reactive-limit loop around PYPOWER newtonpf and pfsoln "
                                     "(run_pypower_qlim in generate_references.py)"},
        },
        "conventions": {
            "bus_order": "case file row order",
            "branch_order": "case file row order; out-of-service branches report zero flow",
            "pg_mw/qg_mvar": "sum over in-service generators at the bus",
            "va_deg": "original slack bus keeps its angle when the slack moved",
        },
        "ac": ac,
        "cross_check": cross_check_pandapower(ppc, ac, enforce_q_lims=True),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--only", nargs="*", help="case ids to (re)generate")
    parser.add_argument("--set", choices=["main", "qlim", "all"], default="all",
                        help="which reference set to write (default: all)")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parents[2]
    manifest = json.loads((repo_root / "validation" / "corpus.json").read_text())
    selected = [c for c in manifest["cases"] if not args.only or c["id"] in args.only]
    for entry in selected:
        if args.set in ("qlim", "all"):
            ref = generate_qlim(repo_root, entry)
            main_ref = Path(entry["reference"])
            out = repo_root / "validation" / main_ref.parent / "qlim" / main_ref.name
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(json.dumps(ref, indent=1) + "\n")
            ac, cc = ref["ac"], ref["cross_check"]
            print(f"{entry['id']:<28} qlim={'ok ' if ac['converged'] else 'NC '}"
                  f"passes={ac['passes']} limited={ac.get('limited_generators', '-')} "
                  f"pandapower: conv={cc.get('converged')} "
                  f"dVm={cc.get('max_abs_vm_diff_pu', float('nan')):.2e} "
                  f"dVa={cc.get('max_abs_va_diff_deg', float('nan')):.2e}"
                  + (f" ({ac['reason']})" if "reason" in ac else ""))
        if args.set == "qlim":
            continue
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
