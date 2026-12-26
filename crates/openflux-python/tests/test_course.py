"""The numbers in the exercises of the course, computed again with formulas and with the engine."""

import copy
import math
import re
from pathlib import Path

import numpy as np
import openflux
import pytest
from openflux.matrices import admittance

ROOT = Path(__file__).resolve().parents[3]
CHAPTER = ROOT / "content/learn/power-flow-fundamentals/chapters/exercises.md"
CASES = ROOT / "validation/cases/pglib"
pytestmark = pytest.mark.skipif(not CHAPTER.exists(), reason="needs the repository")


def exercise(number):
    """The text of one exercise, as one line."""
    text = CHAPTER.read_text(encoding="utf-8")
    parts = re.split(r"^::::example\[(\d+)\. ", text, flags=re.M)
    return " ".join(dict(zip(map(int, parts[1::2]), parts[2::2]))[number].split())


def says(number, *values):
    text = exercise(number)
    for value in values:
        assert re.search(rf"(?<![\d.]){re.escape(value)}(?!\d|\.\d)", text), f"exercise {number} does not say {value}"


def two_bus(branches, load=None):
    """A slack bus at 1 pu and a load bus, joined by (r, x, b, tap) in pu."""
    return openflux.Network.from_dict(
        {
            "format": "openflux.network",
            "version": 0,
            "name": "exercise",
            "base_mva": 100.0,
            "buses": [{"id": 1, "kind": "slack", "base_kv": 1.0}, {"id": 2, "kind": "pq", "base_kv": 1.0}],
            "branches": [{"from": 1, "to": 2, "r_pu": r, "x_pu": x, "b_pu": b, "tap_ratio": tap} for r, x, b, tap in branches],
            "generators": [{"bus": 1, "p_mw": 0.0, "vm_setpoint_pu": 1.0}],
            "loads": [{"bus": 2, "p_mw": load[0], "q_mvar": load[1]}] if load else [],
            "shunts": [],
        }
    )


def voltage(net):
    result = openflux.solve(net)
    assert result.converged
    return result.buses["vm_pu"][1], result.buses["va_deg"][1]


def test_cable_and_transformer():
    r, x, xt = 8 * 0.12 / 2.25, 8 * 0.10 / 2.25, 0.12 * 100 / 40
    drop = r * 0.10 + (x + xt) * 0.03
    b, c = 2 * drop - 1, (r**2 + (x + xt) ** 2) * (0.10**2 + 0.03**2)
    exact = (-b + math.sqrt(b * b - 4 * c)) / 2
    assert voltage(two_bus([(r, x + xt, 0, 1)], (10, 3)))[0] == pytest.approx(math.sqrt(exact), abs=1e-7)
    says(1, f"{xt:.2f}", f"{r:.4f}", f"{x:.4f}", f"{x + xt:.4f}", f"{drop:.4f}", f"{1 - drop:.3f}", f"{-b:.4f}", f"{c:.5f}")
    says(1, f"{exact:.4f}", f"{math.sqrt(exact):.3f}", f"{15 * math.sqrt(exact):.2f}", f"{100 * (1 - drop - math.sqrt(exact)):.1f}")


def test_power_factor():
    before, after = (math.tan(math.acos(f)) for f in (0.90, 0.98))
    current = 10e6 / (math.sqrt(3) * 15e3 * 0.90)
    saved = 1 - (0.90 / 0.98) ** 2
    says(2, f"{current:.0f}", f"{before:.4f}", f"{10 * before:.2f}", f"{after:.4f}", f"{10 * after:.2f}")
    says(2, f"{10 * (before - after):.2f}", f"{current * 0.90 / 0.98:.0f}", f"{1 - saved:.3f}", f"{100 * saved:.1f}")


def test_unloaded_line():
    x, b, base = 60.0, 760e-6, 380**2 / 100
    v = voltage(two_bus([(0, x / base, b * base, 1)]))[0]
    assert v == pytest.approx(1 / (1 - x * b / 2), abs=1e-7)
    impedance = math.sqrt(x / b)
    says(3, f"{x * b / 2:.4f}", f"{v:.4f}", f"{380 * v:.1f}", f"{380**2 * b:.0f}", f"{380**2 * b / 2:.0f}")
    says(3, f"{impedance:.0f}", f"{380**2 / impedance:.0f}")


