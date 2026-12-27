"""OpenFlux power-flow engine.

>>> import openflux
>>> net = openflux.load("case14.m")          # MATPOWER case or openflux.network JSON
>>> result = openflux.solve(net)              # AC power flow
>>> result.buses["vm_pu"]                     # NumPy arrays, in network order
>>> result.buses.to_pandas()                  # or a DataFrame, with the bus numbers as index
>>> openflux.maximum_loading(net).lambda_max  # continuation power flow

Every result keeps the JSON document the engine produced in ``document``; its
fields and units are specified in ``spec/formats.md`` of the repository. A
result that did not converge has no values: reading them raises
:class:`NotConvergedError`.
"""

from __future__ import annotations

import base64
import binascii
import csv
import difflib
import io
import json
import math
import os
import re
import sys
import warnings
import zlib
from collections.abc import Collection, Iterable, Mapping, Sequence
from typing import TYPE_CHECKING, Any

import numpy as np

from . import _drawing
from ._openflux import NativeNetwork, __version__

if TYPE_CHECKING:
    import pandas as pd

__all__ = [
    "BatchResult",
    "CapacityResult",
    "ContinuationResult",
    "Drawing",
    "Network",
    "NotConvergedError",
    "PowerFlowResult",
    "ProfileResult",
    "ScenarioCapacity",
    "ScenarioScreening",
    "ScreeningResult",
    "Table",
    "__version__",
    "balance",
    "capacity_scenarios",
    "check",
    "connection_capacity",
    "convert",
    "diagnose",
    "load",
    "matrices",
    "maximum_loading",
    "network_at",
    "screen",
    "screen_scenarios",
    "solve",
    "solve_outages",
    "solve_profile",
    "solve_scenarios",
]


#: Names of the column with the labels of a profile.
_TIME = ("time", "timestamp", "date", "datetime")


#: How the part of a link starts that holds a network, and the longest text the website unpacks.
_LINK = "#network="
_LINK_LIMIT = 1_000_000


class NotConvergedError(RuntimeError):
    """Values were read from a result that has none. ``status`` says why."""

    def __init__(self, status: str, message: str) -> None:
        super().__init__(f"{status}: {message}")
        self.status = status


class Table(dict[str, np.ndarray]):
    """A table of a network or a result: a dictionary of NumPy arrays by column name.

    ``table["vm_pu"]`` is a column and :meth:`to_pandas` a ``DataFrame``. ``print(table)`` and a notebook
    show the rows if pandas is installed.
    """

    __slots__ = ()

    def __missing__(self, name: str) -> np.ndarray:
        text = str(name)
        near = [c for c in self if text and c.startswith(text)] or difflib.get_close_matches(text, self, 1)
        raise KeyError(f"no column {name!r}{f' (did you mean {near[0]!r}?)' if near else ''}; the columns are {', '.join(self)}")

    def to_pandas(self) -> pd.DataFrame:
        """The table as a pandas ``DataFrame``.

        The rows of a table of buses have the number of the bus as index, so ``df.loc[38]`` is bus 38. Those of
        all other tables count from 0.
        """
        try:
            import pandas as pd
        except ModuleNotFoundError as e:
            raise ModuleNotFoundError("to_pandas() needs pandas, which is not installed: pip install pandas", name=e.name) from None

        # "bus" says where a generator or load is, but in a CapacityResult it is the bus of the row.
        first = next(iter(self), "")
        frame = pd.DataFrame(dict(self))
        return frame.set_index(first) if first == "id" or (first == "bus" and "max_mw" in self) else frame

    def __repr__(self) -> str:
        rows = len(next(iter(self.values()), ()))
        return f"<openflux.Table: {rows} rows; {', '.join(self)}>"

    def __str__(self) -> str:
        try:
            return str(self.to_pandas())
        except ImportError:
            return repr(self)

    def _repr_html_(self) -> str | None:
        try:
            return self.to_pandas()._repr_html_()
        except ImportError:
            return None


class Drawing:
    """A picture of a network, made by ``Network.draw``. A notebook shows it by itself."""

    __slots__ = ("positions", "svg")

    def __init__(self, svg: str, positions: dict[int, tuple[float, float]]) -> None:
        #: The picture as SVG text.
        self.svg = svg
        #: Where each bus is: ``{bus: (x, y)}``, with y upwards, as Matplotlib and NetworkX want it.
        self.positions = positions

    def save(self, path: str | os.PathLike[str]) -> None:
        """Write the picture to an ``.svg`` file, which browsers, Word, Inkscape and LaTeX (as PDF) take."""
        if os.path.splitext(os.fspath(path))[1].lower() != ".svg":
            raise ValueError(f"cannot write {os.fspath(path)!r}: expected .svg")
        with open(path, "w", encoding="utf-8") as f:
            f.write(self.svg)

    def _repr_svg_(self) -> str:
        return self.svg

    def __repr__(self) -> str:
        return f"<openflux.Drawing of {len(self.positions)} buses; save('name.svg') writes it>"


#: What people look for who know another package, and what it is called here.
_OTHER_NAMES = {
    **dict.fromkeys(("bus", "nodes"), "buses"),
    **dict.fromkeys(("line", "lines", "trafo", "transformers", "branch", "edges"), "branches"),
    **dict.fromkeys(("gen", "gens", "generator", "sgen"), "generators"),
    "load": "loads",
    "shunt": "shunts",
    **dict.fromkeys(("runpp", "runpf", "run", "pf"), "solve()"),
    **dict.fromkeys(("rundcpp", "rundcpf", "lpf"), 'solve(method="dc")'),
    "plot": "draw()",
}
#: The same for the totals of a power flow.
_SUMMARY = {
    **dict.fromkeys(("losses", "losses_mw", "loss_mw", "branch_losses_mw"), 'summary["branch_losses_mw"]'),
    **{name: f'summary["{name}"]' for name in ("load_mw", "generation_mw", "vm_min_pu", "vm_max_pu", "overloaded_branches")},
    **dict.fromkeys(("bus", "res_bus"), "buses"),
    **dict.fromkeys(("line", "lines", "res_line", "res_trafo"), "branches"),
}


def _no_attribute(thing: object, name: str, instead: str | None) -> AttributeError:
    hint = f"; use .{instead}" if instead else ""
    return AttributeError(f"{type(thing).__name__!r} object has no attribute {name!r}{hint}", name=name, obj=thing)


