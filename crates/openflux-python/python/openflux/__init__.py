"""OpenFlux power-flow engine.

>>> import openflux
>>> net = openflux.load("case14.m")          # MATPOWER case or openflux.network JSON
>>> result = openflux.solve(net)              # AC power flow
>>> result.buses["vm_pu"]                     # NumPy arrays, in network order
>>> openflux.maximum_loading(net).lambda_max  # continuation power flow

Every result keeps the JSON document the engine produced in ``document``; its
fields and units are specified in ``spec/formats.md`` of the repository. A
result that did not converge has no values: reading them raises
:class:`NotConvergedError`.
"""

from __future__ import annotations

import json
import os
from collections.abc import Mapping
from typing import Any

import numpy as np

from ._openflux import NativeNetwork, __version__

__all__ = [
    "ContinuationResult",
    "Network",
    "NotConvergedError",
    "PowerFlowResult",
    "__version__",
    "check",
    "convert",
    "load",
    "maximum_loading",
    "solve",
]


class NotConvergedError(RuntimeError):
    """Values were read from a result that has none. ``status`` says why."""

    def __init__(self, status: str, message: str) -> None:
        super().__init__(f"{status}: {message}")
        self.status = status


class Network:
    """An immutable network. To change one, edit ``to_dict()`` and use ``from_dict``."""

    __slots__ = ("_native",)

    def __init__(self, native: NativeNetwork) -> None:
        self._native = native

    @classmethod
    def from_file(cls, path: str | os.PathLike[str]) -> Network:
        """Read a ``.m`` (MATPOWER) or ``.json`` (openflux.network) file."""
        return cls(NativeNetwork.from_file(os.fspath(path)))

    @classmethod
    def from_json(cls, text: str) -> Network:
        """Parse the text of an openflux.network document."""
        return cls(NativeNetwork.from_json(text))

    @classmethod
    def from_dict(cls, document: Mapping[str, Any]) -> Network:
        """Build a network from an openflux.network document."""
        return cls.from_json(json.dumps(document, allow_nan=False, default=_number))

    @classmethod
    def from_matpower(cls, text: str, name: str = "") -> Network:
        """Parse the text of a MATPOWER case; ``name`` is used if it has none."""
        return cls(NativeNetwork.from_matpower(text, name))

    @property
    def name(self) -> str:
        return self._native.name

    @property
    def base_mva(self) -> float:
        return self._native.base_mva

    def to_json(self) -> str:
        """The openflux.network document as JSON text."""
        return self._native.to_json()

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

    __slots__ = ("_tables", "document")

    def __init__(self, document: dict[str, Any]) -> None:
        self.document = document
        self._tables: dict[str, dict[str, np.ndarray]] = {}

    @property
    def status(self) -> str:
        """``"converged"`` or the reason why there is no solution."""
        return self.document["status"]

    @property
    def converged(self) -> bool:
        return self.status == "converged"

    @property
    def summary(self) -> dict[str, Any]:
        return self._get("summary")

    @property
    def reproducibility(self) -> dict[str, Any] | None:
        """Engine version, effective options and network hash."""
        return self.document.get("reproducibility")

    def _get(self, key: str) -> Any:
        if not self.converged:
            raise NotConvergedError(self.status, self.document["error"]["message"])
        return self.document[key]

    def _table(self, key: str) -> dict[str, np.ndarray]:
        if key not in self._tables:
            self._tables[key] = _columns(self._get(key))
        return self._tables[key]


class PowerFlowResult(_Result):
    """An openflux.powerflow-result document with its element tables as arrays.

    ``buses``, ``generators`` and ``branches`` map column names to arrays in
    network order, ready for ``pandas.DataFrame(result.buses)``.
    """

    __slots__ = ()

    @property
    def buses(self) -> dict[str, np.ndarray]:
        return self._table("buses")

    @property
    def generators(self) -> dict[str, np.ndarray]:
        return self._table("generators")

    @property
    def branches(self) -> dict[str, np.ndarray]:
        """``loading_percent`` is NaN where a branch has no rating or is out of service."""
        table = self._table("branches")
        # The engine omits the field where it does not apply, so it may be in no row.
        table.setdefault("loading_percent", np.full(len(self.document["branches"]), np.nan))
        return table

    @property
    def iterations(self) -> int:
        return self._get("convergence")["iterations"]

    @property
    def notices(self) -> list[dict[str, str]]:
        """For example enforced or violated reactive limits."""
        return self._get("notices")

    def __repr__(self) -> str:
        return f"<openflux.PowerFlowResult {self.document.get('case')!r}: {self.status}>"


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
    def buses(self) -> dict[str, np.ndarray]:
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


def load(path: str | os.PathLike[str]) -> Network:
    """Read a ``.m`` (MATPOWER) or ``.json`` (openflux.network) file."""
    return Network.from_file(path)


def convert(
    source: str | os.PathLike[str], target: str | os.PathLike[str] | None = None
) -> dict[str, Any]:
    """Convert a case file to an openflux.network document, and write it to ``target``."""
    net = load(source)
    if target is not None:
        with open(target, "w", encoding="utf-8") as f:
            f.write(net.to_json() + "\n")
    return net.to_dict()


def check(network: Network) -> dict[str, Any]:
    """Validate a network; ``ok`` is false if it has errors, all findings are in ``issues``."""
    return json.loads(_native(network).check())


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
    exceed their reactive limits (AC only).
    """
    text = _native(network).solve(method, tolerance_pu, max_iterations, flat_start, enforce_q_limits)
    return PowerFlowResult(json.loads(text))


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


def _native(network: Network) -> NativeNetwork:
    if not isinstance(network, Network):
        raise TypeError(f"expected an openflux.Network, got {type(network).__name__}")
    return network._native


def _number(value: Any) -> Any:
    """Lets NumPy scalars into network documents."""
    if isinstance(value, np.generic):
        return value.item()
    raise TypeError(f"{type(value).__name__} is not allowed in a network document")


def _columns(rows: list[dict[str, Any]]) -> dict[str, np.ndarray]:
    names = dict.fromkeys(k for row in rows for k in row)
    return {
        name: np.array([np.nan if (v := row.get(name)) is None else v for row in rows]) for name in names
    }
