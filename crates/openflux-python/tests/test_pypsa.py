"""Power flows of PyPSA networks, checked against PyPSA's own ``n.pf()``."""

import logging
import warnings

import numpy as np
import openflux
import pytest

pypsa = pytest.importorskip("pypsa")
import pandas as pd  # noqa: E402
from openflux.pypsa import from_pypsa, pf, screen  # noqa: E402

warnings.filterwarnings("ignore", module="pypsa")
logging.getLogger("pypsa").setLevel("ERROR")

RESULTS = {
    "buses": ("p", "q", "v_ang", "v_mag_pu"),
    "generators": ("p", "q"),
    "loads": ("p", "q"),
    "storage_units": ("p", "q"),
    "stores": ("p", "q"),
    "shunt_impedances": ("p", "q"),
    "lines": ("p0", "q0", "p1", "q1"),
    "transformers": ("p0", "q0", "p1", "q1"),
    "links": ("p0", "p1", "p2"),
}


def build(hours=6, moving_voltage=False):
    """Two meshed areas joined by links, with every element that ``n.pf`` knows."""
    rng = np.random.default_rng(5)
    n = pypsa.Network()
    n.set_snapshots(pd.date_range("2030-01-01", periods=hours, freq="h"))
    for area, size in (("A", 12), ("B", 7)):
        for i in range(size):
            n.add("Bus", f"{area}{i}", v_nom=220.0, v_mag_pu_set=1.02 if i % 4 == 0 else 1.0)
            load = rng.uniform(10, 50) * (1 + 0.3 * np.sin(np.arange(hours) + i))
            n.add("Load", f"load {area}{i}", bus=f"{area}{i}", p_set=load, q_set=load / 4)
        for i in range(size):
            for k in (1, 3):
                n.add(
                    "Line", f"{area}{i}-{k}", bus0=f"{area}{i}", bus1=f"{area}{(i + k) % size}",
                    r=rng.uniform(1, 3), x=rng.uniform(8, 25), b=8e-5, g=2e-6 * (i % 2), s_nom=250,
                )  # fmt: skip
    n.add("Line", "typed", bus0="A0", bus1="A6", length=60, type="Al/St 240/40 4-bundle 380.0", s_nom=900)
    n.add("Line", "off", bus0="A1", bus1="A7", x=5, active=False)
    # Transformers: both models, taps at both sides, a phase shift, a standard type.
    n.add("Bus", ["low 0", "low 1", "low 2"], v_nom=110.0)
    common = {"s_nom": 200, "x": 0.12, "r": 0.004, "b": 0.01, "g": 0.002}
    n.add("Transformer", "t", bus0="A2", bus1="low 0", tap_ratio=1.03, **common)
    n.add("Transformer", "lv tap", bus0="A3", bus1="low 1", tap_ratio=0.97, tap_side=1, **common)
    n.add("Transformer", "pi", bus0="low 0", bus1="low 1", model="pi", phase_shift=4, **common)
    n.add("Transformer", "typed", bus0="A5", bus1="low 2", type="160 MVA 380/110 kV", tap_position=2)
    n.add("Load", ["town 0", "town 2"], bus=["low 0", "low 2"], p_set=[30, 20], q_set=[5, 8])
    n.add("ShuntImpedance", ["reactor", "capacitor"], bus=["A4", "low 1"], g=[1e-6, 0], b=[-2e-4, 1e-3])

    p = rng.uniform(60, 90, (hours, 3))
    n.add("Generator", "slack A", bus="A0", control="Slack", p_nom=300, p_set=100)
    n.add("Generator", ["pv 4", "pv 8", "also 8"], bus=["A4", "A8", "A8"], control="PV", p_nom=150, q_set=3,
          p_set=pd.DataFrame(p, n.snapshots, ["pv 4", "pv 8", "also 8"]))  # fmt: skip
    n.add("Generator", "wind", bus="A5", p_nom=80, p_set=p[:, 0] / 2, q_set=p[:, 1] / 10)
    n.add("Generator", "B", bus="B0", p_nom=200, p_set=120)
    n.add("Generator", "idle", bus="B2", p_nom=50, p_set=40, active=False)
    n.add("StorageUnit", "pumped", bus="B3", p_nom=50, p_set=np.linspace(-30, 30, hours), q_set=2)
    n.add("Store", "tank", bus="B4", p_set=5)
    n.add("Link", "hvdc", bus0="A9", bus1="B5", efficiency=0.97, p_nom=100, p_set=np.linspace(-20, 60, hours))
    n.add("Bus", ["heat", "remote"], carrier=["heat", "AC"])
    n.add("Link", "chp", bus0="B1", bus1="B6", bus2="heat", efficiency=0.4, efficiency2=0.5, p_set=10)
    n.add("Generator", "boiler", bus="heat", p_nom=20, p_set=3)
    n.add("Load", "homes", bus="heat", p_set=12)
    n.add("Generator", ["diesel", "sun"], bus="remote", p_nom=[10, 30], p_set=[1, 3])
    n.add("Load", "island", bus="remote", p_set=9, q_set=2)
    if moving_voltage:
        n.buses_t.v_mag_pu_set["A4"] = np.where(np.arange(hours) % 2, 1.03, 1.01)
    return n


