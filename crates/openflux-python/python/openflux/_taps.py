"""Transformers whose tap position changes over the time steps of a pandapower net.

pandapower's ``DiscreteTapControl`` moves a tap changer one position at a time until the voltage at its bus
is inside a band, and the next time step starts from the position in which the last one ended. That is a
sequence, but one that can be foreseen: the effect of a tap on the voltage hardly changes. So the
whole path is predicted, every state on it is solved in parallel, and where a voltage was not what the
prediction said the path is made again. It ends when every decision was made with a solved voltage, so the
result is that of the sequence itself and does not depend on the prediction.
"""

from __future__ import annotations

import copy
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

# How often the changers of a level can move in a time step, as in pandapower's run_control.
MOVES = 30


@dataclass(frozen=True)
class Changer:
    """A tap changer that holds a voltage."""

    element: tuple[str, int]
    #: Position of its bus in the solution.
    bus: int
    lower: float
    upper: float
    #: What a voltage below the band asks for: +1 or -1.
    raises: int
    low: float
    high: float
    level: float

    def move(self, voltage: float, position: float) -> int:
        """The next move, 0 inside the band, at the end of the range and without supply."""
        way = self.raises if voltage < self.lower else -self.raises if voltage > self.upper else 0
        if way == 0 or (position >= self.high if way > 0 else position <= self.low):
            return 0
        return way


def changers(net: Any, controllers: Iterable[Any], bus: Callable[[int], int]) -> list[Changer]:
    """The tap changers of ``DiscreteTapControl`` controllers; ``bus`` gives the position of a bus."""
    found: dict[tuple[str, int], Changer] = {}
    for control in controllers:
        control = copy.deepcopy(control)
        control.initialize_control(net)
        if control.nothing_to_do(net):
            continue
        names = ("trafobus", "vm_lower_pu", "vm_upper_pu", "tap_side_coeff", "tap_sign", "tap_min", "tap_max", "controlled")
        index = np.atleast_1d(control.element_index)
        columns = [np.broadcast_to(np.atleast_1d(getattr(control, name)), index.shape) for name in names]
        levels = np.atleast_1d(net.controller.level.at[control.index])
        if len(levels) != 1:
            raise ValueError(f"controller {control.index} (DiscreteTapControl) has several levels, which is not supported")
        for i, at, lower, upper, side, sign, low, high, used in zip(index.tolist(), *columns, strict=True):
            element = (str(control.element), int(i))
            if not used:
                continue
            if element in found:
                raise ValueError(f"{control.element} {i} has two DiscreteTapControl controllers")
            if not np.isfinite([lower, upper, low, high]).all():
                raise ValueError(f"the tap changer of {control.element} {i} needs tap_min, tap_max and a voltage band")
            raises = -1 if side * sign == 1 else 1
            found[element] = Changer(
                element, bus(int(at)), float(lower), float(upper), raises, float(low), float(high), float(levels[0])
            )
    return sorted(found.values(), key=lambda c: c.level)


def follow(
    units: Sequence[Changer],
    start: Sequence[float],
    steps: int,
    voltages: Callable[[np.ndarray, np.ndarray], tuple[np.ndarray, np.ndarray]],
    effect: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """The position of every tap changer at the end of every time step, and whether they came to rest.

    ``voltages(steps, positions)`` solves states, each a time step with the positions in a row,
    and gives the voltage at the bus of every changer and whether there is a solution. ``effect[k, j]`` is
    about what one position of changer ``j`` adds to the voltage of ``k``; it only saves time.
    """
    levels = sorted({u.level for u in units})
    groups = [[(k, u) for k, u in enumerate(units) if u.level == level] for level in levels]
    first = tuple(float(p) for p in start)
    #: For every step the voltages in the states solved so far, None without a solution.
    known: list[dict[tuple[float, ...], list[float] | None]] = [{} for _ in range(steps)]

    def solve(states: list[tuple[int, tuple[float, ...]]]) -> None:
        if not states:
            return
        found, solved = voltages(np.array([t for t, _ in states]), np.array([p for _, p in states]))
        for (t, position), row, ok in zip(states, found.tolist(), solved.tolist(), strict=True):
            known[t][position] = row if ok else None

    def guess(t: int, position: tuple[float, ...]) -> list[float] | None:
        """The voltages in a state that is not solved yet, from the nearest one that is."""
        near = [(sum(abs(a - b) for a, b in zip(position, p, strict=True)), p) for p, v in known[t].items() if v]
        if not near:
            return None
        at = min(near)[1]
        change = effect @ (np.array(position) - np.array(at))
        return (np.array(known[t][at]) + change).tolist()

    ends: list[tuple[float, ...]] = [first] * steps
    rest = np.ones(steps, dtype=bool)
    solve([(t, first) for t in range(steps)])
    begin = 0  # Everything before this step is final.
    while begin < steps:
        missing: dict[tuple[int, tuple[float, ...]], None] = {}
        position = ends[begin - 1] if begin else first
        for t in range(begin, steps):
            settled = True
            for group in groups:
                moves = 0
                while True:
                    if position in known[t]:
                        voltage = known[t][position]
                    else:
                        missing[t, position] = None
                        voltage = guess(t, position)
                    if voltage is None:
                        # Nothing to go by: the changers stay, as they do in a net without a solution.
                        settled = False
                        break
                    way = [(k, w) for k, u in group if (w := u.move(voltage[k], position[k]))]
                    if not way:
                        break
                    moves += 1
                    new = list(position)
                    for k, w in way:
                        new[k] += w
                    position = tuple(new)
                    if moves > MOVES:  # pandapower also moves once more before it gives up
                        settled = False
                        break
                if not settled:
                    break
            ends[t], rest[t] = position, settled
        if not missing:
            break
        begin = next(iter(missing))[0]
        solve(list(missing))
    return np.array(ends, dtype=float).reshape(steps, len(units)), rest