class Network:
    """An immutable network. To change one, edit ``to_dict()`` and use ``from_dict``.

    >>> doc = net.to_dict()
    >>> doc["branches"].append({"from": 4, "to": 9, "r_pu": 0.02, "x_pu": 0.1, "rate_a_mva": 200})
    >>> doc["loads"][0]["p_mw"] = 80
    >>> changed = openflux.Network.from_dict(doc)

    ``buses``, ``branches``, ``generators``, ``loads`` and ``shunts`` are the same data as tables, to look things up.
    The columns of the scenario functions have the order of these tables. Changing a table does not change the network.
    """

    __slots__ = ("_native",)

    def __init__(self, native: NativeNetwork) -> None:
        self._native = native

    if not TYPE_CHECKING:  # a type checker would take every name for one that exists

        def __getattr__(self, name: str) -> Any:
            raise _no_attribute(self, name, _OTHER_NAMES.get(name))

    @classmethod
    def from_file(cls, path: str | os.PathLike[str]) -> Network:
        """Read a ``.m`` (MATPOWER), ``.raw`` (PSS/E) or ``.json`` (openflux.network or pandapower) file,
        or one in the IEEE Common Data Format.

        ``"example:ieee14"``, ``"example:epri39"`` and ``"example:ieee118"`` are networks of
        PGLib-OPF that are part of the package.

        Warns if the file holds something the network cannot represent; see ``notes``.
        """
        return cls(NativeNetwork.from_file(os.fspath(path)))._with_warnings()

    @classmethod
    def from_json(cls, text: str) -> Network:
        """Parse the text of an openflux.network document."""
        return cls(NativeNetwork.from_json(text))

    @classmethod
    def from_dict(cls, document: Mapping[str, Any]) -> Network:
        """Build a network from an openflux.network document, such as a changed ``to_dict()``.

        ``name``, ``base_mva`` and lists of elements, with powers in MW and Mvar and buses given by their number.
        These fields are required, and what is left out has a default:

        * ``buses``: ``id``, ``kind`` (``"slack"``, ``"pv"``, ``"pq"`` or ``"isolated"``) and ``base_kv``
        * ``branches``: ``from``, ``to``, ``r_pu`` and ``x_pu``; often also ``b_pu``, ``rate_a_mva`` and ``tap_ratio``
        * ``generators``: ``bus`` and ``p_mw``; often also ``vm_setpoint_pu``, ``p_min_mw`` and ``p_max_mw``
        * ``loads``: ``bus`` and ``p_mw``; often also ``q_mvar``
        * ``shunts``: ``bus``, ``g_mw`` and ``b_mvar``

        Impedances are per unit: ohms times ``base_mva`` divided by the square of the voltage in kV.
        All fields are in ``spec/formats.md`` of the repository. An unknown field is an error.
        """
        try:
            text = json.dumps(document, allow_nan=False, default=_number)
        except ValueError:
            where = _not_finite(document)
            if where is None:
                raise
            raise ValueError(f"{where}, not a finite number") from None
        return cls.from_json(text)

    @classmethod
    def from_matpower(cls, text: str, name: str = "") -> Network:
        """Parse the text of a MATPOWER case; ``name`` is used if it has none."""
        return cls(NativeNetwork.from_matpower(text, name))

    @classmethod
    def from_psse(cls, text: str, name: str = "") -> Network:
        """Parse the text of a PSS/E RAW file (versions 29 to 35). Warns like ``from_file``."""
        return cls(NativeNetwork.from_psse(text, name))._with_warnings()

    @classmethod
    def from_link(cls, link: str) -> Network:
        """Read the network in a link of ``link()``, or of "Copy link" on openflux.eu.

        The network is in the link itself: nothing is downloaded.
        """
        _, found, packed = link.partition(_LINK)
        if not found:
            raise ValueError(
                "there is no network in this link; one with a network has '#network=' in it. "
                "Export a network of the library on the website as a file"
            )
        packed = packed.partition("&")[0]
        try:
            data = base64.b64decode(packed + "=" * (-len(packed) % 4), altchars=b"-_", validate=True)
            unpack = zlib.decompressobj(-zlib.MAX_WBITS)
            text = unpack.decompress(data, _LINK_LIMIT + 1)
            if len(text) > _LINK_LIMIT:
                raise ValueError("the network in this link is too large")
            if not unpack.eof:
                raise ValueError("the network in this link is not complete; part of it may be cut off")
            return cls.from_json(text.decode())
        except (binascii.Error, zlib.error, UnicodeDecodeError):
            raise ValueError("the network in this link cannot be read; part of it may be cut off") from None

    def link(self) -> str:
        """A link that opens this network in the Grid workbench of openflux.eu.

        The network is in the part of the link after "#", which browsers do not send to
        the website. Whoever has the link can read it. Nothing is uploaded here either.
        Raises ``ValueError`` for a network of more than about 1 MB as JSON.

        The link has about 500 characters for a network of 3 buses and 7000 for one of 118.
        Mail and chat programs may cut off links of more than about 4000.
        """
        text = self.to_json().encode()
        if len(text) > _LINK_LIMIT:
            raise ValueError("the network is too large for a link; use save() and Import on the website")
        pack = zlib.compressobj(9, zlib.DEFLATED, -zlib.MAX_WBITS)
        packed = base64.urlsafe_b64encode(pack.compress(text) + pack.flush()).decode().rstrip("=")
        return f"https://openflux.eu/engineer/grid{_LINK}{packed}"

    def draw(
        self,
        result: PowerFlowResult | None = None,
        *,
        positions: Mapping[int, Sequence[float]] | None = None,
        width: float = 800,
    ) -> Drawing:
        """A picture of the network, for a notebook or a report. It needs no coordinates.

        With the ``result`` of :func:`openflux.solve`, lines have the colour of their loading and buses that
        of their voltage. Squares are buses with a generator, and dashed lines are out of service.
        Point at a bus or line to read its values.

        Buses that are few lines apart are drawn close to each other. Give ``positions``, such as
        ``{1: (x, y), 2: (x, y)}`` with y upwards, for a map or a layout of your own; those of an
        earlier drawing are in its ``positions``. Without them a network can have 3000 buses, which
        takes about half a minute; 300 buses take less than a second. The coordinates in a file of
        ``pandapower.to_json`` are used if there are any.
        ``width`` is the largest width in pixels.
        """
        return self._draw(result, positions, width)

    def _draw(
        self,
        result: PowerFlowResult | None,
        positions: Mapping[int, Sequence[float]] | None,
        width: float,
        hidden: Collection[int] = (),
    ) -> Drawing:
        """The picture without the buses in ``hidden``, which must have no branch."""
        document = self.to_dict()
        ids = [bus["id"] for bus in document["buses"]]
        lines = [(b["from"], b["to"]) for b in document.get("branches", [])]
        if result is not None and (list(result.buses["id"]) != ids or list(zip(result.branches["from"], result.branches["to"], strict=True)) != lines):
            raise ValueError("this result is of a network with other buses or branches")
        ids = [bus for bus in ids if bus not in hidden]
        if positions is None and not hidden and self._native.places:
            at = {bus: (x, y) for bus, (x, y) in zip(ids, self._native.places, strict=True)}
        elif positions is None:
            at = _drawing.places(ids, lines)
        else:
            missing = [bus for bus in ids if bus not in positions]
            if missing:
                raise ValueError(f"positions has no place for {len(missing)} of {len(ids)} buses, such as bus {missing[0]}")
            at = {bus: (float(positions[bus][0]), float(positions[bus][1])) for bus in ids}
        return Drawing(_drawing.draw(document, result, at, width), at)

    def solve(self, method: str = "ac", **options: Any) -> PowerFlowResult:
        """The same as :func:`openflux.solve` with this network, with its options."""
        return solve(self, method, **options)

    def diagnose(self, **options: Any) -> dict[str, Any]:
        """The same as :func:`openflux.diagnose` with this network, with its options."""
        return diagnose(self, **options)

    def screen(self, outages: Any = None, **options: Any) -> ScreeningResult:
        """The same as :func:`openflux.screen` with this network, with its options."""
        return screen(self, outages, **options)

    def connection_capacity(self, direction: str = "generation", **options: Any) -> CapacityResult:
        """The same as :func:`openflux.connection_capacity` with this network, with its options."""
        return connection_capacity(self, direction, **options)

    def maximum_loading(self, direction: str = "load_and_generation", **options: Any) -> ContinuationResult:
        """The same as :func:`openflux.maximum_loading` with this network, with its options."""
        return maximum_loading(self, direction, **options)

    def _with_warnings(self) -> Network:
        for note in self.notes:
            _warn(f"{self.name}: {note}")
        return self

    @property
    def notes(self) -> list[str]:
        """What the file held and this network leaves out or approximates.

        The notes belong to the import: they are not part of the document.
        """
        return self._native.notes

    @property
    def name(self) -> str:
        return self._native.name

    @property
    def base_mva(self) -> float:
        return self._native.base_mva

    @property
    def buses(self) -> Table:
        """Number, kind, nominal voltage and voltage limits of every bus."""
        return self._elements("buses")

    @property
    def branches(self) -> Table:
        """Ends, impedance, tap and ratings of every line and transformer, in the order of ``result.branches``."""
        return self._elements("branches")

    @property
    def generators(self) -> Table:
        """Bus, set points and limits of every generator."""
        return self._elements("generators")

    @property
    def loads(self) -> Table:
        """Bus and power of every load. ``net.loads["p_mw"]`` times a factor is a row of ``load_p_mw`` in
        :func:`solve_scenarios`."""
        return self._elements("loads")

    @property
    def shunts(self) -> Table:
        """Bus and power at nominal voltage of every shunt."""
        return self._elements("shunts")

    def _elements(self, key: str) -> Table:
        """A table of the document, with these columns even if no element has them."""
        table = _columns(self.to_dict()[key])
        rows = len(next(iter(table.values()), ()))
        main = {name: table.pop(name) if name in table else np.full(rows, np.nan) for name in _ELEMENTS[key]}
        return Table(main | table)

    def branches_between(self, bus: int, other: int) -> list[int]:
        """The branches between two buses, counted from 0; more than one if they are parallel.

        Everything here that takes or gives a branch uses this position:
        ``openflux.screen(net, net.branches_between(69, 77))`` takes each of them out in turn, and
        ``result.branches["loading_percent"][k]`` is the loading of one.
        """
        table = self.to_dict()
        for one in (bus, other):
            if not any(b["id"] == one for b in table["buses"]):
                raise ValueError(f"no bus {one} in the network")
        return [k for k, b in enumerate(table["branches"]) if (b["from"], b["to"]) in ((bus, other), (other, bus))]

    def to_json(self) -> str:
        """The openflux.network document as JSON text."""
        return self._native.to_json()

    def to_matpower(self, comment: str = "") -> str:
        """The network as a MATPOWER case, with the lines of ``comment`` at the top.

        Warns if it holds something MATPOWER cannot, such as a load out of service.
        """
        text, notes = self._native.to_matpower(comment)
        for note in notes:
            warnings.warn(f"{self.name}: {note}", stacklevel=2)
        return text

    def to_psse(self, comment: str = "") -> str:
        """The network as a PSS/E RAW file of version 33.

        The first line of ``comment``, up to 60 characters, becomes the second title line.
        Warns about what PSS/E holds in another way, such as the charging of a transformer.
        """
        text, notes = self._native.to_psse(comment)
        for note in notes:
            warnings.warn(f"{self.name}: {note}", stacklevel=2)
        return text

    def save(self, path: str | os.PathLike[str]) -> None:
        """Write a ``.m`` (MATPOWER), ``.raw`` (PSS/E) or ``.json`` (openflux.network) file."""
        extension = os.path.splitext(os.fspath(path))[1].lower()
        if extension == ".m":
            text = self.to_matpower()
        elif extension == ".raw":
            text = self.to_psse()
        elif extension == ".json":
            text = self.to_json() + "\n"
        else:
            raise ValueError(f"cannot write {os.fspath(path)!r}: expected .m, .raw or .json")
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)

    def to_dict(self) -> dict[str, Any]:
        """The openflux.network document: a new dictionary at every call."""
        return json.loads(self.to_json())

    def __repr__(self) -> str:
        buses, branches, generators, loads, shunts = self._native.counts()
        return (
            f"<openflux.Network {self.name!r}: {buses} buses, {branches} branches, "
            f"{generators} generators, {loads} loads, {shunts} shunts>"
        )

    def __reduce__(self) -> tuple[Any, ...]:
        return (Network.from_json, (self.to_json(),))


