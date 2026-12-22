"""Power flows of PyPSA networks (``pip install "openflux-engine[pypsa]"``).

>>> from openflux.pypsa import from_pypsa, pf
>>> info = pf(n)                      # instead of n.pf(): all snapshots at once
>>> n.buses_t.v_mag_pu                # the same tables, filled in place
>>> case = from_pypsa(n, n.snapshots[0])
>>> openflux.screen(case.network)     # N-1 analysis of one snapshot

Line and transformer types, the T model, tap sides, links, bus controls and
sub-networks mean what they mean in ``n.pf``: PyPSA's own methods prepare them.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

import numpy as np

from . import Network, solve_scenarios

if TYPE_CHECKING:
    import pandas as pd

__all__ = ["PypsaCase", "from_pypsa", "pf"]

# PyPSA computes per unit of 1 MVA.
_BASE = 100.0
_ONE_PORTS = ("Generator", "Load", "StorageUnit", "Store")


@dataclass(frozen=True)
class PypsaCase:
    """One snapshot of a PyPSA network as an OpenFlux network.

    ``buses`` gives the OpenFlux bus number of every bus name. ``branches`` has the
    component and the name of every branch, in the order of the rows of
    ``result.branches``.
    """

    network: Network
    buses: pd.Series
    branches: pd.MultiIndex
    notes: list[str]

    def __repr__(self) -> str:
        text = repr(self.network).replace("openflux.Network", "PypsaCase", 1)
        count = len(self.notes)
        return text if not count else f"{text[:-1]}; {count} {'note' if count == 1 else 'notes'}>"


def pf(
    n: Any,
    snapshots: Any = None,
    *,
    x_tol: float = 1e-6,
    distribute_slack: bool = False,
    slack_weights: str = "p_set",
    max_iterations: int = 30,
    threads: int = 0,
) -> dict[str, pd.DataFrame]:
    """Solve the AC power flow of all snapshots and write the results into ``n``.

    Takes the place of ``n.pf()``: the same inputs (``p_set``, ``q_set``,
    ``v_mag_pu_set``, controls), the same output tables, and a dictionary with
    ``n_iter`` and ``converged`` per snapshot and sub-network. Snapshots are
    solved in parallel (``threads=0``: all processors).

    Differences: snapshots without a solution are NaN instead of the last
    iterate, set points that are not given count as zero, inactive generators
    take no part in a distributed slack, and ``slack_weights`` is ``"p_set"``, ``"p_nom"`` or
    ``"p_nom_opt"``, not a table of weights.
    """
    import pandas as pd

    if slack_weights not in ("p_set", "p_nom", "p_nom_opt"):
        raise ValueError("slack_weights must be 'p_set', 'p_nom' or 'p_nom_opt'; for others use n.pf()")
    if not x_tol > 0:
        raise ValueError(f"x_tol must be positive, got {x_tol}")
    subs = _prepare(n)
    sns = _snapshots(n, snapshots)
    out = _Tables(n, sns)
    scheduled_p, scheduled_q = _injections(n, sns, out)
    columns = [sub.name for sub in subs]
    iterations = pd.DataFrame(0, index=sns, columns=columns)
    converged = pd.DataFrame(True, index=sns, columns=columns)
    v_set = _dense(n, "Bus", "v_mag_pu_set", sns).to_numpy(float)

    # Tables are addressed by the position of buses and generators in ``n``.
    buses, generators = n.buses.index, n.generators.index
    generator_bus = buses.get_indexer(n.generators.bus)
    active = n.generators.active.to_numpy(bool)
    if slack_weights == "p_set":
        weights = out["Generator", "p"].copy()
    else:
        weights = np.tile(n.generators[slack_weights].to_numpy(float), (len(sns), 1))

    for sub in subs:
        names, slack = sub.buses_o, sub.slack_generator
        at = buses.get_indexer(names)
        position = np.full(len(buses), -1)
        position[at] = np.arange(len(at))
        members = np.flatnonzero(active & (position[generator_bus] >= 0))
        scheduled = scheduled_p[:, at] + 1j * scheduled_q[:, at]
        share = None
        if distribute_slack and len(members):
            share = weights[:, members]
            total = share.sum(axis=1, keepdims=True)
            if (total == 0).any() and len(names) > 1:
                raise ValueError(f"all slack weights ({slack_weights}) of sub-network {sub.name} are zero")
            # At a single bus without weights the slack generator supplies the rest.
            alone = (generators[members] == slack).astype(float)
            share = np.where(total == 0, alone, share / np.where(total == 0, 1.0, total))
        if len(names) == 1:
            # Nothing to solve: the generators supply what is left at the bus.
            out["Bus", "v_mag_pu"][:, at] = v_set[:, at]
            extra, injected = -scheduled[:, 0].real, np.zeros_like(scheduled)
        else:
            where = position[generator_bus[members]]
            solved = _solve(
                n, sub, scheduled, v_set[:, at], where, share, x_tol, max_iterations, threads
            )
            iterations[sub.name], converged[sub.name] = solved.iterations, solved.converged
            injected, extra = solved.injected, solved.extra
            out["Bus", "v_mag_pu"][:, at], out["Bus", "v_ang"][:, at] = solved.vm, solved.va
            for component, rows in solved.model.rows.items():
                k = out.columns(component, solved.model.index[rows].get_level_values(1))
                for end, flow in (("0", solved.s_from), ("1", solved.s_to)):
                    out[component, "p" + end][:, k] = flow[:, rows].real
                    out[component, "q" + end][:, k] = flow[:, rows].imag
            shunts = n.shunt_impedances[n.shunt_impedances.bus.isin(names)]
            k = out.columns("ShuntImpedance", shunts.index)
            v2 = solved.vm[:, names.get_indexer(shunts.bus)] ** 2
            out["ShuntImpedance", "p"][:, k] = v2 * shunts.g_pu.to_numpy()
            out["ShuntImpedance", "q"][:, k] = v2 * shunts.b_pu.to_numpy()

        out["Bus", "p"][:, at], out["Bus", "q"][:, at] = injected.real, injected.imag
        if slack is None:
            continue
        if share is not None:
            out["Generator", "p"][:, members] += share * extra[:, None]
        else:
            out["Generator", "p"][:, generators.get_loc(slack)] += extra
        # PyPSA orders the buses as slack, PV, PQ.
        controlled = 1 + len(sub.pvs)
        k = generators.get_indexer(n.buses.generator[names[:controlled]])
        out["Generator", "q"][:, k] += (injected - scheduled).imag[:, :controlled]

    out.write()
    return {"n_iter": iterations, "converged": converged}


def from_pypsa(n: Any, snapshot: Any = None) -> PypsaCase:
    """Convert one snapshot (default: the first) of a PyPSA network.

    For outage screening, maximum loading and the other studies of
    :mod:`openflux`. Generators, storage units and stores become generators with
    their limits, and links become loads at their buses. Buses without a line or
    transformer are left out. Branch ratings are ``s_nom``, without
    ``s_max_pu``; extendable components use their optimised size.
    """
    import pandas as pd

    subs = _prepare(n)
    sns = _snapshots(n, None if snapshot is None else [snapshot])[:1]
    out = _Tables(n, sns)
    _injections(n, sns, out)
    kept = [sub for sub in subs if len(sub.buses_o) > 1]
    if not kept:
        raise ValueError("the network has no line or transformer in service")
    names = pd.Index([name for sub in kept for name in sub.buses_o])
    number = pd.Series(range(1, len(names) + 1), index=names)
    v_set = _dense(n, "Bus", "v_mag_pu_set", sns).iloc[0]
    models = [_Branches(sub) for sub in kept]
    doc = _document(n, names, v_set[names].to_numpy(), models)
    doc["name"] = str(n.name or "")
    notes = []
    if len(subs) > len(kept):
        notes.append(f"{len(subs) - len(kept)} buses without a line or transformer are left out")

    for component in _ONE_PORTS:
        table = n.c[component].static
        table = table[table.active & table.bus.isin(names)]
        k = out.columns(component, table.index)
        p, q = (out[component, a][0, k] * table.sign.to_numpy() for a in "pq")
        if component == "Load":
            doc["loads"] += [
                {"bus": int(number[bus]), "p_mw": -a, "q_mvar": -b}
                for bus, a, b in zip(table.bus, p, q, strict=True)
            ]
            continue
        size = "e_nom" if component == "Store" else "p_nom"
        limit = _size(table, size)
        if component == "Store":
            low, high = np.full(len(table), -np.inf), np.full(len(table), np.inf)
        else:
            low, high = (
                _dense(n, component, a, sns).iloc[0][table.index].to_numpy() * limit
                for a in ("p_min_pu", "p_max_pu")
            )
        doc["generators"] += [
            {
                "bus": int(number[bus]),
                "p_mw": a,
                "q_mvar": b,
                "vm_setpoint_pu": float(v_set[bus]),
                "p_min_mw": _finite(lo),
                "p_max_mw": _finite(hi),
            }
            for bus, a, b, lo, hi in zip(table.bus, p, q, low, high, strict=True)
        ]
    links = 0
    for port in _ports(n):
        table = n.links[n.links.active & n.links["bus" + port].isin(names)]
        flow = out["Link", "p" + port][0, out.columns("Link", table.index)]
        links += len(table)
        doc["loads"] += [
            {"bus": int(number[bus]), "p_mw": a, "q_mvar": 0.0}
            for bus, a in zip(table["bus" + port], flow, strict=True)
        ]
    if links:
        notes.append(f"{links} ends of links are loads with a fixed power")
    if any(np.any(m.g != 0) for m in models):
        notes.append("the conductance of branches is represented as bus shunts")
    index = models[0].index
    for m in models[1:]:
        index = index.append(m.index)
    return PypsaCase(Network.from_dict(doc), number, index, notes)


def _prepare(n: Any) -> list[Any]:
    """Runs PyPSA's own preparation; returns the sub-networks."""
    if getattr(n, "has_scenarios", False):
        raise ValueError("stochastic networks are not supported; select one scenario first")
    if len(getattr(n, "processes", ())):
        raise ValueError("Process components are not supported")
    n.determine_network_topology()
    n.calculate_dependent_values()
    subs = list(n.sub_networks.obj)
    for sub in subs:
        sub.find_bus_controls()
        if len(sub.buses_o) > 1 and n.sub_networks.at[sub.name, "carrier"] != "AC":
            raise ValueError(f"sub-network {sub.name} is not AC: {', '.join(map(str, sub.buses_o[:3]))}, ...")
    return subs


