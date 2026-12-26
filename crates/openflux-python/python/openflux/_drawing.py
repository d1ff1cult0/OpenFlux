"""Pictures of networks: places for the buses, and an SVG in the colours of openflux.eu."""

from __future__ import annotations

import math
from collections.abc import Collection, Mapping, Sequence
from html import escape
from typing import Any

import numpy as np

#: Places are found for up to this many buses; the time grows with the square.
MOST_BUSES = 3000
#: Up to these numbers of buses there is room for the values and for the numbers of the buses.
_VALUES, _NUMBERS = 30, 160
#: A line between neighbours is at most this long, in pixels, so that a small network stays small.
_LONGEST = 150.0
_MARGIN = 40.0

#: The IEEE 14-bus system as textbooks draw it, y downwards; as in web/src/engine/conventional.ts.
_IEEE_14 = {
    1: (8, 60), 2: (20, 90), 3: (60, 92), 4: (56, 62), 5: (26, 54), 6: (24, 30), 7: (76, 50),
    8: (94, 50), 9: (72, 34), 10: (58, 22), 11: (41, 18), 12: (8, 8), 13: (30, 6), 14: (66, 6),
}  # fmt: skip
_IEEE_14_LINES = {
    (1, 2), (1, 5), (2, 3), (2, 4), (2, 5), (3, 4), (4, 5), (4, 7), (4, 9), (5, 6), (6, 11), (6, 12),
    (6, 13), (7, 8), (7, 9), (9, 10), (9, 14), (10, 11), (12, 13), (13, 14),
}  # fmt: skip

_RED, _GREY, _BLUE = (179, 38, 30), (150, 150, 142), (13, 94, 166)
#: Above this loading in percent: colour, line width and what the legend says.
_LOADING = (
    (100.0, "#b3261e", 3.0, "over 100 %"),
    (90.0, "#d9772b", 2.4, "90 to 100 %"),
    (70.0, "#c9a227", 2.0, "70 to 90 %"),
    (-math.inf, "#a9a9a1", 1.4, "up to 70 %"),
)


def places(ids: Sequence[int], lines: Sequence[tuple[int, int]]) -> dict[int, tuple[float, float]]:
    """A place for every bus, y upwards, with neighbours at a distance of about 1."""
    known = {(min(line), max(line)) for line in lines}
    if len(ids) == 14 and set(ids) == set(_IEEE_14) and known == _IEEE_14_LINES:
        return {bus: (_IEEE_14[bus][0] / 18, -_IEEE_14[bus][1] / 27) for bus in ids}
    if len(ids) > MOST_BUSES:
        raise ValueError(f"no places are calculated for more than {MOST_BUSES} buses; give them with positions=")
    row = {bus: k for k, bus in enumerate(ids)}
    neighbours: list[set[int]] = [set() for _ in ids]
    for a, b in known:
        if a != b:
            neighbours[row[a]].add(row[b])
            neighbours[row[b]].add(row[a])
    islands = []
    seen: set[int] = set()
    for start in range(len(ids)):
        if start not in seen:
            island = sorted(_distances(start, neighbours))
            seen.update(island)
            islands.append(island)
    islands.sort(key=len, reverse=True)
    at = np.zeros((len(ids), 2))
    # The islands go next to each other, in rows about as wide as the picture should be.
    boxes = [_island(island, neighbours) for island in islands]
    wide = max(boxes[0][:, 0].max(initial=0), 1.6 * math.sqrt(sum((b[:, 0].max() + 1) * (b[:, 1].max() + 1) for b in boxes))) if boxes else 0
    x = y = tall = 0.0
    for island, box in zip(islands, boxes, strict=True):
        w, h = box.max(axis=0)
        if x > 0 and x + w > wide:
            x, y, tall = 0.0, y - tall - 1, 0.0
        at[island] = box + (x, y - h)
        x += w + 1
        tall = max(tall, h)
    return {bus: (float(at[k, 0]), float(at[k, 1])) for k, bus in enumerate(ids)}