class _Result:
    """Common part of the result classes."""

    __slots__ = ("_head", "_hint", "_tables")

    def __init__(self, document: dict[str, Any]) -> None:
        self._head = document
        self._hint = ""
        self._tables: dict[str, Table] = {}

    @property
    def document(self) -> dict[str, Any]:
        """The document of the command line and the API."""
        return self._head

    @property
    def status(self) -> str:
        """``"converged"`` or the reason why there is no solution."""
        return self._head["status"]

    @property
    def converged(self) -> bool:
        return self.status == "converged"

    @property
    def summary(self) -> dict[str, Any]:
        return self._get("summary")

    @property
    def reproducibility(self) -> dict[str, Any] | None:
        """Engine version, effective options and network hash."""
        return self._head.get("reproducibility")

    def _get(self, key: str) -> Any:
        if not self.converged:
            raise NotConvergedError(self.status, self._message)
        return self._head[key]

    @property
    def _message(self) -> str:
        """Why there is no solution, and what may help."""
        return self._head["error"]["message"] + self._hint

    def _table(self, key: str) -> Table:
        if key not in self._tables:
            self._tables[key] = _columns(self._get(key))
        return self._tables[key]

    def _numbered(self, key: str) -> Table:
        """A table whose ``index`` counts from 0, where the document counts from 1."""
        if key not in self._tables:
            table = self._table(key)
            if "index" in table:
                table["index"] = table["index"] - 1
        return self._tables[key]


def _shunts(summary: Mapping[str, Any], digits: str = ".1f") -> str:
    """The part of the generation that is neither load nor branch losses, if there is any."""
    rest = summary["generation_mw"] - summary["load_mw"] - summary["branch_losses_mw"]
    return f", shunts {rest:{digits}} MW" if abs(rest) > 1e-5 * abs(summary["generation_mw"]) else ""


class PowerFlowResult(_Result):
    """An openflux.powerflow-result document with its element tables as arrays.

    ``buses``, ``generators`` and ``branches`` are a :class:`Table`: arrays by column name, in
    network order. ``result.buses.to_pandas()`` is a ``DataFrame``. ``index`` counts generators and
    branches from 0, like the outages of :func:`screen` and :func:`solve_outages`; ``document``, which is
    the JSON of the command line, counts them from 1.
    """

    __slots__ = ("_columns",)

    def __init__(self, document: dict[str, Any], columns: dict[str, dict[str, Any]] | None = None) -> None:
        super().__init__(document)
        self._columns = columns  # the lists that the document lacks, until somebody wants them there

    if not TYPE_CHECKING:

        def __getattr__(self, name: str) -> Any:
            where = next((f'{table}["{name}"]' for table, columns in _ORDER.items() if name in columns), None)
            raise _no_attribute(self, name, where or _SUMMARY.get(name))

    @property
    def document(self) -> dict[str, Any]:
        """The document of the command line and the API."""
        if self._columns is not None:
            for key, columns in self._columns.items():
                table = _from_bytes(columns, key)
                names = [name for name in _ORDER[key] if name in table]
                rows = [dict(zip(names, row, strict=True)) for row in zip(*(table[n].tolist() for n in names), strict=True)]
                for row in rows:
                    if math.isnan(row.get("loading_percent", 0.0)):
                        del row["loading_percent"]
                self._head[key] = rows
            self._columns = None
        return self._head

    def _table(self, key: str) -> Table:
        if key not in self._tables and self.converged and self._columns is not None:
            self._tables[key] = _from_bytes(self._columns[key], key)
        return super()._table(key)

    @property
    def buses(self) -> Table:
        return self._table("buses")

    @property
    def generators(self) -> Table:
        return self._numbered("generators")

    @property
    def branches(self) -> Table:
        """``loading_percent`` is NaN where a branch has no rating or is out of service."""
        table = self._numbered("branches")
        # The engine omits the field where it does not apply, so it may be in no row.
        table.setdefault("loading_percent", np.full(self.summary["branches"], np.nan))
        return table

    @property
    def iterations(self) -> int:
        return self._get("convergence")["iterations"]

    @property
    def notices(self) -> list[dict[str, str]]:
        """For example enforced or violated reactive limits."""
        return self._get("notices")

    def __repr__(self) -> str:
        return f"<openflux.PowerFlowResult {self._head.get('case')!r}: {self.status}>"

    def __str__(self) -> str:
        """The main results in a few lines, for ``print(result)``."""
        case = self._head.get("case") or "network"
        if not self.converged:
            return f"{case}: {self.status}, {self._message}"
        s = self.summary
        dc = self._head["method"] == "dc"
        solved = "DC power flow" if dc else f"AC power flow, {self.iterations} iterations"
        lines = [
            f"{case}: {s['buses']} buses, {s['branches']} branches, {solved}",
            f"load        {s['load_mw']:.1f} MW",
            f"generation  {s['generation_mw']:.1f} MW" + ("" if dc else f", losses {s['branch_losses_mw']:.1f} MW{_shunts(s)}"),
        ]
        if not dc:
            ends = []
            for value in (s["vm_min_pu"], s["vm_max_pu"]):
                bus = self.buses["id"][np.argmin(np.abs(self.buses["vm_pu"] - value))]
                ends.append(f"{value:.3f} pu at bus {bus}")
            lines.append(f"voltage     {ends[0]} to {ends[1]}")
        loading = self.branches["loading_percent"]
        if not np.isnan(loading).all():
            k = np.nanargmax(loading)
            name = f"{self.branches['from'][k]}-{self.branches['to'][k]}"
            over = s["overloaded_branches"]
            lines.append(f"loading     at most {loading[k]:.1f} %, branch {name}; {over} overloaded")
        return "\n".join(lines)


class ScreeningResult(_Result):
    """An openflux.screening-result document: outages compared with the base case."""

    __slots__ = ("by_severity",)

    def __init__(self, document: dict[str, Any], by_severity: Sequence[int]) -> None:
        super().__init__(document)
        #: Rows of ``outages``, most severe first: no solution, then the number of
        #: new or worse violations, the load lost and the highest loading.
        self.by_severity: np.ndarray = np.array(by_severity, dtype=np.int64)

    @property
    def base(self) -> dict[str, Any]:
        """Highest loading, voltages and violations of the base case."""
        return self._get("base")

    @property
    def outages(self) -> Table:
        """One row per outage; ``result.outages.to_pandas()`` is a ``DataFrame``.

        Branches and generators count from 0 here, as in :func:`solve_outages`:
        ``branches`` and ``generators`` hold a tuple per outage, and
        ``max_loading_branch`` is -1 where there is none; ``affected_branches`` holds
        a tuple too. In ``document`` they count from 1. ``name`` is there if an
        outage has one. :func:`screen` explains the counts.
        """
        if "outages" not in self._tables:
            rows = self._get("outages")
            special = ("name", "lost_generation_mw")
            plain = [{k: v for k, v in r.items() if k not in special and not isinstance(v, list)} for r in rows]
            table = _columns(plain)
            worst = [(r["max_loading_branch"] or 0) - 1 for r in rows]
            table["max_loading_branch"] = np.array(worst, dtype=np.int64)
            columns = {
                "branches": _objects(tuple(k - 1 for k in r["branches"]) for r in rows),
                "generators": _objects(tuple(k - 1 for k in r.get("generators", ())) for r in rows),
                "affected_branches": _objects(tuple(k - 1 for k in r["affected_branches"]) for r in rows),
                "lost_buses": _objects(tuple(r["lost_buses"]) for r in rows),
            }
            if any("name" in r for r in rows):
                columns = {"name": _objects(r.get("name", "") for r in rows)} | columns
            lost = [r.get("lost_generation_mw", 0.0) for r in rows]
            table["lost_generation_mw"] = np.array(lost, dtype=float)
            self._tables["outages"] = Table(columns | table)
        return self._tables["outages"]

    def __repr__(self) -> str:
        head = f"<openflux.ScreeningResult {self.document.get('case')!r}: "
        if not self.converged:
            return f"{head}{self.status}>"
        return f"{head}{self.summary['secure']} of {self.summary['outages']} outages secure>"

    def __str__(self) -> str:
        """The counts and the five worst outages, for ``print(result)``."""
        case = self.document.get("case") or "network"
        if not self.converged:
            return f"{case}: {self.status}, {self._message}"
        s = self.summary
        counts = [(s[k], k.replace("_", " ")) for k in s if k.startswith("with")]
        lines = [f"{case}: {s['outages']} outages, {s['secure']} secure"]
        lines += [", ".join(f"{count} {what}" for count, what in counts if count)] * any(count for count, _ in counts)
        t = self.outages
        for k in [k for k in self.by_severity[:5] if not t["secure"][k]]:
            parts = [f"{kind} {', '.join(map(str, t[key][k]))}" for kind, key in (("branch", "branches"), ("generator", "generators")) if t[key][k]]
            name = ("name" in t and t["name"][k]) or " + ".join(parts)
            if t["status"][k] != "converged":
                found = t["status"][k]
            elif np.isnan(loading := t["max_loading_percent"][k]):
                found = "no loading"
            else:
                found = f"at most {loading:.1f} %, on branch {t['max_loading_branch'][k]}"
            lines.append(f"  {name}: {found}")
        return "\n".join(lines)


