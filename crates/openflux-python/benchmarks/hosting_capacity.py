"""PV hosting capacity by random build-outs: OpenFlux against the loop of pandapower's tutorial.

    pip install "pandapower==3.5.6" numba
    python hosting_capacity.py [build-outs]

Both get the same random plants. The script stops with an error if a build-out ends with another
total or at another limit, and prints the times. The method is that of pandapower's tutorial
"hosting_capacity.ipynb": plants of about 0.5 MW at random buses with a load, until a line or a
transformer is loaded above 50 % or a voltage is above 1.04 pu.
"""

import sys
import time

import numpy as np
import pandapower
import pandapower.networks
import pandas as pd
from openflux.pandapower import run_timeseries


def with_openflux(bus, size):
    net = pandapower.networks.mv_oberrhein(scenario="generation")
    plants = pandapower.create_sgens(net, net.load.bus, p_mw=0.0)
    mw = np.zeros((len(bus), len(plants)))
    reason = np.full(len(bus), "", dtype=object)
    growing = np.arange(len(bus))
    for step in range(bus.shape[1]):
        result = run_timeseries(net, {("sgen", "p_mw"): pd.DataFrame(mw[growing], columns=plants)})
        found = np.select(
            [
                result["res_line.loading_percent"].max(axis=1) > 50,
                result["res_trafo.loading_percent"].max(axis=1) > 50,
                result["res_bus.vm_pu"].max(axis=1) > 1.04,
            ],
            ["line", "transformer", "voltage"],
            default="",
        )
        reason[growing] = found
        growing = growing[found == ""]
        if not len(growing):
            return mw.sum(axis=1), reason
        mw[growing, bus[growing, step]] += size[growing, step]
    raise RuntimeError("some build-outs have no violation; draw more plants")


def with_pandapower(bus, size):
    net = pandapower.networks.mv_oberrhein(scenario="generation")
    places = net.load.bus.to_numpy()
    total = 0.0
    for place, mw in zip(places[bus], size):
        pandapower.runpp(net)
        if net.res_line.loading_percent.max() > 50:
            return total, "line"
        if net.res_trafo.loading_percent.max() > 50:
            return total, "transformer"
        if net.res_bus.vm_pu.max() > 1.04:
            return total, "voltage"
        pandapower.create_sgen(net, place, p_mw=mw, q_mvar=0)
        total += mw
    raise RuntimeError("no violation; draw more plants")


def main(samples):
    rng = np.random.default_rng(0)
    places = len(pandapower.networks.mv_oberrhein(scenario="generation").load)
    bus, size = rng.integers(places, size=(samples, 80)), rng.normal(0.5, 0.05, (samples, 80))

    start = time.perf_counter()
    total, reason = with_openflux(bus, size)
    print(f"OpenFlux    {samples} build-outs in {time.perf_counter() - start:.2f} s")

    start = time.perf_counter()
    for k in range(samples):
        expected = with_pandapower(bus[k], size[k])
        if abs(expected[0] - total[k]) > 1e-9 or expected[1] != reason[k]:
            raise SystemExit(f"build-out {k}: {total[k]} MW, {reason[k]}; pandapower: {expected}")
    print(f"pandapower  {samples} build-outs in {time.perf_counter() - start:.2f} s, all with the same end")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 50)