def test_parallel_transformers():
    net = two_bus([(0, 0.10, 0, 1), (0, 0.10, 0, 1.05)])
    v = voltage(net)[0]
    flow = -openflux.solve(net).branches["q_to_mvar"][0]
    current = (1 - 1 / 1.05) / 0.20
    assert flow == pytest.approx(100 * v * current)
    says(4, f"{1 / 1.05:.4f}", f"{v:.4f}", f"{current:.3f}", f"{flow:.1f}")
    pytest.importorskip("scipy")
    ybus = admittance(net).bus.toarray()
    assert np.allclose(ybus, 1j * np.array([[-10 - 10 / 1.05**2, 10 + 10 / 1.05], [10 + 10 / 1.05, -20]]))
    says(5, f"{-ybus[0, 0].imag:.3f}", f"{ybus[0, 1].imag:.3f}", f"{v:.4f}")


def test_unknowns():
    net = openflux.load(CASES / "pglib_opf_case118_ieee.m").to_dict()
    kinds = [b["kind"] for b in net["buses"]]
    pv, pq = kinds.count("pv"), kinds.count("pq")
    assert kinds.count("slack") == 1
    says(6, str(pv), str(pv + pq), str(pq), str(pv + 2 * pq), str(pv + 2 * pq + 5))


def test_newton_by_hand():
    y = 1 / (0.02 + 0.10j)
    g, b = y.real, y.imag
    angle, v = 0.0, 1.0
    says(7, f"{g:.4f}", f"{-b:.4f}")
    for step in range(3):
        p = g * v * v - v * (g * math.cos(angle) + b * math.sin(angle))
        q = -b * v * v - v * (g * math.sin(angle) - b * math.cos(angle))
        mismatch = np.array([p + 0.8, q + 0.3])
        if step == 2:
            says(7, f"{abs(mismatch).max():.4f}")
            break
        jacobian = np.array([[-q - b * v * v, p / v + g * v], [p - g * v * v, q / v - b * v]])
        change = np.linalg.solve(jacobian, -mismatch)
        if step == 1:
            says(7, f"{p:.4f}", f"{q:.4f}", *(f"{m:.4f}" for m in mismatch), *(f"{j:.4f}" for j in jacobian.flat))
        angle, v = angle + change[0], v + change[1]
        says(7, *(f"{c:.4f}" for c in change), f"{angle:.4f}", f"{v:.4f}")
    says(7, f"{math.degrees(angle):.2f}")
    exact = voltage(two_bus([(0.02, 0.10, 0, 1)], (80, 30)))
    says(7, f"{exact[0]:.5f}", f"{exact[1]:.3f}")


def test_line_limit_with_factors():
    ptdf = np.linalg.solve([[1 / 0.06 + 1 / 0.12, -1 / 0.12], [-1 / 0.12, 1 / 0.08 + 1 / 0.12]], np.eye(2))
    of_2, of_3 = (ptdf[0] - ptdf[1]) / 0.12
    says(8, f"{of_2:.3f}", f"{of_3:.3f}", f"{40 * of_2:.2f}", f"{(50 - 40 * of_2) / -of_3:.1f}", f"{of_2 / -of_3:.2f}")


def test_parallel_lines():
    y = np.array([10.0, 10.0, 5.0])

    def limit(lines):
        return 150 * lines.sum() / lines.max()

    after = [limit(np.delete(y, k)) for k in range(3)]
    says(9, f"{limit(y):.0f}", f"{after[0]:.0f}", f"{after[2]:.0f}", f"{100 * min(after) / limit(y):.0f}")


@pytest.mark.parametrize("factor", [1.0, 0.95])
def test_nose(factor):
    sine = math.sqrt(1 - factor**2)
    largest, v = factor / (2 * 0.20 * (1 + sine)), 1 / math.sqrt(2 * (1 + sine))
    found = openflux.maximum_loading(two_bus([(0, 0.20, 0, 1)], (100, 100 * sine / factor)))
    assert 1 + found.lambda_max == pytest.approx(largest, rel=1e-6)
    says(10, f"{largest:.2f}", f"{v:.3f}")
    if sine:
        says(10, f"{sine:.3f}", f"{100 * (1 - largest / 2.5):.0f}")