def assert_same(ours, theirs, atol=1e-6):
    for component, attributes in RESULTS.items():
        for attribute in attributes:
            expected = getattr(theirs, component + "_t")[attribute]
            found = getattr(ours, component + "_t")[attribute]
            pd.testing.assert_frame_equal(
                found, expected, check_dtype=False, check_column_type=False, check_freq=False,
                rtol=0, atol=atol, obj=f"{component}.{attribute}",
            )


@pytest.mark.parametrize("moving_voltage", [False, True])
@pytest.mark.parametrize(
    "options",
    [
        {},
        {"distribute_slack": True},
        {"distribute_slack": True, "slack_weights": "p_nom"},
    ],
    ids=["slack", "by dispatch", "by size"],
)
def test_equal_to_pypsa(options, moving_voltage):
    ours, theirs = build(moving_voltage=moving_voltage), build(moving_voltage=moving_voltage)
    if options:
        for n in (ours, theirs):  # see test_an_inactive_generator_supplies_nothing
            n.remove("Generator", "idle")
    info = pf(ours, x_tol=1e-9, **options)
    reference = theirs.pf(x_tol=1e-9, **options)
    if options.get("slack_weights") == "p_nom":
        # PyPSA 1.4 has NaN for the generators of single buses here.
        single = ["boiler", "diesel", "sun"]
        assert theirs.generators_t.p[single].isna().all(axis=None)
        theirs.generators_t.p[single] = [7.0, 1 + 5 / 4, 3 + 5 * 3 / 4]
    assert info["converged"].all(axis=None)
    assert set(info["converged"]) == set(reference.converged) == set(info["n_iter"])
    assert_same(ours, theirs)
    # Kirchhoff, from the tables alone: what the generators add is what the rest takes.
    supplied = ours.generators_t.p.sum(axis=1) + ours.storage_units_t.p.sum(axis=1) + ours.stores_t.p["tank"]
    used = ours.loads_t.p.sum(axis=1) + sum(
        t.sum(axis=1)
        for t in (
            ours.lines_t.p0, ours.lines_t.p1, ours.transformers_t.p0, ours.transformers_t.p1,
            ours.links_t.p0, ours.links_t.p1, ours.links_t.p2, ours.shunt_impedances_t.p,
        )
    )  # fmt: skip
    np.testing.assert_allclose(supplied, used, atol=1e-6)


def test_some_snapshots_leave_the_others_alone():
    ours, theirs = build(), build()
    for n, solve in ((ours, pf), (theirs, lambda n, s, **k: n.pf(s, **k))):
        solve(n, n.snapshots[1:3], x_tol=1e-9)
        solve(n, n.snapshots[4], x_tol=1e-9)
    assert_same(ours, theirs)
    with pytest.raises(ValueError, match="no snapshot"):
        pf(ours, "2031-01-01")


@pytest.mark.parametrize("distribute_slack", [False, True])
def test_an_inactive_generator_supplies_nothing(distribute_slack):
    # PyPSA 1.4 gives it a share of a distributed slack.
    n = build(2)
    pf(n, distribute_slack=distribute_slack)
    assert (n.generators_t.p["idle"] == 0).all() and (n.generators_t.p["B"] != 120).all()


def test_a_snapshot_without_a_solution_is_nan():
    n = build()
    n.loads_t.p_set.loc[n.snapshots[2], "load B2"] = 1e5
    with pytest.warns(UserWarning, match=r"1 of \d+ snapshots have no solution"):
        info = pf(n)
    failed = ~info["converged"]
    assert failed.to_numpy().sum() == 1 and failed.loc[n.snapshots[2]].any()
    assert n.buses_t.v_mag_pu.loc[n.snapshots[2], ["B0", "B1"]].isna().all()
    assert n.buses_t.v_mag_pu.loc[n.snapshots[2], "A1"] > 0.9
    assert n.buses_t.v_mag_pu.drop(n.snapshots[2]).notna().all(axis=None)


