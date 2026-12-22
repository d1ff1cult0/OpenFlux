"use client";

import { useEffect, useState } from "react";
import { fmt } from "@/components/format";
import { solve } from "@/engine/client";
import { withOutage } from "@/engine/outage";
import { newViolations, type Violations } from "@/engine/screening";
import type { NetworkDoc, OutageRow } from "@/engine/types";

/** Rows shown of each kind; the workbench has them all. */
const SHOWN = 6;

/** The branches and buses behind the numbers of one outage, from a power flow with and without it. */
export function ViolationList({ net, row, method, qLimits, overload, name }: { net: NetworkDoc; row: OutageRow; method: "ac" | "dc"; qLimits: boolean; overload: number; name: (branch: number) => string | null }) {
  const [found, setFound] = useState<Violations | "none" | null>(null);
  useEffect(() => {
    let stale = false;
    const options = { enforce_q_limits: method === "ac" && qLimits };
    solve({ network: net, method, options })
      .then(async (before) => [before, await solve({ network: withOutage(net, before.result, row), method, options })])
      .then(([before, after]) => {
        if (stale) return;
        const solved = before.result.status === "converged" && after.result.status === "converged";
        setFound(solved ? newViolations(net, before.result, after.result, overload) : "none");
      })
      .catch(() => !stale && setFound("none"));
    return () => {
      stale = true;
    };
  }, [net, row, method, qLimits, overload]);

  if (!found) return <p className="violations-note">Solving this outage…</p>;
  // A part that is cut off has no solution of its own; the screening leaves it out.
  if (found === "none") return <p className="violations-note">The list of violated branches and buses is not available where an outage cuts off a part of the network.</p>;
  const more = found.overloads.length + found.voltages.length - Math.min(SHOWN, found.overloads.length) - Math.min(SHOWN, found.voltages.length);
  return (
    <>
      <table className="data changes">
        <thead>
          <tr>
            <th scope="col">New violations</th>
            <th scope="col" className="r">Before</th>
            <th scope="col" className="r">With the outage</th>
            <th scope="col" className="r">Limit</th>
          </tr>
        </thead>
        <tbody>
          {found.overloads.slice(0, SHOWN).map(({ branch, before }) => (
            <tr key={`b${branch.index}`}>
              <th scope="row">Loading of {name(branch.index)}</th>
              <td className="r">{fmt(before, 0)} %</td>
              <td className="r bad">{fmt(branch.loading_percent, 0)} %</td>
              <td className="r">{fmt(overload, 0)} %</td>
            </tr>
          ))}
          {found.voltages.slice(0, SHOWN).map(({ bus, before, limit }) => (
            <tr key={`v${bus.id}`}>
              <th scope="row">Voltage at bus {bus.id}</th>
              <td className="r">{before === null ? "–" : before.toFixed(3)} pu</td>
              <td className="r bad">{bus.vm_pu.toFixed(3)} pu</td>
              <td className="r">{limit.toFixed(3)} pu</td>
            </tr>
          ))}
        </tbody>
      </table>
      {more > 0 && <p className="violations-note">And {more} more; the workbench shows them all.</p>}
    </>
  );
}