def _snapshots(n: Any, snapshots: Any) -> Any:
    if snapshots is None:
        return n.snapshots
    import pandas as pd

    single = isinstance(snapshots, (str, tuple)) or not np.iterable(snapshots)
    wanted = [snapshots] if single else list(snapshots)
    at = n.snapshots.get_indexer(pd.Index(wanted, tupleize_cols=n.snapshots.nlevels > 1))
    if (at < 0).any():
        raise ValueError(f"no snapshot {wanted[int(np.argmin(at))]!r} in the network")
    return n.snapshots[at]


def _dense(n: Any, component: str, attribute: str, sns: Any) -> pd.DataFrame:
    return n.get_switchable_as_dense(component, attribute, sns)


def _ports(n: Any) -> list[str]:
    return [c[3:] for c in n.links.columns if c.startswith("bus") and c[3:].isdigit()]


def _size(table: pd.DataFrame, name: str) -> np.ndarray:
    size, best = table[name], table[name + "_opt"]
    return size.where(~table[name + "_extendable"] | (best <= 0), best).to_numpy(float)


def _finite(value: float) -> float | None:
    return float(value) if math.isfinite(value) else None


class _Tables:
    """The result tables of the snapshots solved, with a column per element of
    ``n``. They are written to ``n`` at the end, so an error on the way leaves the
    network without half a result."""

    def __init__(self, n: Any, sns: Any) -> None:
        self._n, self._sns = n, sns
        self._tables: dict[tuple[str, str], np.ndarray] = {}

    def __getitem__(self, key: tuple[str, str]) -> np.ndarray:
        if key not in self._tables:
            self._tables[key] = np.zeros((len(self._sns), len(self._n.c[key[0]].static)))
        return self._tables[key]

    def columns(self, component: str, names: Any) -> np.ndarray:
        return self._n.c[component].static.index.get_indexer(names)

    def write(self) -> None:
        import pandas as pd

        for (component, attribute), table in self._tables.items():
            dynamic = self._n.c[component].dynamic
            columns = self._n.c[component].static.index
            default = 1.0 if attribute == "v_mag_pu" else 0.0
            if self._sns.equals(self._n.snapshots):
                columns = dynamic[attribute].iloc[:0].reindex(columns=columns).columns
                dynamic[attribute] = pd.DataFrame(table, self._n.snapshots, columns)
            else:
                whole = dynamic[attribute].reindex(columns=columns, fill_value=default)
                whole.loc[self._sns] = table
                dynamic[attribute] = whole


