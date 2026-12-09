#!/usr/bin/env python3
"""DRAFT oracle for the continuation power flow (backlog `continuation-power-flow`).

Not yet wired into generate_references.py. Computes the maximum loading
lambda_max of a PGLib case along "loads (P, Q) and generator P times 1 + lambda"
in two independent ways:

1. natural-parameter march with bisection on lambda using PYPOWER newtonpf
   (a lower bound: the largest lambda for which Newton still converges);
2. maximise lambda subject to the PYPOWER power-flow equations with scipy
   trust-constr and the exact Jacobian (its KKT point is the nose).

PYPOWER 5.1.21's own runcpf fails with this scipy (cpf_predictor.py line 40),
so it is not used. On 2026-12-09 the two methods agreed to better than 1e-9:
case14_ieee 2.6425598747, case30_ieee 1.7479227679, case118_ieee 1.0430275280.

Usage: .venv-oracle/bin/python -I validation/oracle/cpf_nose_draft.py case14_ieee
"""

import sys, time
import numpy as np
sys.path.insert(0, "validation/oracle")
from generate_references import load_ppc
from pypower.api import ext2int, makeYbus, makeSbus, bustypes, newtonpf, ppoption
from pypower.dSbus_dV import dSbus_dV
from scipy.optimize import minimize, NonlinearConstraint, BFGS
from scipy.sparse import hstack, csr_matrix
import scipy.sparse as sp

case = sys.argv[1]
ppc = ext2int(load_ppc(f"validation/cases/pglib/pglib_opf_{case}.m"))
base, bus, gen, branch = ppc["baseMVA"], ppc["bus"], ppc["gen"], ppc["branch"]
Y, _, _ = makeYbus(base, bus, branch)
ref, pv, pq = bustypes(bus, gen)
Sb = makeSbus(base, bus, gen)
t_bus, t_gen = bus.copy(), gen.copy(); t_bus[:, 2:4] *= 2; t_gen[:, 1] *= 2
Sx = makeSbus(base, t_bus, t_gen) - Sb
on = np.flatnonzero(gen[:, 7] > 0); gb = gen[on, 0].astype(int)
V0 = bus[:, 7] * np.exp(1j*np.pi/180*bus[:, 8]); vcb = np.ones(len(V0)); vcb[pq] = 0
k = np.flatnonzero(vcb[gb]); V0[gb[k]] = gen[on[k], 5] / abs(V0[gb[k]]) * V0[gb[k]]
opt = ppoption(VERBOSE=0, OUT_ALL=0, PF_TOL=1e-10, PF_MAX_IT=30)
pvpq = np.r_[pv, pq]

def solve(lam, Vs):
    V, ok, _ = newtonpf(Y, Sb + lam*Sx, Vs, ref, pv, pq, opt)
    return V if ok else None

# 1. Natural-parameter march + bisection: lower bound on lambda_max.
t = time.time()
lam, V, step = 0.0, solve(0.0, V0), 0.1
assert V is not None
while step > 1e-9:
    Vn = solve(lam + step, V)
    if Vn is not None: lam, V = lam + step, Vn
    else: step /= 2
lam_lb, V_lb = lam, V
print(f"bisection lower bound {lam_lb:.10f}  ({time.time()-t:.1f}s)")

# 2. maximise lambda subject to the power-flow equations (KKT = nose point).
nt, nm = len(pvpq), len(pq)
def unpack(x):
    Va = np.angle(V_lb).copy(); Vm = abs(V_lb).copy()
    Va[pvpq] = x[:nt]; Vm[pq] = x[nt:nt+nm]
    return Vm*np.exp(1j*Va), x[-1]
def F(x):
    V, l = unpack(x); m = V*np.conj(Y@V) - Sb - l*Sx
    return np.r_[m[pvpq].real, m[pq].imag]
def JF(x):
    V, l = unpack(x); dVm, dVa = dSbus_dV(Y, V)
    j11 = dVa[np.ix_(pvpq, pvpq)].real; j12 = dVm[np.ix_(pvpq, pq)].real
    j21 = dVa[np.ix_(pq, pvpq)].imag; j22 = dVm[np.ix_(pq, pq)].imag
    J = sp.vstack([sp.hstack([j11, j12]), sp.hstack([j21, j22])])
    col = -np.r_[Sx[pvpq].real, Sx[pq].imag]
    return sp.hstack([J, csr_matrix(col).T]).toarray()
x0 = np.r_[np.angle(V_lb)[pvpq], abs(V_lb)[pq], lam_lb]
t = time.time()
res = minimize(lambda x: -x[-1], x0, jac=lambda x: np.r_[np.zeros(len(x)-1), -1.0], method="trust-constr",
               constraints=[NonlinearConstraint(F, 0, 0, jac=JF, hess=BFGS())],
               options={"gtol": 1e-12, "xtol": 1e-14, "maxiter": 3000})
print(f"optimiser lambda_max {res.x[-1]:.10f}  status {res.status}  |F| {abs(F(res.x)).max():.1e} ({time.time()-t:.1f}s)")
