"""Exchange networks with pandapower (``pip install "openflux-engine[pandapower]"``).

>>> from openflux.pandapower import from_pandapower, runpp, to_pandapower
>>> result = runpp(net)              # solve a pandapower net with OpenFlux
>>> result.res_bus.vm_pu             # same index and column names as net.res_bus
>>> case = from_pandapower(net)      # or keep the converted network
>>> net2 = to_pandapower(openflux.load("case118.m"))

The import reads the bus and branch model that pandapower builds for its own
Newton-Raphson solver, so transformer models, three-winding transformers,
wards, open line switches and fused buses mean exactly what they mean in
``pandapower.runpp``. What OpenFlux cannot represent raises
:class:`UnsupportedElementsError`; what it represents differently is listed in
``PandapowerCase.notes``. The pandapower net is never modified.
"""

from __future__ import annotations

import copy
import math
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

import numpy as np

from . import Network, NotConvergedError, PowerFlowResult, _columns, screen, solve

if TYPE_CHECKING:
    import pandas as pd

__all__ = [
    "PandapowerCase",
    "PandapowerResult",
    "UnsupportedElementsError",
    "from_pandapower",
    "runpp",
    "to_pandapower",
]

# Columns of pandapower's internal matrices (pandapower/pypower/idx_*.py).
_BUS_TYPE, _PD, _QD, _GS, _BS, _VM, _VA, _BASE_KV, _VMAX, _VMIN = 1, 2, 3, 4, 5, 7, 8, 9, 11, 12
_F_BUS, _T_BUS, _R, _X, _B, _TAP, _SHIFT, _STATUS = 0, 1, 2, 3, 4, 8, 9, 10
_R_ASYM, _X_ASYM, _G, _G_ASYM, _B_ASYM = 21, 22, 23, 24, 25
_GEN_BUS, _PG, _QG, _QMAX, _QMIN, _VG, _GEN_STATUS, _PMAX, _PMIN = 0, 1, 2, 3, 4, 5, 7, 8, 9
_KINDS = {1: "pq", 2: "pv", 3: "slack", 4: "isolated"}