@pytest.mark.parametrize("hour", [0, 5])
def test_one_snapshot_as_a_network(hour):
    n = build()
    case = from_pypsa(n, n.snapshots[hour])
    result = openflux.solve(case.network, tolerance_pu=1e-11)
    n.pf(x_tol=1e-9)
    at = n.snapshots[hour]
    row = {number: i for i, number in enumerate(result.buses["id"])}
    order = [row[number] for number in case.buses]
    vm = n.buses_t.v_mag_pu.loc[at, case.buses.index]
    np.testing.assert_allclose(result.buses["vm_pu"][order], vm, atol=1e-8)
    assert case.branches[0] == ("Line", "A0-1") and len(case.branches) == len(result.branches["from"])
    # The conductance of branches is in the shunts, so compare one without.
    k = list(case.branches).index(("Line", "A0-1"))
    assert result.branches["p_from_mw"][k] == pytest.approx(n.lines_t.p0.at[at, "A0-1"], abs=1e-6)
    assert case.network.to_dict()["branches"][k]["rate_a_mva"] == 250
    assert any("left out" in note for note in case.notes)
    screening = openflux.screen(case.network)
    assert screening.summary["outages"] == len(case.branches)


def test_after_an_optimisation():
    n = build(3)
    n.generators["marginal_cost"] = range(len(n.generators))
    n.generators.loc[["B", "slack A"], "p_nom"] = 2000
    for name in ("generators", "links", "storage_units", "stores"):  # nothing is planned yet
        getattr(n, name)["p_set"] = np.nan
        table = getattr(n, name + "_t")
        table["p_set"] = table["p_set"].iloc[:, :0]
    n.links["p_nom"] = 100
    n.lines["s_nom"] = 5000
    n.transformers["s_nom"] = 5000
    status, _ = n.optimize(log_to_console=False)
    assert status == "ok"
    n.optimize.fix_optimal_dispatch()
    planned = n.generators_t.p.copy()
    assert pf(n, distribute_slack=True)["converged"].all(axis=None)
    # Only the losses are added to the plan.
    added = (n.generators_t.p - planned).sum(axis=1) / planned.sum(axis=1)
    assert ((added > 0) & (added < 0.1)).all()


def test_what_is_not_supported_says_so():
    n = build()
    before = n.buses_t.v_mag_pu.copy()
    with pytest.raises(ValueError, match="slack_weights"):
        pf(n, distribute_slack=True, slack_weights={"0": {"B": 1.0}})
    n.generators.p_nom = 0.0
    with pytest.raises(ValueError, match="are zero"):
        pf(n, distribute_slack=True, slack_weights="p_nom")
    pd.testing.assert_frame_equal(n.buses_t.v_mag_pu, before)
    n.add("Bus", ["dc 0", "dc 1"], carrier="DC")
    n.add("Line", "dc", bus0="dc 0", bus1="dc 1", r=1.0, x=0.1)
    with pytest.raises(ValueError, match="not AC"):
        pf(n)
    with pytest.raises(ValueError, match="no line or transformer"):
        empty = pypsa.Network()
        empty.add("Bus", "alone")
        from_pypsa(empty)


def test_a_snapshot_prints_in_one_line():
    n = build()
    text = repr(from_pypsa(n, n.snapshots[0]))
    assert text.startswith("<PypsaCase ") and text.endswith(" notes>")
    assert "\n" not in text


def without_ends(hours=2, conductance=False):
    """The network without the parts that hang on a single branch, so that PyPSA can solve every outage."""
    n = build(hours)
    n.remove("Transformer", "typed")
    n.remove("Load", "town 2")
    n.remove("Bus", "low 2")
    n.remove("Generator", "idle")
    if not conductance:
        n.lines["g"] = 0.0
        n.transformers["g"] = 0.0
    return n


