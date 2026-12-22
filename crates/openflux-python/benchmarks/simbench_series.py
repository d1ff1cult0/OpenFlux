"""Time a year of quarter-hours on SimBench networks with OpenFlux and with pandapower.

    pip install openflux-engine "pandapower==3.5.6" "simbench==1.6.3" numba
    python simbench_series.py [--steps 1000] [code ...]

OpenFlux solves all 35,136 steps of the year. pandapower solves the first ``--steps``, after a
short run that compiles its numba functions and is not timed; its time for the year is that time
per step. pandapower uses lightsim2grid by itself if that is installed. Both keep bus voltages and the loading of lines and transformers. The largest
difference between the two over the common steps is printed too.
"""

import argparse
import statistics
import time
import warnings

import numpy as np

warnings.filterwarnings("ignore")

import pandapower as pp  # noqa: E402
import simbench as sb  # noqa: E402
from openflux.pandapower import run_timeseries  # noqa: E402
from pandapower.timeseries import OutputWriter  # noqa: E402
from pandapower.timeseries import run_timeseries as run_pandapower  # noqa: E402

LOG = [("res_bus", "vm_pu"), ("res_line", "loading_percent"), ("res_trafo", "loading_percent")]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    parser.add_argument("--steps", type=int, default=1000)
    parser.add_argument("codes", nargs="*", default=["1-LV-rural1--0-sw", "1-MV-rural--0-sw", "1-HV-mixed--0-sw"])
    args = parser.parse_args()
    print(f"pandapower {pp.__version__}")
    for code in args.codes:
        net = sb.get_simbench_net(code)
        profiles = sb.get_absolute_values(net, profiles_instead_of_study_cases=True)
        times = []
        for _ in range(3):
            start = time.perf_counter()
            ours = run_timeseries(net, profiles, log_variables=LOG)
            times.append(time.perf_counter() - start)
        year = len(ours.converged)

        sb.apply_const_controllers(net, profiles)
        run_pandapower(net, time_steps=range(3), verbose=False)
        writer = OutputWriter(net, output_path=None, log_variables=LOG)
        start = time.perf_counter()
        run_pandapower(net, time_steps=range(args.steps), verbose=False)
        theirs = (time.perf_counter() - start) / args.steps
        # By position: the writer numbers buses differently if their index has gaps.
        difference = np.nanmax(
            np.abs(ours["res_bus.vm_pu"].iloc[: args.steps].to_numpy() - writer.output["res_bus.vm_pu"].to_numpy())
        )
        print(
            f"{code}: {len(net.bus)} buses, {year} steps, {int(ours.converged.sum())} converged; "
            f"OpenFlux {statistics.median(times):.2f} s, pandapower {1000 * theirs:.1f} ms per step, "
            f"{theirs * year / 60:.1f} min for the year; largest difference {difference:.0e} pu"
        )


if __name__ == "__main__":
    main()
