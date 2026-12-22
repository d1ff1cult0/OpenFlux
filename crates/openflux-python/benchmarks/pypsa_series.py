"""Time ``openflux.pypsa.pf(n)`` against PyPSA's own ``n.pf()`` on SciGRID-DE.

    pip install pypsa openflux-engine
    python pypsa_series.py [--hours 744]

The network is PyPSA's example of the German transmission grid (585 buses),
which PyPSA downloads. Its 24 hours are repeated with a made-up seasonal factor,
all generators control the voltage, and the dispatch is their availability
scaled to the load: enough for a realistic amount of work, not a study.
"""

import argparse
import logging
import time
import warnings

import numpy as np
import pandas as pd
import pypsa
from openflux.pypsa import pf


def network(hours):
    n = pypsa.examples.scigrid_de()
    load = n.loads_t.p_set.copy()
    dispatch = n.get_switchable_as_dense("Generator", "p_max_pu") * n.generators.p_nom
    dispatch = dispatch.mul(load.sum(axis=1) / dispatch.sum(axis=1), axis=0)
    days = int(np.ceil(hours / 24))
    season = np.repeat(0.7 + 0.3 * np.sin(np.arange(days) * 2 * np.pi / 365) ** 2, 24)[:hours, None]
    index = pd.date_range("2030-01-01", periods=hours, freq="h")
    load, dispatch = (
        pd.DataFrame(np.tile(t.to_numpy(), (days, 1))[:hours] * season, index, t.columns)
        for t in (load, dispatch)
    )
    n.set_snapshots(index)
    n.generators_t.p_max_pu = n.generators_t.p_max_pu.iloc[:, :0]
    n.generators["control"] = "PV"
    n.generators_t.p_set, n.loads_t.p_set, n.loads_t.q_set = dispatch, load, 0.1 * load
    return n


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--hours", type=int, default=744)
    hours = parser.parse_args().hours
    logging.getLogger("pypsa").setLevel("ERROR")
    warnings.filterwarnings("ignore")
    ours = network(hours)
    theirs = ours.copy()
    for options in ({}, {"distribute_slack": True}):
        print(f"{hours} hours, {len(ours.buses)} buses, {options or 'one slack generator'}")
        for name, run in (
            ("openflux.pypsa.pf", lambda: pf(ours, **options)),
            ("openflux.pypsa.pf, 1 thread", lambda: pf(ours, threads=1, **options)),
            ("n.pf", lambda: theirs.pf(**options)),
        ):
            start = time.perf_counter()
            info = run()
            seconds = time.perf_counter() - start
            print(f"  {name:28} {seconds:8.2f} s, all converged: {info['converged'].all(axis=None)}")
        difference = np.abs(ours.buses_t.v_mag_pu - theirs.buses_t.v_mag_pu).to_numpy().max()
        print(f"  largest difference in voltage: {difference:.1e} pu", flush=True)


if __name__ == "__main__":
    main()