def _injections(n: Any, sns: Any, out: _Tables) -> tuple[np.ndarray, np.ndarray]:
    """Scheduled P and Q into every bus; the elements take their set points."""
    totals = np.zeros((2, len(sns), len(n.buses)))

    def add(total: np.ndarray, buses: pd.Series, values: np.ndarray) -> None:
        np.add.at(total.T, n.buses.index.get_indexer(buses), values.T)

    for total, power in zip(totals, "pq", strict=True):
        for component in _ONE_PORTS:
            table = n.c[component].static
            values = np.nan_to_num(_dense(n, component, power + "_set", sns).to_numpy(float))
            values = values * table.active.to_numpy(bool)
            out[component, power][:] = values
            add(total, table.bus, values * table.sign.to_numpy())
    if len(n.links):
        sent = np.nan_to_num(_dense(n, "Link", "p_set", sns).to_numpy(float))
        sent = sent * n.links.active.to_numpy(bool)
        for port in _ports(n):
            used = (n.links["bus" + port] != "").to_numpy()
            flow = sent * used
            if port != "0":
                efficiency = "efficiency" if port == "1" else "efficiency" + port
                flow = -flow * np.nan_to_num(_dense(n, "Link", efficiency, sns).to_numpy(float))
            out["Link", "p" + port][:] = flow
            add(totals[0], n.links["bus" + port][used], -flow[:, used])
    return totals[0], totals[1]


