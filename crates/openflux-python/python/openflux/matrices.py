"""Matrices and linear sensitivity factors of a network.

>>> import openflux
>>> net = openflux.load("case118.m")
>>> openflux.matrices.ptdf(net)               # 186 branches x 118 buses
>>> openflux.matrices.lodf(net)               # 186 branches x 186 outages
>>> openflux.matrices.admittance(net).bus     # Ybus, a SciPy sparse matrix
>>> openflux.matrices.jacobian(net).matrix    # at the solution of the power flow
>>> openflux.matrices.voltage_sensitivities(net).vm_q    # dV/dQ in pu per MVAr

Rows and columns follow the network order, counted from 0, like the tables of a
result: they are positions, not the numbers of the buses. ``solve(net).buses["id"]``
has the number at every position. With a pandapower net,
``case.positions`` has the position of every bus of ``net.bus``, and ``case.branches`` says which
element every branch is. Power counts as it enters the network, so a load is negative. The factors are plain NumPy arrays; the sparse matrices need SciPy. The
equations are in ``spec/power-flow.md`` of the repository.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any, NamedTuple

import numpy as np

from . import Network, PowerFlowResult, _native, solve

__all__ = [
    "Admittance",
    "Jacobian",
    "VoltageSensitivities",
    "admittance",
    "jacobian",
    "lodf",
    "ptdf",
    "voltage_sensitivities",
]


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

    It is the matrix of Newton's method, so its inverse gives the change of the voltages for a
    change of the power that enters at the buses. Loads that depend on the voltage are in it.

    Rows: active power at ``angle_buses``, then reactive power at
    ``magnitude_buses``. Columns: angles at ``angle_buses``, then voltage
    magnitudes at ``magnitude_buses``. Both are positions in ``result.buses``, counted from 0.
    """

    matrix: Any
    angle_buses: np.ndarray
    magnitude_buses: np.ndarray


class VoltageSensitivities(NamedTuple):
    """How the voltages change with the power that enters: a row per bus, a column per bus with the power.

    ``vm_p`` and ``vm_q`` are changes of the magnitude in pu per MW and per MVAr, ``va_p`` and
    ``va_q`` those of the angle in degrees per MW and per MVAr.
    """

    vm_p: Any
    vm_q: Any
    va_p: Any
    va_q: Any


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


def voltage_sensitivities(
    network: Network, result: PowerFlowResult | None = None, *, buses: Iterable[int] | None = None
) -> VoltageSensitivities:
    """The change of every voltage for 1 MW or 1 MVAr more at a bus, at a solution (AC).

    ``vm_q[i, k]`` is dV/dQ: the change of the voltage at bus ``i``, in pu, per MVAr that enters
    more at bus ``k``. They are the inverse of :func:`jacobian`, so they hold for small changes, the
    slack bus covers the difference, and loads that depend on the voltage respond. More load is a
    change of the other sign.

    A bus with voltage control has zeros: its generator takes up the reactive power. A bus without
    supply has NaN. ``buses`` selects columns by position, counted from 0 (default: all, which takes
    four tables of buses x buses). ``result`` is as for :func:`jacobian`.
    """
    _scipy()
    from scipy.sparse.linalg import splu

    native = _native(network)
    count = native.counts()[0]
    columns = np.arange(count) if buses is None else np.array(_positions(buses, "buses"), dtype=np.int64)
    if len(columns) and columns.max() >= count:
        raise ValueError(f"there is no bus {columns.max()}: the network has {count} buses, counted from 0")
    matrix, angle, magnitude = jacobian(network, result)
    size = matrix.shape[0]
    tables = np.zeros((4, count, len(columns)))
    if size and len(columns):
        factors = splu(matrix)
        for table, rows, offset in ((0, angle, 0), (1, magnitude, len(angle))):
            row_of = np.full(count, -1)
            row_of[rows] = offset + np.arange(len(rows))
            at = np.flatnonzero(row_of[columns] >= 0)
            change = np.zeros((size, len(at)))
            change[row_of[columns[at]], np.arange(len(at))] = 1.0 / network.base_mva
            solved = factors.solve(change)
            tables[np.ix_([table], magnitude, at)] = solved[len(angle) :]
            tables[np.ix_([table + 2], angle, at)] = np.degrees(solved[: len(angle)])
    isolated = np.asarray(native.bus_roles()[2], dtype=np.int64)
    tables[:, isolated, :] = np.nan
    tables[:, :, np.isin(columns, isolated)] = np.nan
    return VoltageSensitivities(*tables)


def _table(data: bytearray, rows: int, columns: int) -> np.ndarray:
    return np.frombuffer(data, dtype=np.float64).reshape(rows, columns)


def _positions(entries: Iterable[int], what: str = "branches") -> list[int]:
    positions = [int(k) for k in entries]
    if any(k < 0 for k in positions):
        raise ValueError(f"{what} are counted from 0")
    return positions


def _scipy() -> Any:
    try:
        from scipy import sparse
    except ImportError as error:
        raise ImportError("the sparse matrices need SciPy: pip install scipy") from error
    return sparse
