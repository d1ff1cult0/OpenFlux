"""Matrices and linear sensitivity factors of a network.

>>> import openflux
>>> net = openflux.load("case118.m")
>>> openflux.matrices.ptdf(net)               # 186 branches x 118 buses
>>> openflux.matrices.lodf(net)               # 186 branches x 186 outages
>>> openflux.matrices.admittance(net).bus     # Ybus, a SciPy sparse matrix
>>> openflux.matrices.jacobian(net).matrix    # at the solution of the power flow

Rows and columns follow the network order, counted from 0, like the tables of a
result. The factors are plain NumPy arrays; the sparse matrices need SciPy. The
equations are in ``spec/power-flow.md`` of the repository.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any, NamedTuple

import numpy as np

from . import Network, PowerFlowResult, _native, solve

__all__ = ["Admittance", "Jacobian", "admittance", "jacobian", "lodf", "ptdf"]


class Admittance(NamedTuple):
    """Admittance matrices in per unit, for complex bus voltages ``v``.

    ``bus @ v`` are the currents that enter the network at the buses, and
    ``from_end @ v`` and ``to_end @ v`` those that enter the branches at their ends.
    """

    bus: Any
    from_end: Any
    to_end: Any


class Jacobian(NamedTuple):
    """Jacobian of the power flow, a sparse matrix in per unit (angles in radians).

    Rows: active power at ``angle_buses``, then reactive power at
    ``magnitude_buses``. Columns: angles at ``angle_buses``, then voltage
    magnitudes at ``magnitude_buses``.
    """

    matrix: Any
    angle_buses: np.ndarray
    magnitude_buses: np.ndarray


def ptdf(
    network: Network,
    branches: Iterable[int] | None = None,
    *,
    slack: Any = None,
    threads: int = 0,
) -> np.ndarray:
    """Power transfer distribution factors (DC): one row per branch, one column per bus.

    ``ptdf[k, i]`` is the change of the flow into branch ``k`` at its from end, in MW,
    when 1 MW more enters at bus ``i`` and leaves at the slack bus of its island. For a
    transfer from bus ``i`` to bus ``j`` use ``ptdf[:, i] - ptdf[:, j]``.

    ``branches`` selects rows (default: all). ``slack`` spreads the withdrawal over
    buses instead: one weight per bus, scaled to a sum of 1. That needs a network
    with one slack bus.
    """
    native = _native(network)
    buses, count, *_ = native.counts()
    rows = range(count) if branches is None else _positions(branches)
    table = _table(native.ptdf(list(rows), threads), len(rows), buses)
    if slack is None:
        return table
    weights = np.asarray(slack, dtype=np.float64)
    if weights.shape != (buses,):
        raise ValueError(f"slack must have shape ({buses},), got {weights.shape}")
    total = weights.sum()
    if not np.isfinite(total) or abs(total) < 1e-12:
        raise ValueError("the slack weights must have a finite sum other than 0")
    _, slacks, isolated = native.bus_roles()
    if len(slacks) != 1:
        raise ValueError(f"slack weights need a network with one slack bus, this has {len(slacks)}")
    if np.any(weights[isolated]):
        raise ValueError("an isolated bus cannot take part in the slack")
    table -= (table @ (weights / total))[:, np.newaxis]
    table[:, isolated] = 0.0
    return table


def lodf(
    network: Network, outages: Iterable[int] | None = None, *, threads: int = 0
) -> np.ndarray:
    """Line outage distribution factors (DC): one row per branch, one column per outage.

    ``lodf[k, o]`` is the share of the flow on branch ``o`` that moves to branch ``k``
    when ``o`` is taken out of service: the flows after it are
    ``flow + lodf[:, o] * flow[o]``. ``outages`` selects columns (default: every branch).

    A column is NaN if the outage cuts buses off from the slack bus, also if they have
    a generator of their own, and 0 if the branch is out of service already.
    """
    native = _native(network)
    _, count, *_ = native.counts()
    columns = range(count) if outages is None else _positions(outages)
    return _table(native.lodf(list(columns), threads), count, len(columns))


def admittance(network: Network) -> Admittance:
    """The bus and branch admittance matrices (Ybus, Yf, Yt) as SciPy CSR arrays.

    Taps, phase shifts, line charging and shunts are included; elements out of
    service are not.
    """
    sparse = _scipy()
    native = _native(network)
    buses, count, *_ = native.counts()
    row, column, values, ends, branch = native.admittance()
    y = np.frombuffer(values, dtype=np.complex128)
    from_bus, to_bus = np.array(ends, dtype=np.int64).reshape(count, 2).T
    yff, yft, ytf, ytt = np.frombuffer(branch, dtype=np.complex128).reshape(count, 4).T
    k = np.tile(np.arange(count), 2)
    ends_of = np.concatenate([from_bus, to_bus])

    def branch_matrix(at_from: np.ndarray, at_to: np.ndarray) -> Any:
        entries = np.concatenate([at_from, at_to])
        return sparse.csr_array((entries, (k, ends_of)), shape=(count, buses))

    return Admittance(
        sparse.csr_array((y, (row, column)), shape=(buses, buses)),
        branch_matrix(yff, yft),
        branch_matrix(ytf, ytt),
    )


def jacobian(network: Network, result: PowerFlowResult | None = None) -> Jacobian:
    """The Jacobian of the AC power flow at a solution, as a SciPy CSC array.

    ``result`` gives the voltages; without it the power flow is solved here. Which
    buses hold their voltage follows from the network, also if ``result`` was solved
    with ``enforce_q_limits``. Raises ``NotConvergedError`` without a solution.
    """
    sparse = _scipy()
    native = _native(network)
    table = (solve(network) if result is None else result).buses
    if len(table["vm_pu"]) != native.counts()[0]:
        raise ValueError("the result belongs to another network")
    row, column, values, angle, magnitude = native.jacobian(
        table["vm_pu"].tolist(), np.radians(table["va_deg"]).tolist()
    )
    size = len(angle) + len(magnitude)
    data = np.frombuffer(values, dtype=np.float64)
    return Jacobian(
        sparse.csc_array((data, (row, column)), shape=(size, size)),
        np.array(angle, dtype=np.int64),
        np.array(magnitude, dtype=np.int64),
    )


def _table(data: bytearray, rows: int, columns: int) -> np.ndarray:
    return np.frombuffer(data, dtype=np.float64).reshape(rows, columns)


def _positions(branches: Iterable[int]) -> list[int]:
    positions = [int(k) for k in branches]
    if any(k < 0 for k in positions):
        raise ValueError("branches are counted from 0")
    return positions


def _scipy() -> Any:
    try:
        from scipy import sparse
    except ImportError as error:
        raise ImportError("the sparse matrices need SciPy: pip install scipy") from error
    return sparse