@pytest.mark.parametrize(
    ("distribute_slack", "conductance"), [(False, False), (True, False), (True, True)]
)
def test_outages_equal_pypsa_with_the_branch_out(distribute_slack, conductance):
    # The conductance of a branch is a shunt at its buses, which stays in an outage and is not
    # part of the loading. Half of it takes at most 0.05 MW at a line with a rating of 60 MW, and
    # 0.2 MW at a transformer of 200 MVA: 0.1 percentage points.
    atol, percent = (2e-5, 0.1) if conductance else (1e-8, 1e-5)
    n = without_ends(conductance=conductance)
    n.lines["s_nom"] = 60.0  # so that some outages overload something
    found = screen(n, distribute_slack=distribute_slack)
    assert list(found.outages.index.names) == ["snapshot", "component", "name"]
    assert len(found.outages) == 2 * (n.lines.active.sum() + len(n.transformers))
    assert 0 < found.outages.secure.sum() < len(found.outages)

    # The same with PyPSA alone: share the losses, take one branch out, solve again.
    reference = without_ends(conductance=conductance)
    reference.lines["s_nom"] = 60.0
    reference.pf(x_tol=1e-9, distribute_slack=distribute_slack)
    reference.generators_t.p_set = reference.generators_t.p.copy()

    def loadings():
        rows = {}
        for component, table in (("Line", reference.lines), ("Transformer", reference.transformers)):
            t = reference.c[component].dynamic
            s = np.maximum(np.hypot(t.p0, t.q0), np.hypot(t.p1, t.q1)) / table.s_nom * 100
            rows |= {(component, name): s[name] for name in s if table.active[name]}
        return pd.DataFrame(rows)

    before = loadings()
    solved = reference.buses.index[reference.buses.index != "remote"].drop("heat")
    for component, name in found.outages.loc[n.snapshots[0]].index[::3]:
        table = reference.c[component].static
        table.loc[name, "active"] = False
        assert reference.pf(x_tol=1e-9).converged.all(axis=None)
        after = loadings()
        voltage = reference.buses_t.v_mag_pu[solved]
        table.loc[name, "active"] = True
        for snapshot in n.snapshots:
            row = found.outages.loc[(snapshot, component, name)]
            assert row.max_loading_percent == pytest.approx(after.loc[snapshot].max(), abs=percent)
            assert row.max_loading_branch == after.loc[snapshot].idxmax()
            assert row.vm_min_pu == pytest.approx(voltage.loc[snapshot].min(), abs=atol)
            assert voltage.loc[snapshot, row.vm_min_bus] == pytest.approx(row.vm_min_pu, abs=atol)
            assert row.overloads == (after.loc[snapshot] > 100).sum()
            new = (after.loc[snapshot] > 100) & ~(before.loc[snapshot].reindex(after.columns) > 100)
            assert row.new_overloads == new.sum()
            assert set(new.index[new]) <= set(row.affected_branches)


def test_every_snapshot_is_that_of_the_converted_network():
    n = build(4, moving_voltage=True)
    n.generators_t.p_max_pu["wind"] = [0.2, 0.9, 0.5, 1.0]
    result = screen(n, distribute_slack=True)
    assert result.snapshots.index.equals(n.snapshots)
    for snapshot in n.snapshots:
        case = from_pypsa(n, snapshot, distribute_slack=True)
        alone = openflux.screen(case.network)
        rows = result.outages.loc[snapshot]
        assert list(rows.index) == list(case.branches)
        for column in ("max_loading_percent", "vm_min_pu", "missing_generation_mw", "secure", "lost_load_mw"):
            np.testing.assert_allclose(rows[column].astype(float), alone.outages[column].astype(float), atol=1e-7)
        assert result.snapshots.secure[snapshot] == alone.summary["secure"] == rows.secure.sum()
        assert result.snapshots.max_loading_percent[snapshot] == pytest.approx(alone.base["max_loading_percent"])
        # Little is left for the slack once the losses are shared.
        planned = case.network.to_dict()["generators"][0]["p_mw"]
        assert openflux.solve(case.network).generators["p_mw"][0] == pytest.approx(planned, abs=1e-4)
    # The town hangs on one transformer.
    town = result.outages.loc[(n.snapshots[0], "Transformer", "typed")]
    assert town.lost_buses == ("low 2",) and town.lost_load_mw == pytest.approx(20) and not town.secure


