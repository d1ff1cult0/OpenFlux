"""Time per N-1 outage: openflux.solve_outages, pandapower's compiled bulk analysis
(run_contingency_ls2g, single-threaded C++ of lightsim2grid) and a loop over runpp.

    pip install "pandapower[performance]==3.5.6"
    python crates/openflux-python/benchmarks/n_minus_1.py

The outages are lines whose loss does not split the network: all of them for the
bulk functions, the first ones for the loop, where every outage must give the
same voltages as OpenFlux. The time of runpp includes what it does besides
solving: building its internal model and the result tables.
"""

import logging
import platform
import time
import warnings
from importlib.metadata import version
from pathlib import Path

import numpy as np
import openflux
import pandapower as pp
from openflux.pandapower import to_pandapower
from pandapower.contingency import run_contingency_ls2g
from pandapower.toolbox import create_continuous_bus_index

warnings.filterwarnings("ignore")
logging.disable(logging.CRITICAL)
CASES = Path(__file__).resolve().parents[3] / "validation" / "cases" / "pglib"


def best(run, repeats=3):
    times = []
    for _ in range(repeats):
        start = time.perf_counter()
        run()
        times.append(time.perf_counter() - start)
    return min(times)


def lines_of(net):
    """Positions of the branches that to_pandapower writes as lines, in order."""
    doc = net.to_dict()
    kv = {b["id"]: b["base_kv"] for b in doc["buses"]}
    return [
        i
        for i, b in enumerate(doc["branches"])
        if b["kind"] == "line" and kv[b["from"]] == kv[b["to"]] and b["phase_shift_deg"] == 0
    ]


def main():
    print(platform.platform(), platform.machine(), "Python", platform.python_version())
    print({p: version(p) for p in ("openflux-engine", "pandapower", "numba", "lightsim2grid")})
    for case, count in (("case118_ieee", 40), ("case1354_pegase", 20)):
        net = openflux.load(CASES / f"pglib_opf_{case}.m")
        table = to_pandapower(net)
        positions = lines_of(net)
        ours = openflux.solve_outages(net, positions, tolerance_pu=1e-10)
        rows = np.flatnonzero(ours.status != "invalid_network")
        outages = [positions[r] for r in rows]
        for threads in (1, 0):
            t = best(lambda n=threads: openflux.solve_outages(net, outages, threads=n))
            label = "1 thread" if threads else "all processors"
            print(f"{case}  openflux, {label}: {1e3 * t / len(rows):.2f} ms", flush=True)

        create_continuous_bus_index(table)
        table.line["max_loading_percent"] = table.trafo["max_loading_percent"] = 100.0
        cases = {"line": {"index": list(rows)}}
        t = best(lambda: run_contingency_ls2g(table, cases))
        print(f"{case}  pandapower, run_contingency_ls2g: {1e3 * t / len(rows):.2f} ms", flush=True)

        rows = rows[:count]
        for solver in ("numba", "lightsim2grid"):
            options = {"numba": True, "lightsim2grid": solver == "lightsim2grid"}
            pp.runpp(table, **options)
            start = table.res_bus.copy()

            def loop(check=False, options=options, start=start):
                for r in rows:
                    table.line.at[r, "in_service"] = False
                    table.res_bus = start.copy()
                    pp.runpp(table, init="results", **options)
                    if check:
                        assert np.abs(table.res_bus.vm_pu - ours.vm_pu[r]).max() < 1e-6
                    table.line.at[r, "in_service"] = True

            loop(check=True)
            print(f"{case}  pandapower, runpp with {solver}: {1e3 * best(loop) / count:.2f} ms", flush=True)


if __name__ == "__main__":
    main()