class CapacityResult(_Result):
    """An openflux.capacity-result document: the power that can be connected at every bus."""

    __slots__ = ()

    @property
    def buses(self) -> Table:
        """One row per bus; ``result.buses.to_pandas()`` is a ``DataFrame``.

        ``max_mw`` is the largest power without a new violation. ``limit`` says what a little more
        would violate: ``"loading"`` of ``branch``, ``"voltage"`` at ``limit_bus``, ``"generation"``
        (the generators have no room left), ``"no_solution"``, or ``""`` if nothing does up to
        ``max_considered_mw``. ``outage`` is the position in ``outages`` of the outage in which
        that happens, or -1 with everything in service. Branches and outages count from 0 here, with
        -1 where there is none; in ``document`` they count from 1.
        """
        if "buses" not in self._tables:
            rows = self._get("buses")
            limits = [r["limit"] or {} for r in rows]
            self._tables["buses"] = Table({
                "bus": np.array([r["bus"] for r in rows], dtype=np.int64),
                "max_mw": np.array([r["max_mw"] for r in rows], dtype=float),
                "limit": _objects(x.get("kind", "") for x in limits),
                "branch": np.array([x.get("branch", 0) - 1 for x in limits], dtype=np.int64),
                "limit_bus": np.array([x.get("bus", -1) for x in limits], dtype=np.int64),
                "outage": np.array([(r["outage"] or 0) - 1 for r in rows], dtype=np.int64),
            })
        return self._tables["buses"]

    @property
    def outages(self) -> list[dict[str, Any]]:
        """The outages that had to be survived: ``branches`` and ``generators``, counted from 0."""
        minus = lambda numbers: [n - 1 for n in numbers]  # noqa: E731
        return [o | {k: minus(o[k]) for k in ("branches", "generators")} for o in self._get("outages")]

    @property
    def max_considered_mw(self) -> float:
        """The largest power that was tried."""
        return self._get("max_considered_mw")

    def __repr__(self) -> str:
        head = f"<openflux.CapacityResult {self.document.get('case')!r}: "
        if not self.converged:
            return f"{head}{self.status}>"
        mw = self.buses["max_mw"]
        room = f", {mw.min():.4g} to {mw.max():.4g} MW" if len(mw) else ""
        return f"{head}{self.document['direction']} at {len(mw)} buses{room}>"


class ProfileResult(_Result):
    """An openflux.series-result document: a power flow for every step of a profile.

    Steps and branches count from 0 here, with -1 where there is none; in
    ``document`` they count from 1.
    """

    __slots__ = ("by_severity",)

    def __init__(self, document: dict[str, Any], by_severity: Sequence[int]) -> None:
        super().__init__(document)
        #: Rows of ``steps``, most severe first: no solution, then the number of
        #: violations and the highest loading.
        self.by_severity: np.ndarray = np.array(by_severity, dtype=np.int64)

    @property
    def converged(self) -> bool:
        """Whether the network was valid. ``steps["status"]`` has each step."""
        return self.status == "completed"

    def _counted(self, key: str, positions: Sequence[str]) -> Table:
        if key not in self._tables:
            rows = self._get(key)
            table = _columns(rows)
            for name in positions:
                table[name] = np.array([(r[name] or 0) - 1 for r in rows], dtype=np.int64)
            self._tables[key] = table
        return self._tables[key]

    @property
    def steps(self) -> Table:
        """One row per step: load, losses, highest loading, voltages, violations."""
        return self._counted("steps", ["step", "max_loading_branch"])

    @property
    def branches(self) -> Table:
        """Highest loading of every branch, its step, and the steps with an overload."""
        return self._counted("branches", ["index", "max_loading_step"])

    @property
    def buses(self) -> Table:
        """Lowest and highest voltage of every bus, and the steps outside its limits."""
        return self._counted("buses", ["vm_min_step", "vm_max_step"])

    def __repr__(self) -> str:
        head = f"<openflux.ProfileResult {self.document.get('case')!r}: "
        if not self.converged:
            return f"{head}{self.status}>"
        return f"{head}{self.summary['within_limits']} of {self.summary['steps']} steps within limits>"


class ContinuationResult(_Result):
    """An openflux.continuation-result document: maximum loading and PV curve."""

    __slots__ = ("_vm",)

    def __init__(self, document: dict[str, Any]) -> None:
        super().__init__(document)
        self._vm: np.ndarray | None = None

    @property
    def lambda_max(self) -> float:
        """Maximum loading parameter: ``1 + lambda_max`` times the base loading."""
        return self.summary["lambda_max"]

    @property
    def critical_bus(self) -> int | None:
        """Number of the bus whose voltage falls fastest at the limit."""
        return self.summary["critical_bus"]

    @property
    def buses(self) -> Table:
        return self._table("buses")

    @property
    def curve_lambda(self) -> np.ndarray:
        """Loading parameter at every curve point, from 0 to ``lambda_max``."""
        return np.array([p["lambda"] for p in self._get("curve")])

    @property
    def curve_load_mw(self) -> np.ndarray:
        """Total load at every curve point."""
        return np.array([p["load_mw"] for p in self._get("curve")])

    @property
    def curve_vm_pu(self) -> np.ndarray:
        """Voltage magnitudes, one row per curve point, one column per bus."""
        if self._vm is None:
            self._vm = np.array([p["vm_pu"] for p in self._get("curve")])
        return self._vm

    def to_pandas(self) -> pd.DataFrame:
        """The PV curve as a ``DataFrame``: the voltages at the total load in MW, with a column per bus number.

        ``limit.to_pandas()[limit.critical_bus].plot()`` draws it for the critical bus.
        """
        import pandas as pd

        load = pd.Index(self.curve_load_mw, name="load_mw")
        return pd.DataFrame(self.curve_vm_pu, index=load, columns=pd.Index(self.buses["id"], name="bus"))

    @property
    def base(self) -> PowerFlowResult:
        """Power flow at the base loading."""
        return PowerFlowResult(self._get("base"))

    @property
    def nose(self) -> PowerFlowResult:
        """Power flow at the maximum loading."""
        return PowerFlowResult(self._get("nose"))

    def __repr__(self) -> str:
        value = f", lambda_max {self.lambda_max:.6f}" if self.converged else ""
        return f"<openflux.ContinuationResult {self.document.get('case')!r}: {self.status}{value}>"

    def __str__(self) -> str:
        """The maximum loading in words, for ``print(result)``."""
        case = self.document.get("case") or "network"
        if not self.converged:
            return f"{case}: {self.status}, {self._message}"
        load = self.curve_load_mw
        lines = [f"{case}: load can grow from {load[0]:.1f} to {load[-1]:.1f} MW (lambda_max {self.lambda_max:.4f})"]
        if self.critical_bus is not None:
            vm = self.curve_vm_pu[:, np.argmax(self.buses["id"] == self.critical_bus)]
            lines.append(f"critical bus {self.critical_bus}: from {vm[0]:.3f} to {vm[-1]:.3f} pu")
        return "\n".join(lines)


class BatchResult:
    """Many power flows of one network, one row per scenario or outage.

    ``status`` holds the status of every row and ``converged`` where it is
    ``"converged"``. The requested outputs are attributes: arrays with one
    column per bus, branch or generator in network order. Rows without a
    solution are NaN, and so are loadings of branches without a rating and the
    voltages of buses without supply. Loadings are those of the apparent power, unless
    the study was asked for ``loading="current"``. After :func:`solve_outages`, ``outages`` has the
    branches of every row and ``lost_load_mw`` the load that they cut off.
    """

    def __init__(
        self,
        network: Network,
        statuses: list[str],
        iterations: list[int],
        tables: dict[str, tuple[int, bytearray]],
        outages: list[tuple[int, ...]] | None = None,
        lost_load_mw: list[float] | None = None,
    ) -> None:
        self._network = network
        self.status = np.array(statuses, dtype=object)
        self.converged: np.ndarray = self.status == "converged"
        self.iterations = np.array(iterations, dtype=np.int64)
        self.outages = outages
        self.lost_load_mw = None if lost_load_mw is None else np.array(lost_load_mw)
        self._tables = {
            name: np.frombuffer(data, dtype=np.float64).reshape(len(statuses), width)
            for name, (width, data) in tables.items()
        }

    def __len__(self) -> int:
        return len(self.status)

    def __getattr__(self, name: str) -> np.ndarray:
        try:
            return self.__dict__["_tables"][name]
        except KeyError:
            hint = f"; ask for it with outputs=[{name!r}, ...]" if name in _OUTPUTS else ""
            raise AttributeError(f"this result has no {name!r}{hint}") from None

    def __dir__(self) -> list[str]:
        return [*super().__dir__(), *self._tables]

    @property
    def max_loading_percent(self) -> np.ndarray:
        """Highest branch loading of every row; NaN without a solution."""
        loading = np.where(np.isnan(self.loading_percent), -np.inf, self.loading_percent)
        highest = loading.max(axis=1, initial=-np.inf)
        return np.where(np.isfinite(highest), highest, np.nan)

    def to_pandas(self) -> pd.DataFrame:
        """The requested outputs side by side in a ``DataFrame`` with a row per scenario or outage.

        ``df = result.to_pandas()`` has the voltages in ``df["vm_pu"]``, with a column per bus number, so
        ``df["vm_pu"][38]`` is bus 38 in every row. Branches and generators count from 0.
        ``df[result.converged]`` leaves out the rows without a solution, which are NaN.
        """
        import pandas as pd

        buses = self._network.buses["id"]
        columns = [(name, k) for name, t in self._tables.items() for k in (buses if name in ("vm_pu", "va_deg") else range(t.shape[1]))]
        return pd.DataFrame(
            np.concatenate([np.empty((len(self), 0)), *self._tables.values()], axis=1),
            index=pd.RangeIndex(len(self), name="scenario" if self.outages is None else "outage"),
            columns=pd.MultiIndex.from_tuples(columns, names=["output", "element"]),
        )

    def __repr__(self) -> str:
        kind = "scenarios" if self.outages is None else "outages"
        return f"<openflux.BatchResult: {int(self.converged.sum())} of {len(self)} {kind} converged>"