def test_a_snapshot_has_the_main_studies():
    n = build()
    case = from_pypsa(n, n.snapshots[2])
    assert case.solve().document == openflux.solve(case.network).document
    assert case.solve("dc").converged

    every = screen(n, n.snapshots[2]).outages.droplevel(0)
    pd.testing.assert_frame_equal(case.screen(), every)
    few = ["A0-1", ("Transformer", "t")]
    table = case.screen(few, lost_generation="slack")
    assert table.index.tolist() == [("Line", "A0-1"), ("Transformer", "t")]
    assert table.attrs["result"].summary["outages"] == 2

    room = case.capacity("load", buses=["B2", "A4", "low 2"], outages="branches", max_mw=2000)
    assert room.index.tolist() == ["B2", "A4", "low 2"]
    result = room.attrs["result"]
    np.testing.assert_array_equal(room.max_mw, result.buses["max_mw"])
    assert set(room.limit) & {"loading", "voltage"} and room.outage.notna().any()
    for name, row in room.iterrows():
        # A little more than that violates the limit named, in the outage named, and a little less none.
        for factor, holds in ((0.99, True), (1.02, False)):
            document = case.network.to_dict()
            document["loads"].append({"bus": int(case.buses[name]), "p_mw": factor * row.max_mw})
            if row.outage is not None:
                document["branches"][case.branches.get_loc(row.outage)]["in_service"] = False
            solved = openflux.solve(openflux.Network.from_dict(document), max_iterations=30)
            if row.limit == "loading":
                k = case.branches.get_loc(row.branch)
                assert (solved.branches["loading_percent"][k] <= 100) == holds
            elif row.limit == "voltage":
                assert row.limit_bus in case.buses.index
    assert len(case.capacity()) == len(case.buses)
    with pytest.raises(KeyError):
        case.capacity(buses=["nowhere"])
    with pytest.raises(ValueError, match="no branch"):
        case.screen(["nowhere"])


def test_a_choice_of_outages_and_snapshots():
    n = build(4)
    before = n.lines_t.p0.copy()
    some = screen(n, n.snapshots[1:3], ["A0-1", ("Transformer", "t")])
    assert some.outages.index.droplevel(0).unique().tolist() == [("Line", "A0-1"), ("Transformer", "t")]
    whole = screen(n).outages.loc[some.outages.index]
    pd.testing.assert_frame_equal(some.outages, whole)
    pd.testing.assert_frame_equal(n.lines_t.p0, before)  # no results in n
    for outages, message in ((["nope"], "no branch"), ("A0-1", "must be a list"), ([], "at least one"), (["off"], "in service")):
        with pytest.raises(ValueError, match=message):
            screen(n, outages=outages)
    with pytest.raises(ValueError, match="at least one snapshot"):
        screen(n, [])


@pytest.mark.parametrize("distribute_slack", [False, True])
def test_a_snapshot_without_a_solution_has_no_outages(distribute_slack):
    n = build(3)
    n.loads_t.p_set.loc[n.snapshots[1], "load B2"] = 1e5
    with pytest.warns(UserWarning, match="1 of 3 snapshots have no solution"):
        result = screen(n, distribute_slack=distribute_slack)
    assert (result.snapshots.status == "converged").tolist() == [True, False, True]
    assert n.snapshots[1] not in result.outages.index.get_level_values(0)
    none = screen(n, n.snapshots[1], distribute_slack=distribute_slack)
    assert len(none.outages) == 0 and "0 of 0 outages secure" in repr(none)
    if distribute_slack:
        with pytest.raises(ValueError, match="no solution"):
            from_pypsa(n, n.snapshots[1], distribute_slack=True)


def test_draws_a_network_at_its_coordinates():
    n = build(hours=1)
    places = from_pypsa(n).draw(coordinates=False).positions
    assert from_pypsa(n).draw().positions == places  # there are none
    n.buses["x"] = 4 + 0.3 * np.arange(len(n.buses))
    n.buses["y"] = 60 + 0.1 * np.arange(len(n.buses))
    case = from_pypsa(n)
    at = case.draw(openflux.solve(case.network)).positions
    first, second = (at[case.buses[bus]] for bus in n.buses.index[:2])
    # A degree of longitude is about half as long as one of latitude at 60 degrees north.
    assert second[1] - first[1] == pytest.approx(0.1)
    assert 0.12 < second[0] - first[0] < 0.153


def test_a_wrong_kind_of_network_says_where_to_go():
    n = build(hours=1)
    for function in (openflux.solve, openflux.load):
        with pytest.raises(TypeError, match=r"openflux\.pypsa\.pf\(n\)"):
            function(n)
    with pytest.raises(TypeError, match=r"expected a pypsa.Network, got openflux.Network"):
        pf(from_pypsa(n).network)


def test_the_order_of_the_buses_gives_their_names():
    n = build(hours=1)
    pf(n)
    case = from_pypsa(n)
    result = openflux.solve(case.network)
    assert case.buses.tolist() == list(range(1, len(case.buses) + 1)) == result.buses["id"].tolist()
    found = pd.Series(result.buses["vm_pu"], case.buses.index)
    np.testing.assert_allclose(found, n.buses_t.v_mag_pu.iloc[0][found.index], atol=1e-6)