def test_energy_and_losses():
    load, hours = np.array([1, 0.60, 0.35]), np.array([2000, 4000, 2760])
    assert hours.sum() == 8760
    energy, factor, losses = 0.1 * load @ hours, load @ hours / 8760, 4e-3 * load**2 @ hours
    from_average = 4e-3 * factor**2 * 8760
    says(11, f"{energy:.1f}", f"{100 * factor:.1f}", f"{factor:.3f}", f"{losses:.1f}", f"{100 * losses / energy:.1f}")
    says(11, f"{from_average:.1f}", f"{100 * (1 - from_average / losses):.0f}")


def test_redispatch():
    says(12, f"{60 / 0.40:.0f}", f"{150 * 60 / 0.40:,.0f}", f"{150 * 60 / 0.40 * 70 / 1e6:.3f}", f"{150 * 60 / 0.60 * 70 / 1e6:.2f}")
    says(12, f"{150 * 60 / 0.40 * 70 - 1.2e6:,.0f}")


def test_load_growth_on_14_buses():
    case = openflux.load(CASES / "pglib_opf_case14_ieee.m").to_dict()

    def solve(factor, q_14=1.0):
        net = copy.deepcopy(case)
        for load in net["loads"]:
            load["p_mw"] *= factor
            load["q_mvar"] *= factor * (q_14 if load["bus"] == 14 else 1)
        result = openflux.solve(openflux.Network.from_dict(net))
        return result.buses["vm_pu"], result.branches["p_loss_mw"].sum()

    (_, base), (before, _), (v, losses), (compensated, _) = solve(1), solve(1.20), solve(1.21), solve(1.21, 0)
    assert v.min() < 0.95 <= before.min() and v.argmin() == 13
    says(13, "121", f"{v[13]:.4f}", f"{base:.1f}", f"{losses:.1f}", f"{100 * (losses / base - 1):.0f}", f"{compensated[13]:.3f}")


def test_screening_with_reactive_limits():
    """The security chapter: which outages have no solution depends on the limit of the slack generator."""
    text = (CHAPTER.parent / "security.md").read_text(encoding="utf-8")
    case = openflux.load(CASES / "pglib_opf_case14_ieee.m").to_dict()

    def outcomes(net):
        outages = openflux.screen(openflux.Network.from_dict(net), enforce_q_limits=True).outages
        unsolved = np.isnan(np.asarray(outages["vm_min_pu"], dtype=float))
        return outages, unsolved

    outages, unsolved = outcomes(case)
    violated = np.asarray(outages["voltage_violations"]) + np.asarray(outages["overloads"]) > 0
    assert f"| No solution found | 0 | {unsolved.sum()} |" in text
    assert f"| New violations | 3 | {(violated & ~unsolved).sum()} |" in text
    assert f"| Secure | 17 | {(~violated & ~unsolved).sum()} |" in text
    ends = [f"{case['branches'][i]['from']}-{case['branches'][i]['to']}" for i in np.flatnonzero(unsolved)]
    assert f"outages of branches {', '.join(ends[:-1])} and {ends[-1]}." in text
    (slack,) = [b["id"] for b in case["buses"] if b["kind"] == "slack"]
    for generator in case["generators"]:
        if generator["bus"] == slack:
            generator.update(q_min_mvar=-1e4, q_max_mvar=1e4)
    _, unsolved = outcomes(case)
    first = case["branches"][int(np.flatnonzero(unsolved)[0])]
    assert unsolved.sum() == 1 and (first["from"], first["to"]) == (1, 2)


def test_weak_spot_on_30_buses():
    net = openflux.load(CASES / "pglib_opf_case30_ieee.m")
    base, outages = openflux.solve(net).branches, openflux.screen(net).outages
    name = [f"{f}-{t}" for f, t in zip(base["from"], base["to"])]
    worst = int(np.nanargmin(outages["vm_min_pu"]))
    assert outages["vm_min_bus"][worst] == 30
    says(14, name[worst], f"{outages['vm_min_pu'][worst]:.3f}")
    (cut,) = np.flatnonzero(outages["lost_load_mw"] > 0)
    assert outages["lost_buses"][cut] == (26,)
    says(14, name[cut], f"{outages['lost_load_mw'][cut]:.1f}")
    says(14, f"{sum(x['p_mw'] for x in net.to_dict()['loads'] if x['bus'] in (25, 26, 27, 29, 30)):.1f}")
    assert name[int(base["loading_percent"].argmax())] == "1-2"
    says(14, f"{base['loading_percent'].max():.0f}")
