"""Time of a complete N-1 of a pandapower net: openflux.pandapower.run_contingency, pandapower's own
run_contingency, and its run_contingency_ls2g with lightsim2grid (one thread of C++).

    pip install "pandapower[performance]==3.5.6"
    python crates/openflux-python/benchmarks/run_contingency.py

Every line whose loss does not split the network, once each. Every function writes its results into the
net, so the times include one power flow of pandapower with all result tables. The median of three runs.
"""

import logging
import platform
import statistics
import time
import warnings
from importlib.metadata import version

import networkx as nx
import numpy as np
import pandapower.networks as nw
from openflux.pandapower import run_contingency as openflux_contingency
from pandapower.contingency import run_contingency, run_contingency_ls2g
from pandapower.toolbox import create_continuous_bus_index
from pandapower.topology import create_nxgraph

warnings.filterwarnings("ignore")
logging.disable(logging.CRITICAL)


def main():
    print(platform.platform(), platform.machine(), "Python", platform.python_version())
    print({p: version(p) for p in ("openflux-engine", "pandapower", "numba", "lightsim2grid")})
    for name in ("case118", "case1354pegase"):
        net = getattr(nw, name)()
        create_continuous_bus_index(net)
        for table in (net.line, net.trafo):
            table["max_loading_percent"] = 100.0
        bridges = {frozenset(edge) for edge in nx.bridges(nx.Graph(create_nxgraph(net)))}
        ends = zip(net.line.from_bus, net.line.to_bus, strict=True)
        keep = [frozenset(pair) not in bridges for pair in ends]
        cases = {"line": {"index": net.line.index[keep]}}
        highest = {}
        for function in (openflux_contingency, run_contingency_ls2g, run_contingency):
            times = []
            for _ in range(3):
                start = time.perf_counter()
                function(net, cases)
                times.append(time.perf_counter() - start)
            label = f"{function.__module__.split('.')[0]}.{function.__name__}"
            highest[label] = net.res_line.max_loading_percent.to_numpy()
            print(f"{name}, {sum(keep)} lines  {label}: {statistics.median(times):.2f} s", flush=True)
        ours, _, theirs = highest.values()
        np.testing.assert_allclose(ours, theirs, atol=1e-3)


if __name__ == "__main__":
    main()
