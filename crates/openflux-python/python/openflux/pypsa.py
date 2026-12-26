"""Power flows of PyPSA networks (``pip install pypsa``).

>>> from openflux.pypsa import from_pypsa, pf
>>> info = pf(n)                      # instead of n.pf(): all snapshots at once
>>> n.buses_t.v_mag_pu                # the same tables, filled in place
>>> screen(n).outages                 # AC N-1 of every snapshot, as a DataFrame
>>> case = from_pypsa(n, n.snapshots[0])
>>> case.capacity()                   # what can be connected at every bus in that snapshot
>>> openflux.maximum_loading(case.network)   # any other study, for one snapshot

Line and transformer types, the T model, tap sides, links, bus controls and
sub-networks mean what they mean in ``n.pf``: PyPSA's own methods prepare them.
"""

from __future__ import annotations

import math
import warnings
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

import numpy as np

from . import Drawing, Network, PowerFlowResult, ScreeningResult, connection_capacity, solve_scenarios
from . import screen as _screen
from . import solve as _solve_network
from ._drawing import from_coordinates

if TYPE_CHECKING:
    import pandas as pd

__all__ = ["PypsaCase", "PypsaScreening", "from_pypsa", "pf", "screen"]

# PyPSA computes per unit of 1 MVA.
_BASE = 100.0
_ONE_PORTS = ("Generator", "Load", "StorageUnit", "Store")


@dataclass(frozen=True)
class PypsaCase:
    """One snapshot of a PyPSA network as an OpenFlux network.

    ``buses`` gives the OpenFlux bus number of every bus name. ``branches`` has the
    component and the name of every branch, in the order of the rows of
    ``result.branches``.

    The buses have another order than in PyPSA: each sub-network has its slack bus first, then those with
    voltage control. They are numbered 1, 2, 3, ... in the order of ``buses``, so
    ``case.buses.index[number - 1]`` is the name of a bus, and
    ``pd.Series(result.buses["vm_pu"], case.buses.index)`` has the voltages by name.

    :meth:`screen` and :meth:`capacity` answer with the names of PyPSA. The functions of
    :mod:`openflux` take ``case.network``: ``openflux.maximum_loading(case.network)``.
    """

    network: Network
    buses: pd.Series
    branches: pd.MultiIndex
    notes: list[str]
    _places: dict[int, tuple[float, float]] = field(default_factory=dict, repr=False)

    def solve(self, method: str = "ac", **options: Any) -> PowerFlowResult:
        """The power flow of this snapshot, as :func:`openflux.solve` with its options gives it.

        Its rows have the order of ``buses`` and ``branches``. :func:`pf` solves all snapshots and writes the results
        into the tables of PyPSA.
        """
        return _solve_network(self.network, method, **options)

    def screen(self, outages: Any = "branches", **options: Any) -> pd.DataFrame:
        """Screen the outage of every line and transformer in this snapshot (N-1).

        ``outages`` can be names of lines, or pairs such as ``("Transformer", "T1")``, and ``options`` are those of
        :func:`openflux.screen`. The table is that of :attr:`PypsaScreening.outages` for one snapshot, and
        ``attrs["result"]`` has the :class:`openflux.ScreeningResult`. :func:`openflux.pypsa.screen` does it for all snapshots.
        """
        entries = _outages(self.branches, outages)
        result = _screen(self.network, entries, **options)
        table = _named(result, self, self.branches[entries])
        table.attrs["result"] = result
        return table

    def capacity(self, direction: str = "generation", *, outages: Any = None, **options: Any) -> pd.DataFrame:
        """How much generation or ``"load"`` can be connected at every bus in this snapshot.

        The columns are those of :attr:`openflux.CapacityResult.buses`, with the names of PyPSA: ``max_mw``, the kind
        of ``limit`` that a little more would violate, the ``branch`` or ``limit_bus`` where that is, and the
        ``outage`` in which it happens; a branch is a pair such as ``("Line", "12")``. ``outages="branches"`` asks for
        N-1, and a list is as for :meth:`screen`. ``options`` are those of :func:`openflux.connection_capacity`, with
        names of buses in ``buses``. ``attrs["result"]`` has the :class:`openflux.CapacityResult`.
        """
        import pandas as pd

        wanted = self.buses if options.get("buses") is None else self.buses.loc[list(options["buses"])]
        options["buses"] = wanted.tolist()
        entries = [] if outages is None else _outages(self.branches, outages)
        result = connection_capacity(self.network, direction, outages=entries or None, **options)
        t = result.buses
        names, buses = [*self.branches, None], self.buses.index  # None is for -1
        columns = {
            "max_mw": t["max_mw"],
            "limit": t["limit"],
            "branch": [names[k] for k in t["branch"]],
            "limit_bus": [buses[b - 1] if b > 0 else None for b in t["limit_bus"]],
            "outage": [names[entries[k]] if k >= 0 else None for k in t["outage"]],
        }
        table = pd.DataFrame({k: pd.Series(v, index=wanted.index) for k, v in columns.items()})
        table.attrs["result"] = result
        return table

    def draw(self, result: PowerFlowResult | None = None, *, coordinates: bool = True, width: float = 800) -> Drawing:
        """A picture of the network, for a notebook or a report, with the ``result`` of :func:`openflux.solve` if given.

        Buses are at ``n.buses.x`` and ``n.buses.y``. Without those, or with ``coordinates=False``, their
        places are calculated from the lines, as in :meth:`openflux.Network.draw`.
        """
        places = from_coordinates(self.network.to_dict(), self._places) if coordinates else None
        return self.network.draw(result, positions=places, width=width)

    def __repr__(self) -> str:
        text = repr(self.network).replace("openflux.Network", "PypsaCase", 1)
        count = len(self.notes)
        return text if not count else f"{text[:-1]}; {count} {'note' if count == 1 else 'notes'}>"