class ScenarioScreening:
    """The same outages in many scenarios, from :func:`screen_scenarios`.

    ``status`` and ``converged`` have one entry per scenario, for its base case. These arrays
    have a row per scenario and a column per outage; ``outages`` has the branches and generators
    of every column:

    * ``secure``: as for :func:`screen`, so compared with the base case of the same scenario
    * ``solved``: whether the power flow has a solution
    * ``violations``: new and worse overloads and new voltage violations together
    * ``max_loading_percent`` and ``max_loading_branch``: the highest loading, and where
    * ``vm_min_pu`` and ``vm_max_pu``
    * ``lost_load_mw`` and ``missing_generation_mw``

    These have a column per branch of the network:

    * ``worst_loading_percent``: its highest loading in the base case and after all outages
    * ``worst_outage``: the column of the outage that gives it, or -1 for the base case

    ``base_max_loading_percent`` and ``base_violations`` are the highest loading and the number
    of overloads and voltage violations with everything in service. Scenarios whose base case has
    no solution are NaN, -1 and False.
    """

    def __init__(
        self,
        statuses: list[str],
        tables: dict[str, tuple[int, bytearray]],
        outages: list[tuple[list[int], list[int]]],
    ) -> None:
        def table(name: str) -> np.ndarray:
            width, data = tables[name]
            return np.frombuffer(data, dtype=np.float64).reshape(len(statuses), width)

        def position(name: str) -> np.ndarray:
            return np.nan_to_num(table(name), nan=-1.0).astype(np.int64)

        self.status = np.array(statuses, dtype=object)
        self.converged: np.ndarray = self.status == "converged"
        self.outages = [{"branches": b, "generators": g} for b, g in outages]
        self.secure: np.ndarray = table("secure") == 1.0
        self.solved: np.ndarray = table("solved") == 1.0
        self.violations = table("violations")
        self.max_loading_percent = table("max_loading_percent")
        self.max_loading_branch = position("max_loading_branch")
        self.vm_min_pu = table("vm_min_pu")
        self.vm_max_pu = table("vm_max_pu")
        self.lost_load_mw = table("lost_load_mw")
        self.missing_generation_mw = table("missing_generation_mw")
        self.worst_loading_percent = table("worst_loading_percent")
        self.worst_outage = position("worst_outage")
        self.base_max_loading_percent = table("base")[:, 0]
        self.base_violations = table("base")[:, 1]

    def __len__(self) -> int:
        return len(self.status)

    def to_pandas(self) -> pd.DataFrame:
        """The arrays with a column per outage as a ``DataFrame`` with a row per scenario and outage.

        ``df = result.to_pandas()`` has the positions of both as index: ``df.loc[7]`` are the outages in
        scenario 7, and ``df.xs(3, level="outage")`` is outage 3, ``outages[3]``, in all scenarios.
        """
        names = (
            "secure", "solved", "violations", "max_loading_percent", "max_loading_branch", "vm_min_pu", "vm_max_pu",
            "lost_load_mw", "missing_generation_mw",
        )  # fmt: skip
        return _long(self, names, range(len(self.outages)), "outage")

    def __repr__(self) -> str:
        every = int(self.secure.all(axis=1).sum())
        return (
            f"<openflux.ScenarioScreening: {len(self.outages)} outages in {len(self)} scenarios, "
            f"all secure in {every}>"
        )


class ScenarioCapacity:
    """The power that can be connected in many scenarios, from :func:`capacity_scenarios`.

    ``status`` and ``converged`` have one entry per scenario, for the network without an
    addition. These arrays have a row per scenario and a column per bus; ``buses`` has the
    numbers of the buses:

    * ``max_mw``: the largest power without a new violation; NaN if the scenario has no solution
    * ``limit``: what a little more would violate, as in :attr:`CapacityResult.buses`:
      ``"loading"`` of ``branch``, ``"voltage"`` at ``limit_bus``, ``"generation"``, ``"no_solution"``
      or ``""``
    * ``outage``: the position in ``outages`` of the outage in which that happens, or -1 with
      everything in service

    Branches count from 0, with -1 where there is none.
    """

    def __init__(
        self,
        statuses: list[str],
        tables: dict[str, tuple[int, bytearray]],
        buses: list[int],
        outages: list[tuple[list[int], list[int]]],
    ) -> None:
        def table(name: str) -> np.ndarray:
            return np.frombuffer(tables[name][1], dtype=np.float64).reshape(len(statuses), len(buses))

        self.status = np.array(statuses, dtype=object)
        self.converged: np.ndarray = self.status == "converged"
        self.buses = np.array(buses, dtype=np.int64)
        self.outages = [{"branches": b, "generators": g} for b, g in outages]
        self.max_mw = table("max_mw")
        kinds = np.array(["", "loading", "voltage", "generation", "no_solution"], dtype=object)
        kind = np.nan_to_num(table("kind")).astype(np.int64)
        at = np.nan_to_num(table("at"), nan=-1.0).astype(np.int64)
        self.limit: np.ndarray = kinds[kind]
        self.branch = np.where(kind == 1, at, -1)
        self.limit_bus = np.where(kind == 2, at, -1)
        self.outage = np.nan_to_num(table("outage"), nan=-1.0).astype(np.int64)

    def __len__(self) -> int:
        return len(self.status)

    def to_pandas(self) -> pd.DataFrame:
        """The arrays as a ``DataFrame`` with a row per scenario and bus number.

        ``df = result.to_pandas()`` has ``df.loc[7]`` for scenario 7 and ``df.xs(38, level="bus")`` for bus 38 in
        all scenarios.
        """
        return _long(self, ("max_mw", "limit", "branch", "limit_bus", "outage"), self.buses, "bus")

    def __repr__(self) -> str:
        return f"<openflux.ScenarioCapacity: {len(self.buses)} buses in {len(self)} scenarios>"


def _long(result: Any, names: Iterable[str], columns: Iterable[Any], label: str) -> pd.DataFrame:
    """Arrays with a row per scenario as the columns of a table with a row for each of their cells."""
    import pandas as pd

    index = pd.MultiIndex.from_product([range(len(result)), columns], names=["scenario", label])
    return pd.DataFrame({name: getattr(result, name).ravel() for name in names}, index=index)


_OUTPUTS = (
    "vm_pu",
    "va_deg",
    "loading_percent",
    "p_from_mw",
    "q_from_mvar",
    "p_to_mw",
    "q_to_mvar",
    "generator_p_mw",
    "generator_q_mvar",
)


def load(path: str | os.PathLike[str]) -> Network:
    """Read a ``.m`` (MATPOWER), ``.raw`` (PSS/E) or ``.json`` (openflux.network or pandapower) file,
    or one in the IEEE Common Data Format.

    ``"example:ieee14"``, ``"example:epri39"`` and ``"example:ieee118"`` are networks of
    PGLib-OPF that are part of the package. A link from "Copy link" on openflux.eu that has
    the network in it works too; see ``Network.from_link``.

    Warns if the file holds something the network cannot represent; see ``Network.notes``.
    """
    if isinstance(path, str) and path.startswith(("https://", "http://")):
        return Network.from_link(path)
    if not isinstance(path, (str, os.PathLike)):
        raise TypeError(f"expected the path of a file, got {type(path).__name__}{_other_package(path)}")
    try:
        return Network.from_file(path)
    except FileNotFoundError as e:
        # "ieee14", "case118" or "case39.m": most likely a network that somebody expects to be there.
        case = re.fullmatch(r"(?:ieee|case|epri|pglib_opf_case)[ _-]?(\d+)[a-z_]*(?:\.m)?", os.path.basename(os.fspath(path)).lower())
        if not case:
            raise
        inside = {"14": "ieee14", "39": "epri39", "118": "ieee118"}.get(case[1])
        hint = f'openflux.load("example:{inside}") is part of the package' if inside else "networks to download are at https://openflux.eu/engineer/networks"
        raise FileNotFoundError(f"{e}; {hint}") from None


def convert(
    source: str | os.PathLike[str], target: str | os.PathLike[str] | None = None
) -> dict[str, Any]:
    """Convert a case file to an openflux.network document, and write it to ``target``.

    A target that ends in ``.m`` gets a MATPOWER case, any other the document as JSON.
    """
    net = load(source)
    if target is not None and os.fspath(target).lower().endswith(".m"):
        net.save(target)
    elif target is not None:
        with open(target, "w", encoding="utf-8") as f:
            f.write(net.to_json() + "\n")
    return net.to_dict()


def check(network: Network) -> dict[str, Any]:
    """Validate a network; ``ok`` is false if it has errors, all findings are in ``issues``."""
    return json.loads(_native(network).check())


def diagnose(
    network: Network,
    *,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 10,
    flat_start: bool = False,
    enforce_q_limits: bool = False,
) -> dict[str, Any]:
    """Look for the reason why the AC power flow of a network has no solution.

    Takes the options of :func:`solve`. ``findings`` is a list, and empty if the power flow
    converges or no reason was found. Each one has a ``message``, the ``buses`` and
    ``branches`` it is about (branches from 1) and a ``certainty``: ``"shown"`` by a
    calculation, or ``"suspected"`` for data that stand out and without which it converges.
    ``loading_factor`` is the largest load with a solution as a multiple of the load, if that is
    the limit. If there is a solution after all, ``start`` has its voltages.
    """
    text = _native(network).diagnose(tolerance_pu, max_iterations, flat_start, enforce_q_limits)
    return json.loads(text)


def balance(
    network: Network,
    *,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 20,
    flat_start: bool = False,
    enforce_q_limits: bool = False,
) -> Network:
    """Share the difference between generation and load over all generators.

    Returns the network with new active set points that cover the load and the
    losses, each generator moving in proportion to the room it has left within
    its limits. Use it when a power flow has no solution because the set points
    in the file do not cover the load. Raises ``NotConvergedError`` if the limits
    leave no such dispatch or the power flow fails.
    """
    native, text = _native(network).balance(
        tolerance_pu, max_iterations, flat_start, enforce_q_limits
    )
    if native is None:
        document = json.loads(text)
        raise NotConvergedError(document["status"], document["error"]["message"])
    return Network(native)