class _Branches:
    """The branches of a sub-network in the branch model of OpenFlux: the tap at
    ``bus0``, and conductance as shunts at the two ends."""

    def __init__(self, sub: Any) -> None:
        table = sub.branches()
        table = table[table.active]
        self.index = table.index
        self.bus0, self.bus1 = table.bus0, table.bus1
        component = table.index.get_level_values(0)
        self.transformer = component == "Transformer"
        self.rows = {c: np.flatnonzero(component == c) for c in component.unique()}

        def column(name: str, absent: float) -> np.ndarray:
            if name not in table:
                return np.full(len(table), absent)
            return table[name].astype(float).fillna(absent).to_numpy()

        tap = column("tap_ratio", 1.0)
        tap = np.where(tap == 0, 1.0, tap)
        # A tap at the other end is the same circuit seen through 1 / tap.
        square = np.where(column("tap_side", 0.0) == 1, tap**2, 1.0)
        self.tap = np.where(square != 1, 1 / tap, tap)
        self.r, self.x = column("r_pu", 0.0) * square, column("x_pu", 0.0) * square
        self.g, self.b = column("g_pu", 0.0) / square, column("b_pu", 0.0) / square
        self.shift = column("phase_shift", 0.0)
        self.rating = _size(table, "s_nom")


def _document(n: Any, names: Any, v_set: np.ndarray, models: list[_Branches]) -> dict[str, Any]:
    """The network without loads and generators; bus k of ``names`` has number k + 1."""
    buses = n.buses.loc[names]
    kinds = buses.control.str.lower()
    doc_buses = [
        {
            "id": k + 1,
            "name": str(name),
            "kind": kind,
            "base_kv": float(kv),
            "vm_pu": 1.0,
            "va_deg": 0.0,
            **({"vm_min_pu": float(low)} if low > 0 else {}),
            **({"vm_max_pu": float(high)} if high < math.inf else {}),
        }
        for k, (name, kind, kv, low, high) in enumerate(
            zip(names, kinds, buses.v_nom, buses.v_mag_pu_min, buses.v_mag_pu_max, strict=True)
        )
    ]
    shunt = np.zeros(len(names), dtype=complex)
    table = n.shunt_impedances[n.shunt_impedances.bus.isin(names)]
    np.add.at(shunt, names.get_indexer(table.bus), (table.g_pu + 1j * table.b_pu).to_numpy())
    branches = []
    for m in models:
        f, t = names.get_indexer(m.bus0), names.get_indexer(m.bus1)
        np.add.at(shunt, f, m.g / 2 / m.tap**2)
        np.add.at(shunt, t, m.g / 2)
        branches += [
            {
                "from": int(f[k]) + 1,
                "to": int(t[k]) + 1,
                "kind": "transformer" if m.transformer[k] else "line",
                "r_pu": m.r[k] * _BASE,
                "x_pu": m.x[k] * _BASE,
                "b_pu": m.b[k] / _BASE,
                "tap_ratio": m.tap[k],
                "phase_shift_deg": m.shift[k],
                "rate_a_mva": float(m.rating[k]) if 0 < m.rating[k] < math.inf else None,
            }
            for k in range(len(f))
        ]
    return {
        "format": "openflux.network",
        "version": 0,
        "name": "",
        "base_mva": _BASE,
        "buses": doc_buses,
        "branches": branches,
        "generators": [],
        "loads": [],
        "shunts": [
            {"bus": k + 1, "g_mw": y.real, "b_mvar": y.imag} for k, y in enumerate(shunt) if y != 0
        ],
    }


