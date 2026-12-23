"""Time 10,000 power flows of a distribution grid with OpenFlux and with power-grid-model.

    pip install openflux-engine "pandapower==3.5.6" power-grid-model power-grid-model-io
    python power_grid_model.py [--steps 10000] [--threads 4]

The grid is pandapower's ``mv_oberrhein`` with random loads and generation. Both solve to 1e-8 pu
and return the voltages and the flows of lines and transformers. power-grid-model gets its input
through its converter for pandapower, which is not timed. The largest difference between
the voltages is printed too.
"""

import argparse
import copy
import time
import warnings

import numpy as np

warnings.filterwarnings("ignore")

import pandapower.networks as nw  # noqa: E402
import pandas as pd  # noqa: E402
from openflux.pandapower import run_timeseries  # noqa: E402
from power_grid_model import PowerGridModel, initialize_array  # noqa: E402
from power_grid_model_io.converters import PandaPowerConverter  # noqa: E402


def fastest(study, times=4):
    """The shortest time of a few runs, and the result."""
    taken = []
    for _ in range(times):
        start = time.perf_counter()
        result = study()
        taken.append(time.perf_counter() - start)
    return min(taken), result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    parser.add_argument("--steps", type=int, default=10_000)
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()
    net = nw.mv_oberrhein(scenario="generation")
    rng = np.random.default_rng(1)

    def profile(values, low, high):
        return values.to_numpy() * rng.uniform(low, high, (args.steps, len(values)))

    p, q = profile(net.load.p_mw, 0.4, 1.6), profile(net.load.q_mvar, 0.4, 1.6)
    g = profile(net.sgen.p_mw, 0.0, 3.0)
    profiles = {
        ("load", "p_mw"): pd.DataFrame(p, columns=net.load.index),
        ("load", "q_mvar"): pd.DataFrame(q, columns=net.load.index),
        ("sgen", "p_mw"): pd.DataFrame(g, columns=net.sgen.index),
    }

    given = copy.deepcopy(net)
    given.sgen["q_mvar"] = given.sgen.q_mvar.fillna(0.0)
    # The converter wants a short-circuit power; this one is as good as a fixed voltage.
    for column, value in {"s_sc_max_mva": 1e10, "rx_max": 0.1, "x0x_max": 1.0, "r0x0_max": 0.1}.items():
        given.ext_grid[column] = value
    converter = PandaPowerConverter()
    data, _ = converter.load_input_data(given, make_extra_info=True)
    model = PowerGridModel(data, system_frequency=50.0)
    found = [converter.lookup_id(int(i)) for i in data["sym_load"]["id"]]
    chosen = [k for k, one in enumerate(found) if one["table"] == "load" and one.get("name") == "const_power"]
    of = [net.load.index.get_loc(found[k]["index"]) for k in chosen]
    loads = initialize_array("update", "sym_load", (args.steps, len(chosen)))
    loads["id"] = data["sym_load"]["id"][chosen]
    loads["p_specified"] = (p * net.load.scaling.to_numpy())[:, of] * 1e6
    loads["q_specified"] = (q * net.load.scaling.to_numpy())[:, of] * 1e6
    of = [net.sgen.index.get_loc(converter.lookup_id(int(i))["index"]) for i in data["sym_gen"]["id"]]
    units = initialize_array("update", "sym_gen", (args.steps, len(of)))
    units["id"] = data["sym_gen"]["id"]
    units["p_specified"] = (g * net.sgen.scaling.to_numpy())[:, of] * 1e6
    units["q_specified"] = 0.0
    nodes = [converter.lookup_id(int(i))["index"] for i in data["node"]["id"]]
    at = [nodes.index(bus) for bus in net.bus.index]

    print(f"{len(net.bus)} buses, {args.steps} power flows")
    for threads in dict.fromkeys((1, args.threads)):
        ours, result = fastest(lambda: run_timeseries(net, profiles, threads=threads))
        theirs, batch = fastest(
            lambda: model.calculate_power_flow(
                error_tolerance=1e-8,
                threading=-1 if threads == 1 else threads,
                update_data={"sym_load": loads, "sym_gen": units},
                output_component_types=["node", "line", "transformer"],
            )
        )
        difference = np.abs(batch["node"]["u_pu"][:, at] - result["res_bus.vm_pu"].to_numpy()).max()
        print(
            f"{threads} thread{'s' if threads > 1 else ''}: OpenFlux {ours:.2f} s, power-grid-model {theirs:.2f} s, "
            f"largest difference {difference:.0e} pu"
        )


if __name__ == "__main__":
    main()