def solve(
    network: Network,
    method: str = "ac",
    *,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 10,
    flat_start: bool = False,
    enforce_q_limits: bool = False,
) -> PowerFlowResult:
    """Solve the ``"ac"`` (Newton-Raphson) or ``"dc"`` power flow.

    A solve that fails returns a result with ``converged`` false; it does not
    raise. ``enforce_q_limits`` switches buses from PV to PQ where generators
    exceed their reactive limits (AC only). The slack bus is held at its limit as
    well if there is no other solution; ``document["notices"]`` then says so.
    """
    text, columns = _native(network).solve(method, tolerance_pu, max_iterations, flat_start, enforce_q_limits)
    result = PowerFlowResult(json.loads(text), columns)
    if not result.converged and result.document["error"].get("details", {}).get("converges_without_reactive_limits"):
        result._hint = (
            ". The reactive limits are the reason, not the balance of active power: with enforce_q_limits=False it "
            "converges. openflux.diagnose(network, enforce_q_limits=True) names the generators beyond their limits"
        )
    elif result.status in ("diverged", "not_converged", "singular_matrix"):
        result._hint = _imbalance(network) + ". openflux.diagnose(network) looks for the reason"
    return result


def _imbalance(network: Network) -> str:
    """A hint for a power flow without a solution, if the set points are far from covering the load."""
    document = network.to_dict()
    live = {bus["id"]: bus["kind"] for bus in document["buses"] if bus["kind"] != "isolated"}
    if all(live.get(g["bus"], "slack") in ("slack", "pq") for g in document["generators"] if g["in_service"]):
        return ""  # a feeder, perhaps with solar plants: its slack bus is there to supply it
    generation, load = (
        sum(x["p_mw"] for x in document[name] if x["in_service"] and x["bus"] in live)
        for name in ("generators", "loads")
    )
    if abs(generation - load) <= 0.1 * abs(load):
        return ""
    return (
        f". The generators are set to {generation:.0f} MW for a load of {load:.0f} MW, and the slack bus has to make "
        "up the difference; openflux.balance(network) shares it over all generators"
    )


def solve_scenarios(
    network: Network,
    *,
    load_p_mw: Any = None,
    load_q_mvar: Any = None,
    generator_p_mw: Any = None,
    generator_vm_pu: Any = None,
    branch_options: Mapping[int, Sequence[Mapping[str, float]]] | None = None,
    branch_choice: Any = None,
    outputs: Sequence[str] = _OUTPUTS[:3],
    threads: int = 0,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 10,
    flat_start: bool = False,
    enforce_q_limits: bool = False,
    loading: str = "power",
) -> BatchResult:
    """Solve the AC power flow for many sets of loads and generation at once.

    Each table has one row per scenario and one column per load (or
    generator), in the order of ``network.loads``; tables left out keep the values of the
    network: ``load_p_mw=np.outer(factors, net.loads["p_mw"])`` scales all loads. Scenarios are solved in parallel
    (``threads=0``: all processors), starting from the solution of the network
    itself. The result does not depend on the number of threads.

    ``generator_vm_pu`` are voltage set points. Only those of generators that hold the voltage of
    their bus matter, and where several do, that of the last one.

    ``branch_options`` and ``branch_choice`` give a few branches other parameters, such as another tap:
    ``{17: [{"tap_ratio": 0.95}, {"tap_ratio": 1.0}]}`` has two sets of parameters for branch 17 (counted from 0),
    and a table with a column per branch says which one, 0 or 1, applies in every scenario. Possible are
    ``r_pu``, ``x_pu``, ``b_pu``, ``tap_ratio`` and ``phase_shift_deg``, and ``g_from_pu``, ``b_from_pu``, ``g_to_pu`` and
    ``b_to_pu`` for admittances that come on top at its ends. What a set leaves out stays as in the network.
    ``{"in_service": False}`` takes the branch out, so every scenario can have its own outages. If they cut off a
    part of the network without a generator that holds the voltage, that scenario has no solution.

    ``outputs`` are the tables of the result: ``vm_pu`` and ``va_deg`` per bus;
    ``loading_percent``, ``p_from_mw``, ``q_from_mvar``, ``p_to_mw`` and ``q_to_mvar`` per
    branch; ``generator_p_mw`` and ``generator_q_mvar`` per generator. The first three are
    the default. ``loading_percent`` is the apparent power in percent of the rating, or with
    ``loading="current"`` the current, as in the result tables of pandapower.
    """
    native = _native(network)
    set_points = (load_p_mw, load_q_mvar, generator_p_mw, generator_vm_pu)
    count, tables = _scenario_tables(network, set_points, branch_options, branch_choice)
    return BatchResult(
        network,
        *native.solve_scenarios(
            count,
            *tables,
            list(outputs),
            threads,
            tolerance_pu,
            max_iterations,
            flat_start,
            enforce_q_limits,
            loading,
        ),
    )


# Parameters of a branch that can differ per scenario, in the order of the engine. The four before the last
# are admittances (per unit) that come on top at its ends, such as iron losses.
_BRANCH_PARAMETERS = (
    "r_pu", "x_pu", "b_pu", "tap_ratio", "phase_shift_deg", "g_from_pu", "b_from_pu", "g_to_pu", "b_to_pu",
    "in_service",
)  # fmt: skip


def _branch_rows(
    network: Network, options: Mapping[int, Sequence[Mapping[str, float]]], choice: np.ndarray
) -> tuple[list[tuple[int, list[list[float]]]], list[int]]:
    """Branches with their parameters to choose from, as the engine takes them."""
    present: list[dict[str, Any]] = []
    rows = []
    for column, (branch, sets) in enumerate(options.items()):
        values = []
        for given in sets:
            if wrong := sorted(set(given) - set(_BRANCH_PARAMETERS)):
                raise ValueError(f"unknown parameter {wrong[0]!r} for branch {branch}; there is {', '.join(_BRANCH_PARAMETERS)}")
            if len(given) < len(_BRANCH_PARAMETERS):
                present = present or network.to_dict()["branches"]
                if not 0 <= branch < len(present):
                    raise ValueError(f"no branch {branch}; the network has {len(present)}, counted from 0")
                own = present[branch]
                on = own.get("in_service", True)
                if given.get("in_service") and not on:
                    raise ValueError(
                        f"branch {branch} is out of service in the network, and stays so. Put it in service there, "
                        "and out of service in the scenarios without it"
                    )
                default = {k: own.get(k, 0.0) for k in _BRANCH_PARAMETERS}
                given = default | {"tap_ratio": own.get("tap_ratio", 1.0), "in_service": on} | dict(given)
            values.append([float(given[k]) for k in _BRANCH_PARAMETERS])
        if len(choice) and not (0 <= choice[:, column].min() and choice[:, column].max() < len(values)):
            raise ValueError(f"branch_choice for branch {branch} must be from 0 to {len(values) - 1}")
        rows.append((int(branch), values))
    return rows, choice.ravel().tolist()


def _scenario_tables(
    network: Network,
    set_points: tuple[Any, Any, Any, Any],
    branch_options: Mapping[int, Sequence[Mapping[str, float]]] | None,
    branch_choice: Any,
) -> tuple[int, list[Any]]:
    """The number of scenarios and what differs between them, as the engine takes it."""
    _, _, generators, loads, _ = _native(network).counts()
    load_p_mw, load_q_mvar, generator_p_mw, generator_vm_pu = set_points
    tables: list[Any] = []
    count = None
    for name, values, width in (
        ("load_p_mw", load_p_mw, loads),
        ("load_q_mvar", load_q_mvar, loads),
        ("generator_p_mw", generator_p_mw, generators),
        ("generator_vm_pu", generator_vm_pu, generators),
    ):
        if values is None:
            tables.append(None)
            continue
        array = np.asarray(values, dtype=np.float64)
        if array.ndim == 2 and not np.isfinite(array).all():
            row, column = np.argwhere(~np.isfinite(array))[0]
            raise ValueError(f"{name} is {array[row, column]} in row {row}, column {column}")
        if array.ndim != 2 or array.shape[1] != width or count not in (None, len(array)):
            rows = "scenarios" if count is None else count
            what = "generator" if name.startswith("generator") else "load"
            raise ValueError(
                f"{name} must have shape ({rows}, {width}), got {array.shape}: "
                f"one column for each row of network.{what}s, in that order"
            )
        if name == "generator_vm_pu" and (array <= 0).any():
            row, column = np.argwhere(array <= 0)[0]
            raise ValueError(f"{name} is {array[row, column]} in row {row}, column {column}; it must be above 0")
        count = len(array)
        tables.append(array.tobytes())
    if (branch_options is None) != (branch_choice is None):
        raise ValueError("branch_options and branch_choice belong together")
    if branch_options is None:
        tables.append(None)
    else:
        choice = np.asarray(branch_choice)
        if choice.ndim != 2 or choice.shape[1] != len(branch_options) or count not in (None, len(choice)):
            rows = "scenarios" if count is None else count
            raise ValueError(
                f"branch_choice must have shape ({rows}, {len(branch_options)}), got {choice.shape}: "
                "one column for each entry of branch_options, in that order"
            )
        if choice.dtype.kind not in "iu":
            raise ValueError("branch_choice must be whole numbers: positions in the lists of branch_options")
        count = len(choice)
        tables.append(_branch_rows(network, branch_options, choice))
    if count is None:
        raise ValueError(
            "give at least one of load_p_mw, load_q_mvar, generator_p_mw, generator_vm_pu and branch_options"
        )
    return count, tables


