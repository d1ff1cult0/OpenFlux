"""Matrices and linear sensitivity factors of a network.

>>> import openflux
>>> net = openflux.load("case118.m")
>>> openflux.matrices.ptdf(net)               # 186 branches x 118 buses
>>> openflux.matrices.lodf(net)               # 186 branches x 186 outages
>>> openflux.matrices.admittance(net).bus     # Ybus, a SciPy sparse matrix
>>> openflux.matrices.jacobian(net).matrix    # at the solution of the power flow
>>> openflux.matrices.voltage_sensitivities(net).vm_q    # dV/dQ in pu per MVAr
>>> openflux.matrices.flow_sensitivities(net).loading_p  # % per MW, AC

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
    "FlowSensitivities",
    "Jacobian",
    "VoltageSensitivities",
    "admittance",
    "flow_sensitivities",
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


class FlowSensitivities(NamedTuple):
    """How flows and losses change with the power that enters: a row per branch, a column per bus.

    ``p_p`` and ``p_q`` are changes of the active power into a branch at its from end, in MW per MW and
    per MVAr, ``q_p`` and ``q_q`` those of the reactive power there. ``loading_p`` and ``loading_q`` are changes
    of its loading, in % per MW and per MVAr. ``loss_p`` and ``loss_q`` have one value per bus: the
    change of the losses of all branches together, in MW per MW and per MVAr.
    """

    p_p: Any
    p_q: Any
    q_p: Any
    q_q: Any
    loading_p: Any
    loading_q: Any
    loss_p: Any
    loss_q: Any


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


def flow_sensitivities(
    network: Network,
    result: PowerFlowResult | None = None,
    *,
    branches: Iterable[int] | None = None,
    buses: Iterable[int] | None = None,
    loading: str = "power",
) -> FlowSensitivities:
    """The change of every flow, loading and of the losses for 1 MW or 1 MVAr more at a bus (AC).

    ``p_p`` is the AC counterpart of :func:`ptdf`: at a solution, with voltages, losses and reactive
    power. ``loading_p[k, i]`` says how many percentage points branch ``k`` is loaded more per MW that
    enters at bus ``i``, and ``loss_p[i]`` is the marginal loss factor of the bus. The conventions
    are those of :func:`voltage_sensitivities`: small changes, the slack bus covers the difference,
    voltage control holds.

    The loading is that of the result, the higher one of both ends. ``loading="current"`` takes the
    current instead of the apparent power. It is NaN for a branch without a rating, out of service or without
    any flow. ``branches`` and ``buses`` select rows and columns by position, counted from 0; a few
    of either in a large network take little time and memory.
    """
    if loading not in ("power", "current"):
        raise ValueError(f"loading must be 'power' or 'current', got {loading!r}")
    count = _native(network).counts()[1]
    rows = np.arange(count) if branches is None else np.array(_positions(branches), dtype=np.int64)
    if len(rows) and rows.max() >= count:
        raise ValueError(f"there is no branch {rows.max()}: the network has {count}, counted from 0")
    result = solve(network) if result is None else result
    state = _FlowState(network, result)
    document = network.to_dict()["branches"]
    rate = np.array([b.get("rate_a_mva") or np.nan for b in document], dtype=float)
    limits = np.where([b["in_service"] for b in document], rate, np.nan) / network.base_mva
    size, slope = state.magnitudes(current=loading == "current")
    worst = rows + count * (size[count:][rows] > size[:count][rows])
    power = state.slopes[rows]
    loads = _rows(slope[worst], 100 / limits[rows])
    p, q, change = (state.respond(g, buses) for g in (power.real, power.imag, loads))
    loss_p, loss_q = state.losses(buses)
    return FlowSensitivities(*p, *q, *(c / network.base_mva for c in change), loss_p, loss_q)


class _FlowState:
    """The power at both ends of every branch and its slopes, with the factors of the Jacobian.

    ``power`` and ``slopes`` are in per unit, with a row for every from end and then one for every to end. The
    columns of the slopes are the angles of all buses (radians), then all voltages. ``alive`` tells whether
    anything can flow there. ``shunts`` are admittances that count as part of a branch, at its ends.
    """

    def __init__(self, network: Network, result: PowerFlowResult, shunts: Any = (0.0, 0.0)) -> None:
        sparse = _scipy()
        native = _native(network)
        self.buses, count, *_ = native.counts()
        self.base = network.base_mva
        self.matrix, self.angle, self.magnitude = jacobian(network, result)
        self.isolated = np.asarray(native.bus_roles()[2], dtype=np.int64)
        *_, ends, y = native.admittance()
        yff, yft, ytf, ytt = np.frombuffer(y, dtype=np.complex128).reshape(count, 4).T
        f, t = np.array(ends, dtype=np.int64).reshape(count, 2).T
        dead = np.isin(f, self.isolated) | np.isin(t, self.isolated)
        vm = result.buses["vm_pu"].copy()
        vm[self.isolated] = 1.0
        v = vm * np.exp(1j * np.radians(np.nan_to_num(result.buses["va_deg"])))
        parts = []
        for own, mutual, extra, a, b in ((yff, yft, shunts[0], f, t), (ytt, ytf, shunts[1], t, f)):
            through = np.where(dead, 0.0, v[a] * np.conj(mutual * v[b]))
            at_end = np.where(dead, 0.0, vm[a] ** 2 * np.conj(own + extra))
            slopes = [1j * through, -1j * through, (through + 2 * at_end) / vm[a], through / vm[b]]
            parts.append((through + at_end, slopes, [a, b, self.buses + a, self.buses + b], through != 0))
        powers, values, columns, alive = zip(*parts, strict=True)
        self.power, self.alive, self.count = np.concatenate(powers), np.concatenate(alive), count
        self.vm, self.bus = vm, np.concatenate([f, t])
        entries = np.hstack([np.stack(s, axis=1).ravel() for s in values])
        places = np.hstack([np.stack(c, axis=1).ravel() for c in columns])
        starts = 4 * np.arange(2 * count + 1)
        self.slopes = sparse.csr_array((entries, places, starts), shape=(2 * count, 2 * self.buses))
        self._factors: Any = None

    def magnitudes(self, *, current: bool) -> tuple[np.ndarray, Any]:
        """The apparent power, or the current, at every end, and its slopes: NaN where nothing flows."""
        size = np.abs(self.power)
        with np.errstate(invalid="ignore", divide="ignore"):
            slopes = _rows(self.slopes, np.conj(self.power) / size).real
        if current:
            # The third slope of every row is that of the voltage at the end itself.
            vm = self.vm[self.bus]
            slopes = _rows(slopes, 1 / vm)
            slopes.data[2::4] -= size / vm**2
            size = size / vm
        return size, slopes

    def losses(self, buses: Iterable[int] | None) -> tuple[np.ndarray, np.ndarray]:
        """The change of the losses of all branches."""
        total = np.asarray(self.slopes.real.sum(axis=0)).reshape(1, -1)
        p, q = self.respond(_scipy().csr_array(total), buses)
        return p[0], q[0]

    def respond(self, slopes: Any, buses: Iterable[int] | None) -> tuple[np.ndarray, np.ndarray]:
        """The changes of quantities with these slopes, per power that enters at the buses as active and
        as reactive power, all in per unit."""
        from scipy.sparse.linalg import splu

        columns = np.arange(self.buses) if buses is None else np.array(_positions(buses, "buses"), dtype=np.int64)
        if len(columns) and columns.max() >= self.buses:
            raise ValueError(f"there is no bus {columns.max()}: the network has {self.buses} buses, counted from 0")
        unknown = np.isnan(slopes.sum(axis=1))
        slopes = _rows(slopes, np.ones(len(unknown)))
        slopes.data = np.nan_to_num(slopes.data)
        slopes = slopes[:, np.concatenate([self.angle, self.buses + self.magnitude])]
        size = self.matrix.shape[0]
        out = np.zeros((2, slopes.shape[0], len(columns)))
        if size and len(columns) and slopes.shape[0]:
            self._factors = self._factors or splu(self.matrix)
            where = []
            for rows, offset in ((self.angle, 0), (self.magnitude, len(self.angle))):
                row_of = np.full(self.buses, -1)
                row_of[rows] = offset + np.arange(len(rows))
                at = np.flatnonzero(row_of[columns] >= 0)
                where.append((at, row_of[columns[at]]))
            if slopes.shape[0] <= sum(len(at) for at, _ in where):
                # One solution per quantity, with the transposed matrix.
                for first in range(0, slopes.shape[0], _AT_ONCE):
                    some = slice(first, first + _AT_ONCE)
                    solved = self._factors.solve(slopes[some].toarray().T, trans="T")
                    for table, (at, row) in zip(out, where, strict=True):
                        table[some, at] = solved[row].T
            else:
                for table, (at, row) in zip(out, where, strict=True):
                    for first in range(0, len(at), _AT_ONCE):
                        some = slice(first, first + _AT_ONCE)
                        change = np.zeros((size, len(at[some])))
                        change[row[some], np.arange(len(at[some]))] = 1.0
                        table[:, at[some]] = slopes @ self._factors.solve(change)
        out[:, :, np.isin(columns, self.isolated)] = np.nan
        out[:, unknown] = np.nan
        return out[0], out[1]


# Right-hand sides solved together, which bounds the memory.
_AT_ONCE = 512


def _rows(matrix: Any, factors: np.ndarray) -> Any:
    """The matrix with every row times its factor."""
    out = matrix.tocsr().astype(np.result_type(matrix.dtype, factors.dtype))
    out.data = out.data * np.repeat(factors, np.diff(out.indptr))
    return out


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
