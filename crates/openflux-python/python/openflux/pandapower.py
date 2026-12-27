"""Exchange networks with pandapower 3.5 or later (``pip install "pandapower>=3.5,<4"``).

>>> from openflux.pandapower import from_pandapower, runpp, to_pandapower
>>> result = runpp(net)              # solve a pandapower net with OpenFlux
>>> result.res_bus.vm_pu             # same index and column names as net.res_bus
>>> case = from_pandapower(net)      # or keep the converted network
>>> year = run_timeseries(net, profiles)     # a power flow for every row of the profiles
>>> n_1 = screen_timeseries(net, profiles)   # and every outage in every row
>>> room = capacity_timeseries(net, profiles, buses=[53])   # what can be connected at a bus in every row
>>> run_contingency(net, {"line": {"index": net.line.index}})   # as pandapower.contingency
>>> net2 = to_pandapower(openflux.load("case118.m"))

The import reads the bus and branch model that pandapower builds for its own
Newton-Raphson solver, so transformer models, three-winding transformers,
wards, open line switches and fused buses mean exactly what they mean in
``pandapower.runpp``. What OpenFlux cannot represent raises
:class:`UnsupportedElementsError`; what it represents differently is listed in
``PandapowerCase.notes``. The pandapower net is never modified.

Options of ``pandapower.runpp`` can be given to every function here, and those that
``pandapower.set_user_pf_options`` has stored in the net are used too. These change the network:
``trafo_model``, ``trafo3w_losses``, ``calculate_voltage_angles``, ``voltage_depend_loads``,
``consider_line_temperature``, ``neglect_open_switch_branches``, ``switch_rx_ratio``,
``enforce_p_lims`` and ``enforce_q_lims``. ``tolerance_mva`` and ``max_iteration`` are used, and those
that change nothing in a solution, such as ``algorithm``, ``init`` and ``numba``, are ignored.
``distributed_slack=True`` works in :func:`runpp`, :meth:`PandapowerCase.solve` and
:func:`run_timeseries`, with the ``slack_weight`` of external grids and generators; other studies refuse it.
``run_control=True`` works in :func:`runpp`, for ``DiscreteTapControl``; :func:`run_timeseries` always runs it.
``tdpf=True`` and ``trafo_loading="power"`` raise a ``ValueError``, and so does ``run_control=True`` elsewhere.

One thing is not as in pandapower. Loads that depend on the voltage (``const_z_p_percent`` and
the like) each follow their own numbers here; pandapower applies the plain mean of the loads at a bus to
all power at that bus, static generators included, which differs if there is more than one of them.
"""

from __future__ import annotations

import copy
import dataclasses
import hashlib
import itertools
import json
import math
import warnings
from collections.abc import Callable, Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from functools import cached_property
from typing import TYPE_CHECKING, Any

import numpy as np

from . import (
    Drawing,
    __version__,
    _taps,
    Network,
    NotConvergedError,
    PowerFlowResult,
    _BRANCH_PARAMETERS,
    _columns,
    _native,
    _shunts,
    capacity_scenarios,
    connection_capacity,
    screen,
    screen_scenarios,
    solve,
    solve_outages,
    solve_scenarios,
)
from ._drawing import from_coordinates
from .matrices import FlowSensitivities, VoltageSensitivities, _FlowState, _rows, voltage_sensitivities

if TYPE_CHECKING:
    import pandas as pd

__all__ = [
    "OutageResult",
    "PandapowerCase",
    "PandapowerResult",
    "UnsupportedElementsError",
    "from_pandapower",
    "TimeseriesResult",
    "TimeseriesCapacity",
    "TimeseriesScreening",
    "capacity_timeseries",
    "run_contingency",
    "run_outages",
    "run_timeseries",
    "runpp",
    "screen_timeseries",
    "to_pandapower",
]

# Columns of pandapower's internal matrices (pandapower/pypower/idx_*.py).
_BUS_TYPE, _PD, _QD, _GS, _BS, _VM, _VA, _BASE_KV, _VMAX, _VMIN = 1, 2, 3, 4, 5, 7, 8, 9, 11, 12
_F_BUS, _T_BUS, _R, _X, _B, _TAP, _SHIFT, _STATUS, _PF = 0, 1, 2, 3, 4, 8, 9, 10, 13
_R_ASYM, _X_ASYM, _G, _G_ASYM, _B_ASYM = 21, 22, 23, 24, 25
_GEN_BUS, _PG, _QG, _QMAX, _QMIN, _VG, _GEN_STATUS, _PMAX, _PMIN = 0, 1, 2, 3, 4, 5, 7, 8, 9
_KINDS = {1: "pq", 2: "pv", 3: "slack", 4: "isolated"}

# Elements that take part in runpp but have no counterpart in OpenFlux.
_UNSUPPORTED = (
    "svc", "tcsc", "ssc", "vsc", "vsc_stacked", "vsc_bipolar", "line_dc", "source_dc", "load_dc",
)  # fmt: skip
# Tables whose elements are branches of a network and can fail.
_EQUIPMENT = ("line", "trafo", "trafo3w", "impedance")
# Options of runpp that change the network that pandapower builds, with their defaults.
_MODEL_OPTIONS = {
    "trafo_model": "t", "trafo3w_losses": "hv", "calculate_voltage_angles": True,
    "voltage_depend_loads": True, "consider_line_temperature": False,
    "neglect_open_switch_branches": False, "switch_rx_ratio": 2, "enforce_p_lims": False,
    "enforce_q_lims": False,
}  # fmt: skip
# Options that change the result in a way that this module does not know: the value that does not,
# and what happens without.
_REFUSED_OPTIONS = {
    "tdpf": (False, "resistances do not depend on the loading"),
    "run_control": (False, "the present tap positions and set points are used"),
    "trafo_loading": ("current", "the loading of transformers is that of their current"),
}
# Options that do not change a solution.
_IDLE_OPTIONS = {
    "algorithm", "check_connectivity", "delta", "delta_q", "init", "init_va_degree", "init_vm_pu",
    "lightsim2grid", "max_iter_bfsw", "max_iter_nr", "numba", "only_v_results", "recycle",
    "tdpf_delay_s", "tdpf_update_r_theta", "use_umfpack", "permc_spec", "v_debug",
}  # fmt: skip
_SOLVER_OPTIONS = {"tolerance_mva", "max_iteration"}
# What a power flow and the other studies have in common, by the names of openflux.solve.
_ITERATION = {"threads", "tolerance_pu", "max_iterations", "flat_start", "enforce_q_limits"}
_RUNPP_OPTIONS = {*_MODEL_OPTIONS, *_REFUSED_OPTIONS, *_IDLE_OPTIONS, *_SOLVER_OPTIONS, "distributed_slack"}
_BRANCH_TABLES = ("res_line", "res_trafo", "res_trafo3w")
# Results that run_timeseries can keep, and what it needs for them.
_FLOWS = ("p_{}_mw", "q_{}_mvar", "pl_mw", "ql_mvar", "i_{}_ka")
_LOGGED = {
    "res_bus": {"vm_pu", "va_degree"},
    "res_line": {n.format(s) for n in _FLOWS for s in ("from", "to")} | {"i_ka", "loading_percent"},
    "res_trafo": {n.format(s) for n in _FLOWS for s in ("hv", "lv")} | {"loading_percent"},
    "res_trafo3w": {n.format(s) for n in _FLOWS for s in ("hv", "mv", "lv")} | {"loading_percent"},
    "trafo": {"tap_pos"},
    "trafo3w": {"tap_pos"},
    "res_ext_grid": {"p_mw", "q_mvar"},
    "res_gen": {"p_mw", "q_mvar"},
}
_BATCH_OUTPUTS = (
    "vm_pu", "va_deg", "p_from_mw", "q_from_mvar", "p_to_mw", "q_to_mvar",
    "generator_p_mw", "generator_q_mvar",
)  # fmt: skip
# pandapower's stand-in for "no limit" is 1e9; from_ppc writes 99999 kA.
_UNLIMITED, _UNLIMITED_KA = 1e8, 9e4


class UnsupportedElementsError(ValueError):
    """The net has elements that OpenFlux cannot represent. ``elements`` counts them."""

    def __init__(self, elements: dict[str, int]) -> None:
        listed = ", ".join(f"{count} {name}" for name, count in elements.items())
        super().__init__(
            f"OpenFlux cannot represent: {listed}. "
            "Pass ignore_unsupported=True to leave them out; results then differ from pandapower."
        )
        self.elements = elements