def solve_outages(
    network: Network,
    outages: Iterable[int | Iterable[int]] | None = None,
    *,
    outputs: Sequence[str] = _OUTPUTS[:3],
    threads: int = 0,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 10,
    flat_start: bool = False,
    enforce_q_limits: bool = False,
    loading: str = "power",
) -> BatchResult:
    """Solve the AC power flow with branches out of service (N-1 screening).

    ``outages`` has one entry per case: a branch, or several branches that are
    out together. Branches are counted from 0, like the rows of
    ``result.branches`` and the columns of the arrays; :meth:`Network.branches_between` finds them by their buses,
    since ``(69, 77)`` means the branches 69 and 77 together, not the one between these buses. By default every
    in-service branch is taken out in turn.

    Where an outage cuts a part of the network off from every source, the rest is
    solved, the voltages in that part are NaN and ``lost_load_mw`` has its load. A part
    that keeps a generator with voltage control is solved with its bus as the slack.

    ``outputs`` and ``loading`` are those of :func:`solve_scenarios`.
    """
    native = _native(network)
    if outages is None:
        branches = network.to_dict()["branches"]
        outages = [k for k, branch in enumerate(branches) if branch["in_service"]]
    sets = _outage_sets(outages)
    tables, lost = native.solve_outages(
        [list(entry) for entry in sets],
        list(outputs),
        threads,
        tolerance_pu,
        max_iterations,
        flat_start,
        enforce_q_limits,
        loading,
    )
    return BatchResult(network, *tables, outages=sets, lost_load_mw=lost)


def screen(
    network: Network,
    outages: str | Iterable[int | Iterable[int] | Mapping[str, Any]] | None = None,
    *,
    pairs: bool = False,
    lost_generation: str = "share",
    method: str = "ac",
    threads: int = 0,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 10,
    flat_start: bool = False,
    enforce_q_limits: bool = False,
    overload_percent: float = 100.0,
    loading: str = "power",
    outage_rating: str = "a",
) -> ScreeningResult:
    """Screen outages against the limits (N-1, or N-2 with ``pairs=True``).

    Every outage is a full power flow. The result says which outages are secure,
    which limits each breaks that the base case keeps, and how much load it cuts
    off: parts without a source are left out and the rest is solved.

    In ``result.outages``, ``new_overloads`` counts the branches that are overloaded
    by the outage and not in the base case. ``worse_overloads`` counts those that are
    overloaded in the base case and gain more than 5 percentage points;
    ``affected_branches`` lists both, highest loading first. An outage is ``secure``
    if it has a solution, neither of these, no new voltage violation, no load lost and
    enough generation: ``missing_generation_mw`` is what the remaining generators have
    to produce beyond the sum of their limits, more than in the base case.

    ``outages`` is ``"branches"`` (every branch in turn, the default), ``"pairs"``,
    ``"generators"``, ``"all"`` (every branch and every generator), or a list. Its
    entries are as for :func:`solve_outages`, which returns the voltages and
    loadings themselves, or mappings with ``branches``, ``generators`` and ``name``,
    such as ``{"name": "Unit 2 and a line", "branches": [6], "generators": [1]}``.

    The other generators take over what a lost one produced, in proportion to the
    room each has up to its limit. With ``lost_generation="slack"`` the slack bus
    covers it, as in :func:`solve` on a network without the generator.

    A branch counts as overloaded above ``overload_percent`` of its rating, for
    example 120 for a short-time rating. The loading is that of the apparent power, as in
    :func:`solve`; with ``loading="current"`` it is the power divided by the voltage in per unit
    at that end, so the rating is a current at nominal voltage. Without ratings there are no overloads to
    find, which gives a warning.

    The base case is judged by rating A of the branches. ``outage_rating="b"`` (or ``"c"``) judges the
    outages by another one, often what a branch can carry for a limited time; a branch without it keeps
    its rating A. The loadings of the outages are then percentages of that rating.
    """
    native = _native(network)
    if outages is not None and pairs:
        raise ValueError("give either outages or pairs=True")
    text, order = native.screen(
        *_outage_choice("pairs" if pairs else outages),
        lost_generation,
        method,
        threads,
        tolerance_pu,
        max_iterations,
        flat_start,
        enforce_q_limits,
        overload_percent,
        loading,
        outage_rating,
    )
    result = ScreeningResult(json.loads(text), order)
    _warn_without_ratings(result)
    return result


def connection_capacity(
    network: Network,
    direction: str = "generation",
    *,
    buses: Iterable[int] | None = None,
    q_per_p: float = 0.0,
    max_mw: float | None = None,
    balance: str = "slack",
    outages: str | Iterable[int | Iterable[int] | Mapping[str, Any]] | None = None,
    overload_percent: float = 100.0,
    loading: str = "power",
    outage_rating: str = "a",
    threads: int = 0,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 10,
    flat_start: bool = False,
    enforce_q_limits: bool = False,
) -> CapacityResult:
    """How much generation (or ``"load"``) can be connected at every bus, one bus at a time.

    The answer is the largest power, within 0.1 %, with which no limit is violated that the
    network keeps without it: loadings, voltages, and the limits of the generators together. An
    overload that is there already may grow by up to 5 percentage points, as in :func:`screen`, and a
    voltage that is outside its range already may move 0.005 pu further away. Every
    answer is found with full AC power flows, on the assumption that what a small power
    violates, a larger one violates too.

    With ``outages="branches"`` the same must hold after the outage of any branch (N-1), compared
    with that outage without the addition; other choices are those of :func:`screen`. An outage
    that separates the bus from the slack bus sets no limit.

    ``q_per_p`` is the reactive power in Mvar per MW, produced by generation or consumed by a load:
    ``-0.33`` for a plant that takes in reactive power at a power factor of 0.95. The slack bus
    compensates the addition, or with ``balance="share"`` all generators, in proportion to the room each
    has up to its limit. Powers up to ``max_mw`` are tried, by default the load of the
    whole network. ``overload_percent``, ``loading`` and ``outage_rating``, the rating that applies after an
    outage, are those of :func:`screen`.
    """
    text = _native(network).capacity(
        direction,
        None if buses is None else [int(b) for b in buses],
        q_per_p,
        max_mw,
        balance,
        *(("none", None) if outages is None else _outage_choice(outages)),
        overload_percent,
        loading,
        outage_rating,
        threads,
        tolerance_pu,
        max_iterations,
        flat_start,
        enforce_q_limits,
    )
    result = CapacityResult(json.loads(text))
    _warn_without_ratings(result)
    return result


def capacity_scenarios(
    network: Network,
    direction: str = "generation",
    *,
    load_p_mw: Any = None,
    load_q_mvar: Any = None,
    generator_p_mw: Any = None,
    generator_vm_pu: Any = None,
    branch_options: Mapping[int, Sequence[Mapping[str, float]]] | None = None,
    branch_choice: Any = None,
    buses: Iterable[int] | None = None,
    q_per_p: float = 0.0,
    max_mw: float | None = None,
    balance: str = "slack",
    outages: str | Iterable[int | Iterable[int] | Mapping[str, Any]] | None = None,
    overload_percent: float = 100.0,
    loading: str = "power",
    outage_rating: str = "a",
    threads: int = 0,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 10,
    flat_start: bool = False,
    enforce_q_limits: bool = False,
) -> ScenarioCapacity:
    """What can be connected at a bus in many scenarios, such as every hour of a year.

    The tables with set points are those of :func:`solve_scenarios`, and all other options those
    of :func:`connection_capacity`; every scenario gives what that function gives for a network
    with its set points. Scenarios are solved in parallel. By default powers up to the
    load of ``network`` are tried in all of them.
    """
    native = _native(network)
    set_points = (load_p_mw, load_q_mvar, generator_p_mw, generator_vm_pu)
    count, tables = _scenario_tables(network, set_points, branch_options, branch_choice)
    return ScenarioCapacity(
        *native.capacity_scenarios(
            count,
            *tables,
            direction,
            None if buses is None else [int(b) for b in buses],
            q_per_p,
            max_mw,
            balance,
            *(("none", None) if outages is None else _outage_choice(outages)),
            overload_percent,
            loading,
            outage_rating,
            threads,
            tolerance_pu,
            max_iterations,
            flat_start,
            enforce_q_limits,
        )
    )


def screen_scenarios(
    network: Network,
    outages: str | Iterable[int | Iterable[int] | Mapping[str, Any]] | None = None,
    *,
    load_p_mw: Any = None,
    load_q_mvar: Any = None,
    generator_p_mw: Any = None,
    generator_vm_pu: Any = None,
    branch_options: Mapping[int, Sequence[Mapping[str, float]]] | None = None,
    branch_choice: Any = None,
    lost_generation: str = "share",
    method: str = "ac",
    threads: int = 0,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 10,
    flat_start: bool = False,
    enforce_q_limits: bool = False,
    overload_percent: float = 100.0,
    loading: str = "power",
    outage_rating: str = "a",
) -> ScenarioScreening:
    """Screen the same outages in many scenarios, such as N-1 for every hour of a year.

    The tables with set points are those of :func:`solve_scenarios`, and the outages and all other
    options those of :func:`screen`; every scenario gives what :func:`screen` gives for a
    network with its set points. Scenarios are solved in parallel.

    The result has arrays with a row per scenario and a column per outage, so about 100 MB for
    8,760 hours and 186 outages. Split longer series into pieces.
    """
    native = _native(network)
    set_points = (load_p_mw, load_q_mvar, generator_p_mw, generator_vm_pu)
    count, tables = _scenario_tables(network, set_points, branch_options, branch_choice)
    return ScenarioScreening(
        *native.screen_scenarios(
            count,
            *tables,
            *_outage_choice(outages),
            lost_generation,
            method,
            threads,
            tolerance_pu,
            max_iterations,
            flat_start,
            enforce_q_limits,
            overload_percent,
            loading,
            outage_rating,
        )
    )


def _outage_choice(outages: Any) -> tuple[str, list[tuple[str | None, list[int], list[int]]] | None]:
    """The name of a set of outages, and the entries of a list instead."""
    if outages is None or isinstance(outages, str):
        return outages or "branches", None
    return "branches", _outage_entries(outages)