@dataclass(frozen=True)
class PypsaScreening:
    """Outages in every snapshot of a PyPSA network, from :func:`screen`.

    ``snapshots`` has a row per snapshot: ``status``, the highest loading and the lowest
    and highest voltage with everything in service, and how many of the ``outages`` are
    ``secure`` or not, by reason. ``outages`` has a row per snapshot and outage, with the
    component and name of the branch in its index. Its columns are those of
    :attr:`openflux.ScreeningResult.outages`, with the names of PyPSA: a branch is a pair
    such as ``("Line", "12")``. It has no rows for a snapshot without a solution.
    """

    snapshots: pd.DataFrame
    outages: pd.DataFrame
    notes: list[str]

    def __repr__(self) -> str:
        secure, count = int(self.outages.secure.sum()), len(self.outages)
        return f"<PypsaScreening: {len(self.snapshots)} snapshots, {secure} of {count} outages secure>"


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
    solved in parallel (``threads=0``: all processors). Snapshots without a solution give a warning.

    Differences: snapshots without a solution are NaN instead of the last
    iterate, set points that are not given count as zero, inactive generators
    take no part in a distributed slack, and ``slack_weights`` is ``"p_set"``, ``"p_nom"`` or
    ``"p_nom_opt"``, not a table of weights.
    """
    subs = _prepare(n)
    sns = _snapshots(n, snapshots)
    weights = slack_weights if distribute_slack else None
    out, iterations, converged = _flow(n, subs, sns, weights, x_tol, max_iterations, threads)
    out.write()
    _warn_without_solution(converged.all(axis=1).to_numpy(bool))
    return {"n_iter": iterations, "converged": converged}


def _warn_without_solution(solved: np.ndarray) -> None:
    if not solved.all():
        warnings.warn(f"{int((~solved).sum())} of {len(solved)} snapshots have no solution", stacklevel=3)


def _flow(
    n: Any,
    subs: list[Any],
    sns: Any,
    slack_weights: str | None,
    x_tol: float = 1e-6,
    max_iterations: int = 30,
    threads: int = 0,
) -> tuple[_Tables, pd.DataFrame, pd.DataFrame]:
    """The power flows of :func:`pf`, without writing them into ``n``. Without weights the
    slack generators supply what is missing."""
    import pandas as pd

    if slack_weights not in (None, "p_set", "p_nom", "p_nom_opt"):
        raise ValueError("slack_weights must be 'p_set', 'p_nom' or 'p_nom_opt'; for others use n.pf()")
    if not x_tol > 0:
        raise ValueError(f"x_tol must be positive, got {x_tol}")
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
    if slack_weights in (None, "p_set"):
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
        if slack_weights is not None and len(members):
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

    return out, iterations, converged


def from_pypsa(
    n: Any, snapshot: Any = None, *, distribute_slack: bool = False, slack_weights: str = "p_set"
) -> PypsaCase:
    """Convert one snapshot (default: the first) of a PyPSA network.

    For outage screening, maximum loading and the other studies of
    :mod:`openflux`. Generators, storage units and stores become generators with
    their limits, and links become loads at their buses. Buses without a line or
    transformer are left out. Branch ratings are ``s_nom``, without
    ``s_max_pu``; extendable components use their optimised size.

    The slack generators supply the losses, which :mod:`openflux` leaves to the power flow. With
    ``distribute_slack=True`` the generators get the output that :func:`pf` finds with this
    option, so that little is left for the slack.
    """
    subs = _prepare(n)
    sns = _snapshots(n, None if snapshot is None else [snapshot])[:1]
    [(case, converged)] = _cases(n, subs, sns, slack_weights if distribute_slack else None)
    if not converged:
        raise ValueError(f"the power flow of snapshot {sns[0]} has no solution")
    return case


def screen(
    n: Any,
    snapshots: Any = None,
    outages: Iterable[Any] | None = None,
    *,
    distribute_slack: bool = False,
    slack_weights: str = "p_set",
    overload_percent: float = 100.0,
    loading: str = "power",
    method: str = "ac",
    threads: int = 0,
) -> PypsaScreening:
    """Screen the outage of lines and transformers in all snapshots with AC power flows (N-1).

    The set points are those of :func:`pf`, for example after
    ``n.optimize.fix_optimal_dispatch()``. ``outages`` are names of lines, or pairs such as
    ``("Transformer", "T1")``; the default is every line and transformer in service. ``n`` keeps
    its results.

    With ``distribute_slack=True`` the generators share the losses before the outage, as in
    :func:`pf`. The slack generator covers what an outage changes. A branch is overloaded above
    ``overload_percent`` of ``s_nom``; ``s_max_pu`` has no influence. The conductance ``g`` of a
    branch, which is small, stays at its buses in an outage and is not part of its loading.
    :func:`openflux.screen` explains when an outage is secure, and the other options.
    """
    import pandas as pd

    subs = _prepare(n)
    sns = _snapshots(n, snapshots)
    if not len(sns):
        raise ValueError("give at least one snapshot")
    weights = slack_weights if distribute_slack else None
    options = {"overload_percent": overload_percent, "loading": loading, "method": method, "threads": threads}
    rows: list[dict[str, Any]] = []
    tables, solved = [], []
    entries = index = None
    for snapshot, (case, converged) in zip(sns, _cases(n, subs, sns, weights), strict=True):
        if entries is None:
            entries = _outages(case.branches, outages)
            index = case.branches[entries]
        result = _screen(case.network, entries, **options) if converged else None
        if result is None or not result.converged:
            rows.append({"status": result.status if result is not None else "not_converged"})
            continue
        base = {k: v for k, v in result.base.items() if np.isscalar(v) and not k.endswith(("branch", "bus"))}
        rows.append({"status": result.status, **base, **result.summary})
        tables.append(_named(result, case, index))
        solved.append(snapshot)
    _warn_without_solution(np.array([row["status"] == "converged" for row in rows]))
    columns = sns.names if sns.nlevels > 1 else [sns.name or "snapshot"]
    if tables:
        table = pd.concat(tables, keys=solved, names=columns)
    else:
        table = pd.DataFrame({"secure": np.zeros(0, dtype=bool)})
    return PypsaScreening(pd.DataFrame(rows, index=sns), table, case.notes)


def _outages(branches: pd.MultiIndex, outages: Iterable[Any] | None) -> list[int]:
    """The rows of the branches to take out."""
    if outages is None or (isinstance(outages, str) and outages == "branches"):
        return list(range(len(branches)))
    if isinstance(outages, str):
        raise ValueError(f"outages must be a list, such as [{outages!r}]")
    pairs = [o if isinstance(o, tuple) else ("Line", o) for o in outages]
    at = [branches.get_loc(o) if o in branches else -1 for o in pairs]
    if not at:
        raise ValueError("give at least one outage")
    if -1 in at:
        raise ValueError(f"no branch {pairs[at.index(-1)]} in service")
    return at


def _named(result: ScreeningResult, case: PypsaCase, index: pd.MultiIndex) -> pd.DataFrame:
    """The outages of a screening with the names of PyPSA."""
    import pandas as pd

    own = result.outages
    names = [*case.branches, None]  # the last is for -1
    buses = case.buses.index
    skipped = ("branches", "generators", "lost_generation_mw")
    table = pd.DataFrame({k: v for k, v in own.items() if k not in skipped}, index=index)

    def column(values: Iterable[Any]) -> pd.Series:
        return pd.Series(list(values), index=index, dtype=object)

    table["max_loading_branch"] = column(names[k] for k in own["max_loading_branch"])
    table["affected_branches"] = column(tuple(names[k] for k in row) for row in own["affected_branches"])
    table["lost_buses"] = column(tuple(buses[b - 1] for b in row) for row in own["lost_buses"])
    for name in ("vm_min_bus", "vm_max_bus"):
        if name in own:
            table[name] = column(buses[int(b) - 1] if b == b and b else None for b in own[name])
    return table


def _cases(n: Any, subs: list[Any], sns: Any, slack_weights: str | None) -> Iterator[tuple[PypsaCase, bool]]:
    """Every snapshot as a network, and whether the power flow that shares the losses has a
    solution. Without weights there is no such power flow."""
    import pandas as pd

    out = _Tables(n, sns)
    _injections(n, sns, out)
    converged = np.ones(len(sns), dtype=bool)
    if slack_weights is not None:
        flow, _, done = _flow(n, subs, sns, slack_weights)
        converged = done.all(axis=1).to_numpy()
        out["Generator", "p"][converged] = flow["Generator", "p"][converged]
    kept = [sub for sub in subs if len(sub.buses_o) > 1]
    if not kept:
        raise ValueError("the network has no line or transformer in service")
    names = pd.Index([name for sub in kept for name in sub.buses_o])
    number = pd.Series(range(1, len(names) + 1), index=names)
    v_set = _dense(n, "Bus", "v_mag_pu_set", sns)[names].to_numpy(float)
    models = [_Branches(sub) for sub in kept]
    doc = _document(n, names, models)
    doc["name"] = str(n.name or "")
    notes = []
    if len(subs) > len(kept):
        notes.append(f"{len(subs) - len(kept)} buses without a line or transformer are left out")

    # Buses without coordinates have the default (0, 0).
    xy = n.buses.loc[names, ["x", "y"]].to_numpy(float)
    places = {k + 1: (float(x), float(y)) for k, (x, y) in enumerate(xy) if np.isfinite([x, y]).all() and (x or y)}

    # What does not change: the numbers of the buses, and tables with a row per snapshot.
    loads, generators = [], []
    for component in _ONE_PORTS:
        table = n.c[component].static
        table = table[table.active & table.bus.isin(names)]
        k = out.columns(component, table.index)
        p, q = (out[component, a][:, k] * table.sign.to_numpy() for a in "pq")
        at = names.get_indexer(table.bus)
        if component == "Load":
            loads.append((at + 1, -p, -q))
            continue
        if component == "Store":
            low, high = np.full(p.shape, -np.inf), np.full(p.shape, np.inf)
        else:
            limit = _size(table, "p_nom")
            low, high = (
                _dense(n, component, a, sns)[table.index].to_numpy(float) * limit
                for a in ("p_min_pu", "p_max_pu")
            )
        generators.append((at + 1, p, q, v_set[:, at], low, high))
    links = 0
    for port in _ports(n):
        table = n.links[n.links.active & n.links["bus" + port].isin(names)]
        flow = out["Link", "p" + port][:, out.columns("Link", table.index)]
        links += len(table)
        loads.append((names.get_indexer(table["bus" + port]) + 1, flow, np.zeros(flow.shape)))
    if links:
        notes.append(f"{links} ends of links are loads with a fixed power")
    if any(np.any(m.g != 0) for m in models):
        notes.append("the conductance of branches is represented as bus shunts")
    index = models[0].index
    for m in models[1:]:
        index = index.append(m.index)

    for row in range(len(sns)):
        doc["loads"] = [
            {"bus": int(bus), "p_mw": a, "q_mvar": b}
            for at, p, q in loads
            for bus, a, b in zip(at, p[row].tolist(), q[row].tolist(), strict=True)
        ]
        doc["generators"] = [
            {
                "bus": int(bus),
                "p_mw": a,
                "q_mvar": b,
                "vm_setpoint_pu": v,
                "p_min_mw": _finite(lo),
                "p_max_mw": _finite(hi),
            }
            for at, *values in generators
            for bus, a, b, v, lo, hi in zip(at, *(x[row].tolist() for x in values), strict=True)
        ]
        yield PypsaCase(Network.from_dict(doc), number, index, notes, places), bool(converged[row])


def _prepare(n: Any) -> list[Any]:
    """Runs PyPSA's own preparation; returns the sub-networks."""
    if not hasattr(n, "determine_network_topology"):
        kind = type(n)
        raise TypeError(f"expected a pypsa.Network, got {kind.__module__}.{kind.__qualname__}")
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


def _document(n: Any, names: Any, models: list[_Branches]) -> dict[str, Any]:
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
        doc = _document(n, names, [model])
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