class _Solved:
    """Results of one sub-network: a row per snapshot; powers in MW and Mvar."""

    def __init__(self, model: _Branches, count: int, buses: int) -> None:
        self.model = model
        self.iterations = np.zeros(count, dtype=int)
        self.converged = np.zeros(count, dtype=bool)
        self.vm, self.va = np.full((2, count, buses), np.nan)
        self.s_from, self.s_to = np.full((2, count, len(model.index)), np.nan + 0j)
        self.injected = np.full((count, buses), np.nan + 0j)
        #: Active power beyond the schedule, of the slack or of all generators.
        self.extra = np.full(count, np.nan)


def _solve(
    n: Any,
    sub: Any,
    scheduled: np.ndarray,
    v_set: np.ndarray,
    at: np.ndarray,
    share: np.ndarray | None,
    x_tol: float,
    max_iterations: int,
    threads: int,
) -> _Solved:
    names, model = sub.buses_o, _Branches(sub)
    count = len(scheduled)
    # One load per bus holds everything that is scheduled there. PyPSA orders
    # the buses as slack, PV, PQ: the first ones have a generator.
    controlled = 1 + len(sub.pvs)
    out = _Solved(model, count, len(names))
    f, t = names.get_indexer(model.bus0), names.get_indexer(model.bus1)
    outputs = [
        "vm_pu", "va_deg", "p_from_mw", "q_from_mvar", "p_to_mw", "q_to_mvar",
        "generator_p_mw", "generator_q_mvar",
    ]  # fmt: skip
    spread = np.zeros((count, len(names)))
    if share is not None:
        np.add.at(spread.T, at, share.T)

    # The voltage set points belong to the network: one batch for each set.
    sets, which = np.unique(v_set[:, :controlled], axis=0, return_inverse=True)
    for k, setpoints in enumerate(sets):
        rows = np.flatnonzero(which.reshape(-1) == k)
        doc = _document(n, names, v_set[rows[0]], [model])
        first = scheduled[rows[0]]
        doc["loads"] = [
            {"bus": i + 1, "p_mw": -s.real, "q_mvar": -s.imag} for i, s in enumerate(first)
        ]
        doc["generators"] = [
            {"bus": i + 1, "p_mw": 0.0, "q_mvar": 0.0, "vm_setpoint_pu": float(v)}
            for i, v in enumerate(setpoints)
        ]
        network = Network.from_dict(doc)
        extra = np.zeros(len(rows))
        # With a distributed slack: hand what the slack bus supplies to all
        # generators until nothing is left. Only the losses change, so each
        # pass leaves a few percent of the rest.
        for _ in range(1 if share is None else 30):
            s = scheduled[rows] + spread[rows] * extra[:, None]
            batch = solve_scenarios(
                network,
                load_p_mw=-s.real,
                load_q_mvar=-s.imag,
                outputs=outputs,
                threads=threads,
                tolerance_pu=x_tol / _BASE,
                max_iterations=max_iterations,
            )
            out.iterations[rows] += batch.iterations
            left = batch.generator_p_mw[:, 0]
            done = np.abs(left) <= x_tol if share is not None else batch.converged
            keep = rows[done]
            out.converged[keep] = True
            out.vm[keep], out.va[keep] = batch.vm_pu[done], np.radians(batch.va_deg[done])
            out.s_from[keep] = (batch.p_from_mw + 1j * batch.q_from_mvar)[done]
            out.s_to[keep] = (batch.p_to_mw + 1j * batch.q_to_mvar)[done]
            supplied = s
            supplied[:, :controlled] += batch.generator_p_mw + 1j * batch.generator_q_mvar
            out.injected[keep] = supplied[done]
            out.extra[keep] = (extra + left)[done]
            again = batch.converged & ~done
            rows, extra = rows[again], (extra + left)[again]
            if not len(rows):
                break
    out.s_from += out.vm[:, f] ** 2 * (model.g / 2 / model.tap**2)
    out.s_to += out.vm[:, t] ** 2 * (model.g / 2)
    return out