@dataclass(frozen=True)
class PandapowerCase:
    """A pandapower net as an OpenFlux network, with the way back.

    ``network.to_dict()["loads"]`` starts with the rows of ``net.load``, in
    order, after their ``scaling``. Storage units, motors, wards and what else draws power are further
    loads after those, one per bus. For :func:`openflux.solve_scenarios` on ``network``, multiply your
    values by ``net.load.scaling`` and keep the columns of the others; :func:`run_timeseries` does both.
    Buses without voltage limits in the net get 0.9 and 1.1 pu in studies, and ``max_loading_percent`` of
    lines and transformers is the loading above which they count as overloaded.

    ``buses`` gives the OpenFlux bus number of every pandapower bus:
    buses joined by a closed bus-bus switch share one. ``branches`` and
    ``generators`` say which element each branch and generator of ``network`` is, as
    ``("line", 7)``: the table of the net and the index in it. ``positions`` gives the place of
    every pandapower bus among the buses of ``network``, counted from 0, which is its row and
    column in :mod:`openflux.matrices`.

    :meth:`solve`, :meth:`screen` and :meth:`capacity` answer in the terms of the net. The functions of
    :mod:`openflux` take ``case.network``: ``openflux.maximum_loading(case.network)``.
    """

    network: Network
    buses: pd.Series
    notes: list[str]
    branches: list[tuple[str, int]] = field(repr=False)
    generators: list[tuple[str, int]] = field(repr=False)
    _net: Any = field(repr=False)
    _model: dict[str, Any] = field(repr=False)

    def __repr__(self) -> str:
        text = repr(self.network).replace("openflux.Network", "PandapowerCase", 1)
        count = len(self.notes)
        return text if not count else f"{text[:-1]}; {count} {'note' if count == 1 else 'notes'}>"

    @cached_property
    def _document(self) -> dict[str, Any]:
        return self.network.to_dict()

    @cached_property
    def positions(self) -> pd.Series:
        """The position of every bus of the net in results and matrices of ``network``."""
        at = {b["id"]: k for k, b in enumerate(self._document["buses"])}
        return self.buses.map(at).rename("position")

    def draw(self, result: PowerFlowResult | None = None, *, coordinates: bool = True, width: float = 800) -> Drawing:
        """A picture of the net, for a notebook or a report, with the ``result`` of :func:`openflux.solve` if given.

        Buses are at the coordinates in the net. Without any, or with ``coordinates=False``, their
        places are calculated from the lines, as in :meth:`openflux.Network.draw`. A line with an open switch
        ends just before the bus.
        """
        # The model has buses of its own, for example at open switches. Some have no branch: nothing to see.
        shown = {*self.buses, *(b[side] for b in self._document["branches"] for side in ("from", "to"))}
        hidden = {b["id"] for b in self._document["buses"]} - shown
        places = self._places(hidden) if coordinates else None
        return self.network._draw(result, places, width, hidden)

    def _places(self, hidden: set[int]) -> dict[int, tuple[float, float]] | None:
        """The coordinates of the net per bus of ``network``."""
        found = _coordinates(self._net)
        known: dict[int, tuple[float, float]] = {}
        for index, number in self.buses.items():
            if index in found:
                known.setdefault(int(number), found[index])
        numbers = set(self.buses)
        ends = {"line": ("from_bus", "to_bus"), "trafo": ("hv_bus", "lv_bus")}
        toward = {}
        for (table, index), branch in zip(self.branches, self._document["branches"], strict=True):
            for side, column in zip(("from", "to"), ends.get(table, ()), strict=False):
                bus = self._net[table].at[index, column]
                if branch[side] not in numbers and bus in found:
                    toward[branch[side]] = found[bus]
        return from_coordinates(self._document, known, toward, hidden)

    def voltage_sensitivities(
        self, result: PowerFlowResult | None = None, *, buses: Iterable[int] | None = None
    ) -> VoltageSensitivities:
        """dV/dP, dV/dQ and those of the angles, as tables with the buses of the net.

        ``case.voltage_sensitivities().vm_q.loc[7, 3]`` is the change of the voltage at bus 7, in
        pu, per Mvar that enters more at bus 3, for example from a static generator; more load is a
        change of the other sign. The rest is as in
        :func:`openflux.matrices.voltage_sensitivities`, with ``buses`` as indices of ``net.bus``.
        """
        import pandas as pd

        chosen = self.positions if buses is None else self.positions.loc[list(buses)]
        columns, of = np.unique(chosen.to_numpy(), return_inverse=True)
        if result is None:
            result = solve(self.network, "ac", **self._options({}))
        tables = voltage_sensitivities(self.network, result, buses=columns)
        rows = self.positions.to_numpy()
        return VoltageSensitivities(
            *(pd.DataFrame(t[np.ix_(rows, of)], index=self.positions.index, columns=chosen.index) for t in tables)
        )

    def flow_sensitivities(
        self,
        result: PowerFlowResult | None = None,
        *,
        elements: Iterable[tuple[str, int]] | None = None,
        buses: Iterable[int] | None = None,
    ) -> FlowSensitivities:
        """How flows, loadings and losses change per MW and per Mvar at a bus, with the numbers of the net.

        ``case.flow_sensitivities().loading_p.loc[("line", 7), 3]`` is the change of ``loading_percent`` of line 7,
        in percentage points, per MW that enters more at bus 3. The rows are all lines and transformers, or
        ``elements`` such as ``[("line", 7), ("trafo", 0)]``. Active and reactive power are those that enter at the
        from bus or the high-voltage side, and ``loss_p`` and ``loss_q`` are Series with the change of all losses.
        The rest is as in :func:`openflux.matrices.flow_sensitivities`, with ``buses`` as indices of ``net.bus``.
        """
        import pandas as pd

        if result is None:
            result = solve(self.network, "ac", **self._options({}))
        m, base = self._model, self.network.base_mva
        state = _FlowState(self.network, result, (m["y_from"] / base, m["y_to"] / base))
        size, slope = state.magnitudes(current=True)
        # For every end of an element its row in those, and the % of its limit per unit of current.
        ends: dict[tuple[str, int], list[tuple[int, float]]] = {}
        for kind in ("line", "trafo", "trafo3w"):
            table = self._net[kind]
            if table.empty:
                continue
            sides = ("hv", "mv", "lv") if kind == "trafo3w" else ("hv", "lv")
            branches = np.split(np.arange(*m["lookup"][kind]), 3 if kind == "trafo3w" else 1)
            for n, side in enumerate(sides):
                k = branches[n % len(branches)]
                end = "from" if side == "hv" else "to"
                kv = m["kv"][m[end][k]]
                if kind == "line":
                    limit = math.sqrt(3) * kv * (table.max_i_ka * table.df * table.parallel).to_numpy(float)
                else:
                    mva = table[f"sn_{side}_mva"] if kind == "trafo3w" else table.sn_mva * table.df * table.parallel
                    limit = kv * (mva / table[f"vn_{side}_kv"]).to_numpy(float)
                with np.errstate(divide="ignore"):
                    percent = 100 * base / limit
                rows = k + (0 if end == "from" else state.count)
                for i, row, factor in zip(table.index.tolist(), rows.tolist(), percent.tolist(), strict=True):
                    ends.setdefault((kind, i), []).append((row, factor))
        chosen = list(ends) if elements is None else [(str(kind), int(i)) for kind, i in elements]
        if missing := [e for e in chosen if e not in ends]:
            raise KeyError(f"the net has no {missing[0][0]} {missing[0][1]}")
        worst = [max(ends[e], key=lambda end: size[end[0]] * end[1]) for e in chosen]
        power = state.slopes[[ends[e][0][0] for e in chosen]]
        # Out of service, or without supply: the loading is 0 and stays 0.
        idle = np.array([not any(state.alive[row] for row, _ in ends[e]) for e in chosen], dtype=bool)
        loads = _rows(slope[[row for row, _ in worst]], np.array([factor for _, factor in worst]))
        loads.data[np.repeat(idle, np.diff(loads.indptr))] = 0.0

        wanted = self.positions if buses is None else self.positions.loc[list(buses)]
        columns, of = np.unique(wanted.to_numpy(), return_inverse=True)
        index = pd.MultiIndex.from_tuples(chosen, names=["element", "index"])
        tables = []
        for change, unit in ((power.real, 1.0), (power.imag, 1.0), (loads, base)):
            for values in state.respond(change, columns):
                tables.append(pd.DataFrame(values[:, of] / unit, index=index, columns=wanted.index))
        losses = [
            pd.Series(values[of], index=wanted.index, name=name)
            for values, name in zip(state.losses(columns), ("loss_p", "loss_q"), strict=True)
        ]
        return FlowSensitivities(*tables, *losses)

    def solve(self, **options: Any) -> PandapowerResult:
        """AC power flow; ``options`` as for :func:`openflux.solve`.

        With ``distributed_slack=True`` the external grids and generators share the losses and the
        missing generation in the ratio of their ``slack_weight``, as in ``pandapower.runpp``.
        """
        given = self._options(options, spread=True)
        network = self.network
        if given.pop("distributed_slack"):
            schedule = [[g["p_mw"] for g in self._document["generators"]]]
            power, found = self._spread(network, {"generator_p_mw": np.array(schedule)}, given)
            if not found[0]:
                raise NotConvergedError("not_converged", "no solution with a distributed slack")
            units = [g | {"p_mw": float(p)} for g, p in zip(self._document["generators"], power[0], strict=True)]
            network = Network.from_dict(self._document | {"generators": units})
        return self.results(solve(network, "ac", **given))

    def _shares(self) -> np.ndarray:
        """The part of a distributed slack that every generator of ``network`` takes, 1 together."""
        weights = np.zeros(len(self.generators))
        kinds = {b["id"]: b["kind"] for b in self._document["buses"]}
        units = self._document["generators"]
        for k, (element, index) in enumerate(self.generators):
            on = units[k]["in_service"] and kinds[units[k]["bus"]] != "isolated"
            if on and element in ("ext_grid", "gen") and "slack_weight" in self._net[element]:
                weights[k] = self._net[element].slack_weight[index]
        if "slack_weight" in self._net.xward and (self._net.xward.slack_weight * self._net.xward.in_service).any():
            raise ValueError("a distributed slack with a slack_weight of net.xward is not supported")
        if (count := sum(kind == "slack" for kind in kinds.values())) != 1:
            raise ValueError(
                f"a distributed slack needs one bus with an external grid or slack generator, and there are {count}; "
                "make the others generators with a slack_weight"
            )
        if not np.isfinite(weights).all() or weights.sum() <= 0:
            raise ValueError("the slack_weight of the external grids and generators must have a sum above 0")
        return weights / weights.sum()

    def _spread(
        self, network: Network, set_points: Mapping[str, Any], options: Mapping[str, Any]
    ) -> tuple[np.ndarray, np.ndarray]:
        """The power of every generator with a distributed slack, for each row of ``set_points``, and
        whether it was found.

        What the slack bus supplies beyond its schedule is handed to all, until nothing is left. Only
        the losses change by that, so every pass leaves a few percent of the rest.
        """
        share = self._shares()
        buses = {b["id"]: b["kind"] for b in self._document["buses"]}
        slack = [k for k, g in enumerate(self._document["generators"]) if g["in_service"] and buses[g["bus"]] == "slack"]
        power = np.array(set_points["generator_p_mw"], dtype=float)
        found = np.zeros(len(power), dtype=bool)
        rows = np.arange(len(power))
        enough = 10 * options.get("tolerance_pu", 1e-8) * network.base_mva
        for _ in range(50):
            now = {name: table[rows] for name, table in set_points.items() if table is not None}
            now["generator_p_mw"] = power[rows]
            batch = solve_scenarios(network, **now, outputs=["generator_p_mw"], **options)
            left = (batch.generator_p_mw - power[rows])[:, slack].sum(axis=1)
            solved = np.isfinite(left)
            rows, left = rows[solved], left[solved]
            power[rows] += left[:, None] * share
            done = np.abs(left) <= enough
            found[rows[done]] = True
            rows = rows[~done]
            if not len(rows):
                break
        return power, found

    def _options(self, options: Mapping[str, Any], *, spread: bool = False) -> dict[str, Any]:
        """Options of the solver: these, and else those the net was converted with. With ``spread``
        that includes ``distributed_slack``, and without it is an error to ask for it."""
        given = dict(options)
        asked = given.pop("distributed_slack", None)
        shared = self._model["distributed_slack"] if asked is None else bool(asked)
        if shared and not spread:
            raise ValueError(
                "distributed_slack=True is for runpp, PandapowerCase.solve and run_timeseries. With "
                "distributed_slack=False the external grids cover all losses and all missing generation."
            )
        for name in [k for k in given if k in _RUNPP_OPTIONS]:
            value = given.pop(name)
            if name == "enforce_q_lims":
                given.setdefault("enforce_q_limits", value)
            elif name in _SOLVER_OPTIONS:
                given = _solver_options({name: value}, self._net.sn_mva) | given
            elif name not in _IDLE_OPTIONS and value != self._model["options"].get(name, _refused(name)):
                raise ValueError(f"{name} changes the network; pass it to from_pandapower(net, {name}={value!r})")
        given = self._model["solver"] | {k: v for k, v in given.items() if v is not None}
        enforced, count = self._model["options"]["enforce_q_lims"], self._model["beyond_q_limits"]
        if count and bool(given["enforce_q_limits"]) != enforced:
            raise ValueError(
                f"static generators beyond their reactive limits: {count}. The network depends on enforce_q_lims; "
                f"convert it with from_pandapower(net, enforce_q_lims={not enforced})"
            )
        return given | {"distributed_slack": shared} if spread else given

    def screen(self, outages: Any = "branches", **options: Any) -> pd.DataFrame:
        """N-1 screening as a table that names the elements of the net.

        ``outages`` and ``options`` as for :func:`openflux.screen`; an entry of a list
        can also be an element, as in ``[("line", 7), ("trafo", 0)]``, or a list of
        elements that fail together: ``[[("line", 7), ("gen", 1)]]``. The form of pandapower,
        ``{"line": {"index": [1, 2]}}``, works too. ``"branches"`` are the
        lines, transformers and impedances of the net, so a three-winding transformer is one
        outage. One row per outage, in their order. ``outage_elements`` and ``max_loading_element``
        have the elements themselves, as ``("line", 7)``, to look them up in the net. ``overloads`` lists the elements with a new or worse
        overload, highest loading first, and buses have their index in ``net.bus``. A line or
        transformer is overloaded above its ``max_loading_percent`` (100 without one).
        ``attrs["result"]`` has the :class:`openflux.ScreeningResult`. Loadings are those of the
        current, as in pandapower's result tables, unless ``loading="power"``.
        """
        import pandas as pd

        options = {"loading": "current"} | self._options(options)
        result = screen(self.network, self._outages(outages), **options)
        t = result.outages
        branch = [self._label(e) for e in self.branches]
        bus = {number: index for index, number in reversed(list(self.buses.items()))}
        out = zip(t["branches"], t["generators"], strict=True)
        worst = t["max_loading_branch"]
        columns = {
            "outage": [self._name(b, g) for b, g in out],
            "status": t["status"],
            "secure": t["secure"],
            "max_loading_percent": t["max_loading_percent"],
            "max_loading_at": [branch[k] if k >= 0 else "" for k in worst],
            "new_overloads": t["new_overloads"],
            "worse_overloads": t["worse_overloads"],
            "overloads": [", ".join(dict.fromkeys(branch[k] for k in ks)) for ks in t["affected_branches"]],
            "vm_min_pu": t["vm_min_pu"],
            "vm_min_bus": pd.array([bus.get(i, pd.NA) for i in t["vm_min_bus"]], dtype="Int64"),
            "new_voltage_violations": t["new_voltage_violations"],
            "lost_load_mw": t["lost_load_mw"],
            "missing_generation_mw": t["missing_generation_mw"],
            "outage_elements": [self._elements(b, g) for b, g in zip(t["branches"], t["generators"], strict=True)],
            "max_loading_element": [self.branches[k] if k >= 0 else None for k in worst],
        }
        frame = pd.DataFrame(columns)
        frame.attrs["result"] = result
        return frame

    def capacity(self, direction: str = "generation", *, outages: Any = None, **options: Any) -> pd.DataFrame:
        """How much generation or ``"load"`` can be connected at every bus of the net.

        A table with the index of ``net.bus``: ``max_mw``, the ``limit`` that a little more would
        violate, such as ``line 7 (North)`` or ``voltage at bus 3``, and the ``outage`` in which that
        happens. An empty ``limit`` means that nothing is in the way up to the largest power that was tried,
        which is ``max_mw`` in the options or else the load of the whole net.
        ``options`` are those of :func:`openflux.connection_capacity`, with ``buses`` as
        indices of ``net.bus``, and ``outages`` are those of :meth:`screen`: ``"branches"`` for N-1. Buses
        that are out of service or without supply are left out. The limits are ``max_loading_percent`` of
        lines and transformers, and ``min_vm_pu`` and ``max_vm_pu`` of buses. ``attrs["result"]`` has the
        :class:`openflux.CapacityResult`. Loadings are those of the current unless ``loading="power"``.

        The iron losses of a transformer are at its bus here and not part of its loading, which
        pandapower does count. That is about 0.1 % of its rating, so where a transformer sets the limit,
        ``max_mw`` can be a few tenths of a percent higher than with ``pandapower.runpp``.
        """
        import pandas as pd

        options = {"loading": "current"} | self._options(options)
        wanted = self._supplied(options.get("buses"))
        options["buses"] = list(dict.fromkeys(wanted))
        if outages is not None:
            options["outages"] = self._outages(outages)
        result = connection_capacity(self.network, direction, **options)
        t = result.buses
        limit = self._limits(t["limit"], t["branch"], t["limit_bus"])
        names = [self._name(o["branches"], o["generators"]) for o in result.outages]
        columns = {"max_mw": t["max_mw"], "limit": limit, "outage": [names[k] if k >= 0 else "" for k in t["outage"]]}
        frame = pd.DataFrame(columns, index=t["bus"]).loc[wanted.to_numpy()].set_index(wanted.index)
        frame.attrs["result"] = result
        return frame

    def _supplied(self, buses: Iterable[int] | None) -> pd.Series:
        """The numbers in ``network`` of these buses of the net, or all, without dead ones."""
        wanted = self.buses if buses is None else self.buses.loc[list(buses)]
        alive = {b["id"] for b in self._document["buses"] if b["kind"] != "isolated"}
        return wanted[wanted.isin(alive)]

    def _limits(self, kinds: Any, branches: Any, buses: Any) -> list[str]:
        """What sets each limit, such as ``line 7 (North)`` or ``voltage at bus 3``."""
        index = {number: at for at, number in reversed(list(self.buses.items()))}
        texts = {"": "", "generation": "limits of the generators", "no_solution": "no solution"}
        known: dict[tuple[str, int, int], str] = {}
        for kind, k, b in set(zip(kinds, branches, buses, strict=True)):
            if kind == "loading":
                known[kind, k, b] = self._label(self.branches[k])
            elif kind == "voltage":
                known[kind, k, b] = f"voltage at bus {index.get(b, '(auxiliary)')}"
            else:
                known[kind, k, b] = texts[kind]
        return [known[key] for key in zip(kinds, branches, buses, strict=True)]

    def _label(self, element: tuple[str, int]) -> str:
        """Like ``line 7 (North)``."""
        table, index = element
        names = self._net[table].get("name") if table in self._net else None
        name = None if names is None else names.get(index)
        return f"{table} {index} ({name})" if isinstance(name, str) and name else f"{table} {index}"

    def _elements(self, branches: Iterable[int], generators: Iterable[int]) -> tuple[tuple[str, int], ...]:
        """The elements of an outage, such as ``(("line", 7), ("gen", 1))``."""
        elements = [self.branches[k] for k in branches] + [self.generators[k] for k in generators]
        return tuple(dict.fromkeys(elements))

    def _name(self, branches: Iterable[int], generators: Iterable[int]) -> str:
        """The elements of an outage, such as ``line 7 (North) + gen 1``."""
        return " + ".join(self._label(e) for e in self._elements(branches, generators))

    def _outages(self, outages: Any) -> Any:
        """Outages as :func:`openflux.screen` takes them, by element of the net."""
        if isinstance(outages, Mapping):  # as in pandapower.contingency
            outages = [(t, int(i)) for t, given in outages.items() for i in _index_of(given)]
        if not isinstance(outages, str):
            return [self._positions(entry) for entry in outages]
        if outages not in ("branches", "pairs", "generators", "all"):
            return outages  # screen() says what is allowed
        groups: dict[str, dict[tuple[str, int], list[int]]] = {"branches": {}, "generators": {}}
        for kind, elements in (("branches", self.branches), ("generators", self.generators)):
            for k, element in enumerate(elements):
                # The branches of wards and of switches with an impedance are no equipment.
                known = element[0] in _EQUIPMENT if kind == "branches" else element[0] != "xward"
                if known and self._document[kind][k]["in_service"]:
                    groups[kind].setdefault(element, []).append(k)
        branches, generators = ([{kind: ks} for ks in groups[kind].values()] for kind in groups)
        if outages == "pairs":
            both = itertools.combinations(groups["branches"].values(), 2)
            return [{"branches": a + b} for a, b in both]
        return {"branches": branches, "generators": generators, "all": branches + generators}[outages]

    def _positions(self, entry: Any) -> Any:
        """An outage given as an element of the net, as :func:`openflux.screen` takes it."""

        def is_element(value: Any) -> bool:
            return isinstance(value, tuple) and len(value) == 2 and isinstance(value[0], str)

        wanted = [entry] if is_element(entry) else entry
        if not isinstance(wanted, (list, tuple)) or not wanted or not all(map(is_element, wanted)):
            return entry
        found: dict[str, list[int]] = {"branches": [], "generators": []}
        for one in wanted:
            branches = [k for k, element in enumerate(self.branches) if element == one]
            generators = [k for k, element in enumerate(self.generators) if element == one]
            if not branches and not generators:
                raise ValueError(f"no {one[0]} {one[1]} in the network")
            found["branches"] += branches
            found["generators"] += generators
        return found

    def results(self, result: PowerFlowResult) -> PandapowerResult:
        """Express an AC result of this network in the tables of pandapower.

        Raises :class:`openflux.NotConvergedError` if there is no solution.
        """
        import pandas as pd

        if not result.converged:
            raise NotConvergedError(result.status, result._message)
        b, g = result.branches, result.generators
        tables = self._express(
            np.where(result.buses["kind"] != "isolated", result.buses["vm_pu"], np.nan),
            result.buses["va_deg"],
            b["p_from_mw"] + 1j * b["q_from_mvar"],
            b["p_to_mw"] + 1j * b["q_to_mvar"],
            g["p_mw"] + 1j * g["q_mvar"],
            _limited(result),
        )
        frames = {name: pd.DataFrame(columns, index=self._index(name)) for name, columns in tables.items()}
        return PandapowerResult(**frames, result=result, case=self)

    def _index(self, table: str) -> pd.Index:
        return self.buses.index if table == "res_bus" else self._net[table.removeprefix("res_")].index

    def _express(
        self,
        vm: np.ndarray,
        va: np.ndarray,
        s_f: np.ndarray,
        s_t: np.ndarray,
        s_gen: np.ndarray,
        limited: bool,
        out_of_use: np.ndarray | None = None,
    ) -> dict[str, dict[str, np.ndarray]]:
        """Result tables of pandapower from values per bus, branch and generator of the network.

        The last axis has the buses, branches and generators, so this takes one power flow or
        many. Angles are in degrees and powers in MVA; ``vm`` is NaN at buses without supply.
        ``limited`` says that the solution keeps the reactive limits of the generators, and
        ``out_of_use`` which branches carry nothing.
        """
        m = self._model
        va = np.where(np.isnan(vm), np.nan, (va + 180.0) % 360.0 - 180.0)
        at, f, t = m["at"], m["from"], m["to"]
        out = {"res_bus": {"vm_pu": vm[..., at], "va_degree": va[..., at]}}

        s_f, s_t = self._whole(vm, s_f, s_t, f, t)
        if out_of_use is not None:
            s_f, s_t = (np.where(out_of_use, 0.0, s) for s in (s_f, s_t))
        with np.errstate(invalid="ignore", divide="ignore"):
            i_f = np.abs(s_f) / (math.sqrt(3) * vm[..., f] * m["kv"][f])
            i_t = np.abs(s_t) / (math.sqrt(3) * vm[..., t] * m["kv"][t])

        def flows(element: str, a: str, z: str) -> tuple[dict[str, np.ndarray], np.ndarray, np.ndarray]:
            s = (..., slice(*m["lookup"].get(element, (0, 0))))
            columns = {
                f"p_{a}_mw": s_f[s].real,
                f"q_{a}_mvar": s_f[s].imag,
                f"p_{z}_mw": s_t[s].real,
                f"q_{z}_mvar": s_t[s].imag,
                "pl_mw": (s_f[s] + s_t[s]).real,
                "ql_mvar": (s_f[s] + s_t[s]).imag,
                f"i_{a}_ka": i_f[s],
                f"i_{z}_ka": i_t[s],
            }
            return columns, i_f[s], i_t[s]

        line, trafo, trafo3w = self._net.line, self._net.trafo, self._net.trafo3w
        out["res_line"], i_from, i_to = flows("line", "from", "to")
        limit = (line.max_i_ka * line.df * line.parallel).to_numpy(float)
        out["res_line"]["i_ka"] = np.fmax(i_from, i_to)
        out["res_line"]["loading_percent"] = 100 * out["res_line"]["i_ka"] / limit
        out["res_trafo"], i_hv, i_lv = flows("trafo", "hv", "lv")
        limit = (trafo.sn_mva * trafo.df * trafo.parallel).to_numpy(float) / math.sqrt(3)
        worst = np.fmax(i_hv * trafo.vn_hv_kv.to_numpy(float), i_lv * trafo.vn_lv_kv.to_numpy(float))
        out["res_trafo"]["loading_percent"] = 100 * worst / limit

        out["res_trafo3w"] = {}
        if "trafo3w" in m["lookup"]:
            # Three branches each, all from hv to star point, then to mv, then to lv.
            hv, mv, lv = np.split(np.arange(*m["lookup"]["trafo3w"]), 3)
            sides = {
                "hv": (s_f[..., hv], i_f[..., hv]),
                "mv": (s_t[..., mv], i_t[..., mv]),
                "lv": (s_t[..., lv], i_t[..., lv]),
            }
            columns = out["res_trafo3w"]
            for side, (power, _) in sides.items():
                columns[f"p_{side}_mw"], columns[f"q_{side}_mvar"] = power.real, power.imag
            total = sum(power for power, _ in sides.values())
            columns["pl_mw"], columns["ql_mvar"] = total.real, total.imag
            loading = []
            for side, (_, current) in sides.items():
                columns[f"i_{side}_ka"] = current
                kv = trafo3w[f"vn_{side}_kv"].to_numpy(float)
                mva = trafo3w[f"sn_{side}_mva"].to_numpy(float)
                loading.append(100 * current * kv * math.sqrt(3) / mva)
            columns["loading_percent"] = np.max(loading, axis=0)

        s_gen = self._divided(s_gen, limited)
        for element in ("ext_grid", "gen"):
            rows = m["generators"].get(element, {})
            k = np.array([rows.get(i, -1) for i in self._net[element].index], dtype=int)
            power = np.where(k >= 0, s_gen[..., k], 0.0) if len(k) else s_gen[..., k]
            out[f"res_{element}"] = {"p_mw": power.real, "q_mvar": power.imag}
        return out

    def _whole(
        self, vm: np.ndarray, s_f: np.ndarray, s_t: np.ndarray, f: np.ndarray, t: np.ndarray
    ) -> tuple[np.ndarray, np.ndarray]:
        """Flows of the branches with the part of their model that was moved to bus shunts."""
        s_f = s_f + np.nan_to_num(vm[..., f]) ** 2 * np.conj(self._model["y_from"])
        return s_f, s_t + np.nan_to_num(vm[..., t]) ** 2 * np.conj(self._model["y_to"])

    def _divided(self, s_gen: np.ndarray, limited: bool) -> np.ndarray:
        """Output of the generators, where pandapower divides what several at a bus supply together."""
        p, q = s_gen.real.copy(), s_gen.imag.copy()
        for k, weight in self._model["references"]:
            p[..., k] = p[..., k].sum(axis=-1, keepdims=True) * weight
        for k, low, high, held in self._model["shared"]:
            q[..., k] = _shared_q(q[..., k].sum(axis=-1), low, high, held & limited)
        return p + 1j * q

    def _tables(self, result: PowerFlowResult) -> dict[str, pd.DataFrame]:
        """Every ``res_`` table of pandapower, made by pandapower itself from this solution."""
        from pandapower.results import _extract_results, get_relevant_elements, init_results

        m, b, g = self._model, result.branches, result.generators
        net = copy.copy(self._net)
        net["gen"] = m["gen"]  # with those of DC lines
        net["_options"] = net["_options"] | {"voltage_depend_loads": m["voltage_dependent"]}
        init_results(net)
        ppc = m["ppc"] | {name: m["ppc"][name].real.copy() for name in ("bus", "branch", "gen")}
        live = result.buses["kind"] != "isolated"
        vm = np.where(live, result.buses["vm_pu"], np.nan)
        ppc["bus"][:, _VM] = vm
        ppc["bus"][:, _VA] = np.where(live, (result.buses["va_deg"] + 180.0) % 360.0 - 180.0, np.nan)
        f, t = (ppc["branch"][:, column].astype(int) for column in (_F_BUS, _T_BUS))
        s_f, s_t = b["p_from_mw"] + 1j * b["q_from_mvar"], b["p_to_mw"] + 1j * b["q_to_mvar"]
        s_f, s_t = self._whole(vm, s_f, s_t, f, t)
        ppc["branch"][:, _PF : _PF + 4] = np.column_stack([s_f.real, s_f.imag, s_t.real, s_t.imag])
        s_gen = self._divided(g["p_mw"] + 1j * g["q_mvar"], _limited(result))[: len(ppc["gen"])]
        ppc["gen"][:, _PG], ppc["gen"][:, _QG] = s_gen.real, s_gen.imag
        net["_ppc"] = ppc
        _extract_results(net, ppc)
        net["res_gen"] = net["res_gen"].loc[self._net.gen.index]
        return {name: net["res_" + name] for name in get_relevant_elements("pf") if name in net}