def on_map(longitude: float, latitude: float, middle: float) -> tuple[float, float]:
    """A place on a map that is not stretched near the latitude ``middle``."""
    return longitude * math.cos(math.radians(middle)), latitude


def from_coordinates(
    document: Mapping[str, Any], known: Mapping[int, tuple[float, float]], toward: Mapping[int, tuple[float, float]] | None = None,
    hidden: Collection[int] = (),
) -> dict[int, tuple[float, float]] | None:
    """Places for all buses from the coordinates of some, or None if there are too few for that.

    Coordinates that are all degrees count as longitude and latitude. A bus in ``toward`` lies at an open
    switch: on its line, just before the place given. Any other bus goes between its neighbours, or next to one.
    """
    ids = [bus["id"] for bus in document["buses"] if bus["id"] not in hidden]
    points = np.array([*known.values(), *(toward or {}).values()], dtype=float).reshape(-1, 2)
    if len(known) < 2 or not np.ptp(points, axis=0).any():
        return None
    at = {bus: (float(x), float(y)) for bus, (x, y) in known.items()}
    ends = {bus: (float(x), float(y)) for bus, (x, y) in (toward or {}).items()}
    if (np.abs(points) <= (180, 85)).all():
        middle = float(points[:, 1].mean())
        at = {bus: on_map(*place, middle) for bus, place in at.items()}
        ends = {bus: on_map(*place, middle) for bus, place in ends.items()}
    neighbours: dict[int, set[int]] = {bus: set() for bus in ids}
    for branch in document.get("branches", []):
        if branch["from"] != branch["to"]:
            neighbours[branch["from"]].add(branch["to"])
            neighbours[branch["to"]].add(branch["from"])
    lengths = [math.dist(at[a], at[b]) for a in at for b in neighbours[a] if b in at]
    aside = 0.4 * (float(np.median(lengths)) if lengths else 0.0) or 0.02 * float(np.ptp(points, axis=0).max())
    while missing := [bus for bus in ids if bus not in at]:
        found = {}
        for k, bus in enumerate(missing):
            near = [at[other] for other in sorted(neighbours[bus]) if other in at]
            if not near:
                continue
            x, y = (sum(values) / len(near) for values in zip(*near, strict=True))
            if bus in ends:
                x, y = x + 0.8 * (ends[bus][0] - x), y + 0.8 * (ends[bus][1] - y)
            elif len(near) == 1:
                x, y = x + aside * math.cos(k * 2.399963), y + aside * math.sin(k * 2.399963)
            found[bus] = (x, y)
        if not found:
            return None
        at.update(found)
    return {bus: at[bus] for bus in ids}


def _distances(start: int, neighbours: Sequence[set[int]]) -> dict[int, int]:
    """The number of lines from one bus to every bus that it is connected with."""
    found = {start: 0}
    ring = [start]
    while ring:
        following = []
        for a in ring:
            for b in neighbours[a]:
                if b not in found:
                    found[b] = found[a] + 1
                    following.append(b)
        ring = following
    return found