# Elements that take part in runpp but have no counterpart in OpenFlux.
_UNSUPPORTED = (
    "svc", "tcsc", "ssc", "vsc", "vsc_stacked", "vsc_bipolar", "line_dc", "source_dc", "load_dc",
)  # fmt: skip
# Options of runpp that change its result and that this module does not know.
_CHANGES_THE_MODEL = {
    "consider_line_temperature", "distributed_slack", "neglect_open_switch_branches",
    "switch_rx_ratio", "tdpf",
}  # fmt: skip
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
    order. ``buses`` gives the OpenFlux bus number of every pandapower bus:
    buses joined by a closed bus-bus switch share one. ``branches`` and
    ``generators`` say which element each branch and generator of ``network`` is, as
    ``("line", 7)``: the table of the net and the index in it.
    """

    network: Network
    buses: pd.Series
    notes: list[str]
    branches: list[tuple[str, int]] = field(repr=False)
    generators: list[tuple[str, int]] = field(repr=False)
    _net: Any = field(repr=False)
    _model: dict[str, Any] = field(repr=False)

    def solve(self, **options: Any) -> PandapowerResult:
        """AC power flow; ``options`` as for :func:`openflux.solve`."""
        return self.results(solve(self.network, "ac", **options))

    def screen(self, outages: Any = "branches", **options: Any) -> pd.DataFrame:
        """N-1 screening as a table that names the elements of the net.

        ``outages`` and ``options`` as for :func:`openflux.screen`; an entry of a list
        can also be an element, as in ``[("line", 7), ("trafo", 0)]``, or a list of
        elements that fail together: ``[[("line", 7), ("gen", 1)]]``. One row per
        outage, in their order. ``overloads`` lists the elements with a new or worse
        overload, highest loading first, and buses have their index in ``net.bus``.
        ``attrs["result"]`` has the :class:`openflux.ScreeningResult`.
        """
        import pandas as pd

        if not isinstance(outages, str):
            outages = [self._positions(entry) for entry in outages]
        result = screen(self.network, outages, **options)
        t = result.outages
        branch = [self._label(e) for e in self.branches]
        generator = [self._label(e) for e in self.generators]
        bus = {number: index for index, number in reversed(list(self.buses.items()))}
        out = zip(t["branches"], t["generators"], strict=True)
        worst = t["max_loading_branch"]
        columns = {
            "outage": [" + ".join([branch[k] for k in b] + [generator[k] for k in g]) for b, g in out],
            "status": t["status"],
            "secure": t["secure"],
            "max_loading_percent": t["max_loading_percent"],
            "max_loading_at": [branch[k] if k >= 0 else "" for k in worst],
            "new_overloads": t["new_overloads"],
            "worse_overloads": t["worse_overloads"],
            "overloads": [", ".join(branch[k] for k in ks) for ks in t["affected_branches"]],
            "vm_min_pu": t["vm_min_pu"],
            "vm_min_bus": pd.array([bus.get(i, pd.NA) for i in t["vm_min_bus"]], dtype="Int64"),
            "new_voltage_violations": t["new_voltage_violations"],
            "lost_load_mw": t["lost_load_mw"],
            "missing_generation_mw": t["missing_generation_mw"],
        }
        frame = pd.DataFrame(columns)
        frame.attrs["result"] = result
        return frame

    def _label(self, element: tuple[str, int]) -> str:
        """Like ``line 7 (North)``."""
        table, index = element
        names = self._net[table].get("name") if table in self._net else None
        name = None if names is None else names.get(index)
        return f"{table} {index} ({name})" if isinstance(name, str) and name else f"{table} {index}"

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
            raise NotConvergedError(result.status, result.document["error"]["message"])
        ids = result.buses["id"]
        row = {int(b): i for i, b in enumerate(ids)}
        energized = result.buses["kind"] != "isolated"
        vm = np.where(energized, result.buses["vm_pu"], np.nan)
        va = np.where(energized, result.buses["va_deg"], np.nan)
        va = (va + 180.0) % 360.0 - 180.0
        at = self.buses.map(row).to_numpy()
        res_bus = pd.DataFrame({"vm_pu": vm[at], "va_degree": va[at]}, index=self.buses.index)

        # Flows including the part of the branch model that was moved to bus shunts.
        m, b = self._model, result.branches
        f = np.array([row[int(i)] for i in b["from"]], dtype=int)
        t = np.array([row[int(i)] for i in b["to"]], dtype=int)
        v2f, v2t = np.nan_to_num(vm[f]) ** 2, np.nan_to_num(vm[t]) ** 2
        s_f = b["p_from_mw"] + 1j * b["q_from_mvar"] + v2f * np.conj(m["y_from"])
        s_t = b["p_to_mw"] + 1j * b["q_to_mvar"] + v2t * np.conj(m["y_to"])
        with np.errstate(invalid="ignore", divide="ignore"):
            i_f = np.abs(s_f) / (math.sqrt(3) * vm[f] * m["kv"][f])
            i_t = np.abs(s_t) / (math.sqrt(3) * vm[t] * m["kv"][t])

        def table(element: str, a: str, z: str) -> tuple[pd.DataFrame, np.ndarray, np.ndarray]:
            start, stop = m["lookup"].get(element, (0, 0))
            s = slice(start, stop)
            frame = pd.DataFrame(
                {
                    f"p_{a}_mw": s_f[s].real,
                    f"q_{a}_mvar": s_f[s].imag,
                    f"p_{z}_mw": s_t[s].real,
                    f"q_{z}_mvar": s_t[s].imag,
                    "pl_mw": (s_f + s_t)[s].real,
                    "ql_mvar": (s_f + s_t)[s].imag,
                    f"i_{a}_ka": i_f[s],
                    f"i_{z}_ka": i_t[s],
                },
                index=self._net[element].index,
            )
            return frame, i_f[s], i_t[s]

        line, trafo = self._net.line, self._net.trafo
        res_line, i_from, i_to = table("line", "from", "to")
        res_line["i_ka"] = np.fmax(i_from, i_to)
        limit = (line.max_i_ka * line.df * line.parallel).to_numpy(float)
        res_line["loading_percent"] = 100 * res_line["i_ka"] / limit
        res_trafo, i_hv, i_lv = table("trafo", "hv", "lv")
        limit = (trafo.sn_mva * trafo.df * trafo.parallel).to_numpy(float) / math.sqrt(3)
        worst = np.fmax(i_hv * trafo.vn_hv_kv.to_numpy(), i_lv * trafo.vn_lv_kv.to_numpy())
        res_trafo["loading_percent"] = 100 * worst / limit

        res_trafo3w = pd.DataFrame(index=self._net.trafo3w.index)
        if "trafo3w" in m["lookup"]:
            # Three branches each, all from hv to star point, then to mv, then to lv.
            start, stop = m["lookup"]["trafo3w"]
            hv, mv, lv = np.split(np.arange(start, stop), 3)
            sides = {"hv": (s_f[hv], i_f[hv]), "mv": (s_t[mv], i_t[mv]), "lv": (s_t[lv], i_t[lv])}
            for side, (power, _) in sides.items():
                res_trafo3w[f"p_{side}_mw"], res_trafo3w[f"q_{side}_mvar"] = power.real, power.imag
            total = sum(power for power, _ in sides.values())
            res_trafo3w["pl_mw"], res_trafo3w["ql_mvar"] = total.real, total.imag
            loading = []
            for side, (_, current) in sides.items():
                res_trafo3w[f"i_{side}_ka"] = current
                kv = self._net.trafo3w[f"vn_{side}_kv"].to_numpy(float)
                mva = self._net.trafo3w[f"sn_{side}_mva"].to_numpy(float)
                loading.append(100 * current * kv * math.sqrt(3) / mva)
            res_trafo3w["loading_percent"] = np.max(loading, axis=0)

        def units(element: str) -> pd.DataFrame:
            index = self._net[element].index
            rows = m["generators"].get(element, {})
            at = np.array([rows.get(i, -1) for i in index], dtype=int)
            frame = {
                column: np.where(at >= 0, result.generators[column][at], np.nan)
                for column in ("p_mw", "q_mvar")
            }
            return pd.DataFrame(frame, index=index)

        return PandapowerResult(
            res_bus, res_line, res_trafo, res_trafo3w, units("ext_grid"), units("gen"), result, self
        )


@dataclass(frozen=True)
class PandapowerResult:
    """A solution in pandapower's terms: tables indexed like the net's own.

    Columns have pandapower's names; ``res_bus`` has the voltages only. Units that
    share a bus may divide its reactive power differently than in pandapower.
    """

    res_bus: pd.DataFrame
    res_line: pd.DataFrame
    res_trafo: pd.DataFrame
    res_trafo3w: pd.DataFrame
    res_ext_grid: pd.DataFrame
    res_gen: pd.DataFrame
    result: PowerFlowResult
    case: PandapowerCase


def runpp(net: Any, *, ignore_unsupported: bool = False, **options: Any) -> PandapowerResult:
    """Solve a pandapower net with OpenFlux; the net itself is not modified.

    ``trafo_model``, ``calculate_voltage_angles`` and ``enforce_q_lims`` mean what they
    mean in ``pandapower.runpp``, and so do the ones stored with
    ``pandapower.set_user_pf_options``; other options are those of :func:`openflux.solve`.
    """
    stored = net.get("user_pf_options") or {}
    if "enforce_q_lims" in options:
        options["enforce_q_limits"] = options.pop("enforce_q_lims")
    options["enforce_q_limits"] = bool(
        options.get("enforce_q_limits", stored.get("enforce_q_lims", False))
    )
    model = {k: options.pop(k) for k in ("trafo_model", "calculate_voltage_angles") if k in options}
    return from_pandapower(net, ignore_unsupported=ignore_unsupported, **model).solve(**options)


def from_pandapower(
    net: Any,
    *,
    trafo_model: str | None = None,
    calculate_voltage_angles: bool | str | None = None,
    ignore_unsupported: bool = False,
) -> PandapowerCase:
    """Convert a pandapower net. See the module documentation.

    ``trafo_model`` and ``calculate_voltage_angles`` default to what the net has stored
    with ``pandapower.set_user_pf_options``, else to ``"t"`` and ``True``.
    """
    import pandas as pd
    from pandapower.auxiliary import _init_runpp_options
    from pandapower.pd2ppc import _pd2ppc

    net = copy.deepcopy(net)
    notes: list[str] = []
    stored = net.get("user_pf_options") or {}
    if trafo_model is None:
        trafo_model = stored.get("trafo_model", "t")
    if calculate_voltage_angles is None:
        calculate_voltage_angles = stored.get("calculate_voltage_angles", True)
    ignored = sorted(k for k in stored if k in _CHANGES_THE_MODEL)
    if ignored:
        notes.append(f"options stored in the net that are not used: {', '.join(ignored)}")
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

    voltage_dependent = [c for c in net.load.columns if c.startswith(("const_z", "const_i"))]
    count = int((net.load.in_service & (net.load[voltage_dependent] != 0).any(axis=1)).sum())
    if count:
        notes.append(f"{count} voltage-dependent loads are treated as constant power")
    if len(net.controller) and net.controller.in_service.any():
        notes.append("controllers are not run; the present tap positions and set points are used")

    _init_runpp_options(
        net,
        algorithm="nr",
        calculate_voltage_angles=calculate_voltage_angles,
        init="flat",
        max_iteration="auto",
        tolerance_mva=1e-8,
        trafo_model=trafo_model,
        trafo_loading="current",
        enforce_p_lims=False,
        enforce_q_lims=False,
        check_connectivity=True,
        voltage_depend_loads=False,
        numba=False,
        lightsim2grid=False,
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
    buses = []
    for i, row in enumerate(bus):
        doc = {
            "id": numbers[i],
            "kind": kinds[i],
            "base_kv": row[_BASE_KV],
            "vm_pu": 1.0,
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
        for key, column in (("vm_min_pu", "min_vm_pu"), ("vm_max_pu", "max_vm_pu")):
            values = net.bus[column] if column in net.bus else pd.Series(np.nan, index=net.bus.index)
            for doc in buses:
                value = values.get(doc["id"], np.nan)
                doc.pop(key, None)
                if np.isfinite(value):
                    doc[key] = float(value)

    f, t = branch[:, _F_BUS].astype(int), branch[:, _T_BUS].astype(int)
    tap = np.where(branch[:, _TAP] == 0, 1.0, branch[:, _TAP])
    # pandapower leaves the branches of an area without supply switched on.
    dead = bus[:, _BUS_TYPE] == 4
    on = (branch[:, _STATUS] != 0) & ~dead[f] & ~dead[t]
    # Iron losses and unequal charging have no place in the branch model of
    # OpenFlux; as shunts at the two buses they are exactly the same circuit.
    y_from = on * base * branch[:, _G] / 2 / tap**2 + 0j
    y_to = on * base * (branch[:, _G] + branch[:, _G_ASYM] + 1j * branch[:, _B_ASYM]) / 2
    rating = _ratings(net, bus[:, _BASE_KV], f, lookup["branch"], len(branch))
    transformer = np.zeros(len(branch), dtype=bool)
    for element in ("trafo", "trafo3w"):
        if element in lookup["branch"]:
            transformer[slice(*lookup["branch"][element])] = True
    branches = [
        {
            "from": numbers[f[k]],
            "to": numbers[t[k]],
            "kind": "transformer" if transformer[k] else "line",
            "r_pu": row[_R],
            "x_pu": row[_X],
            "b_pu": row[_B],
            "tap_ratio": tap[k],
            "phase_shift_deg": row[_SHIFT],
            "rate_a_mva": rating[k],
            "in_service": bool(on[k]),
        }
        for k, row in enumerate(branch)
    ]

    y_bus = bus[:, _GS] + 1j * bus[:, _BS]
    np.add.at(y_bus, f, y_from)
    np.add.at(y_bus, t, y_to)
    shunts = [
        {"bus": numbers[i], "g_mw": y.real, "b_mvar": y.imag} for i, y in enumerate(y_bus) if y != 0
    ]
    if np.any(y_from) or np.any(y_to):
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
    for element in ("ext_grid", "gen", "xward"):  # an extended ward holds a voltage
        rows = lookup.get(element)
        if rows is None:
            continue
        at = {int(i): int(rows[i]) for i in net[element].index if i < len(rows) and rows[i] >= 0}
        order[element] = at
        for i, k in at.items():
            units[k] = (element, i)
    # Loads and static generators keep their rows; whatever else pandapower adds
    # at a bus (wards, motors, storage, ...) is one more load there.
    rest = bus[:, _PD] + 1j * bus[:, _QD]
    loads = []
    for row in net.load.itertuples():
        i = position.at[row.bus]
        s = complex(row.p_mw, row.q_mvar) * row.scaling
        loads.append(
            {"bus": numbers[i], "p_mw": s.real, "q_mvar": s.imag, "in_service": bool(row.in_service)}
        )
        if row.in_service and kinds[i] != "isolated":
            rest[i] -= s
    for row in net.sgen.itertuples():
        i = position.at[row.bus]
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
    network = Network.from_dict(doc)
    # Newton-Raphson starts from the DC angles, as in runpp: it does not
    # converge from a start that ignores phase shifts of up to 180 degrees.
    start = solve(network, "dc")
    if start.converged:
        for b, angle in zip(buses, start.buses["va_deg"], strict=True):
            b["va_deg"] = float(angle)
        network = Network.from_dict(doc)
    model = {
        "y_from": y_from,
        "y_to": y_to,
        "kv": bus[:, _BASE_KV],
        "lookup": lookup["branch"],
        "generators": order,
    }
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


def to_pandapower(network: Network, *, f_hz: float = 50.0) -> Any:
    """Convert a network to a pandapower net with the same power flow.

    Bus indices are the bus numbers. Branches become lines, or transformers
    where they have a tap, a phase shift or two voltage levels. Transformer
    charging becomes bus shunts. Solve the result with
    ``pandapower.runpp(net, calculate_voltage_angles=True)``.
    """
    import pandapower as pp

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
    for b in doc["buses"]:
        if kinds[b["id"]] == "slack":
            pp.create_ext_grid(net, b["id"], vm_pu=setpoint[b["id"]], va_degree=b["va_deg"])

    if doc["loads"]:
        c = _columns(doc["loads"])
        pp.create_loads(net, c["bus"], c["p_mw"], c["q_mvar"], in_service=c["in_service"])
    regulated, fixed = [], []
    for g in doc["generators"]:
        (regulated if kinds[g["bus"]] in ("pv", "slack") else fixed).append(g)
    for generators in (regulated, fixed):
        if not generators:
            continue
        c = _columns(generators)
        common = {
            "p_mw": c["p_mw"],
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
    charging: dict[int, complex] = {}
    for br in doc["branches"]:
        a, z, on = br["from"], br["to"], br["in_service"]
        r, x, tap, shift = br["r_pu"], br["x_pu"], br["tap_ratio"], br["phase_shift_deg"]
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
            }
        )
    if lines:
        pp.create_lines_from_parameters(net, length_km=1.0, **_columns(lines))
    if transformers:
        columns = _columns(transformers)
        pp.create_transformers_from_parameters(net, pfe_kw=0.0, i0_percent=0.0, **columns)

    if doc["shunts"]:
        c = _columns(doc["shunts"])
        on = c["in_service"]
        pp.create_shunts(net, c["bus"], q_mvar=-c["b_mvar"], p_mw=c["g_mw"], in_service=on)
    charging = {number: y for number, y in charging.items() if y}
    if charging:
        q = [-y.imag * base for y in charging.values()]
        pp.create_shunts(net, list(charging), q_mvar=q, name="transformer charging")
    return net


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
