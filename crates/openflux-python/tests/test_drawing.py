"""Pictures of networks."""

import re
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np
import openflux
import pytest

CASES = Path(__file__).parents[3] / "validation/cases/pglib"
SVG = "{http://www.w3.org/2000/svg}"


def shapes(drawing):
    """The titles of the lines and the buses of a drawing."""
    root = ET.fromstring(drawing.svg)
    titles = {tag: [e.findtext(f"{SVG}title") for e in root.iter(SVG + tag) if e.find(f"{SVG}title") is not None] for tag in ("line", "rect", "circle")}
    return titles["line"], titles["rect"] + titles["circle"]


def chain(n, **bus):
    return {
        "format": "openflux.network", "version": 0, "name": "a <chain> & more", "base_mva": 100,
        "buses": [{"id": 5 * k + 1, "kind": "slack" if k == 0 else "pq", "base_kv": 110, **bus} for k in range(n)],
        "branches": [{"from": 5 * k + 1, "to": 5 * k + 6, "r_pu": 0.0, "x_pu": 0.01} for k in range(n - 1)],
        "generators": [{"bus": 1, "p_mw": 0}], "loads": [{"bus": 5 * n - 4, "p_mw": 10}], "shunts": [],
    }  # fmt: skip


def test_draws_the_values_of_the_result(tmp_path):
    net = openflux.load("example:ieee118")
    result = openflux.solve(net)
    drawing = net.draw(result)
    lines, buses = shapes(drawing)
    assert len(lines) == 186 and len(buses) == 118
    assert any(t.startswith("line 69-77, 196.7 % loaded") for t in lines)
    lowest = result.buses["vm_pu"][list(result.buses["id"]).index(38)]
    assert f"bus 38, {lowest:.4f} pu" in buses
    # Over the rating: ten thick red lines, and one in the legend.
    assert drawing.svg.count('stroke="#b3261e" stroke-width="3') == 10 + 1
    assert drawing._repr_svg_() == drawing.svg and "118 buses" in repr(drawing)

    drawing.save(tmp_path / "net.svg")
    assert (tmp_path / "net.svg").read_text("utf-8") == drawing.svg
    with pytest.raises(ValueError, match=r"expected \.svg"):
        drawing.save(tmp_path / "net.png")


def test_draws_without_a_result_and_for_dc():
    net = openflux.load("example:ieee14")
    lines, buses = shapes(net.draw())
    assert "line 1-2" in lines and "bus 3" in buses and "%" not in " ".join(lines)
    dc = net.draw(openflux.solve(net, "dc")).svg
    assert "% loaded" in dc and "voltage:" not in dc


def test_neighbours_are_near_each_other():
    net = openflux.load("example:ieee118")
    at = net.draw().positions
    ids = list(at)
    xy = np.array([at[i] for i in ids])
    apart = np.linalg.norm(xy[:, None] - xy[None], axis=2)
    row = {bus: k for k, bus in enumerate(ids)}
    lines = [apart[row[b["from"]], row[b["to"]]] for b in net.to_dict()["branches"]]
    assert np.mean(lines) < 0.35 * apart[np.triu_indices(118, 1)].mean()
    assert apart[np.triu_indices(118, 1)].min() > 0.1
    # The same picture every time.
    assert net.draw().positions == at


def test_a_chain_is_a_straight_horizontal_line():
    at = np.array(list(openflux.Network.from_dict(chain(9)).draw().positions.values()))
    np.testing.assert_allclose(at[:, 0], np.arange(9), atol=0.05)
    np.testing.assert_allclose(at[:, 1], 0, atol=0.15)


def test_the_ieee_14_bus_system_has_its_usual_drawing():
    at = openflux.load("example:ieee14").draw().positions
    assert at[12][0] < at[13][0] < at[14][0] and at[12][1] > at[6][1] > at[1][1] > at[2][1]


def test_islands_and_buses_on_their_own_do_not_overlap():
    document = chain(4)
    document["buses"] += [{"id": 100 + k, "kind": "pq", "base_kv": 110} for k in range(3)]
    document["branches"][1]["in_service"] = False
    net = openflux.Network.from_dict(document)
    drawing = net.draw()
    lines, _ = shapes(drawing)
    assert "line 6-11, out of service" in lines and "stroke-dasharray" in drawing.svg
    at = np.array(list(drawing.positions.values()))
    apart = np.linalg.norm(at[:, None] - at[None], axis=2)
    assert apart[np.triu_indices(7, 1)].min() > 0.9


