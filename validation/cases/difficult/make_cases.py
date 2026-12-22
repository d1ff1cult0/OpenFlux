#!/usr/bin/env python3
"""Write the difficult cases that are computed instead of written by hand.

    python3 validation/cases/difficult/make_cases.py

* ``ofd_long_feeder.m``: a radial feeder with resistance above reactance.
* ``pglib_opf_case118_ieee__near_nose.m``: PGLib-OPF case118_ieee with all
  loads and generator active powers scaled to 99.99 % of the way to the maximum
  loading in ``validation/references/cpf/pglib_case118_ieee.json``.

Only the standard library is used. Running it again gives the same files; a
changed file needs new references (validation/README.md, "Adding a case").
"""

import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
VALIDATION = HERE.parents[1]

FEEDER_BUSES = 80
NEAR_NOSE = 0.9999


def long_feeder() -> str:
    n = FEEDER_BUSES
    bus = ["\t1\t3\t0\t0\t0\t0\t1\t1.03\t0\t10\t1\t1.1\t0.9;"]
    branch = []
    for k in range(2, n + 1):
        load = 0.03 + 0.01 * (k % 3)
        bus.append(f"\t{k}\t1\t{load:.2f}\t{0.4 * load:.3f}\t0\t0\t1\t1\t0\t10\t1\t1.1\t0.9;")
        r = 0.005 + 0.001 * (k % 4)
        branch.append(f"\t{k - 1}\t{k}\t{r:.3f}\t{0.35 * r:.5f}\t0\t8\t8\t8\t0\t0\t1\t-360\t360;")
    return "\n".join([
        "% OpenFlux-authored synthetic test case (Apache-2.0, part of the OpenFlux project).",
        "% Written by make_cases.py.",
        "%",
        f"% A radial feeder of {n} buses in one line, with a resistance almost three times",
        "% the reactance, fed from one end. Decoupled methods, which neglect the",
        "% resistance, do poorly here, and the errors of every section add up to the end.",
        "function mpc = ofd_long_feeder",
        "mpc.version = '2';",
        "mpc.baseMVA = 10;",
        "",
        "%% bus data",
        "%\tbus_i\ttype\tPd\tQd\tGs\tBs\tarea\tVm\tVa\tbaseKV\tzone\tVmax\tVmin",
        "mpc.bus = [", *bus, "];",
        "",
        "%% generator data",
        "%\tbus\tPg\tQg\tQmax\tQmin\tVg\tmBase\tstatus\tPmax\tPmin",
        "mpc.gen = [", "\t1\t0\t0\t20\t-20\t1.03\t10\t1\t20\t0;", "];",
        "",
        "%% branch data",
        "%\tfbus\ttbus\tr\tx\tb\trateA\trateB\trateC\tratio\tangle\tstatus\tangmin\tangmax",
        "mpc.branch = [", *branch, "];",
        "",
    ])


def near_nose() -> str:
    reference = json.loads((VALIDATION / "references/cpf/pglib_case118_ieee.json").read_text())
    factor = 1.0 + NEAR_NOSE * reference["load_and_generation"]["lambda_max"]
    source = (VALIDATION / "cases/pglib/pglib_opf_case118_ieee.m").read_text()
    # Columns to scale: Pd and Qd of the buses, Pg of the generators.
    columns = {"mpc.bus": (2, 3), "mpc.gen": (1,)}
    out = [
        "% Changed by OpenFlux (validation/cases/difficult/make_cases.py): Pd, Qd and Pg are",
        f"% multiplied by {factor!r}, which is {NEAR_NOSE:.2%} of the way from the",
        "% original case to its maximum loading. Everything else is as in PGLib-OPF v23.07,",
        "% whose header and licence (CC BY 4.0) follow.",
        "%",
    ]
    table = None
    for line in source.splitlines():
        start = re.match(r"(mpc\.\w+) = \[", line)
        if start:
            table = start[1]
        elif line.startswith("]"):
            table = None
        elif table in columns:
            values, end, rest = line.partition(";")
            cells = values.split()
            for c in columns[table]:
                cells[c] = repr(float(cells[c]) * factor)
            line = "\t" + "\t".join(cells) + end + rest
        elif line.startswith("function mpc ="):
            line = "function mpc = pglib_opf_case118_ieee__near_nose"
        out.append(line)
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    (HERE / "ofd_long_feeder.m").write_text(long_feeder())
    (HERE / "pglib_opf_case118_ieee__near_nose.m").write_text(near_nose())
