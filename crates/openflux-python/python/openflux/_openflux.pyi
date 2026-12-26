from os import PathLike
from typing import Any

__version__: str

class NativeNetwork:
    @staticmethod
    def from_file(path: str | PathLike[str]) -> NativeNetwork: ...
    @staticmethod
    def from_json(text: str) -> NativeNetwork: ...
    @staticmethod
    def from_matpower(text: str, name: str) -> NativeNetwork: ...
    @staticmethod
    def from_psse(text: str, name: str) -> NativeNetwork: ...
    @property
    def notes(self) -> list[str]: ...
    @property
    def places(self) -> list[list[float]] | None: ...
    @property
    def name(self) -> str: ...
    @property
    def base_mva(self) -> float: ...
    def counts(self) -> tuple[int, int, int, int, int]: ...
    def to_json(self) -> str: ...
    def to_matpower(self, comment: str) -> tuple[str, list[str]]: ...
    def to_psse(self, comment: str) -> tuple[str, list[str]]: ...
    def check(self) -> str: ...
    def diagnose(
        self,
        tolerance_pu: float,
        max_iterations: int,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> str: ...
    def solve(
        self,
        method: str,
        tolerance_pu: float,
        max_iterations: int,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> tuple[str, dict[str, dict[str, Any]] | None]: ...
    def with_dc_angles(self) -> NativeNetwork: ...
    def balance(
        self,
        tolerance_pu: float,
        max_iterations: int,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> tuple[NativeNetwork | None, str]: ...
    def solve_scenarios(
        self,
        count: int,
        load_p_mw: bytes | None,
        load_q_mvar: bytes | None,
        generator_p_mw: bytes | None,
        generator_vm_pu: bytes | None,
        branches: tuple[list[tuple[int, list[list[float]]]], list[int]] | None,
        outputs: list[str],
        threads: int,
        tolerance_pu: float,
        max_iterations: int,
        flat_start: bool,
        enforce_q_limits: bool,
        loading: str,
    ) -> tuple[list[str], list[int], dict[str, tuple[int, bytearray]]]: ...
    def solve_outages(
        self,
        outages: list[list[int]],
        outputs: list[str],
        threads: int,
        tolerance_pu: float,
        max_iterations: int,
        flat_start: bool,
        enforce_q_limits: bool,
        loading: str,
    ) -> tuple[tuple[list[str], list[int], dict[str, tuple[int, bytearray]]], list[float]]: ...
    def screen(
        self,
        outages: str,
        list: list[tuple[str | None, list[int], list[int]]] | None,
        lost_generation: str,
        method: str,
        threads: int,
        tolerance_pu: float,
        max_iterations: int,
        flat_start: bool,
        enforce_q_limits: bool,
        overload_percent: float,
        loading: str,
        outage_rating: str,
    ) -> tuple[str, list[int]]: ...
    def capacity(
        self,
        direction: str,
        buses: list[int] | None,
        q_per_p: float,
        max_mw: float | None,
        balance: str,
        outages: str,
        list: list[tuple[str | None, list[int], list[int]]] | None,
        overload_percent: float,
        loading: str,
        outage_rating: str,
        threads: int,
        tolerance_pu: float,
        max_iterations: int,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> str: ...
    def capacity_scenarios(
        self,
        count: int,
        load_p_mw: bytes | None,
        load_q_mvar: bytes | None,
        generator_p_mw: bytes | None,
        generator_vm_pu: bytes | None,
        branches: tuple[list[tuple[int, list[list[float]]]], list[int]] | None,
        direction: str,
        buses: list[int] | None,
        q_per_p: float,
        max_mw: float | None,
        balance: str,
        outages: str,
        list: list[tuple[str | None, list[int], list[int]]] | None,
        overload_percent: float,
        loading: str,
        outage_rating: str,
        threads: int,
        tolerance_pu: float,
        max_iterations: int,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> tuple[
        list[str], dict[str, tuple[int, bytearray]], list[int], list[tuple[list[int], list[int]]]
    ]: ...
    def screen_scenarios(
        self,
        count: int,
        load_p_mw: bytes | None,
        load_q_mvar: bytes | None,
        generator_p_mw: bytes | None,
        generator_vm_pu: bytes | None,
        branches: tuple[list[tuple[int, list[list[float]]]], list[int]] | None,
        outages: str,
        list: list[tuple[str | None, list[int], list[int]]] | None,
        lost_generation: str,
        method: str,
        threads: int,
        tolerance_pu: float,
        max_iterations: int,
        flat_start: bool,
        enforce_q_limits: bool,
        overload_percent: float,
        loading: str,
        outage_rating: str,
    ) -> tuple[list[str], dict[str, tuple[int, bytearray]], list[tuple[list[int], list[int]]]]: ...
    def solve_profile(
        self,
        profile: str,
        generation_follows_load: bool,
        threads: int,
        tolerance_pu: float,
        max_iterations: int,
        flat_start: bool,
        enforce_q_limits: bool,
    ) -> tuple[str, list[int]]: ...
    def network_at(self, profile: str, step: int, generation_follows_load: bool) -> NativeNetwork: ...
    def ptdf(self, branches: list[int], threads: int) -> bytearray: ...
    def lodf(self, outages: list[int], threads: int) -> bytearray: ...
    def bus_roles(self) -> tuple[list[int], list[int], list[int]]: ...
    def admittance(self) -> tuple[list[int], list[int], bytearray, list[int], bytearray]: ...
    def jacobian(
        self, vm_pu: list[float], va_rad: list[float]
    ) -> tuple[list[int], list[int], bytearray, list[int], list[int]]: ...
    def maximum_loading(
        self, direction: str, tolerance_pu: float, max_iterations: int, flat_start: bool
    ) -> str: ...