def test_positions_of_your_own():
    net = openflux.Network.from_dict(chain(3))
    at = {1: (4.0, 50.0), 6: (4.0, 51.0), 11: (5.0, 51.0)}
    drawing = net.draw(positions=at)
    assert drawing.positions == at
    found = {bus: float(y) for y, bus in re.findall(r'<circle cx="[\d.]+" cy="([\d.]+)"[^>]*><title>bus (\d+)', drawing.svg)}
    assert set(found) == {"6", "11"}
    # North is up: bus 1 is below bus 6.
    slack = float(re.search(r'<rect x="[\d.]+" y="([\d.]+)"[^>]*><title>bus 1<', drawing.svg)[1])
    assert slack > max(found.values())
    with pytest.raises(ValueError, match="no place for 1 of 3 buses, such as bus 11"):
        net.draw(positions={1: (0, 0), 6: (1, 1)})
    with pytest.raises(ValueError, match="finite"):
        net.draw(positions={**at, 1: (float("nan"), 0)})


def test_names_are_escaped_and_a_result_must_fit():
    net = openflux.Network.from_dict(chain(3, name='<b>"x"</b>'))
    ET.fromstring(net.draw(openflux.solve(net)).svg)
    with pytest.raises(ValueError, match="other buses or branches"):
        net.draw(openflux.solve(openflux.load("example:ieee14")))
    failed = openflux.solve(openflux.Network.from_dict({**chain(3), "loads": [{"bus": 11, "p_mw": 1e6}]}))
    with pytest.raises(openflux.NotConvergedError):
        net.draw(failed)


def test_small_and_large_networks():
    one = {**chain(1), "branches": [], "loads": []}
    assert len(shapes(openflux.Network.from_dict(one).draw())[1]) == 1
    big = openflux.Network.from_dict(chain(3001))
    with pytest.raises(ValueError, match="more than 3000 buses"):
        big.draw()
    assert len(shapes(big.draw(positions={5 * k + 1: (k, 0) for k in range(3001)}))[0]) == 3000


def test_solve_says_how_to_read_a_file():
    with pytest.raises(TypeError, match=r"openflux\.load\("):
        openflux.solve("grid.m")


@pytest.mark.parametrize("case, values", [("example:ieee14", 48), ("pglib_opf_case30_ieee.m", 101), ("example:ieee118", 118)])
def test_numbers_and_values_do_not_cover_each_other(case, values):
    net = openflux.load(case if case.startswith("example:") else CASES / case)
    root = ET.fromstring(net.draw(openflux.solve(net)).svg)
    boxes = []
    for e in root.iter(SVG + "text"):
        if e.get("stroke") is None:
            continue  # the legend
        x, y, size = (float(e.get(k)) for k in ("x", "y", "font-size"))
        wide = 0.56 * size * len(e.text)
        x -= {"start": 0, "middle": wide / 2, "end": wide}[e.get("text-anchor")]
        boxes.append((x, y - 0.72 * size, x + wide, y, e.text))
    assert len(boxes) == values
    for e in root.iter(SVG + "circle"):
        if e.find(f"{SVG}title") is not None:
            x, y, r = (float(e.get(k)) for k in ("cx", "cy", "r"))
            boxes.append((x - r, y - r, x + r, y + r, "a bus"))
    for k, a in enumerate(boxes):
        for b in boxes[:k]:
            apart = min(a[2], b[2]) <= max(a[0], b[0]) or min(a[3], b[3]) <= max(a[1], b[1])
            assert apart or a[4] == b[4] == "a bus", (a, b)


def test_parallel_circuits_have_one_number_unless_they_differ():
    document = chain(2)
    document["branches"] = [{**document["branches"][0], "rate_a_mva": mva} for mva in (20, 20, 8)]
    document["branches"][1] |= {"from": 6, "to": 1}
    net = openflux.Network.from_dict(document)
    svg = net.draw(openflux.solve(net)).svg
    found = {text: x for x, text in re.findall(r'<text x="([\d.]+)"[^>]*>(\d+ %)</text>', svg)}
    assert len(re.findall(r">\d+ %</text>", svg)) == len(set(found.values())) == 2