def _island(island: Sequence[int], neighbours: Sequence[set[int]]) -> np.ndarray:
    """Places of connected buses, from (0, 0) up: distances in the picture follow those in the network.

    Stress majorization (Gansner, Koren and North, 2004), from the start of classical scaling.
    """
    n = len(island)
    if n == 1:
        return np.zeros((1, 2))
    row = {bus: k for k, bus in enumerate(island)}
    d = np.empty((n, n))
    for k, bus in enumerate(island):
        for other, steps in _distances(bus, neighbours).items():
            d[k, row[other]] = steps

    squares = d**2
    centred = -0.5 * (squares - squares.mean(axis=0) - squares.mean(axis=1)[:, None] + squares.mean())
    turn = np.arange(n) * 2.399963  # directions that differ for all buses: the golden angle
    basis = np.column_stack([np.cos(turn), np.sin(turn)])
    for _ in range(60):
        basis, _r = np.linalg.qr(centred @ basis)
    at = basis * np.sqrt(np.abs(np.einsum("ij,ij->j", basis, centred @ basis)))
    # Buses at the end of lines from the same bus start at the same place, and could not leave it.
    at += 0.05 * np.column_stack([np.cos(turn), np.sin(turn)])

    np.fill_diagonal(d, 1.0)
    weight = d**-2
    np.fill_diagonal(weight, 0.0)
    laplacian = np.diag(weight.sum(axis=1)) - weight
    inverse = np.linalg.inv(laplacian + 1.0 / n) - 1.0 / n
    last = math.inf
    for _ in range(300):
        apart = np.sqrt(np.maximum(((at[:, None, 0] - at[None, :, 0]) ** 2) + ((at[:, None, 1] - at[None, :, 1]) ** 2), 1e-12))
        stress = float((weight * (apart - d) ** 2).sum())
        if last - stress < 1e-4 * stress:
            break
        last = stress
        pull = weight * d / apart
        at = inverse @ (pull.sum(axis=1)[:, None] * at - pull @ at)

    # The longer side is horizontal, with the first bus at the upper left.
    at -= at.mean(axis=0)
    _values, axes = np.linalg.eigh(at.T @ at)
    at = at @ axes[:, ::-1]
    at *= np.where(at[0] * (1, -1) > 0, -1.0, 1.0)
    return at - at.min(axis=0)


def _mix(value: float, low: float, high: float) -> str:
    """The colour of a voltage: red at its lower limit, blue at the upper one."""
    if value < 1:
        end, t = _RED, (1 - value) / max(1 - low, 1e-9)
    else:
        end, t = _BLUE, (value - 1) / max(high - 1, 1e-9)
    t = min(max(t, 0.0), 1.0)
    return "#" + "".join(f"{round(g + (e - g) * t):02x}" for g, e in zip(_GREY, end, strict=True))