def _warn_without_ratings(result: _Result) -> None:
    for issue in result.document.get("validation", ()):
        if issue["code"] == "no_branch_ratings":
            _warn(issue["message"])


def _warn(message: str) -> None:
    """A warning about the line that called this package, through a function or a method."""
    level, frame = 2, sys._getframe(1)
    while frame.f_back and frame.f_globals.get("__name__", "").partition(".")[0] == "openflux":
        level, frame = level + 1, frame.f_back
    warnings.warn(message, stacklevel=level)


def solve_profile(
    network: Network,
    profile: Any,
    *,
    generation_follows_load: bool = True,
    threads: int = 0,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 10,
    flat_start: bool = False,
    enforce_q_limits: bool = False,
) -> ProfileResult:
    """Solve the AC power flow for every step of a load profile.

    ``profile`` is the path of a CSV file, a pandas ``DataFrame`` or ``Series`` with a name, or a mapping
    from column names to sequences. Columns: ``load`` and ``generation`` (factors on
    the values in the network), ``load_mw`` and ``generation_mw`` (totals), each
    also for one bus, as in ``load_mw@12``, and ``time`` for labels (default: the
    index of the frame). Generators without a column share the change in load
    within their limits, unless ``generation_follows_load`` is false; then the slack
    bus supplies it.

    :func:`solve_scenarios` takes a value for every single load and generator and
    returns all voltages and loadings; this returns the extremes.
    """
    text, order = _native(network).solve_profile(
        _profile_text(profile),
        generation_follows_load,
        threads,
        tolerance_pu,
        max_iterations,
        flat_start,
        enforce_q_limits,
    )
    result = ProfileResult(json.loads(text), order)
    _warn_without_ratings(result)
    return result


def network_at(
    network: Network, profile: Any, step: int, *, generation_follows_load: bool = True
) -> Network:
    """The network with the loads and generation of one step, counted from 0, of a
    profile as in :func:`solve_profile`."""
    if step < 0:
        raise ValueError("steps are counted from 0")
    return Network(_native(network).network_at(_profile_text(profile), step, generation_follows_load))


def maximum_loading(
    network: Network,
    direction: str = "load_and_generation",
    *,
    tolerance_pu: float = 1e-8,
    max_iterations: int = 20,
    flat_start: bool = False,
) -> ContinuationResult:
    """Continuation power flow: how far the loading can grow, and the PV curve.

    ``direction`` is ``"load_and_generation"`` or ``"load_only"``. Generator
    reactive limits are not enforced along the curve.
    """
    text = _native(network).maximum_loading(direction, tolerance_pu, max_iterations, flat_start)
    return ContinuationResult(json.loads(text))


def _not_finite(value: Any, path: str = "") -> str | None:
    """Where a document has a NaN or infinite number, like ``loads[3]["p_mw"] is nan``."""
    if isinstance(value, Mapping):
        items = ((f'{path}["{k}"]' if path else str(k), v) for k, v in value.items())
    elif isinstance(value, (list, tuple)):
        items = ((f"{path}[{k}]", v) for k, v in enumerate(value))
    elif isinstance(value, (float, np.floating)) and not np.isfinite(value):
        return f"{path} is {value}"
    else:
        return None
    return next((found for at, v in items if (found := _not_finite(v, at))), None)


def _native(network: Network) -> NativeNetwork:
    if not isinstance(network, Network) and isinstance(getattr(network, "network", None), Network):
        raise TypeError(f"expected an openflux.Network; give the .network of this {type(network).__name__}")
    if not isinstance(network, Network):
        hint = _other_package(network)
        if isinstance(network, (str, os.PathLike)):
            hint = f"; read a file with openflux.load({os.fspath(network)!r})"
        raise TypeError(f"expected an openflux.Network, got {type(network).__name__}{hint}")
    return network._native


def _other_package(value: Any) -> str:
    """Where to go with a network of pandapower or PyPSA."""
    package = type(value).__module__.partition(".")[0]
    if package == "pandapower":
        return (
            ": a pandapower net. openflux.pandapower.runpp(net) solves it, and "
            "openflux.pandapower.from_pandapower(net).network is the network for the other functions"
        )
    if package == "pypsa":
        return (
            ": a PyPSA network. openflux.pypsa.pf(n) solves it, and "
            "openflux.pypsa.from_pypsa(n, snapshot).network is the network for the other functions"
        )
    return ""


def _profile_text(profile: Any) -> str:
    """The profile as CSV text for the engine."""
    if isinstance(profile, (str, os.PathLike)):
        with open(profile, encoding="utf-8-sig") as file:
            return file.read()
    if hasattr(profile, "to_frame") and getattr(profile, "ndim", 0) == 1:
        if profile.name is None:
            raise ValueError('the Series needs the name of a column, such as "load"')
        profile = profile.to_frame()
    if not hasattr(profile, "keys"):
        kind = type(profile).__name__
        raise TypeError(f"expected a path, a DataFrame or a mapping of columns, got {kind}")
    columns = {str(name): list(profile[name]) for name in profile.keys()}
    lengths = {len(values) for values in columns.values()}
    if len(lengths) != 1:
        raise ValueError("the columns of the profile must have the same length")
    if not any(name.lower() in _TIME for name in columns):
        columns = {"time": list(getattr(profile, "index", range(*lengths)))} | columns
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(columns)
    cells = [
        [str(v) for v in values] if name.lower() in _TIME else [repr(float(v)) for v in values]
        for name, values in columns.items()
    ]
    writer.writerows(zip(*cells))
    return out.getvalue()


def _outage_sets(outages: Iterable[int | Iterable[int]]) -> list[tuple[int, ...]]:
    def position(k: Any) -> int:
        if isinstance(k, str):
            raise ValueError(
                f"an outage is the position of a branch, counted from 0, not {k!r}; "
                "net.branches_between(69, 77) finds the branches between two buses"
            )
        return int(k)

    sets = [
        (position(entry),) if isinstance(entry, (int, np.integer, str)) else tuple(position(k) for k in entry)
        for entry in outages
    ]
    if any(k < 0 for entry in sets for k in entry):
        raise ValueError("branches are counted from 0")
    return sets


def _outage_entries(
    outages: Iterable[int | Iterable[int] | Mapping[str, Any]],
) -> list[tuple[str | None, list[int], list[int]]]:
    """Name, branches and generators of every outage."""
    entries = []
    for entry in outages:
        if not isinstance(entry, Mapping):
            entries.append((None, list(_outage_sets([entry])[0]), []))
            continue
        if unknown := set(entry) - {"name", "branches", "generators"}:
            raise ValueError(f"an outage has name, branches and generators, not {sorted(map(str, unknown))}")
        generators = [int(k) for k in entry.get("generators", ())]
        if any(k < 0 for k in generators):
            raise ValueError("generators are counted from 0")
        name = entry.get("name")
        branches = list(_outage_sets([entry.get("branches", ())])[0])
        entries.append((None if name is None else str(name), branches, generators))
    return entries


def _objects(values: Iterable[Any]) -> np.ndarray:
    """An array of Python objects, also when all of them have the same length."""
    items = list(values)
    array = np.empty(len(items), dtype=object)
    for i, item in enumerate(items):
        array[i] = item
    return array


def _number(value: Any) -> Any:
    """Lets NumPy scalars into network documents."""
    if isinstance(value, np.generic):
        return value.item()
    raise TypeError(f"{type(value).__name__} is not allowed in a network document")


# The columns of the tables of a power flow, in the order of the document.
_ORDER = {
    "buses": ("id", "kind", "vm_pu", "va_deg", "p_injection_mw", "q_injection_mvar"),
    "generators": ("index", "bus", "in_service", "p_mw", "q_mvar"),
    "branches": (
        "index", "from", "to", "in_service", "p_from_mw", "q_from_mvar", "p_to_mw", "q_to_mvar",
        "p_loss_mw", "q_loss_mvar", "loading_percent",
    ),
}  # fmt: skip


# The main columns of the tables of a network; those that few networks have come after them.
_ELEMENTS = {
    "buses": ("id", "kind", "base_kv", "vm_min_pu", "vm_max_pu"),
    "branches": (
        "from", "to", "kind", "r_pu", "x_pu", "b_pu", "tap_ratio", "phase_shift_deg", "rate_a_mva", "in_service",
    ),
    "generators": (
        "bus", "p_mw", "q_mvar", "vm_setpoint_pu", "p_min_mw", "p_max_mw", "q_min_mvar", "q_max_mvar", "in_service",
    ),
    "loads": ("bus", "p_mw", "q_mvar", "in_service"),
    "shunts": ("bus", "g_mw", "b_mvar", "in_service"),
}  # fmt: skip


def _from_bytes(columns: Mapping[str, Any], key: str) -> Table:
    """A table of the engine as new arrays."""
    out = Table()
    for name in _ORDER[key]:
        if name == "index":
            out[name] = np.arange(1, len(columns["in_service"]) + 1)
        elif name == "kind":
            out[name] = np.array(columns[name])
        else:
            kind = {"id": np.int64, "bus": np.int64, "from": np.int64, "to": np.int64, "in_service": bool}.get(name, float)
            out[name] = np.frombuffer(columns[name], dtype=kind).copy()
    return out


def _columns(rows: list[dict[str, Any]]) -> Table:
    names = dict.fromkeys(k for row in rows for k in row)
    table = Table()
    for name in names:
        values = [row.get(name) for row in rows]
        missing: Any = "" if any(isinstance(v, str) for v in values) else np.nan
        table[name] = np.array([missing if v is None else v for v in values])
    return table


# Last, because the module builds on the names above.
from . import matrices  # noqa: E402
