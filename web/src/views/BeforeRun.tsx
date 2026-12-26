import { fmt } from "@/components/DataTable";
import type { Connect, Experiment } from "@/engine/lab";
import { outageList, pairCount, type Elements } from "@/engine/screening";
import type { NetworkDoc } from "@/engine/types";

const TAKEN_OUT: Record<Elements, string> = { branches: "every line and transformer", generators: "every generator", all: "every line, transformer and generator" };

/** What an experiment does, in the place of its results until it has run. */
export function BeforeRun({ kind, net, elements, step, connect }: { kind: Experiment; net: NetworkDoc; elements: Elements; step: number; connect: Connect }) {
  return (
    <p className="before-run">
      {kind === "n-1" && (
        <>
          Press Run experiment to take out {TAKEN_OUT[elements]} in turn: {fmt(outageList(net, 1, elements).length, 0)} power flows. You see which outages overload a branch, take a voltage out of its limits or cut off load, most severe first.
        </>
      )}
      {kind === "n-2" && (
        <>
          Press Run experiment to take out every pair of lines and transformers: {fmt(pairCount(net), 0)} power flows. You see which pairs overload a branch, take a voltage out of its limits or cut off load, most severe first.
        </>
      )}
      {kind === "capacity" && <>Press Run experiment to see how much {connect} every bus can take, one bus at a time, and which line or voltage sets the limit.</>}
      {kind === "load-scaling" && (
        <>Press Run experiment to raise all loads and generators in steps of {fmt(100 * step, step < 0.01 ? 1 : 0)} % until the power flow has no solution. You see the lowest voltage, the losses and the overloads at every step.</>
      )}
      {kind === "maximum-loading" && <>Press Run experiment to follow the voltages up to the largest load that has a solution, the nose of the PV curve. You see the margin and the weakest buses.</>}
      {kind === "load-profile" && (
        <>
          Press Run experiment for a power flow at every step of the profile. You can also import a CSV file with a line per step: a <code>time</code> column, and <code>load</code> (a factor on all loads), <code>load_mw</code> (their total) or{" "}
          <code>load_mw@12</code> (at bus 12). The same names with <code>generation</code> set generators.
        </>
      )}
    </p>
  );
}