def draw(document: Mapping[str, Any], result: Any, positions: Mapping[int, tuple[float, float]], width: float) -> str:
    """The SVG of an openflux.network document, with the values of a power flow if there is one.

    Buses without a position are left out.
    """
    shown = [k for k, b in enumerate(document["buses"]) if b["id"] in positions]
    buses, branches = [document["buses"][k] for k in shown], document.get("branches", [])
    n = len(buses)
    small = min(1.0, max(0.35, (120 / max(n, 1)) ** 0.5))
    xy = np.array([positions[b["id"]] for b in buses], dtype=float).reshape(-1, 2)
    if not np.isfinite(xy).all():
        raise ValueError("positions must be finite numbers")
    low, high = (xy.min(axis=0), xy.max(axis=0)) if n else (np.zeros(2), np.zeros(2))
    row = {b["id"]: k for k, b in enumerate(buses)}
    lengths = [float(np.hypot(*(xy[row[b["from"]]] - xy[row[b["to"]]]))) for b in branches]
    typical = float(np.median(lengths)) if lengths else 0.0
    room = width - 2 * _MARGIN
    span = np.maximum(high - low, 1e-9)
    # Not higher than wide.
    scale = min(room / span[0], room / span[1], _LONGEST / typical if typical > 0 else math.inf)
    w, h = np.maximum((high - low) * scale, 1.0) + 2 * _MARGIN
    w = max(w, min(width, 460.0))
    left = (w - (high[0] - low[0]) * scale) / 2
    px = np.column_stack([left + (xy[:, 0] - low[0]) * scale, _MARGIN + (high[1] - xy[:, 1]) * scale])

    ac = result is not None and result.document["method"] != "dc"
    voltage = np.asarray(result.buses["vm_pu"])[shown] if ac else None
    live = voltage > 0 if voltage is not None else np.zeros(n, dtype=bool)  # a bus on its own has none
    loading = result.branches["loading_percent"] if result is not None else np.full(len(branches), np.nan)
    flow = result.branches["p_from_mw"] if result is not None else None

    lines, marks, texts = [], [], []
    radius = [(7.5 if bus.get("kind") == "slack" else 5.5) * small for bus in buses]
    # Two pixels around a bus stay free, so that no number seems to be that of another bus.
    taken = [(x - r - 2, y - r - 2, x + r + 2, y + r + 2) for (x, y), r in zip(px.tolist(), radius, strict=True)] if n <= _NUMBERS else []
    percents: dict[Any, Any] = {}  # what is on the lines goes where the buses leave room
    for k in sorted(range(len(branches)), key=lambda k: -1.0 if np.isnan(loading[k]) else loading[k]):
        branch = branches[k]
        a, b = px[row[branch["from"]]], px[row[branch["to"]]]
        name = f"{branch['from']}-{branch['to']}" + (f" ({branch['name']})" if branch.get("name") else "")
        colour, thick, dash = "#a9a9a1", 1.4, ""
        title = f"{branch.get('kind', 'line')} {name}"
        if branch.get("in_service", True) is False:
            colour, dash, title = "#b9b9b2", ' stroke-dasharray="4 4"', title + ", out of service"
        else:
            if not np.isnan(loading[k]):
                _, colour, thick, _ = next(x for x in _LOADING if loading[k] > x[0])
                title += f", {loading[k]:.1f} % loaded"
            if flow is not None:
                title += f", {flow[k]:.1f} MW"
        lines.append(
            f'<line x1="{a[0]:.1f}" y1="{a[1]:.1f}" x2="{b[0]:.1f}" y2="{b[1]:.1f}" stroke="{colour}" '
            f'stroke-width="{thick * small:.2f}"{dash}><title>{escape(title)}</title></line>'
        )
        middle = (a + b) / 2
        if branch.get("kind") == "transformer" and n <= _NUMBERS:
            taken.append((middle[0] - 5.6, middle[1] - 3.4, middle[0] + 5.6, middle[1] + 3.4))
            for side in (-2.2, 2.2):
                marks.append(f'<circle cx="{middle[0] + side:.1f}" cy="{middle[1]:.1f}" r="3.4" fill="none" stroke="{colour}"/>')
        if n <= _VALUES and not np.isnan(loading[k]) and np.hypot(*(a - b)) > 46:
            down = 14 if branch.get("kind") == "transformer" else 3.5
            style = (f"{loading[k]:.0f} %", "middle", "#b3261e" if loading[k] > 100 else "#4d5156")
            choices = [[(*(a + t * (b - a) + (0, down)), *style)] for t in (0.5, 0.4, 0.6, 0.3, 0.7)]
            # Once for parallel circuits with the same loading.
            percents.setdefault((min(branch["from"], branch["to"]), max(branch["from"], branch["to"]), *style), choices)

    machines = {g["bus"] for g in document.get("generators", []) if g.get("in_service", True) is not False}
    for k, bus in enumerate(buses):
        x, y = px[k]
        r = radius[k]
        fill, edge, title = "#63676d", "#ffffff", f"bus {bus['id']}" + (f" ({bus['name']})" if bus.get("name") else "")
        outside = False
        if live[k]:
            lowest, highest = bus.get("vm_min_pu"), bus.get("vm_max_pu")
            low, high = -math.inf if lowest is None else lowest, math.inf if highest is None else highest
            fill = _mix(float(voltage[k]), 0.94 if lowest is None else lowest, 1.06 if highest is None else highest)
            outside = not low - 1e-9 <= voltage[k] <= high + 1e-9
            edge = "#b3261e" if outside else edge
            title += f", {voltage[k]:.4f} pu" + (", outside its limits" if outside else "")
        elif voltage is not None:
            fill, title = "#c9c9c1", title + ", without voltage"
        style = f'fill="{fill}" stroke="{edge}" stroke-width="{1.8 if outside else 1:.1f}"><title>{escape(title)}</title>'
        if bus["id"] in machines or bus.get("kind") == "slack":
            marks.append(f'<rect x="{x - r:.1f}" y="{y - r:.1f}" width="{2 * r:.1f}" height="{2 * r:.1f}" {style}</rect>')
        else:
            marks.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}" {style}</circle>')
        if n <= _NUMBERS:
            size = 11 if n <= 60 else 9
            choices = []
            for at, anchor in ((x + r + 2, "start"), (x - r - 2, "end")):
                number = (str(bus["id"]), anchor, "#1b1d1f", size, True)
                if n <= _VALUES and live[k]:
                    value = (at, y + r + 8, f"{voltage[k]:.3f}", anchor, "#b3261e" if outside else "#4d5156")
                    choices.append([(at, y - r, *number), value])
                else:
                    choices += [[(at, y - r, *number)], [(at, y + r + 0.7 * size, *number)]]
            texts += _place(choices, taken)
    for choices in percents.values():
        texts += _place(choices, taken)

    legend, height = _legend(w, h, result is not None and not np.isnan(loading).all(), voltage is not None)
    name = escape(str(document.get("name") or "network"))
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w:.0f}" height="{height:.0f}" viewBox="0 0 {w:.0f} {height:.0f}" '
        f'role="img" aria-label="Diagram of {name}, {n} buses" font-family="Helvetica, Arial, sans-serif">'
        f'<rect width="100%" height="100%" fill="#ffffff"/>{"".join(lines)}{"".join(marks)}{"".join(texts)}{legend}</svg>'
    )