@dataclass(frozen=True)
class PandapowerResult:
    """A solution in pandapower's terms: tables indexed like the net's own.

    Columns have pandapower's names; ``res_bus`` has the voltages only.
    :meth:`write_to` puts these and all other results in the net.
    """

    res_bus: pd.DataFrame
    res_line: pd.DataFrame
    res_trafo: pd.DataFrame
    res_trafo3w: pd.DataFrame
    res_ext_grid: pd.DataFrame
    res_gen: pd.DataFrame
    result: PowerFlowResult
    case: PandapowerCase
    #: Position of every controlled tap changer, such as ``tap_pos["trafo", 0]``; None without ``run_control=True``.
    tap_pos: pd.Series | None = None

    def write_to(self, net: Any) -> None:
        """Fill all ``res_`` tables of ``net``, as ``pandapower.runpp(net)`` does.

        ``net`` is the net of this result, or a copy. What reads results from a net, such as plots, exports
        and your own scripts, then works as after ``pandapower.runpp``. That includes the tables that are
        not attributes here, such as ``net.res_load``, and power and voltage at every element.
        """
        tables = self.case._tables(self.result)
        for element in tables:
            if element not in net or not net[element].index.equals(self.case._net[element].index):
                raise ValueError(f"net.{element} has other elements than the net of this result")
        for element, table in tables.items():
            net["res_" + element] = table
        for (element, i), position in (() if self.tap_pos is None else self.tap_pos.items()):
            net[element]["tap_pos"] = net[element]["tap_pos"].astype(float)
            net[element].loc[i, "tap_pos"] = position
        net["converged"] = True

    def __repr__(self) -> str:
        names = ("res_bus", "res_line", "res_trafo", "res_trafo3w", "res_ext_grid", "res_gen")
        tables = ", ".join(f"{name} ({len(getattr(self, name))})" for name in names if len(getattr(self, name)))
        return f"<PandapowerResult: {self.result.status} in {self.result.iterations} iterations; {tables}>"

    def __str__(self) -> str:
        """The main results in a few lines, with the numbers of the net's own elements."""
        s, vm = self.result.summary, self.res_bus["vm_pu"]
        lines = [
            f"{self.case.network.name or 'net'}: {len(vm)} buses, AC power flow, {self.result.iterations} iterations",
            f"load        {s['load_mw']:.4g} MW",
            f"generation  {s['generation_mw']:.4g} MW, losses {s['branch_losses_mw']:.4g} MW{_shunts(s, '.4g')}",
            f"voltage     {vm.min():.3f} pu at bus {vm.idxmin()} to {vm.max():.3f} pu at bus {vm.idxmax()}",
        ]
        worst = [
            (table["loading_percent"].max(), name, table["loading_percent"].idxmax())
            for name, table in (("line", self.res_line), ("trafo", self.res_trafo), ("trafo3w", self.res_trafo3w))
            if len(table) and table["loading_percent"].notna().any()
        ]
        if worst:
            loading, name, index = max(worst)
            lines.append(f"loading     at most {loading:.1f} %, {name} {index}")
        return "\n".join(lines)


def runpp(net: Any, *, ignore_unsupported: bool = False, **options: Any) -> PandapowerResult:
    """Solve a pandapower net with OpenFlux; the net itself is not modified.

    ``runpp(net).write_to(net)`` fills its ``res_`` tables, as ``pandapower.runpp(net)`` does.

    ``options`` are those of ``pandapower.runpp``, as the documentation of this module says, and those
    of :func:`openflux.solve`. Options stored with ``pandapower.set_user_pf_options`` are used as well.

    With ``run_control=True`` every transformer with a ``DiscreteTapControl`` changes its tap until the voltage
    is in the band. The positions are in ``tap_pos`` of the result, and ``write_to(net)`` puts them
    in the net, where ``pandapower.runpp`` leaves them. ``ConstControl`` does nothing in a single power flow.
    """
    _check_net(net)
    model = {k: options.pop(k) for k in list(options) if k in _RUNPP_OPTIONS}
    control = model.get("run_control")
    if control is None:
        control = (net.get("user_pf_options") or {}).get("run_control", False)
    if not control:
        return from_pandapower(net, ignore_unsupported=ignore_unsupported, **model).solve(**options)
    model |= {"run_control": False, "ignore_unsupported": ignore_unsupported}
    return _with_tap_control(net, model, options)


def _with_tap_control(net: Any, model: dict[str, Any], options: dict[str, Any]) -> PandapowerResult:
    import pandas as pd

    controls: list[Any] = []
    _controlled(net, True, model["ignore_unsupported"], controls)
    net = _copied(net)
    units = _taps.changers(net, controls, lambda bus: bus)
    now = {}
    for unit in units:
        element, i = unit.element
        row = net[element].loc[i]
        now[unit.element] = float(row.tap_neutral if math.isnan(row.tap_pos) else row.tap_pos)
        net[element]["tap_pos"] = net[element]["tap_pos"].astype(float)
    result = from_pandapower(net, **model).solve(**options)
    for level in sorted({u.level for u in units}):
        moves = 0
        while True:
            vm = result.res_bus.vm_pu
            way = {u.element: w for u in units if u.level == level and (w := u.move(vm[u.bus], now[u.element]))}
            if not way:
                break
            if moves == _taps.MOVES:
                names = ", ".join(f"{e} {i}" for e, i in way)
                raise NotConvergedError("not_converged", f"the tap changer does not come to rest: {names}")
            moves += 1
            for (element, i), w in way.items():
                now[element, i] += w
                net[element].loc[i, "tap_pos"] = now[element, i]
            result = from_pandapower(net, **model).solve(**options)
    index = pd.MultiIndex.from_tuples(list(now), names=["element", "index"]) if now else None
    return dataclasses.replace(result, tap_pos=pd.Series(list(now.values()), index=index, name="tap_pos", dtype=float))


@dataclass(frozen=True)
class TimeseriesResult:
    """Results of :func:`run_timeseries`: ``result["res_bus.vm_pu"]`` is a table with a row
    per time step and a column per element, as pandapower's ``OutputWriter`` has it.

    Steps without a solution are NaN, and False in ``converged``. ``case`` is the network from which
    every step starts: its loads and generation are the mean of the profiles, not those of a step.
    ``reproducibility`` has the versions, options, and hashes of the network and the profiles.
    """

    tables: dict[str, pd.DataFrame]
    converged: pd.Series
    case: PandapowerCase
    reproducibility: dict[str, Any] = field(repr=False)

    def __getitem__(self, name: str) -> pd.DataFrame:
        if name not in self.tables:
            raise KeyError(f"no {name!r}; add it to log_variables. There is: {', '.join(self.tables)}")
        return self.tables[name]

    def __repr__(self) -> str:
        count = f"{int(self.converged.sum())} of {len(self.converged)}"
        return f"<TimeseriesResult: {count} steps converged; {', '.join(self.tables)}>"


