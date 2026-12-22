#!/usr/bin/env python3
"""Generate reference power-flow solutions for the OpenFlux validation corpus.

Primary oracle: PYPOWER (BSD-3-Clause), a Python port of MATPOWER 4.1 that
operates directly on the MATPOWER case format, so no model conversion sits
between the case file and the reference solution.

Cross-check: pandapower (BSD-3-Clause). The MATPOWER case is converted with
``from_ppc`` and solved independently. The largest voltage discrepancy between
the two oracles is recorded in the reference file. It is informational and is
never used to decide whether OpenFlux passes. ``from_ppc`` departs from the
MATPOWER model in five places, so ``pandapower_case`` first rewrites the case
into an equivalent one that it converts faithfully (see that function and
validation/README.md, "pandapower cross-check").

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

Maximum loading: a third reference set holds the maximum loading parameter
(the nose of the PV curve) for the continuation power flow. PYPOWER 5.1.21's
own ``runcpf`` fails with the pinned scipy (``cpf_predictor``), so
``run_nose`` finds the nose by a method that shares nothing with a
continuation: Newton's method on the point-of-collapse equations, built from
PYPOWER's ``makeYbus``, ``makeSbus``, ``dSbus_dV`` and ``d2Sbus_dV2``. A
bisection on the loading with PYPOWER's ``newtonpf`` gives its starting point
and an independent lower bound that must agree with it.

Usage (from the repository root):

    python3 -m venv .venv-oracle
    .venv-oracle/bin/pip install -r validation/oracle/requirements.txt
    .venv-oracle/bin/python -I validation/oracle/generate_references.py [--only ID ...] [--set main|qlim|cpf|all]

The script writes validation/references/<case id>.json (set "main"),
validation/references/qlim/<case id>.json (set "qlim") and
validation/references/cpf/<case id>.json (set "cpf").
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
CPF_SCHEMA = "openflux.reference-cpf/v0"

# Maximum-loading oracle (run_nose): first loading step and final resolution
# of the bisection, limits of the point-of-collapse Newton iteration, and the
# largest accepted gap between the two methods.
NOSE_FIRST_STEP = 0.05
NOSE_RESOLUTION = 1e-9
NOSE_TOL = 1e-10
NOSE_MAX_IT = 30
NOSE_MAX_GAP = 1e-6
NOSE_MAX_LAMBDA = 1e3

# MATPOWER column indices (0-based), see MATPOWER caseformat.
BUS_I, BUS_TYPE, VM, VA = 0, 1, 7, 8
GEN_BUS, PG, QG, GEN_STATUS = 0, 1, 2, 7
PF_COL, QF_COL, PT_COL, QT_COL = 13, 14, 15, 16
BS_COL, BASE_KV_COL = 5, 9
BR_B_COL, TAP_COL, SHIFT_COL, BR_STATUS_COL = 4, 8, 9, 10
QMAX_COL, QMIN_COL = 3, 4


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


def run_nose(ppc: dict, scale_generation: bool) -> dict:
    """Maximum loading parameter ``lambda_max`` and the state at the nose.

    Every in-service load (P and Q) and, with ``scale_generation``, every
    in-service generator's P is multiplied by ``1 + lambda``. With ``x`` the
    power-flow unknowns, ``F(x, lambda) = 0`` the power-flow equations, ``J``
    their Jacobian and ``b = -dF/dlambda``:

    1. Bisection: raise lambda in steps from 0, each time solving with
       PYPOWER ``newtonpf`` from the previous solution, and halve the step
       when Newton fails. The last solvable lambda is a lower bound of
       ``lambda_max``.
    2. Point of collapse (Canizares and Alvarado, 1993): Newton's method on
       ``F(x, lambda) = 0, J(x)^T w = 0, b^T w = 1``. These are the
       first-order conditions for maximising lambda subject to the power-flow
       equations; the Jacobian is singular at their solution.

    Reactive limits are not enforced.
    """
    from pypower.api import ppoption
    from pypower.bustypes import bustypes
    from pypower.d2Sbus_dV2 import d2Sbus_dV2
    from pypower.dSbus_dV import dSbus_dV
    from pypower.ext2int import ext2int
    from pypower.idx_bus import PD, QD
    from pypower.idx_gen import VG
    from pypower.makeSbus import makeSbus
    from pypower.makeYbus import makeYbus
    from pypower.newtonpf import newtonpf
    from scipy import sparse
    from scipy.sparse.linalg import splu

    opt = ppoption(VERBOSE=0, OUT_ALL=0, PF_TOL=PF_TOL, PF_MAX_IT=PF_MAX_IT)
    start = time.perf_counter()
    external_ids = ppc["bus"][:, BUS_I].astype(int)
    ppc = ext2int({k: (v.copy() if isinstance(v, np.ndarray) else v) for k, v in ppc.items()})
    base_mva, bus, gen, branch = ppc["baseMVA"], ppc["bus"], ppc["gen"], ppc["branch"]
    ybus, _, _ = makeYbus(base_mva, bus, branch)
    ref, pv, pq = bustypes(bus, gen)
    sbus = makeSbus(base_mva, bus, gen)
    doubled_bus, doubled_gen = bus.copy(), gen.copy()
    doubled_bus[:, [PD, QD]] *= 2
    if scale_generation:
        doubled_gen[:, PG] *= 2
    transfer = makeSbus(base_mva, doubled_bus, doubled_gen) - sbus

    on = np.flatnonzero(gen[:, GEN_STATUS] > 0)
    gbus = gen[on, GEN_BUS].astype(int)
    v0 = bus[:, VM] * np.exp(1j * np.pi / 180 * bus[:, VA])
    vcb = np.ones(v0.shape)
    vcb[pq] = 0
    k = np.flatnonzero(vcb[gbus])
    v0[gbus[k]] = gen[on[k], VG] / abs(v0[gbus[k]]) * v0[gbus[k]]

    def solve(lam: float, v: np.ndarray) -> np.ndarray | None:
        with contextlib.redirect_stdout(io.StringIO()), warnings.catch_warnings(), \
                np.errstate(all="ignore"):
            warnings.simplefilter("ignore")
            v, ok, _ = newtonpf(ybus, sbus + lam * transfer, v, ref, pv, pq, opt)
        return v if ok else None

    def failed(reason: str) -> dict:
        return {"converged": False, "reason": reason,
                "oracle_runtime_s": time.perf_counter() - start}

    lam, v = 0.0, solve(0.0, v0)
    if v is None:
        return failed("the base case does not converge")
    step = NOSE_FIRST_STEP
    while step > NOSE_RESOLUTION:
        trial = solve(lam + step, v)
        if trial is None:
            step /= 2
        else:
            lam, v = lam + step, trial
            if lam > NOSE_MAX_LAMBDA:
                return failed(f"no maximum loading below lambda = {NOSE_MAX_LAMBDA:g}")
    lower_bound = lam

    pvpq = np.r_[pv, pq]
    n_angle, n = len(pvpq), len(pvpq) + len(pq)
    b = np.r_[transfer[pvpq].real, transfer[pq].imag]
    va, vm = np.angle(v), abs(v)

    def jacobian(v: np.ndarray):
        ds_dvm, ds_dva = (m.tocsr() for m in dSbus_dV(ybus, v))
        return sparse.bmat([
            [ds_dva[pvpq][:, pvpq].real, ds_dvm[pvpq][:, pq].real],
            [ds_dva[pq][:, pvpq].imag, ds_dvm[pq][:, pq].imag]], format="csc")

    def hessian(v: np.ndarray, w: np.ndarray):
        """Derivative of ``J^T w`` with respect to the unknowns."""
        w_p, w_q = np.zeros(len(v)), np.zeros(len(v))
        w_p[pvpq], w_q[pq] = w[:n_angle], w[n_angle:]
        p, q = ([m.tocsr() for m in d2Sbus_dV2(ybus, v, lam_)] for lam_ in (w_p, w_q))
        aa, av, va_, vv = (a.real + c.imag for a, c in zip(p, q))
        return sparse.bmat([[aa[pvpq][:, pvpq], av[pvpq][:, pq]],
                            [va_[pq][:, pvpq], vv[pq][:, pq]]], format="csc")

    # Close to the nose, J^-T b and J^-1 b point along the left and right null vectors.
    lu = splu(jacobian(v))
    w = lu.solve(b, trans="T")
    w /= w @ b
    along_curve = lu.solve(b)
    residual = np.inf
    for iterations in range(NOSE_MAX_IT + 1):
        v = vm * np.exp(1j * va)
        mismatch = v * np.conj(ybus @ v) - sbus - lam * transfer
        jac = jacobian(v)
        f = np.r_[mismatch[pvpq].real, mismatch[pq].imag, jac.T @ w, w @ b - 1]
        residual = float(np.max(np.abs(f)))
        if residual < NOSE_TOL or not np.isfinite(residual) or iterations == NOSE_MAX_IT:
            break
        col, row = sparse.csc_matrix(b[:, None]), sparse.csr_matrix(b[None, :])
        newton = sparse.bmat([[jac, None, -col], [hessian(v, w), jac.T, None], [None, row, None]],
                             format="csc")
        delta = splu(newton).solve(-f)
        va[pvpq] += delta[:n_angle]
        vm[pq] += delta[n_angle:n]
        w += delta[n:2 * n]
        lam += float(delta[2 * n])
    if not residual < NOSE_TOL:
        return failed(f"point-of-collapse Newton stopped at residual {residual:.1e}")
    if not -1e-9 <= lam - lower_bound <= NOSE_MAX_GAP:
        return failed(f"the point of collapse ({lam:.9f}) and the bisection lower bound "
                      f"({lower_bound:.9f}) disagree")

    # Right null vector of J from the bordered system: how the state moves at the nose.
    c = along_curve / np.linalg.norm(along_curve)
    bordered = sparse.bmat([[jac, sparse.csc_matrix(b[:, None])],
                            [sparse.csr_matrix(c[None, :]), None]], format="csc")
    null = splu(bordered).solve(np.r_[np.zeros(n), 1.0])[:n]
    dvm = np.zeros(len(v))
    dvm[pq] = null[n_angle:]
    if len(pq):
        dvm /= -dvm[np.argmax(np.abs(dvm))]

    # Back to case-file order; isolated buses, which ext2int removes, report 0.
    i2e = ppc["order"]["bus"]["i2e"].astype(int)
    row_of = {int(b_): i for i, b_ in enumerate(external_ids)}
    rows = np.array([row_of[int(e)] for e in i2e])

    def expand(values: np.ndarray) -> list[float]:
        out = np.zeros(len(external_ids))
        out[rows] = values
        return out.tolist()

    return {
        "converged": True,
        "oracle_runtime_s": time.perf_counter() - start,
        "lambda_max": lam,
        "lambda_lower_bound": lower_bound,
        "iterations": iterations,
        "residual": residual,
        "critical_bus": int(i2e[np.argmin(dvm)]) if len(pq) else None,
        "bus": {
            "id": external_ids.tolist(),
            "vm_pu": expand(vm),
            "va_deg": expand(np.degrees(va)),
            "dvm": expand(dvm),
        },
    }


def pandapower_case(ppc: dict) -> tuple[dict, dict]:
    """An equivalent MATPOWER case that ``from_ppc`` converts without changing the model.

    ``from_ppc`` (pandapower 3.5.6) departs from MATPOWER in five ways; each
    rewrite below leaves the MATPOWER power-flow model unchanged:

    1. Generator order: the first generator at a PV or slack bus becomes the
       voltage-controlling element even if it is out of service, which turns
       the in-service ones into fixed-output static generators and the bus
       into PQ. In-service generators are moved first (stable order).
    2. Slack bus without an in-service generator: MATPOWER's ``bustypes``
       makes the first PV bus the slack; pandapower has no reference bus. The
       same retyping is applied to the case.
    3. Transformer charging: a non-zero ``BR_B`` on a transformer becomes a
       magnetising admittance of magnitude ``sqrt(b^2 + g^2)``, always
       inductive, so a capacitive ``b`` changes sign. It is moved to bus
       shunts instead: ``b / (2 tap^2)`` at the from bus and ``b / 2`` at the
       to bus, exactly MATPOWER's branch model.
    4. Tap side: the tap is put on the high-voltage side, while MATPOWER puts
       it on the from bus. ``cross_check_pandapower`` therefore converts with
       the from bus as high-voltage side (see ``_from_bus_is_hv``).
    5. Several generators at one PV or slack bus: all but the first become
       static generators with their scheduled reactive output and their own
       limits, so with reactive limits enforced the first one alone must stay
       within its own range. In MATPOWER the bus total is shared in
       proportion to the ranges, so with finite limits all of them reach
       their limits together, when the total leaves the summed range. The
       first generator therefore gets the summed limits and the others zero
       reactive output and limits. Their scheduled reactive output is not
       used by MATPOWER at a PV or slack bus.

    Returns the case and the number of rewrites of each kind.
    """
    ppc = {k: (v.copy() if isinstance(v, np.ndarray) else v) for k, v in ppc.items()}
    bus, gen, branch = ppc["bus"], ppc["gen"], ppc["branch"]
    counts = {}

    order = np.lexsort((np.arange(len(gen)), gen[:, GEN_STATUS] <= 0))
    counts["generators_reordered"] = int(np.sum(order != np.arange(len(gen))))
    gen = gen[order]
    ppc["gen"] = gen

    row = {int(b): i for i, b in enumerate(bus[:, BUS_I])}
    live = {row[int(b)] for b in gen[gen[:, GEN_STATUS] > 0, GEN_BUS]}
    dead_ref = [i for i in range(len(bus)) if bus[i, BUS_TYPE] == 3 and i not in live]
    counts["slack_buses_retyped"] = 0
    if dead_ref and not any(bus[i, BUS_TYPE] == 3 and i in live for i in range(len(bus))):
        pv = [i for i in range(len(bus)) if bus[i, BUS_TYPE] == 2 and i in live]
        if pv:
            for i in dead_ref:
                bus[i, BUS_TYPE] = 1
            bus[pv[0], BUS_TYPE] = 3
            counts["slack_buses_retyped"] = len(dead_ref)

    counts["generator_limits_merged"] = 0
    first_at = {}
    for k in range(len(gen)):
        if gen[k, GEN_STATUS] <= 0 or bus[row[int(gen[k, GEN_BUS])], BUS_TYPE] not in (2, 3):
            continue
        i = row[int(gen[k, GEN_BUS])]
        if i not in first_at:
            first_at[i] = k
            continue
        j = first_at[i]
        gen[j, QMAX_COL] += gen[k, QMAX_COL]
        gen[j, QMIN_COL] += gen[k, QMIN_COL]
        gen[k, [QG, QMAX_COL, QMIN_COL]] = 0.0
        counts["generator_limits_merged"] += 1

    tap = branch[:, TAP_COL]
    is_trafo = ((tap != 0) & (tap != 1)) | (branch[:, SHIFT_COL] != 0)
    moved = np.flatnonzero(is_trafo & (branch[:, BR_B_COL] != 0))
    for k in moved:
        t = tap[k] if tap[k] != 0 else 1.0
        b = branch[k, BR_B_COL]
        if branch[k, BR_STATUS_COL] > 0:
            bus[row[int(branch[k, 0])], BS_COL] += b / 2 / t**2 * ppc["baseMVA"]
            bus[row[int(branch[k, 1])], BS_COL] += b / 2 * ppc["baseMVA"]
        branch[k, BR_B_COL] = 0.0
    counts["transformer_charging_moved"] = int(len(moved))
    kv = bus[:, BASE_KV_COL]
    f_kv = np.array([kv[row[int(b)]] for b in branch[:, 0]])
    t_kv = np.array([kv[row[int(b)]] for b in branch[:, 1]])
    counts["taps_on_low_voltage_from_bus"] = int(np.sum(is_trafo & (t_kv > f_kv)))
    return ppc, counts


@contextlib.contextmanager
def _from_bus_is_hv():
    """Make ``from_ppc`` treat every transformer's from bus as its high-voltage
    side, so the tap lands where MATPOWER puts it (rewrite 4 of
    ``pandapower_case``). Only the hv/lv assignment changes; the per-unit
    impedances are unchanged because the rated voltages are the bus voltages.
    """
    import sys as _sys
    module = _sys.modules["pandapower.converter.pypower.from_ppc"]
    original = module._branch_to_which

    def patched(ppc, **kwargs):
        is_line, is_trafo, is_impedance, to_vn_is_leq = original(ppc, **kwargs)
        return is_line, is_trafo, is_impedance, np.ones_like(to_vn_is_leq, dtype=bool)

    module._branch_to_which = patched
    try:
        yield
    finally:
        module._branch_to_which = original


def cross_check_pandapower(ppc: dict, primary: dict, enforce_q_lims: bool = False) -> dict:
    """Solve with pandapower and report the largest voltage difference."""
    import pandapower as pp
    from pandapower.converter.pypower.from_ppc import from_ppc

    case, adjustments = pandapower_case(ppc)
    result = {"oracle": "pandapower", "version": metadata.version("pandapower"),
              "enforce_q_lims": enforce_q_lims,
              "conversion": "from_ppc of an equivalent case (pandapower_case in generate_references.py)",
              "conversion_adjustments": adjustments}
    try:
        with warnings.catch_warnings(), contextlib.redirect_stdout(io.StringIO()), _from_bus_is_hv():
            warnings.simplefilter("ignore")
            net = from_ppc(case, f_hz=60, validate_conversion=False)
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
    # from_ppc keeps the bus row order; map by position. pandapower reports no
    # voltage (NaN) at isolated buses (type 4).
    energized = ppc["bus"][:, BUS_TYPE] != 4
    vm = net.res_bus.vm_pu.to_numpy()[energized]
    va = net.res_bus.va_degree.to_numpy()[energized]
    result["max_abs_vm_diff_pu"] = float(np.max(np.abs(vm - np.array(primary["bus"]["vm_pu"])[energized])))
    result["max_abs_va_diff_deg"] = float(np.max(np.abs(va - np.array(primary["bus"]["va_deg"])[energized])))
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


def generate_cpf(repo_root: Path, entry: dict) -> dict:
    case_path = repo_root / "validation" / entry["path"]
    ppc = load_ppc(case_path)
    return {
        "schema": CPF_SCHEMA,
        "case_id": entry["id"],
        "case_path": entry["path"],
        "case_sha256": sha256(case_path),
        "base_mva": ppc["baseMVA"],
        "oracle": {
            "name": "PYPOWER",
            "version": metadata.version("PYPOWER"),
            "numpy": np.__version__,
            "scipy": metadata.version("scipy"),
            "python": platform.python_version(),
            "options": {"pf_tol_pu": PF_TOL, "pf_max_it": PF_MAX_IT, "enforce_q_lims": False,
                        "bisection_resolution": NOSE_RESOLUTION, "nose_tol": NOSE_TOL,
                        "algorithm": "point-of-collapse Newton on PYPOWER makeYbus, makeSbus, "
                                     "dSbus_dV and d2Sbus_dV2, started from and checked against "
                                     "a bisection with PYPOWER newtonpf (run_nose in "
                                     "generate_references.py)"},
        },
        "conventions": {
            "lambda": "scaled injections are multiplied by 1 + lambda",
            "bus_order": "case file row order; isolated buses report 0",
            "dvm": "voltage part of the right null vector of the power-flow Jacobian at the "
                   "nose, scaled so that its largest entry in magnitude is -1",
            "critical_bus": "bus with the smallest dvm",
        },
        "load_and_generation": run_nose(ppc, scale_generation=True),
        "load_only": run_nose(ppc, scale_generation=False),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--only", nargs="*", help="case ids to (re)generate")
    parser.add_argument("--set", choices=["main", "qlim", "cpf", "all"], default="all",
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
            out.write_text(json.dumps(ref, indent=1, allow_nan=False) + "\n")
            ac, cc = ref["ac"], ref["cross_check"]
            print(f"{entry['id']:<28} qlim={'ok ' if ac['converged'] else 'NC '}"
                  f"passes={ac['passes']} limited={ac.get('limited_generators', '-')} "
                  f"pandapower: conv={cc.get('converged')} "
                  f"dVm={cc.get('max_abs_vm_diff_pu', float('nan')):.2e} "
                  f"dVa={cc.get('max_abs_va_diff_deg', float('nan')):.2e}"
                  + (f" ({ac['reason']})" if "reason" in ac else ""))
        if args.set in ("cpf", "all"):
            ref = generate_cpf(repo_root, entry)
            main_ref = Path(entry["reference"])
            out = repo_root / "validation" / main_ref.parent / "cpf" / main_ref.name
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(json.dumps(ref, indent=1, allow_nan=False) + "\n")
            for name in ("load_and_generation", "load_only"):
                r = ref[name]
                print(f"{entry['id']:<28} cpf {name:<20}"
                      + (f"lambda_max={r['lambda_max']:.10f} "
                         f"above bisection by {r['lambda_max'] - r['lambda_lower_bound']:.1e} "
                         f"critical bus {r['critical_bus']} ({r['oracle_runtime_s']:.1f} s)"
                         if r["converged"] else f"NC ({r['reason']})"), flush=True)
        if args.set in ("qlim", "cpf"):
            continue
        ref = generate(repo_root, entry)
        out = repo_root / "validation" / entry["reference"]
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(ref, indent=1, allow_nan=False) + "\n")
        cc = ref["cross_check"]
        print(f"{entry['id']:<28} ac={'ok ' if ref['ac']['converged'] else 'NC '}"
              f"dc={'ok ' if ref['dc']['converged'] else 'NC '}"
              f"pandapower: conv={cc.get('converged')} "
              f"dVm={cc.get('max_abs_vm_diff_pu', float('nan')):.2e} "
              f"dVa={cc.get('max_abs_va_diff_deg', float('nan')):.2e}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