def _place(choices: Sequence[Sequence[tuple[Any, ...]]], taken: list[tuple[float, float, float, float]]) -> list[str]:
    """The first of these choices of texts that covers nothing in ``taken``, or the one that covers least."""

    def box(x: float, y: float, text: str, anchor: str, _colour: str, size: int = 10, _bold: bool = False) -> tuple[float, float, float, float]:
        wide = 0.56 * size * len(text) + 3  # a digit of Helvetica is 0.56 of its size
        left = x - {"start": 0.0, "middle": 0.5, "end": 1.0}[anchor] * wide
        return left, y - 0.74 * size, left + wide, y

    def covered(texts: Sequence[tuple[Any, ...]]) -> float:
        boxes = [(box(*text), other) for text in texts for other in taken]
        return sum(max(0.0, min(a[2], b[2]) - max(a[0], b[0])) * max(0.0, min(a[3], b[3]) - max(a[1], b[1])) for a, b in boxes)

    best = min(choices, key=covered)
    taken += [box(*text) for text in best]
    return [_text(*text) for text in best]


def _text(x: float, y: float, text: str, anchor: str, colour: str, size: int = 10, bold: bool = False) -> str:
    """Text with a white edge, so that it can be read on top of a line."""
    return (
        f'<text x="{x:.1f}" y="{y:.1f}" font-size="{size}" text-anchor="{anchor}" fill="{colour}" stroke="#ffffff" '
        f'stroke-width="3" paint-order="stroke"{" font-weight=" + chr(34) + "600" + chr(34) if bold else ""}>{escape(text)}</text>'
    )


def _legend(w: float, h: float, loading: bool, voltage: bool) -> tuple[str, float]:
    """What the colours mean, below the diagram, and the height with it."""
    entries: list[tuple[float, str]] = [(70.0, '<rect x="0" y="-9" width="9" height="9" fill="#63676d"/><text x="14">generator</text>')]
    if loading:
        for _, colour, thick, label in reversed(_LOADING):
            entries.append((24 + 6.2 * len(label), f'<path d="M0 -4h16" stroke="{colour}" stroke-width="{thick}"/><text x="21">{label}</text>'))
    if voltage:
        dots = "".join(f'<circle cx="{4 + 12 * i}" cy="-4" r="4.5" fill="{c}"/>' for i, c in enumerate((_mix(0, 0.9, 1.1), _mix(1, 0.9, 1.1), _mix(2, 0.9, 1.1))))
        entries.append((170.0, f'{dots}<text x="38">voltage: low, 1 pu, high</text>'))
    x, y, out = 14.0, h + 14, []
    for size, content in entries:
        if x > 14 and x + size > w:
            x, y = 14.0, y + 18
        out.append(f'<g transform="translate({x:.0f} {y:.0f})">{content}</g>')
        x += size + 12
    return f'<g font-size="11" fill="#4d5156">{"".join(out)}</g>', y + 12