def run_contingency(
    net: Any,
    nminus1_cases: Mapping[str, Mapping[str, Iterable[int]]],
    *,
    write_to_net: bool = True,
    raise_errors: bool = False,
    ignore_unsupported: bool = False,
    threads: int = 0,
    **options: Any,
) -> dict[str, dict[str, np.ndarray]]:
    """Take elements out one at a time; takes the place of ``pandapower.contingency.run_contingency``.

    ``nminus1_cases`` has the outages as there: ``{"line": {"index": [1, 2]}, "trafo": {"index": [0]}}``,
    also with ``"trafo3w"``. So does the result, with arrays in the order of the tables of the net:
    ``vm_pu`` or ``loading_percent`` with everything in service, ``max_vm_pu``, ``min_vm_pu``,
    ``max_loading_percent`` and ``min_loading_percent`` over the outages, ``cause_element`` and
    ``cause_index`` of the highest loading, and ``causes_overloading``: whether the outage of this
    element loads another above its ``max_loading_percent_nminus1``, or else its
    ``max_loading_percent``. Elements without a cause have ``None`` and -1.

    With ``write_to_net`` the net gets the results of ``pandapower.runpp`` and the same new columns in
    its ``res_`` tables. An outage without a solution is left out with a warning, or raises
    :class:`openflux.NotConvergedError` with ``raise_errors=True``. As in pandapower, a part without an
    external grid or slack generator has no supply. ``options`` are those of ``pandapower.runpp``; those
    stored in the net are used too. Loads that depend on the voltage do so after every outage.
    """
    if wrong := sorted(set(options) - _RUNPP_OPTIONS):
        raise TypeError(f"{wrong[0]!r} is not an option of pandapower.runpp or run_contingency")
    case = from_pandapower(net, ignore_unsupported=ignore_unsupported, **options)
    base = case.solve()
    tables = [t for t in ("bus", "line", "trafo", "trafo3w") if len(net[t])]
    out: dict[str, dict[str, np.ndarray]] = {}
    current: dict[str, np.ndarray] = {}
    for table in tables:
        size = len(net[table])
        name = "vm_pu" if table == "bus" else "loading_percent"
        out[table] = {"index": net[table].index.to_numpy()}
        if table != "bus":
            out[table]["causes_overloading"] = np.zeros(size, dtype=bool)
            out[table]["cause_element"] = np.full(size, None, dtype=object)
            out[table]["cause_index"] = np.full(size, -1, dtype=np.int64)
            current[table] = np.full(size, -1.0)
        for key in ("max_", "min_"):
            out[table][key + name] = np.full(size, np.nan)
        out[table][name] = getattr(base, "res_" + table)[name].to_numpy(float)

    rows: dict[tuple[str, int], list[int]] = {}
    for k, element in enumerate(case.branches):
        rows.setdefault(element, []).append(k)
    outages = []
    for table, cases in nminus1_cases.items():
        if table not in ("line", "trafo", "trafo3w"):
            raise ValueError(f"no outages of {table!r}; use 'line', 'trafo' and 'trafo3w'")
        for index in cases["index"]:
            if index not in net[table].index:
                raise ValueError(f"no {table} {index} in the network")
            if net[table].at[index, "in_service"]:
                outages.append((table, int(index)))
    dead = _Unsupplied(case, net)
    failed = []
    # In pieces, because six numbers per branch and outage take much memory in a large net.
    step = max(32, 4_000_000 // max(1, len(case.branches)))
    for start in range(0, len(outages), step):
        part = outages[start : start + step]
        batch = solve_outages(
            case.network,
            [rows[o] for o in part],
            outputs=_BATCH_OUTPUTS[:6],
            threads=threads,
            **case._options({}),
        )
        vm = batch.vm_pu.copy()
        for k, outage in enumerate(part):
            vm[k, dead(rows[outage])] = np.nan
            if not batch.converged[k]:
                failed.append((outage, batch.status[k]))
        values = case._express(
            vm,
            batch.va_deg,
            batch.p_from_mw + 1j * batch.q_from_mvar,
            batch.p_to_mw + 1j * batch.q_to_mvar,
            np.zeros((len(part), len(case.generators)), dtype=complex),
            False,
        )
        for table in tables:
            name = "vm_pu" if table == "bus" else "loading_percent"
            found = values["res_" + table][name].copy()
            found[:, ~net[table]["in_service"].to_numpy(bool)] = np.nan
            result = out[table]
            for k, (element, index) in enumerate(part):
                if element == table:
                    found[k, net[table].index.get_loc(index)] = np.nan
            result["max_" + name] = np.fmax(result["max_" + name], np.fmax.reduce(found))
            result["min_" + name] = np.fmin(result["min_" + name], np.fmin.reduce(found))
            if table == "bus":
                continue
            limit = _nminus1_limit(net[table])
            loaded = np.where(np.isnan(found), -1.0, found)
            for k in np.flatnonzero((loaded > limit).any(axis=1)):
                element, index = part[k]
                out[element]["causes_overloading"][net[element].index.get_loc(index)] = True
            worst = loaded.argmax(axis=0)
            highest = loaded[worst, np.arange(loaded.shape[1])]
            for i in np.flatnonzero(highest > current[table]):
                result["cause_element"][i], result["cause_index"][i] = part[worst[i]]
            current[table] = np.maximum(current[table], highest)
    if failed:
        text = ", ".join(f"{table} {index}" for (table, index), _ in failed[:5])
        text += f" and {len(failed) - 5} more" if len(failed) > 5 else ""
        if raise_errors:
            raise NotConvergedError(failed[0][1], f"no solution without {text}")
        warnings.warn(f"left out, because there is no solution without them: {text}", stacklevel=2)
    if write_to_net:
        from pandapower import runpp as solve_in_net

        # The same options as above, whatever the net has stored: runpp takes the stored value where the
        # one given is its default.
        stored = net.get("user_pf_options")
        net["user_pf_options"] = {k: v for k, v in (stored or {}).items() if k not in options}
        try:
            solve_in_net(net, **{k: v for k, v in options.items() if v is not None})
        finally:
            net["user_pf_options"] = stored
        for table, result in out.items():
            for name, values_ in result.items():
                if name != "index" and name not in net["res_" + table]:
                    net["res_" + table].loc[result["index"], name] = values_
    return out


@dataclass(frozen=True)
class OutageResult:
    """Results of :func:`run_outages`: ``result["res_line.loading_percent"]`` is a table with a row per
    outage and a column per element of the net.

    If every outage is one element, the rows have it as index, ``("line", 7)``, so
    ``table.loc["line", 7]`` is what the loss of line 7 does and ``table.stack()`` a long table to join
    with others. Outages of several elements have rows by name. ``outages`` has the elements of every row,
    and ``status`` says whether there is a solution; without one the row is NaN.
    """

    tables: dict[str, pd.DataFrame]
    status: pd.Series
    outages: list[tuple[tuple[str, int], ...]]
    case: PandapowerCase

    def __getitem__(self, name: str) -> pd.DataFrame:
        if name not in self.tables:
            raise KeyError(f"no {name!r}; add it to log_variables. There is: {', '.join(self.tables)}")
        return self.tables[name]

    def __repr__(self) -> str:
        count = f"{int((self.status == 'converged').sum())} of {len(self.status)}"
        return f"<OutageResult: {count} outages converged; {', '.join(self.tables)}>"


def run_outages(
    net: Any,
    outages: Any = "branches",
    *,
    log_variables: Iterable[tuple[str, str]] = (
        ("res_bus", "vm_pu"),
        ("res_line", "loading_percent"),
        ("res_trafo", "loading_percent"),
    ),
    ignore_unsupported: bool = False,
    threads: int = 0,
    **options: Any,
) -> OutageResult:
    """The result tables of ``pandapower.runpp`` after every outage; the net itself is not modified.

    ``outages`` is ``"branches"`` for every line, transformer and impedance in turn, ``"pairs"`` for
    every two of them, or a list as for :meth:`PandapowerCase.screen`:
    ``[("line", 7), [("line", 1), ("trafo", 0)]]``. ``log_variables`` are the results to keep, as in
    :func:`run_timeseries`: every column of ``res_bus``, ``res_line``, ``res_trafo`` and ``res_trafo3w``.
    Outages of generators are for :meth:`PandapowerCase.screen`.

    As in pandapower, a part without an external grid or slack generator has no supply, and its buses
    are NaN. The other options are those of ``pandapower.runpp`` and :func:`openflux.solve_outages`. To judge
    outages by the limits instead of keeping all values, use :meth:`PandapowerCase.screen`.
    """
    import pandas as pd

    wanted = [(str(table), str(column)) for table, column in log_variables]
    for table, column in wanted:
        if table in ("res_ext_grid", "res_gen") or column not in _LOGGED.get(table, ()):
            known = ("res_bus", *_BRANCH_TABLES)
            there = ", ".join(sorted(_LOGGED[table]) if table in known else known)
            raise ValueError(f"{table}.{column} is not a result of run_outages; there is {there}")
    model: dict[str, Any] = {k: options.pop(k) for k in list(options) if k in _RUNPP_OPTIONS}
    case = from_pandapower(net, ignore_unsupported=ignore_unsupported, **model)
    solver = case._options(options)
    chosen = case._outages(outages)
    if isinstance(chosen, str):
        raise ValueError(f"outages must be 'branches', 'pairs' or a list, not {chosen!r}")
    sets = []
    for entry in chosen:
        if not isinstance(entry, Mapping) or entry.get("generators"):
            raise ValueError('an outage is an element such as ("line", 7) or a list of them, without generators')
        sets.append(list(entry["branches"]))
    lost = [case._elements(rows, ()) for rows in sets]

    dead = _Unsupplied(case, net)
    parts: dict[tuple[str, str], list[np.ndarray]] = {key: [] for key in wanted}
    status: list[str] = []
    step = max(32, 4_000_000 // max(1, len(case.branches)))
    for start in range(0, len(sets), step):
        part = sets[start : start + step]
        batch = solve_outages(case.network, part, outputs=_BATCH_OUTPUTS[:6], threads=threads, **solver)
        status += batch.status.tolist()
        vm = batch.vm_pu.copy()
        for k, rows in enumerate(part):
            vm[k, dead(rows)] = np.nan
        # A part that keeps a generator has a solution here, and no supply in pandapower.
        off = np.isnan(vm) & batch.converged[:, None]
        still = off[:, case._model["from"]] | off[:, case._model["to"]]
        for k, rows in enumerate(part):
            still[k, rows] = batch.converged[k]
        tables = case._express(
            vm,
            batch.va_deg,
            batch.p_from_mw + 1j * batch.q_from_mvar,
            batch.p_to_mw + 1j * batch.q_to_mvar,
            np.zeros((len(part), len(case.generators)), dtype=complex),
            False,
            still,
        )
        for table, column in wanted:
            parts[table, column].append(tables[table].get(column, np.empty((len(part), 0))))

    index: pd.Index
    if lost and all(len(elements) == 1 for elements in lost):
        index = pd.MultiIndex.from_tuples([elements[0] for elements in lost], names=["element", "index"])
    else:
        index = pd.Index([case._name(rows, ()) for rows in sets], name="outage")
    frames = {}
    for (table, column), pieces in parts.items():
        columns = case._index(table)
        values = np.concatenate(pieces) if pieces else np.empty((0, len(columns)))
        frames[f"{table}.{column}"] = pd.DataFrame(values, index=index, columns=columns)
    found = pd.Series(status, index=index, name="status", dtype=object)
    if failed := int((found != "converged").sum()):
        warnings.warn(f"{failed} of {len(found)} outages have no solution", stacklevel=2)
    return OutageResult(frames, found, lost, case)


def _nminus1_limit(table: pd.DataFrame) -> np.ndarray:
    for name in ("max_loading_percent_nminus1", "max_loading_percent"):
        if name in table:
            return table[name].to_numpy(float)
    return np.full(len(table), 100.0)


class _Unsupplied:
    """The buses that an outage cuts off from every external grid and slack generator.

    OpenFlux keeps a part with another generator in operation, and pandapower does not.
    """

    def __init__(self, case: PandapowerCase, net: Any) -> None:
        import networkx as nx

        doc = case._document
        position = {bus["id"]: i for i, bus in enumerate(doc["buses"])}
        self._ends = np.array([(position[b["from"]], position[b["to"]]) for b in doc["branches"]]).reshape(-1, 2)
        self._used = np.array([b["in_service"] for b in doc["branches"]], dtype=bool)
        self._count = len(position)
        self._sources = sorted(
            position[g["bus"]]
            for g, (table, index) in zip(doc["generators"], case.generators, strict=True)
            if g["in_service"]
            and (table == "ext_grid" or (table == "gen" and bool(net.gen["slack"].get(index, False))))
        )
        # Only these single branches can cut something off: nothing else joins their two sides.
        graph = nx.Graph()
        graph.add_edges_from(self._ends[self._used].tolist())
        self._bridges = {frozenset(edge) for edge in nx.bridges(graph)}
        self._always = self._dead(self._used)

    def __call__(self, branches: list[int]) -> np.ndarray:
        """A mask of the buses without supply when these branches are out."""
        if len(branches) == 1 and frozenset(self._ends[branches[0]].tolist()) not in self._bridges:
            return self._always
        used = self._used.copy()
        used[branches] = False
        return self._dead(used)

    def _dead(self, used: np.ndarray) -> np.ndarray:
        from scipy.sparse import coo_array
        from scipy.sparse.csgraph import connected_components

        f, t = self._ends[used].T
        shape = (self._count, self._count)
        _, part = connected_components(coo_array((np.ones(len(f)), (f, t)), shape=shape), directed=False)
        return ~np.isin(part, part[self._sources])


def _index_of(cases: Any) -> Iterable[int]:
    """The outages of one table: ``{"index": [1, 2]}`` or ``[1, 2]``."""
    return cases["index"] if isinstance(cases, Mapping) else cases


def _refused(name: str) -> Any:
    return _REFUSED_OPTIONS[name][0] if name in _REFUSED_OPTIONS else None


def _solver_options(options: Mapping[str, Any], base_mva: float) -> dict[str, Any]:
    """pandapower's options of the iteration, as those of :func:`openflux.solve`."""
    out: dict[str, Any] = {}
    if options.get("tolerance_mva") is not None:
        out["tolerance_pu"] = float(options["tolerance_mva"]) / base_mva
    if options.get("max_iteration") not in (None, "auto"):
        out["max_iterations"] = int(options["max_iteration"])
    return out


def _read_options(net: Any, options: Mapping[str, Any]) -> tuple[dict[str, Any], dict[str, Any], list[str]]:
    """Options for the conversion and for the solver, and notes.

    Those stored in the net count, unless there is another value in ``options``.
    """
    for name in options:
        if name not in _RUNPP_OPTIONS:
            raise TypeError(f"{name!r} is not an option of pandapower.runpp or from_pandapower")
    stored = dict(net.get("user_pf_options") or {})
    given = {k: v for k, v in options.items() if v is not None}
    both = stored | given
    for name, (harmless, instead) in _REFUSED_OPTIONS.items():
        if both.get(name, harmless) != harmless:
            where = "" if name in given else ", stored in the net with set_user_pf_options,"
            raise ValueError(
                f"{name}={both[name]!r}{where} is not supported. "
                f"With {name}={harmless!r}, {instead}."
            )
    unknown = sorted(k for k in stored if k not in _RUNPP_OPTIONS)
    notes = [f"options stored in the net that are not used: {', '.join(unknown)}"] if unknown else []
    model = {k: both.get(k, default) for k, default in _MODEL_OPTIONS.items()}
    model["enforce_q_lims"] = bool(model["enforce_q_lims"])
    solver = _solver_options(both, float(net.sn_mva)) | {"enforce_q_limits": model["enforce_q_lims"]}
    return model, solver, notes


def _reactive_limits(net: Any, element: str) -> tuple[pd.Series, pd.Series]:
    """Lowest and highest ``q_mvar`` of each unit, from its capability curve at its ``p_mw`` if it
    has one, as in ``pandapower.runpp``; NaN without a limit."""
    import pandas as pd

    table = net[element]
    limits = [
        table[c].astype(float).copy() if c in table else pd.Series(np.nan, index=table.index)
        for c in ("min_q_mvar", "max_q_mvar")
    ]
    curves = net.get("q_capability_characteristic")
    if curves is not None and len(curves) and "reactive_capability_curve" in table:
        for i in table.index[table["reactive_capability_curve"].fillna(False).astype(bool)]:
            curve = curves.loc[table.at[i, "id_q_capability_characteristic"]]
            for limit, column in zip(limits, ("q_min_characteristic", "q_max_characteristic"), strict=True):
                value = float(curve[column](table.at[i, "p_mw"]))
                if math.isfinite(value):
                    limit.at[i] = value
    return limits[0], limits[1]


# What a profile can change, with its sign as a load.
_VARIES = {"load": 1.0, "storage": 1.0, "sgen": -1.0}


def run_timeseries(
    net: Any,
    profiles: Mapping[tuple[str, str], pd.DataFrame] | None = None,
    time_steps: Iterable[Any] | None = None,
    *,
    log_variables: Iterable[tuple[str, str]] = (
        ("res_bus", "vm_pu"),
        ("res_line", "loading_percent"),
        ("res_trafo", "loading_percent"),
    ),
    ignore_unsupported: bool = False,
    **options: Any,
) -> TimeseriesResult:
    """A power flow for every time step, in parallel; the net itself is not modified.

    ``profiles`` maps ``(element, column)`` to a table with a row per time step and a column per
    element, such as ``{("load", "p_mw"): df}``. That is what SimBench's ``get_absolute_values``
    returns. Without ``profiles`` the ``ConstControl`` controllers of the net are used, as in
    ``pandapower.timeseries.run_timeseries``. ``p_mw`` and ``q_mvar`` of loads, static generators
    and storage units can change, ``p_mw`` and the voltage set point ``vm_pu`` of generators, and
    ``vm_pu`` of external grids, and ``tap_pos`` of transformers. Whatever has no profile keeps its value,
    and ``scaling`` applies as always.

    Transformers with a ``DiscreteTapControl`` change their tap in every step until the voltage is in the
    band, and start from the position of the step before, as in pandapower. ``("trafo", "tap_pos")`` in
    ``log_variables`` gives the positions. Where the changers do not come to rest within 30 moves, which is
    an error in pandapower, the step counts as one without a solution.

    ``time_steps`` picks rows by their label (default: all). ``log_variables`` are the results
    to keep, as for pandapower's ``OutputWriter``. The other options are those of ``pandapower.runpp`` and
    :func:`openflux.solve_scenarios`; every step starts from the solution for the mean of the profiles.
    """
    import pandas as pd

    wanted = [(str(table), str(column)) for table, column in log_variables]
    for table, column in wanted:
        if column not in _LOGGED.get(table, ()):
            there = ", ".join(sorted(_LOGGED.get(table, _LOGGED)))
            raise ValueError(f"{table}.{column} is not a result of run_timeseries; there is {there}")
    model: dict[str, Any] = {k: options.pop(k) for k in list(options) if k in _RUNPP_OPTIONS}
    model["ignore_unsupported"] = ignore_unsupported
    series = _prepare(net, profiles, time_steps, model)
    case, index = series.case, series.index
    options = case._options(options, spread=True)
    shared = options["distributed_slack"]
    solver = {k: v for k, v in options.items() if k != "distributed_slack"}
    if shared and series.taps:
        raise ValueError("distributed_slack=True together with tap positions that change is not supported")
    positions, rest = series.taps.positions(series, solver) if series.taps else (np.empty((len(index), 0)), None)

    parts: dict[tuple[str, str], list[np.ndarray]] = {key: [] for key in wanted}
    converged = []
    done = 0
    for set_points in series.pieces(numbers=4 * len(case.branches) + 2 * len(case._model["kv"])):
        found: Any = True
        if shared:
            set_points["generator_p_mw"], found = case._spread(series.network, set_points, solver)
        now = slice(done, done + len(set_points["load_p_mw"]))
        done = now.stop
        branches, extra_f, extra_t = series.taps.choose(positions[now]) if series.taps else ({}, 0.0, 0.0)
        batch = solve_scenarios(series.network, **set_points, **branches, outputs=_BATCH_OUTPUTS, **solver)
        if rest is not None:
            found = rest[now]
        converged.append(batch.converged & found)
        tables = case._express(
            np.where(converged[-1][:, None], batch.vm_pu, np.nan),
            batch.va_deg,
            batch.p_from_mw + 1j * batch.q_from_mvar + extra_f * batch.vm_pu[:, case._model["from"]] ** 2,
            batch.p_to_mw + 1j * batch.q_to_mvar + extra_t * batch.vm_pu[:, case._model["to"]] ** 2,
            batch.generator_p_mw + 1j * batch.generator_q_mvar,
            options["enforce_q_limits"],
        )
        for element in ("trafo", "trafo3w"):
            tables[element] = {"tap_pos": _tap_table(case._net[element], element, series.taps, positions[now])}
        for table, column in wanted:
            # Without such elements a table can lack its columns.
            none = np.empty((len(batch), 0))
            parts[table, column].append(tables[table].get(column, none))

    frames = {
        f"{table}.{column}": pd.DataFrame(
            np.concatenate(pieces), index=index, columns=case._index(table)
        )
        for (table, column), pieces in parts.items()
    }
    solved = pd.Series(np.concatenate(converged), index=index, name="converged")
    if not solved.all():
        warnings.warn(f"{int((~solved).sum())} of {len(solved)} time steps have no solution", stacklevel=2)
    if series.taps and (idle := series.taps.idle()):
        warnings.warn(
            f"the tap position makes no difference for {', '.join(idle)}: pandapower ignores tap_pos where "
            'tap_changer_type is empty; for a tap changer it is "Ratio"',
            stacklevel=2,
        )
    return TimeseriesResult(frames, solved, case, series.record("run_timeseries", options))


@dataclass(frozen=True)
class _Series:
    """A net with profiles, ready for one power flow per time step."""

    case: PandapowerCase
    #: The network of ``case`` with one more load at every bus where something varies that is not
    #: a load or generator of its own. Branches and generators are the same.
    network: Network
    index: pd.Index
    #: Set points in some of the time steps, as :func:`openflux.solve_scenarios` takes them.
    set_points: Callable[[slice], dict[str, Any]]
    varies_sgen: bool
    #: Identifies the profiles in the reproducibility record.
    profile_hash: str
    #: Transformers whose tap position changes.
    taps: _Taps | None = None

    def check_outages(self, outages: Any) -> None:
        lost = {k for o in outages if isinstance(o, Mapping) for k in o.get("generators", ())}
        if self.varies_sgen and any(self.case.generators[k][0] == "sgen" for k in lost):
            raise ValueError(
                "static generators with a profile cannot be an outage; list the others, "
                'as in [("gen", 0), ("line", 7)]'
            )

    def record(self, study: str, options: dict[str, Any]) -> dict[str, Any]:
        """What someone needs to repeat the study: versions, options and hashes."""
        import pandapower

        base = solve(self.case.network, "dc").reproducibility or {}
        return {
            "engine": "openflux",
            "engine_version": __version__,
            "pandapower_version": pandapower.__version__,
            "study": study,
            "options": {"tolerance_pu": 1e-8, "max_iterations": 10, "flat_start": False} | options,
            "network_options": self.case._model["options"],
            "time_steps": len(self.index),
            "network_hash": base.get("network_hash"),
            "profile_hash": self.profile_hash,
        } | ({"tap_changers": self.taps.record()} if self.taps and self.taps.changers else {})

    def positions(self, options: Mapping[str, Any]) -> np.ndarray | None:
        """The tap positions with which a study starts in every time step, None if they do not change."""
        if self.taps is None:
            return None
        positions, rest = self.taps.positions(self, {k: v for k, v in options.items() if k in _ITERATION})
        if rest is not None and not rest.all():
            warnings.warn(
                f"the tap changers do not come to rest in {int((~rest).sum())} of {len(rest)} time steps; "
                "the study has them where they were last",
                stacklevel=3,
            )
        return positions

    def pieces(self, numbers: int, positions: np.ndarray | None = None) -> Iterator[dict[str, Any]]:
        """What the scenario functions take for all time steps, in pieces, because a year of quarter-hours
        of a large net does not fit in memory at once. ``numbers`` counts the results of one step."""
        size = max(64, 20_000_000 // max(numbers + 2 * self.network._native.counts()[3], 1))
        for at in range(0, len(self.index), size):
            rows = slice(at, at + size)
            branches = self.taps.choose(positions[rows])[0] if self.taps and positions is not None else {}
            yield self.set_points(rows) | branches


class _Taps:
    """Transformers with a tap position that changes, and what the engine needs for each position."""

    def __init__(
        self,
        case: PandapowerCase,
        net: Any,
        model: dict[str, Any],
        moving: list[_taps.Changer],
        profiles: dict[str, pd.DataFrame],
    ) -> None:
        self.case, self.net, self.model, self.changers = case, net, model, moving
        self.fixed = np.concatenate([t.to_numpy(float) for t in profiles.values()], axis=1) if profiles else None
        self.elements = [u.element for u in moving] + [(e, int(i)) for e, t in profiles.items() for i in t.columns]
        self.base = [self._position(*element) for element in self.elements]
        self.rows = []
        for element, i in self.elements:
            first, last = case._model["lookup"][element]
            count = len(net[element])
            self.rows.append(list(range(first + net[element].index.get_loc(i), last, count)))
        #: Per transformer the parameters of its branches in every position met so far.
        self.known: list[dict[float, list[list[float]]]] = [{} for _ in self.elements]

    def _position(self, element: str, i: int) -> float:
        row = self.net[element].loc[i]
        return float(row.tap_neutral if math.isnan(row.tap_pos) else row.tap_pos)

    def _learn(self, positions: np.ndarray) -> None:
        """The parameters in all these positions, from networks that pandapower itself builds."""
        new = [[p for p in np.unique(column).tolist() if p not in seen] for column, seen in zip(positions.T, self.known, strict=True)]
        base = self.case.network.base_mva
        y = [self.case._model[name] for name in ("y_from", "y_to")]
        for turn in range(max(map(len, new), default=0)):
            net = copy.deepcopy(self.net)
            now = [todo[min(turn, len(todo) - 1)] if todo else at for todo, at in zip(new, self.base, strict=True)]
            for (element, i), position in zip(self.elements, now, strict=True):
                net[element]["tap_pos"] = net[element]["tap_pos"].astype(float)
                net[element].loc[i, "tap_pos"] = position
            case = from_pandapower(net, **self.model)
            extra = [(case._model[name] - before) / base for name, before in zip(("y_from", "y_to"), y, strict=True)]
            for seen, rows, position in zip(self.known, self.rows, now, strict=True):
                found = []
                for r in rows:
                    b = case._document["branches"][r]
                    own = [b["r_pu"], b["x_pu"], b.get("b_pu", 0.0), b.get("tap_ratio", 1.0), b.get("phase_shift_deg", 0.0)]
                    added = [float(v) for e in extra for v in (e[r].real, e[r].imag)]
                    found.append([float(v) for v in own] + added + [float(b.get("in_service", True))])
                seen[position] = found

    def choose(self, positions: np.ndarray) -> tuple[dict[str, Any], np.ndarray, np.ndarray]:
        """What the batch solver takes for the positions in every row, and the power (MVA at 1 pu) that the
        added shunts take at the ends of every branch."""
        self._learn(positions)
        options, columns = {}, []
        extra = np.zeros((2, len(positions), len(self.case.branches)), dtype=complex)
        for k, (seen, rows) in enumerate(zip(self.known, self.rows, strict=True)):
            kinds, column = np.unique(positions[:, k], return_inverse=True)
            for j, r in enumerate(rows):
                table = [seen[p][j] for p in kinds.tolist()]
                options[r] = [dict(zip(_BRANCH_PARAMETERS, row, strict=True)) for row in table]
                columns.append(column.reshape(-1))
                y = np.array(table)[column.reshape(-1)] * self.case.network.base_mva
                extra[0, :, r], extra[1, :, r] = y[:, 5] - 1j * y[:, 6], y[:, 7] - 1j * y[:, 8]
        return {"branch_options": options, "branch_choice": np.stack(columns, axis=1)}, extra[0], extra[1]

    def positions(self, series: _Series, solver: dict[str, Any]) -> tuple[np.ndarray, np.ndarray | None]:
        """The position of every transformer in every time step, and in which steps they are at rest."""
        steps = len(series.index)
        if not self.changers:
            assert self.fixed is not None
            return self.fixed, None
        moving = len(self.changers)
        buses = [u.bus for u in self.changers]

        def voltages(rows: np.ndarray, positions: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
            vm, solved = [], []
            for at in range(0, len(rows), size):
                some = rows[at : at + size]
                states = positions[at : at + size]
                if self.fixed is not None:
                    states = np.concatenate([states, self.fixed[some]], axis=1)
                batch = solve_scenarios(
                    series.network, **series.set_points(some), **self.choose(states)[0], outputs=["vm_pu"], **solver
                )
                vm.append(np.where(batch.vm_pu[:, buses] == 0, np.nan, batch.vm_pu[:, buses]))
                solved.append(batch.converged)
            return np.concatenate(vm), np.concatenate(solved)

        size = max(64, 10_000_000 // max(series.network._native.counts()[0] + 2 * series.network._native.counts()[3], 1))
        start = np.array(self.base[:moving])
        # What one position does to the voltages, in the first time step.
        moved = np.vstack([start, start + np.diag([1.0 if s < u.high else -1.0 for s, u in zip(start, self.changers, strict=True)])])
        vm, _ = voltages(np.zeros(len(moved), dtype=int), moved)
        effect = np.nan_to_num((vm[1:] - vm[0]) / np.diag(moved[1:] - start)[:, None]).T
        ends, rest = _taps.follow(self.changers, self.base[:moving], steps, voltages, effect)
        if self.fixed is not None:
            ends = np.concatenate([ends, self.fixed], axis=1)
        return ends, rest

    def idle(self) -> list[str]:
        """The transformers whose position makes no difference in the network."""
        seen = zip(self.elements, self.known, strict=True)
        return [f"{e} {i}" for (e, i), k in seen if len(k) > 1 and all(v == next(iter(k.values())) for v in k.values())]

    def record(self) -> list[dict[str, Any]]:
        return [
            {"element": u.element[0], "index": u.element[1], "vm_lower_pu": u.lower, "vm_upper_pu": u.upper}
            for u in self.changers
        ]


def _tap_table(table: pd.DataFrame, element: str, taps: _Taps | None, positions: np.ndarray) -> np.ndarray:
    """The tap position of every transformer of the net in these time steps."""
    out = np.tile(table["tap_pos"].to_numpy(float), (len(positions), 1))
    if taps is not None:
        for k, (e, i) in enumerate(taps.elements):
            if e == element:
                out[:, table.index.get_loc(i)] = positions[:, k]
    return out


def _prepare(net: Any, profiles: Any, time_steps: Any, model: dict[str, Any]) -> _Series:
    import pandas as pd

    _check_net(net)
    if isinstance(profiles, pd.DataFrame):
        raise TypeError('profiles is a mapping from element and column to a table, such as {("load", "p_mw"): df}')
    controls: list[Any] = []
    given = _controlled(net, profiles is not None, model["ignore_unsupported"], controls)
    if profiles is not None:
        if given:
            warnings.warn(
                "the ConstControl controllers of the net are not used, because there are profiles",
                stacklevel=3,
            )
        given = dict(profiles)
    for key, table in given.items():
        if not (isinstance(key, tuple) and len(key) == 2):
            raise TypeError(f'profiles are given by element and column, such as ("load", "p_mw"), not {key!r}')
        if not isinstance(table, pd.DataFrame):
            raise TypeError(
                f"the profile {'.'.join(key)} must be a pandas.DataFrame with a row per time step and the index "
                f"of net.{key[0]} as columns, not {type(table).__name__}"
            )
    given = {key: table for key, table in given.items() if table.shape[1]}
    if not given or not len(next(iter(given.values()))):
        raise ValueError("there are no profiles, and the net has no ConstControl with a data source")
    allowed = {(e, c) for e in _VARIES for c in ("p_mw", "q_mvar")} | {("gen", "p_mw")}
    allowed |= {("gen", "vm_pu"), ("ext_grid", "vm_pu"), ("trafo", "tap_pos"), ("trafo3w", "tap_pos")}
    for element, column in given:
        if (element, column) not in allowed:
            there = ", ".join(sorted(f"{e}.{c}" for e, c in allowed))
            raise ValueError(f"a profile for {element}.{column} is not supported; there is {there}")
    (first, table), *_ = given.items()
    index = table.index if time_steps is None else pd.Index(time_steps)
    if not len(index):
        raise ValueError("time_steps is empty")
    for (element, column), table in given.items():
        name = f"the profile {element}.{column}"
        if missing := [i for i in table.columns if i not in net[element].index]:
            text = " (as text)" if isinstance(missing[0], str) else ""
            raise ValueError(
                f"{name} has a column {missing[0]}{text}, which is not in the index of net.{element}"
            )
        for what, labels in (("time step", table.index), ("element", table.columns)):
            if not labels.is_unique:
                raise ValueError(f"{name} has the {what} {labels[labels.duplicated()][0]} twice")
        if len(missing := index.difference(table.index)):
            raise ValueError(f"{name} has no time step {missing[0]}")
        if time_steps is None and len(table) != len(index):
            extra = table.index.difference(index)[0]
            raise ValueError(f"the profile {'.'.join(first)} has no time step {extra}, but {name[4:]} has")
        table = table if table.index.equals(index) else table.loc[index]
        try:
            values = table.to_numpy(float)
        except (TypeError, ValueError):
            wrong = [c for c in table if not pd.api.types.is_numeric_dtype(table[c])]
            raise ValueError(f"{name} has values that are not numbers, for {element} {wrong[0]}") from None
        if not np.isfinite(values).all():
            step, k = np.argwhere(~np.isfinite(values))[0]
            raise ValueError(
                f"the profile {element}.{column} is {values[step, k]} at time step {index[step]}, "
                f"{element} {table.columns[k]}"
            )
        if column == "vm_pu" and (values <= 0).any():
            step, k = np.argwhere(values <= 0)[0]
            raise ValueError(
                f"{name} is {values[step, k]} at time step {index[step]}, {element} {table.columns[k]}; it must be above 0"
            )
        given[element, column] = table
    positions = {element: table for (element, column), table in given.items() if column == "tap_pos"}
    injected = {key: table for key, table in given.items() if key[1] != "tap_pos"}

    # Every step starts from the solution for the mean of the profiles, or without them if that
    # has none: a flat start does not know the phase shifts of the transformers.
    net = copy.deepcopy(net)
    for share in (1.0, 0.0):
        for (element, column), table in injected.items():
            net[element][column] = net[element][column].astype(float)
            net[element].loc[table.columns, column] = table.mean() * (1.0 if column == "vm_pu" else share)
        try:
            case = from_pandapower(net, **model)
        except UserWarning as error:  # what pandapower raises for a net that contradicts itself
            raise ValueError(f"with the mean of the profiles: {error}") from None
        if solve(case.network).converged:
            break

    # Changes of static generators and storage units are one more load at each of their buses, except
    # for active power of static generators that are generators of the network: cutting them off
    # is no loss of load.
    doc = case.network.to_dict()
    own = len(net.load)
    changing = {}
    for element, _ in injected:
        if element in ("sgen", "storage"):
            for i in net[element].index:
                changing.setdefault(int(case.buses[net[element].bus[i]]), own + len(changing))
    base_loads = doc["loads"][:own]
    others = doc["loads"][own:]
    doc["loads"] = base_loads + [{"bus": bus, "p_mw": 0.0, "q_mvar": 0.0} for bus in changing] + others
    network = Network.from_dict(doc)
    generators = case._model["generators"].get("gen", {})
    voltages = [(case._model["generators"].get(e, {}), t) for (e, c), t in given.items() if c == "vm_pu"]
    static = {i: k for k, (element, i) in enumerate(case.generators) if element == "sgen"}

    def set_points(rows: slice) -> dict[str, Any]:
        """Power of every load and generator of the network in these time steps."""
        count = len(index[rows])
        power = {c: np.tile([load[c] for load in doc["loads"]], (count, 1)) for c in ("p_mw", "q_mvar")}
        generation = np.tile([g["p_mw"] for g in doc["generators"]], (count, 1))
        for (element, column), table in injected.items():
            if column == "vm_pu":
                continue
            units = case._net[element].loc[table.columns]
            values = table.iloc[rows].to_numpy(float)
            if (element, column) in reactive:
                values = np.clip(values, *reactive[element, column])
            values = values * units.scaling.to_numpy(float)
            if element == "load":
                power[column][:, net.load.index.get_indexer(table.columns)] = values
            elif element == "gen":
                known = [k for k, i in enumerate(table.columns) if i in generators]
                generation[:, [generators[table.columns[k]] for k in known]] = values[:, known]
            else:
                if element == "sgen" and column == "p_mw":
                    direct = np.array([i in static for i in table.columns], dtype=bool)
                    generation[:, [static[i] for i in table.columns[direct]]] = values[:, direct]
                    units, values = units[~direct], values[:, ~direct]
                before = np.nan_to_num(units[column].to_numpy(float) * units.scaling.to_numpy(float))
                change = _VARIES[element] * units.in_service.to_numpy(bool) * (values - before)
                buses = [changing[int(case.buses[bus])] for bus in units.bus]
                np.add.at(power[column], (slice(None), buses), change)
        return {
            "load_p_mw": power["p_mw"],
            "load_q_mvar": power["q_mvar"],
            "generator_p_mw": generation if generation.shape[1] else None,
            "generator_vm_pu": voltage(rows, count) if voltages else None,
        }

    def voltage(rows: slice, count: int) -> np.ndarray:
        """The voltage set point of every generator of the network in these time steps."""
        units = doc["generators"]
        values = np.tile([g.get("vm_setpoint_pu", 1.0) for g in units], (count, 1))
        changed = {}
        for at, table in voltages:
            for i in table.columns:
                if i in at and units[at[i]]["in_service"]:
                    values[:, at[i]] = table[i].iloc[rows].to_numpy(float)
                    changed[units[at[i]]["bus"]] = at[i]
        for k, unit in enumerate(units):
            if unit["in_service"] and unit["bus"] in changed:
                first = changed[unit["bus"]]
                if len(steps := np.flatnonzero(np.abs(values[:, k] - values[:, first]) > 1e-9)):
                    names = " and ".join("{} {}".format(*case.generators[j]) for j in sorted((k, first)))
                    raise ValueError(
                        f"{names} hold the voltage of the same bus, with different set points at time step "
                        f"{index[rows][steps[0]]}"
                    )
        return values

    reactive = {}
    if case._model["options"]["enforce_q_lims"]:
        if ("sgen", "q_mvar") in given:
            columns = given["sgen", "q_mvar"].columns
            limits = [limit.loc[columns].to_numpy(float) for limit in _reactive_limits(net, "sgen")]
            low, high = (np.where(np.isnan(x), free, x) for x, free in zip(limits, (-np.inf, np.inf), strict=True))
            reactive["sgen", "q_mvar"] = (low, high)
        for element in ("gen", "sgen"):
            if (element, "p_mw") in given and net[element].get("reactive_capability_curve", pd.Series(dtype=bool)).any():
                warnings.warn(
                    f"the reactive limits from the capability curves of net.{element} are those at the mean of "
                    "the profiles",
                    stacklevel=3,
                )
    varies_sgen = any(element == "sgen" for element, _ in given)
    digest = hashlib.sha256()
    for (element, column), table in sorted(given.items()):
        digest.update(f"{element}.{column} {list(table.columns)}".encode())
        digest.update(table.to_numpy(float).tobytes())
    series = _Series(case, network, index, set_points, varies_sgen, f"sha256:{digest.hexdigest()}")
    at = dict(zip(net.bus.index.tolist(), case._model["at"].tolist(), strict=True))
    moving = _taps.changers(net, controls, at.__getitem__) if controls else []
    if not moving and not positions:
        return series
    for unit in moving:
        element, i = unit.element
        if element in positions and i in positions[element].columns:
            raise ValueError(f"{element} {i} has both a profile and a DiscreteTapControl for its tap position")
    return dataclasses.replace(series, taps=_Taps(case, net, model, moving, positions))


@dataclass(frozen=True)
class TimeseriesCapacity:
    """Results of :func:`capacity_timeseries`: tables with a row per time step and a column per
    bus of the net.

    * ``max_mw``: the largest power without a new violation
    * ``limit``: what a little more would violate, such as ``line 7 (North)``
    * ``outage``: the outage in which that happens, empty with everything in service

    ``converged``, ``case`` and ``reproducibility`` are as in :class:`TimeseriesResult`. Steps
    without a solution are NaN and empty.
    """

    max_mw: pd.DataFrame
    limit: pd.DataFrame
    outage: pd.DataFrame
    converged: pd.Series
    case: PandapowerCase
    reproducibility: dict[str, Any] = field(repr=False)

    def __repr__(self) -> str:
        steps, buses = self.max_mw.shape
        return f"<TimeseriesCapacity: {buses} {'bus' if buses == 1 else 'buses'} in {steps} time steps>"


def capacity_timeseries(
    net: Any,
    profiles: Mapping[tuple[str, str], pd.DataFrame] | None = None,
    time_steps: Iterable[Any] | None = None,
    buses: Iterable[int] | None = None,
    direction: str = "generation",
    *,
    outages: Any = None,
    max_mw: float | None = None,
    ignore_unsupported: bool = False,
    **options: Any,
) -> TimeseriesCapacity:
    """How much generation or ``"load"`` can be connected at a bus in every time step, in parallel.

    ``profiles`` and ``time_steps`` are those of :func:`run_timeseries`. The rest is as for
    :meth:`PandapowerCase.capacity`: ``buses`` are indices of ``net.bus`` (default: all), and
    ``outages="branches"`` asks that every step also survives each outage (N-1). Powers up to
    ``max_mw`` are tried, by default the load of the net for the mean of the profiles. The other
    options are those of :func:`openflux.capacity_scenarios`.

    The smallest value over the year is a firm connection. A plant that may be larger and curtails
    in the other hours has a flexible, or non-firm, one. Tap changers stay where they are without the plant.
    """
    import pandas as pd

    model: dict[str, Any] = {k: options.pop(k) for k in list(options) if k in _RUNPP_OPTIONS}
    series = _prepare(net, profiles, time_steps, model | {"ignore_unsupported": ignore_unsupported})
    case, index = series.case, series.index
    options = {"loading": "current"} | case._options(options)
    wanted = case._supplied(buses)
    numbers = list(dict.fromkeys(wanted))
    if max_mw is None:
        load = sum(max(x["p_mw"], 0.0) for x in case._document["loads"] if x.get("in_service", True))
        max_mw = load or None
    if outages is not None:
        outages = case._outages(outages)
        series.check_outages(outages)
    of = [numbers.index(n) for n in wanted]
    parts: dict[str, list[np.ndarray]] = {}
    names: list[str] = []
    for set_points in series.pieces(4 * len(numbers), series.positions(options)):
        batch = capacity_scenarios(
            series.network, direction, **set_points, buses=numbers, outages=outages, max_mw=max_mw, **options
        )
        names = [case._name(o["branches"], o["generators"]) for o in batch.outages]
        for name in ("converged", "max_mw", "limit", "branch", "limit_bus", "outage"):
            parts.setdefault(name, []).append(getattr(batch, name))
    whole = {name: np.concatenate(pieces) for name, pieces in parts.items()}
    solved = pd.Series(whole["converged"], index=index, name="converged")
    if not solved.all():
        warnings.warn(f"{int((~solved).sum())} of {len(solved)} time steps have no solution", stacklevel=2)
    shape = (len(index), len(numbers))
    limit = case._limits(*(whole[name].ravel() for name in ("limit", "branch", "limit_bus")))

    def frame(values: np.ndarray) -> pd.DataFrame:
        return pd.DataFrame(values[:, of], index=index, columns=wanted.index)

    record = {"direction": direction, "buses": list(wanted.index), "outages": names, "max_mw": max_mw}
    return TimeseriesCapacity(
        max_mw=frame(whole["max_mw"]),
        limit=frame(np.array(limit, dtype=object).reshape(shape)),
        outage=frame(np.array([*names, ""], dtype=object)[whole["outage"]]),
        converged=solved,
        case=case,
        reproducibility=series.record("capacity_timeseries", record | options),
    )


@dataclass(frozen=True)
class TimeseriesScreening:
    """Results of :func:`screen_timeseries`, as tables with a row per time step.

    * ``steps``: the base case (``converged``, ``base_max_loading_percent``, ``base_violations``),
      the number of outages that are not secure and of those with violations (``not_secure`` also
      counts lost load), and the highest loading after any outage with the element and the outage
    * ``secure``, ``violations`` and ``loading_percent``: per outage, whether it is secure, the
      number of new or worse overloads and voltage violations, and the highest loading
    * ``loading_at``: per outage, the element with that highest loading (empty without one)
    * ``worst_loading_percent`` and ``worst_outage``: per line and transformer, its highest loading
      over all outages and which outage gives it (empty for the base case)

    ``outages`` has the elements of every outage, in the order of the columns, such as
    ``(("line", 7), ("gen", 1))``, and ``elements`` the line or transformer of every column of
    ``worst_loading_percent``, such as ``("line", 7)``: the table of the net and the index in it.

    ``summary`` has a row per line and transformer. ``case`` and ``reproducibility`` are as in
    :class:`TimeseriesResult`.
    """

    steps: pd.DataFrame
    secure: pd.DataFrame
    violations: pd.DataFrame
    loading_percent: pd.DataFrame
    worst_loading_percent: pd.DataFrame
    worst_outage: pd.DataFrame
    case: PandapowerCase
    reproducibility: dict[str, Any] = field(repr=False)
    overload_percent: float = 100.0
    #: ``max_loading_percent`` of every line and transformer.
    limit_percent: pd.Series | None = field(default=None, repr=False)
    loading_at: pd.DataFrame | None = field(default=None, repr=False)
    outages: list[tuple[tuple[str, int], ...]] = field(default_factory=list, repr=False)
    elements: list[tuple[str, int]] = field(default_factory=list, repr=False)

    @property
    def summary(self) -> pd.DataFrame:
        """For every line and transformer, the number of time steps in which it is overloaded
        after at least one outage, its highest loading, when, and the outage."""
        import pandas as pd

        loading = self.worst_loading_percent.dropna(axis=1, how="all")
        limit = self.overload_percent
        if self.limit_percent is not None:
            limit = limit * self.limit_percent[loading.columns] / 100.0
        when = loading.idxmax()
        outage = [self.worst_outage.at[when[c], c] for c in loading.columns]
        table = {
            "steps_overloaded": (loading > limit).sum(),
            "max_loading_percent": loading.max(),
            "at": when,
            "outage": pd.Series(outage, index=loading.columns, dtype=object),
        }
        # Parallel lines have the same loading but for rounding: they stay in the order of the net.
        return pd.DataFrame(table).sort_values("max_loading_percent", ascending=False, kind="stable", key=lambda x: x.round(6))

    def __repr__(self) -> str:
        good = int(self.secure.all(axis=1).sum())
        outages = f"{self.secure.shape[1]} outages in {len(self.steps)} time steps"
        return f"<TimeseriesScreening: {outages}, all secure in {good}>"


def screen_timeseries(
    net: Any,
    profiles: Mapping[tuple[str, str], pd.DataFrame] | None = None,
    time_steps: Iterable[Any] | None = None,
    outages: Any = "branches",
    *,
    ignore_unsupported: bool = False,
    **options: Any,
) -> TimeseriesScreening:
    """Every outage in every time step (N-1 for a year), in parallel.

    ``profiles`` and ``time_steps`` are those of :func:`run_timeseries`, ``outages`` those of
    :meth:`PandapowerCase.screen`: ``"branches"`` for every line and transformer in turn, or a
    list such as ``[("line", 7), [("line", 1), ("trafo", 0)]]``. The other options are those of
    :func:`openflux.screen_scenarios`. An outage is secure as :func:`openflux.screen` has it: the
    loads stay supplied and there is no new violation of a limit compared with the same time step
    without the outage. Static generators with a profile cannot be an outage. Loadings are those
    of the current, as in pandapower's result tables, unless ``loading="power"``.

    A ``DiscreteTapControl`` works as in :func:`run_timeseries` with everything in service. After an outage the taps stay
    where they are: this is the state before the tap changers react.
    """
    import pandas as pd

    model: dict[str, Any] = {k: options.pop(k) for k in list(options) if k in _RUNPP_OPTIONS}
    series = _prepare(net, profiles, time_steps, model | {"ignore_unsupported": ignore_unsupported})
    case, index = series.case, series.index
    options = {"loading": "current"} | case._options(options)
    outages = case._outages(outages)
    series.check_outages(outages)

    branch = [case._label(e) for e in case.branches]
    # The branches of every line and transformer: three for one with three windings.
    groups: dict[tuple[str, int], list[int]] = {}
    for k, element in enumerate(case.branches):
        if element[0] in _EQUIPMENT:
            groups.setdefault(element, []).append(k)
    parts: dict[str, list[np.ndarray]] = {}
    names: list[str] = []
    lost: list[tuple[tuple[str, int], ...]] = []
    for set_points in series.pieces(10 * len(outages) + 2 * len(case.branches), series.positions(options)):
        batch = screen_scenarios(series.network, outages, **set_points, **options)
        names = [case._name(o["branches"], o["generators"]) for o in batch.outages]
        lost = [case._elements(o["branches"], o["generators"]) for o in batch.outages]
        known = np.where(np.isnan(batch.max_loading_percent), -np.inf, batch.max_loading_percent)
        worst = known.argmax(axis=1) if names else np.zeros(len(batch), dtype=int)
        rows = np.arange(len(batch))
        highest = known[rows, worst] if names else np.full(len(batch), -np.inf)
        found = np.isfinite(highest)
        per_branch = np.nan_to_num(batch.worst_loading_percent, nan=-np.inf)
        of = [np.array(ks)[per_branch[:, ks].argmax(axis=1)] for ks in groups.values()]
        chosen = (rows[:, None], np.array(of, dtype=int).reshape(len(groups), len(batch)).T)
        for name, values in (
            ("converged", batch.converged),
            ("base_max_loading_percent", batch.base_max_loading_percent),
            ("base_violations", batch.base_violations),
            ("not_secure", (~batch.secure).sum(axis=1)),
            ("with_violations", (batch.violations > 0).sum(axis=1)),
            ("max_loading_percent", np.where(found, highest, np.nan)),
            ("at", np.where(found, batch.max_loading_branch[rows, worst] if names else -1, -1)),
            ("outage", np.where(found, worst, -1)),
            ("secure", batch.secure),
            ("violations", batch.violations),
            ("loading", batch.max_loading_percent),
            ("loading_at", batch.max_loading_branch),
            ("worst_loading", batch.worst_loading_percent[chosen]),
            ("worst_outage", batch.worst_outage[chosen]),
        ):
            parts.setdefault(name, []).append(values)
    elements = [case._label(element) for element in groups]
    whole = {name: np.concatenate(pieces) for name, pieces in parts.items()}
    label = np.array([*branch, ""], dtype=object)
    cause = np.array([*names, ""], dtype=object)
    order = (
        "converged", "base_max_loading_percent", "base_violations", "not_secure", "with_violations",
        "max_loading_percent",
    )  # fmt: skip
    steps = pd.DataFrame({name: whole[name] for name in order}, index=index)
    steps["at"], steps["outage"] = label[whole["at"]], cause[whole["outage"]]
    if not steps.converged.all():
        count = int((~steps.converged).sum())
        warnings.warn(f"{count} of {len(steps)} time steps have no solution", stacklevel=2)
    return TimeseriesScreening(
        steps=steps,
        secure=pd.DataFrame(whole["secure"], index=index, columns=names),
        violations=pd.DataFrame(whole["violations"], index=index, columns=names),
        loading_percent=pd.DataFrame(whole["loading"], index=index, columns=names),
        worst_loading_percent=pd.DataFrame(whole["worst_loading"], index=index, columns=elements),
        worst_outage=pd.DataFrame(cause[whole["worst_outage"]], index=index, columns=elements),
        case=case,
        reproducibility=series.record("screen_timeseries", {"outages": names} | options),
        overload_percent=float(options.get("overload_percent", 100.0)),
        limit_percent=pd.Series(
            [case._document["branches"][ks[0]].get("max_loading_percent", 100.0) for ks in groups.values()],
            index=elements,
            dtype=float,
        ),
        loading_at=pd.DataFrame(label[whole["loading_at"]], index=index, columns=names),
        outages=lost,
        elements=list(groups),
    )


def _controlled(
    net: Any, replaced: bool, skip: bool, taps: list[Any]
) -> dict[tuple[str, str], pd.DataFrame]:
    """The profiles of the ``ConstControl`` controllers of a net.

    ``replaced`` says that there are other profiles, so that only the other controllers matter,
    and ``skip`` leaves out those that cannot be run. ``DiscreteTapControl`` controllers are added to
    ``taps``.
    """
    import pandas as pd
    from pandapower.control import ConstControl, DiscreteTapControl

    found: dict[tuple[str, str], pd.DataFrame] = {}

    def turn(row: Any) -> tuple[float, float]:
        return max(np.atleast_1d(row.level)), row.order

    active = [row for row in net.controller.itertuples() if row.in_service]
    for row in sorted(active, key=turn):
        control = row.object
        source = getattr(control, "data_source", None)
        table = getattr(source, "df", None)
        constant = type(control) is ConstControl
        if type(control) is DiscreteTapControl:
            taps.append(control)
            continue
        if not constant or not (replaced or isinstance(table, pd.DataFrame)):
            message = f"controller {row.Index} ({type(control).__name__}) cannot be run"
            if skip:
                warnings.warn(f"{message}; the net is used as it is", stacklevel=4)
                continue
            raise ValueError(
                f"{message}; only DiscreteTapControl, and ConstControl with a table (DFData), can. Take it out of service, or "
                "pass ignore_unsupported=True to go on with the present tap positions and set points"
            )
        if not isinstance(table, pd.DataFrame):
            continue
        elements = np.atleast_1d(control.element_index)
        columns = np.atleast_1d(control.profile_name)
        values = table[columns] * control.scale_factor
        if len(columns) == 1:  # one profile can be for many elements
            values = values.iloc[:, [0] * len(elements)]
        values = values.set_axis(elements, axis=1)
        key = (control.element, control.variable)
        if key in found:
            # As in pandapower, the later controller wins.
            values = pd.concat([found[key].drop(columns=elements, errors="ignore"), values], axis=1)
        found[key] = values
    return found


def from_pandapower(net: Any, *, ignore_unsupported: bool = False, **options: Any) -> PandapowerCase:
    """Convert a pandapower net.

    ``options`` are those of ``pandapower.runpp``; the documentation of this module says which change the
    network and which are ignored. Those that ``pandapower.set_user_pf_options`` has stored in the net are
    used as well, unless they are given here with another value.

    With ``ignore_unsupported=True``, elements that OpenFlux cannot represent are left out with a note
    instead of raising :class:`UnsupportedElementsError`.
    """
    _check_net(net)
    import pandas as pd
    from pandapower.auxiliary import _init_runpp_options
    from pandapower.pd2ppc import _pd2ppc

    net = _copied(net)
    model_options, solver, notes = _read_options(net, options)
    stored = (net.get("user_pf_options") or {}).get("distributed_slack", False)
    asked = options.get("distributed_slack")
    shared_slack = bool(stored if asked is None else asked)
    _check_buses(net)
    unsupported = {}
    for name in _UNSUPPORTED:
        table = net.get(name)
        if table is None or not len(table):
            continue
        active = int(table["in_service"].sum()) if "in_service" in table else len(table)
        if active:
            unsupported[name] = active
            if "in_service" in table:
                table["in_service"] = False
            else:
                net[name] = table.iloc[0:0]
    if len(net.impedance):
        z = net.impedance
        one_way = z.in_service & ((z.rft_pu != z.rtf_pu) | (z.xft_pu != z.xtf_pu))
        if one_way.any():
            unsupported["impedance (different in the two directions)"] = int(one_way.sum())
            z.loc[one_way, "in_service"] = False
    if unsupported:
        if not ignore_unsupported:
            raise UnsupportedElementsError(unsupported)
        notes += [f"left out: {count} {name}" for name, count in unsupported.items()]

    if model_options["enforce_p_lims"]:
        for element in ("gen", "sgen"):
            table = net[element]
            low, high = (table[c] if c in table else None for c in ("min_p_mw", "max_p_mw"))
            table["p_mw"] = table["p_mw"].clip(lower=low, upper=high)
    if len(net.gen):
        net.gen["min_q_mvar"], net.gen["max_q_mvar"] = _reactive_limits(net, "gen")
    # pandapower keeps static generators within their reactive limits only if it enforces them.
    beyond = 0
    if len(net.sgen):
        low, high = _reactive_limits(net, "sgen")
        within = net.sgen["q_mvar"].clip(lower=low, upper=high)
        beyond = int((net.sgen["in_service"].astype(bool) & (within != net.sgen["q_mvar"])).sum())
        if model_options["enforce_q_lims"]:
            net.sgen["q_mvar"] = within
            if beyond:
                notes.append(f"static generators held at a reactive limit: {beyond}")
    if len(net.controller) and net.controller.in_service.any():
        notes.append("controllers are not run; the present tap positions and set points are used")

    own_gens = net.gen.copy()
    if len(net.dcline):
        # Two generators each, as in runpp, added after those of the net.
        from pandapower.auxiliary import _add_auxiliary_elements

        _add_auxiliary_elements(net)
        notes.append(f"{len(net.dcline)} DC lines are two generators each")
    unequal = sum(len(net[e]) for e in ("asymmetric_load", "asymmetric_sgen") if e in net)
    if unequal:
        notes.append(f"asymmetric loads and generators count with the sum of their phases, as in runpp: {unequal}")

    _init_runpp_options(
        net,
        algorithm="nr",
        calculate_voltage_angles=model_options["calculate_voltage_angles"],
        init="flat",
        max_iteration="auto",
        tolerance_mva=1e-8,
        trafo_model=model_options["trafo_model"],
        trafo_loading="current",
        enforce_p_lims=False,
        enforce_q_lims=False,
        check_connectivity=True,
        voltage_depend_loads=False,
        numba=False,
        lightsim2grid=False,
        trafo3w_losses=model_options["trafo3w_losses"],
        consider_line_temperature=model_options["consider_line_temperature"],
        neglect_open_switch_branches=model_options["neglect_open_switch_branches"],
        switch_rx_ratio=model_options["switch_rx_ratio"],
    )
    ppc, _ = _pd2ppc(net)
    base = float(ppc["baseMVA"])
    bus, branch, gen = ppc["bus"].real, ppc["branch"].real, ppc["gen"].real
    lookup = net["_pd2ppc_lookups"]

    # Bus numbers: the lowest pandapower index at the bus; auxiliary buses follow.
    position = pd.Series(np.asarray(lookup["bus"])[net.bus.index.to_numpy()], index=net.bus.index)
    numbers: dict[int, int] = {}
    for index, pos in position.sort_index().items():
        numbers.setdefault(int(pos), int(index))
    free = max(numbers.values(), default=-1) + 1
    auxiliary = [i for i in range(len(bus)) if i not in numbers]
    for i in auxiliary:
        numbers[i] = free
        free += 1
    if auxiliary:
        notes.append(f"{len(auxiliary)} auxiliary buses (open switches, wards, star points)")
    names = net.bus["name"].to_dict() if "name" in net.bus else {}

    kinds = [_KINDS[int(k)] for k in bus[:, _BUS_TYPE]]
    # Start from the mean of the voltage set points, as runpp does by default.
    points = np.concatenate([net[e].vm_pu.to_numpy(float)[net[e].in_service.to_numpy(bool)] for e in ("ext_grid", "gen")])
    start = float(points.mean()) if len(points) else 1.0
    buses = []
    for i, row in enumerate(bus.tolist()):
        doc = {
            "id": numbers[i],
            "kind": kinds[i],
            "base_kv": row[_BASE_KV],
            "vm_pu": start if start > 0 else 1.0,
            "va_deg": row[_VA] if kinds[i] == "slack" else 0.0,
        }
        if isinstance(name := names.get(numbers[i]), str) and name:
            doc["name"] = name
        for key, col, absent in (("vm_min_pu", _VMIN, 0.0), ("vm_max_pu", _VMAX, 2.0)):
            if math.isfinite(row[col]) and row[col] != absent:
                doc[key] = row[col]
        buses.append(doc)
    if len(net.ext_grid) or len(net.gen):
        # The matrix has the set point of the slack as its limits; the table has the real ones.
        # Of buses that closed switches join, the tightest ones count.
        there = net.bus["in_service"].astype(bool) & (position >= 0)
        for key, column, tightest in (("vm_min_pu", "min_vm_pu", "max"), ("vm_max_pu", "max_vm_pu", "min")):
            values = net.bus[column].astype(float) if column in net.bus else pd.Series(np.nan, index=net.bus.index)
            values = values[there & np.isfinite(values)]
            limits = values.groupby(position[values.index]).agg(tightest)
            for doc in buses:
                doc.pop(key, None)
            for i, value in zip(limits.index.tolist(), limits.tolist(), strict=True):
                buses[i][key] = value
    free = sum(1 for doc in buses if doc["kind"] != "isolated" and not {"vm_min_pu", "vm_max_pu"} <= doc.keys())
    if free:
        notes.append(f"buses without a voltage limit, for which studies use 0.9 to 1.1 pu: {free}")

    f, t = branch[:, _F_BUS].astype(int), branch[:, _T_BUS].astype(int)
    tap = np.where(branch[:, _TAP] == 0, 1.0, branch[:, _TAP])
    # pandapower leaves the branches of an area without supply switched on.
    dead = bus[:, _BUS_TYPE] == 4
    on = (branch[:, _STATUS] != 0) & ~dead[f] & ~dead[t]
    # Iron losses and unequal charging have no place in the branch model of
    # OpenFlux; as shunts at the two buses they are exactly the same circuit.
    y_from = on * base * branch[:, _G] / 2 / tap**2 + 0j
    y_to = on * base * (branch[:, _G] + branch[:, _G_ASYM] + 1j * branch[:, _B_ASYM]) / 2
    # What a branch still draws if closed switches join its two ends is a shunt too: its
    # charging, and the current that a tap drives around.
    loop = on & (f == t)
    if loop.any():
        series, half = 1 / (branch[loop, _R] + 1j * branch[loop, _X]), 0.5j * branch[loop, _B]
        ratio = tap[loop] * np.exp(1j * np.radians(branch[loop, _SHIFT]))
        y_from[loop] += base * ((series + half) / tap[loop] ** 2 - series / np.conj(ratio))
        y_to[loop] += base * (series + half - series / ratio)
        on = on & ~loop
        notes.append(f"branches between two ends that closed switches join, which are shunts: {loop.sum()}")
    rating = _ratings(net, bus[:, _BASE_KV], f, lookup["branch"], len(branch))
    transformer = np.zeros(len(branch), dtype=bool)
    for element in ("trafo", "trafo3w"):
        if element in lookup["branch"]:
            transformer[slice(*lookup["branch"][element])] = True
    limit = _loading_limits(net, lookup["branch"], len(branch))
    if any("max_loading_percent_nminus1" in net[e] for e in ("line", "trafo", "trafo3w")):
        notes.append("max_loading_percent_nminus1 is used by run_contingency only")
    ids = np.array([numbers[i] for i in range(len(bus))], dtype=int)
    columns = {
        "from": ids[f],
        "to": ids[t],
        "kind": np.where(transformer, "transformer", "line"),
        "r_pu": branch[:, _R],
        "x_pu": branch[:, _X],
        "b_pu": branch[:, _B],
        "tap_ratio": tap,
        "phase_shift_deg": branch[:, _SHIFT],
        "max_loading_percent": np.asarray(limit, dtype=float),
        "in_service": on,
    }
    branches = [dict(zip(columns, row, strict=True)) for row in zip(*(c.tolist() for c in columns.values()), strict=True)]
    for doc, rated in zip(branches, rating, strict=True):
        if rated is not None:
            doc["rate_a_mva"] = rated

    y_bus = bus[:, _GS] + 1j * bus[:, _BS]
    np.add.at(y_bus, f, y_from)
    np.add.at(y_bus, t, y_to)
    shunts = [
        {"bus": numbers[i], "g_mw": y.real, "b_mvar": y.imag} for i, y in enumerate(y_bus) if y != 0
    ]
    if np.any(y_from[~loop]) or np.any(y_to[~loop]):
        notes.append("transformer iron losses are represented as bus shunts")

    generators = [
        {
            "bus": numbers[int(row[_GEN_BUS])],
            "p_mw": row[_PG],
            "q_mvar": 0.0,
            "vm_setpoint_pu": row[_VG],
            # pandapower never limits the reactive power of the reference; without
            # limits in the net its matrix has zeros here.
            "q_min_mvar": None if kinds[int(row[_GEN_BUS])] == "slack" else _limit(row[_QMIN]),
            "q_max_mvar": None if kinds[int(row[_GEN_BUS])] == "slack" else _limit(row[_QMAX]),
            "p_min_mw": _limit(row[_PMIN]),
            "p_max_mw": _limit(row[_PMAX]),
            "in_service": bool(row[_GEN_STATUS] > 0),
        }
        for row in gen
    ]
    units = [("generator", k) for k in range(len(gen))]
    order: dict[str, dict[int, int]] = {}
    dc_ends = {
        int(i): int(net.dcline.index[k // 2]) for k, i in enumerate(net.gen.index[len(own_gens) :])
    }
    for element in ("ext_grid", "gen", "xward"):  # an extended ward holds a voltage
        rows = lookup.get(element)
        if rows is None:
            continue
        at = {int(i): int(rows[i]) for i in net[element].index if i < len(rows) and rows[i] >= 0}
        order[element] = at
        for i, k in at.items():
            units[k] = (element, i)
            if element == "gen" and i in dc_ends:
                # What it transfers is a set point: it does not share the output of lost generators.
                units[k] = ("dcline", dc_ends[i])
                generators[k]["p_min_mw"] = generators[k]["p_max_mw"] = generators[k]["p_mw"]
    # Loads and static generators keep their rows; whatever else pandapower adds
    # at a bus (wards, motors, storage, ...) is one more load there.
    rest = bus[:, _PD] + 1j * bus[:, _QD]
    loads = []
    parts = [f"const_{kind}_{power}_percent" for kind in "zi" for power in "pq"]
    parts = [c for c in parts if c in net.load and model_options["voltage_depend_loads"]]
    where = dict(zip(position.index.tolist(), position.tolist(), strict=True))
    for row in net.load.itertuples():
        i = where[row.bus]
        s = complex(row.p_mw, row.q_mvar) * row.scaling
        load = {"bus": numbers[i], "p_mw": s.real, "q_mvar": s.imag, "in_service": bool(row.in_service)}
        loads.append(load | {c: float(v) for c in parts if (v := getattr(row, c))})
        if row.in_service and kinds[i] != "isolated":
            rest[i] -= s
    for row in net.sgen.itertuples():
        i = where[row.bus]
        if kinds[i] not in ("pq", "isolated"):
            continue  # a generator there would take part in voltage control
        s = complex(row.p_mw, row.q_mvar) * row.scaling
        units.append(("sgen", int(row.Index)))
        generators.append(
            {"bus": numbers[i], "p_mw": s.real, "q_mvar": s.imag, "in_service": bool(row.in_service)}
        )
        if row.in_service and kinds[i] != "isolated":
            rest[i] += s
    others = [i for i in np.flatnonzero(np.abs(rest) > 1e-9) if kinds[i] != "isolated"]
    loads += [{"bus": numbers[i], "p_mw": rest[i].real, "q_mvar": rest[i].imag} for i in others]
    if others:
        notes.append(f"other injections (wards, motors, storage, ...) are one load at {len(others)} buses")

    if mixed := _mixed_loads(net, where, loads, parts, rest):
        notes.append(
            f"buses with voltage-dependent loads next to other loads or generation: {mixed}. Each load follows its "
            "own voltage dependence, where pandapower applies the mean of the loads to the whole bus"
        )

    doc = {
        "format": "openflux.network",
        "version": 0,
        "name": net.get("name") or "",
        "base_mva": base,
        "buses": buses,
        "branches": branches,
        "generators": generators,
        "loads": loads,
        "shunts": shunts,
    }
    # Newton-Raphson starts from the DC angles, as in runpp: it does not
    # converge from a start that ignores phase shifts of up to 180 degrees.
    network = Network(Network.from_dict(doc)._native.with_dc_angles())
    model = {
        "at": position.to_numpy(int),
        "from": f,
        "to": t,
        "voltage_dependent": any(load.get(c) for load in loads for c in parts),
        "ppc": ppc,
        "gen": net["gen"],
        "y_from": y_from,
        "y_to": y_to,
        "kv": bus[:, _BASE_KV],
        "lookup": lookup["branch"],
        "generators": order,
        "references": _references(gen, units, net),
        "shared": _shared_buses(gen, bus, units, net),
        "options": model_options,
        "solver": solver,
        "beyond_q_limits": beyond,
        "distributed_slack": shared_slack,
    }
    net["gen"] = own_gens
    elements = [("branch", k) for k in range(len(branch))]
    for element, (start, stop) in lookup["branch"].items():
        index = net[element].index
        if element == "switch":  # those with an impedance
            index = index[np.asarray(net._impedance_bb_switches, dtype=bool)]
        # A three-winding transformer has three branches.
        if len(index) and (stop - start) % len(index) == 0:
            for k in range(start, stop):
                elements[k] = (element, int(index[(k - start) % len(index)]))
    return PandapowerCase(network, position.map(numbers), notes, elements, units, net, model)


def _coordinates(net: Any) -> dict[int, tuple[float, float]]:
    """The place of every bus that has one: GeoJSON in ``net.bus.geo``, or ``net.bus_geodata`` of older versions."""
    found = {}
    if "geo" in net.bus:
        for bus, text in net.bus.geo.items():
            if isinstance(text, str) and text:
                point = json.loads(text)
                if point.get("type") == "Point":
                    found[bus] = tuple(point["coordinates"][:2])
    table = net.get("bus_geodata")
    if not found and table is not None and len(table):
        found = {bus: (x, y) for bus, x, y in zip(table.index, table.x, table.y, strict=True)}
    return {bus: (float(x), float(y)) for bus, (x, y) in found.items() if np.isfinite([x, y]).all()}


def _copied(net: Any) -> Any:
    """The net with element tables of its own; old results are shared, which nothing here changes."""
    import pandas as pd

    out = copy.copy(net)
    for name, table in net.items():
        if isinstance(table, pd.DataFrame) and not name.startswith(("res_", "_empty_")):
            out[name] = table.copy()
    return out


def _mixed_loads(net: Any, where: dict[int, int], loads: list[dict[str, Any]], parts: list[str], rest: np.ndarray) -> int:
    """At how many buses pandapower gives loads or generators another voltage dependence than their own."""
    if not parts:
        return 0
    kinds: dict[int, set[tuple[float, ...]]] = {}
    for bus, load in zip(net.load["bus"], loads[: len(net.load)], strict=True):
        if load["in_service"] and (load["p_mw"] or load["q_mvar"]):
            kinds.setdefault(where[bus], set()).add(tuple(load.get(c, 0.0) for c in parts))
    others = {i for i in np.flatnonzero(np.abs(rest) > 1e-9).tolist()}
    others |= {where[bus] for bus, on in zip(net.sgen["bus"], net.sgen["in_service"], strict=True) if on}
    return sum(1 for i, own in kinds.items() if len(own) > 1 or (i in others and any(map(any, own))))


def _references(gen: np.ndarray, units: list[tuple[str, int]], net: Any) -> list[tuple[list[int], np.ndarray]]:
    """The external grids and slack generators that share a bus, with the part of each in the active
    power that they supply together."""
    references = _reference_units(units, net)
    at: dict[int, list[int]] = {}
    for k, (element, i) in enumerate(units[: len(gen)]):
        if (element, i) in references and gen[k, _GEN_STATUS] > 0:
            at.setdefault(int(gen[k, _GEN_BUS]), []).append(k)
    out = []
    for ks in at.values():
        if len(ks) > 1:
            tables = [net[units[k][0]] for k in ks]
            weight = np.array([t.get("slack_weight", {}).get(units[k][1], 0.0) for k, t in zip(ks, tables, strict=True)])
            weight = np.nan_to_num(weight.astype(float))
            out.append((ks, weight / weight.sum() if weight.sum() > 0 else np.full(len(ks), 1 / len(ks))))
    return out


def _shared_buses(
    gen: np.ndarray, bus: np.ndarray, units: list[tuple[str, int]], net: Any
) -> list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    """The generators that share a bus, with their reactive limits, and which of them enforcement holds."""
    references = _reference_units(units, net)
    on = np.flatnonzero(gen[:, _GEN_STATUS] > 0)
    at = gen[on, _GEN_BUS].astype(int)
    out = []
    for i, count in zip(*np.unique(at, return_counts=True), strict=True):
        if count > 1 and bus[i, _BUS_TYPE] != 4:
            k = on[at == i]
            held = np.array([bus[i, _BUS_TYPE] == 3 and units[n] not in references for n in k])
            out.append((k, gen[k, _QMIN], gen[k, _QMAX], held))
    return out


def _reference_units(units: list[tuple[str, int]], net: Any) -> set[tuple[str, int]]:
    """The external grids and slack generators among ``units``."""
    slack = net.gen["slack"].to_numpy(bool) if "slack" in net.gen else np.zeros(len(net.gen), dtype=bool)
    gens = {("gen", int(i)) for i in net.gen.index[slack]}
    return {unit for unit in units if unit[0] == "ext_grid" or unit in gens}


def _shared_q(total: np.ndarray, low: np.ndarray, high: np.ndarray, held: np.ndarray) -> np.ndarray:
    """What each generator at a bus supplies of ``total`` Mvar, as in pandapower: in proportion to the
    ranges of their limits, and equally if none has a range.

    External grids have no range. They take what is beyond the limits of the generators that are ``held``
    at theirs.
    """
    total = np.asarray(total)[..., None]
    free = np.ones((*total.shape[:-1], len(low)), dtype=bool)
    out = np.zeros(free.shape)
    while True:
        rest = total - np.where(free, 0.0, out).sum(axis=-1, keepdims=True)
        start, span = ((free * x).sum(axis=-1, keepdims=True) for x in (low, high - low))
        with np.errstate(invalid="ignore", divide="ignore"):
            part = np.where(span == 0, rest / free.sum(axis=-1, keepdims=True), low + (rest - start) / span * (high - low))
        out = np.where(free, part, out)
        beyond = free & held & ((out > high + 1e-6) | (out < low - 1e-6))
        if not beyond.any():
            return out
        out = np.where(beyond, np.clip(out, low, high), out)
        free &= ~beyond


def _limited(result: PowerFlowResult) -> bool:
    return bool(result.reproducibility["options"].get("enforce_q_limits", False))


def _check_net(net: Any) -> None:
    """Refuse what is not a pandapower net before something inside fails on it."""
    if isinstance(net, Mapping) and "bus" in net:
        return
    hint = ""
    if isinstance(net, (Network, PandapowerCase)):
        hint = "; openflux.solve(network) and case.solve() are for networks that are converted already"
    elif isinstance(net, str):
        hint = "; read a file with pandapower.from_json, or with openflux.load for a network of OpenFlux"
    raise TypeError(f"expected a pandapower net, got {type(net).__name__}{hint}")


def _check_buses(net: Any) -> None:
    """Name the element that refers to a missing bus; pandapower fails with an IndexError."""
    for element, columns in (
        ("line", ("from_bus", "to_bus")),
        ("trafo", ("hv_bus", "lv_bus")),
        ("trafo3w", ("hv_bus", "mv_bus", "lv_bus")),
        *((e, ("bus",)) for e in ("load", "sgen", "gen", "ext_grid", "shunt")),
    ):
        for column in columns:
            wrong = net[element][~net[element][column].isin(net.bus.index)]
            if len(wrong):
                index, bus = wrong.index[0], wrong[column].iloc[0]
                raise ValueError(f"{element} {index}: {column} is {bus}, which is not in net.bus")


def _limit(value: float) -> float | None:
    return float(value) if math.isfinite(value) and abs(value) < _UNLIMITED else None


def _ratings(net: Any, kv: np.ndarray, f: np.ndarray, lookup: dict, size: int) -> list[float | None]:
    """Ratings in MVA; ``None`` where pandapower has none."""
    rate = np.full(size, np.nan)
    if "line" in lookup:
        s = slice(*lookup["line"])
        current = net.line.max_i_ka.to_numpy(float) * net.line.df * net.line.parallel
        rate[s] = np.where(net.line.max_i_ka < _UNLIMITED_KA, math.sqrt(3) * kv[f[s]] * current, np.nan)
    if "trafo" in lookup:
        rate[slice(*lookup["trafo"])] = net.trafo.sn_mva * net.trafo.df * net.trafo.parallel
    if "trafo3w" in lookup:
        sides = [net.trafo3w[f"sn_{side}_mva"].to_numpy(float) for side in ("hv", "mv", "lv")]
        rate[slice(*lookup["trafo3w"])] = np.concatenate(sides)
    if "impedance" in lookup:
        rate[slice(*lookup["impedance"])] = net.impedance.sn_mva
    return [float(r) if 0 < r < _UNLIMITED else None for r in rate]


def _loading_limits(net: Any, lookup: dict, size: int) -> list[float]:
    """``max_loading_percent`` of every branch; 100 where the net has none."""
    limit = np.full(size, 100.0)
    for element in ("line", "trafo", "trafo3w"):
        if element in lookup and "max_loading_percent" in net[element]:
            own = net[element]["max_loading_percent"].to_numpy(float)
            start, stop = lookup[element]
            limit[start:stop] = np.tile(np.where(own > 0, own, 100.0), (stop - start) // max(len(own), 1))
    return limit.tolist()


def to_pandapower(network: Network, *, f_hz: float = 50.0) -> Any:
    """Convert a network to a pandapower net with the same power flow.

    Bus indices are the bus numbers. Branches become lines, or transformers
    where they have a tap, a phase shift or two voltage levels. Transformer
    charging becomes bus shunts. Solve the result with
    ``pandapower.runpp(net, calculate_voltage_angles=True)``.

    The identifiers of a PSS/E file are in the names: ``3-1`` is load or machine 1 at bus 3, and ``15-21-2``
    circuit 2 between buses 15 and 21. Its areas and zones are in the columns ``area`` and ``zone`` of ``net.bus``.
    """
    import pandapower as pp

    _native(network)  # says what is wrong if this is no network
    doc = network.to_dict()
    base = doc["base_mva"]
    net = pp.create_empty_network(name=doc["name"], f_hz=f_hz, sn_mva=base, add_stdtypes=False)
    kinds, setpoint = _effective_kinds(doc)
    # Without a base voltage any value gives the same per-unit network.
    kv = {b["id"]: b["base_kv"] or 1.0 for b in doc["buses"]}
    buses = _columns(doc["buses"])
    pp.create_buses(
        net,
        len(kv),
        vn_kv=list(kv.values()),
        index=list(kv),
        name=buses.get("name"),
        in_service=[kinds[i] != "isolated" for i in kv],
        min_vm_pu=buses["vm_min_pu"],
        max_vm_pu=buses["vm_max_pu"],
    )
    for column, kind in (("area", int), ("zone", str)):  # pandapower knows zones, as text
        if column in buses:
            net.bus[column] = [kind(b.get(column, 1)) for b in doc["buses"]]
    for b in doc["buses"]:
        if kinds[b["id"]] == "slack":
            pp.create_ext_grid(net, b["id"], vm_pu=setpoint[b["id"]], va_degree=b["va_deg"])

    if doc["loads"]:
        c = _columns(doc["loads"])
        pp.create_loads(net, c["bus"], c["p_mw"], c["q_mvar"], name=_identifiers(doc["loads"]), in_service=c["in_service"])
        shares = [f"const_{kind}_{power}_percent" for kind in "zi" for power in "pq"]
        if any(name in c for name in shares):
            for name in shares:
                net.load[name] = np.nan_to_num(c.get(name, 0.0))
            kinds_at = net.load[net.load.in_service].groupby("bus")[shares].nunique().max(axis=1)
            if len(several := kinds_at.index[kinds_at > 1]):
                warnings.warn(
                    f"bus {several[0]} has loads with a different voltage dependence; pandapower applies the mean "
                    "of them to the whole bus, so its results will differ",
                    stacklevel=2,
                )
    regulated, fixed = [], []
    for g in doc["generators"]:
        (regulated if kinds[g["bus"]] in ("pv", "slack") else fixed).append(g)
    for generators in (regulated, fixed):
        if not generators:
            continue
        c = _columns(generators)
        common = {
            "p_mw": c["p_mw"],
            "name": _identifiers(generators),
            "in_service": c["in_service"],
            "min_p_mw": c["p_min_mw"],
            "max_p_mw": c["p_max_mw"],
            "min_q_mvar": c["q_min_mvar"],
            "max_q_mvar": c["q_max_mvar"],
        }
        if generators is regulated:
            # An idle generator may be the only one at its bus without a set point.
            vm = [setpoint.get(g["bus"], g["vm_setpoint_pu"]) for g in generators]
            pp.create_gens(net, c["bus"], vm_pu=vm, **common)
        else:
            pp.create_sgens(net, c["bus"], q_mvar=c["q_mvar"], **common)

    lines, transformers = [], []
    limited = any("max_loading_percent" in br for br in doc["branches"])
    names = _identifiers(doc["branches"])
    charging: dict[int, complex] = {}
    for k, br in enumerate(doc["branches"]):
        name = {} if names is None else {"name": names[k]}
        a, z, on = br["from"], br["to"], br["in_service"]
        r, x, tap, shift = br["r_pu"], br["x_pu"], br["tap_ratio"], br["phase_shift_deg"]
        limit = {"max_loading_percent": br.get("max_loading_percent", 100.0)} if limited else {}
        rate = br["rate_a_mva"]
        if tap == 1 and shift == 0 and kv[a] == kv[z] and br["kind"] == "line":
            ohm = kv[a] ** 2 / base
            lines.append(
                {
                    "from_buses": a,
                    "to_buses": z,
                    "r_ohm_per_km": r * ohm,
                    "x_ohm_per_km": x * ohm,
                    "c_nf_per_km": br["b_pu"] / ohm / (2 * math.pi * f_hz) * 1e9,
                    "max_i_ka": 99999.0 if rate is None else rate / (math.sqrt(3) * kv[a]),
                    "in_service": on,
                    **limit,
                    **name,
                }
            )
            continue
        if on:
            charging[a] = charging.get(a, 0) + 1j * br["b_pu"] / 2 / tap**2
            charging[z] = charging.get(z, 0) + 1j * br["b_pu"] / 2
        if kv[a] < kv[z]:
            # pandapower has the tap on the high-voltage side: the same circuit
            # seen from the other end.
            a, z, r, x, tap, shift = z, a, r * tap**2, x * tap**2, 1 / tap, -shift
        sn = base if rate is None else rate
        percent = 100 * sn / base
        transformers.append(
            {
                "hv_buses": a,
                "lv_buses": z,
                "sn_mva": sn,
                "vn_hv_kv": kv[a] * tap,
                "vn_lv_kv": kv[z],
                "vk_percent": math.copysign(math.hypot(r, x), x) * percent,
                "vkr_percent": r * percent,
                "shift_degree": shift,
                "in_service": on,
                **limit,
                **name,
            }
        )
    if lines:
        pp.create_lines_from_parameters(net, length_km=1.0, **_columns(lines))
    if transformers:
        columns = _columns(transformers)
        pp.create_transformers_from_parameters(net, pfe_kw=0.0, i0_percent=0.0, **columns)

    # With the rated voltages, as by default pandapower takes those of other buses.
    if doc["shunts"]:
        c = _columns(doc["shunts"])
        on = c["in_service"]
        rated = [kv[bus] for bus in c["bus"]]
        pp.create_shunts(net, c["bus"], q_mvar=-c["b_mvar"], p_mw=c["g_mw"], vn_kv=rated, in_service=on)
    charging = {number: y for number, y in charging.items() if y}
    if charging:
        q = [-y.imag * base for y in charging.values()]
        rated = [kv[bus] for bus in charging]
        pp.create_shunts(net, list(charging), q_mvar=q, vn_kv=rated, name="transformer charging")
    return net


def _identifiers(elements: list[dict[str, Any]]) -> list[str] | None:
    """Names such as ``3-1`` or ``15-21-2`` from the buses and the ``id`` of elements, if they have any."""
    if not any(e.get("id") for e in elements):
        return None
    places = [f"{e['from']}-{e['to']}" if "from" in e else str(e["bus"]) for e in elements]
    return [f"{at}-{e['id']}" if e.get("id") else "" for at, e in zip(places, elements, strict=True)]


def _effective_kinds(doc: dict[str, Any]) -> tuple[dict[int, str], dict[int, float]]:
    """Bus kinds and set points that the solver uses (spec/power-flow.md, section 4)."""
    kinds = {b["id"]: b["kind"] for b in doc["buses"]}
    setpoint = {g["bus"]: g["vm_setpoint_pu"] for g in doc["generators"] if g["in_service"]}
    for number, kind in kinds.items():
        if kind in ("pv", "slack") and number not in setpoint:
            kinds[number] = "pq"
    island = {number: number for number, kind in kinds.items() if kind != "isolated"}

    def root(i: int) -> int:
        while island[i] != i:
            island[i] = i = island[island[i]]
        return i

    for br in doc["branches"]:
        if br["in_service"] and br["from"] in island and br["to"] in island:
            island[root(br["from"])] = root(br["to"])
    supplied = {root(i) for i in island if kinds[i] == "slack"}
    for number in island:
        if kinds[number] == "pv" and root(number) not in supplied:
            kinds[number] = "slack"
            supplied.add(root(number))
    return kinds, setpoint
