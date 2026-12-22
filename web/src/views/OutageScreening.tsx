"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { Chart } from "@/components/Chart";
import { DataTable, fmt } from "@/components/DataTable";
import { Ends } from "@/components/Ends";
import { Figure, Placeholder } from "@/components/Figure";
import { ViolationList } from "@/components/ViolationList";
import { handOver } from "@/engine/handoff";
import { solve } from "@/engine/client";
import { branchNames, busNames, endNames, generatorNames } from "@/engine/names";
import { generatorChanges, withOutage } from "@/engine/outage";
import { bySeverity, hasNewViolation, outcome, summarize, type Elements, type OutageDepth, type Outcome } from "@/engine/screening";
import type { NetworkDoc, NetworkLimits, OutageRow } from "@/engine/types";

/** Outages drawn in the chart, and rows listed in the table. */
const DRAWN = 25;
const LISTED = 500;

const COLOR: Record<Outcome, string> = { secure: "var(--ok)", "load lost": "var(--warn)", "new violations": "var(--bad)", "no solution": "var(--bad)" };
const pu = (v: number | string | null) => (v === null ? "–" : (v as number).toFixed(3));
const words = (status: string) => status.replaceAll("_", " ");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const SUBTITLE: Record<Elements, string> = {
  branches: "each in-service branch taken out of service in turn",
  generators: "each in-service generator taken out of service in turn",
  all: "each in-service branch and generator taken out of service in turn",
};

/** Result of the N-1 and N-2 experiments: totals, the worst outages, and all of them. */
export function OutageScreening({ net, screened, method, overload, depth, elements, base, rows, caseId, balance }: {
  net: NetworkDoc | null;
  /** The network of the results, after balancing. */
  screened: NetworkDoc | null;
  method: "ac" | "dc";
  /** Loading in percent above which a branch counts as overloaded. */
  overload: number;
  depth: OutageDepth;
  elements: Elements;
  base: NetworkLimits | null;
  rows: OutageRow[] | null;
  /** Null for a network from a file. */
  caseId: string | null;
  balance: boolean;
}) {
  const router = useRouter();
  const [note, setNote] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const ranked = useMemo(() => (rows ? [...rows].sort(bySeverity) : []), [rows]);
  const rank = useMemo(() => new Map(ranked.map((r, i) => [r, i + 1])), [ranked]);
  const totals = useMemo(() => (rows ? summarize(rows) : null), [rows]);
  const key = (r: OutageRow) => [...r.branches, ...(r.generators ?? []).map((k) => `g${k}`)].join("+");
  const selected = ranked.find((r) => key(r) === chosen) ?? null;

  const ends = useMemo(() => {
    const names = branchNames(net);
    return (k: number | null) => (k === null ? null : (names[k - 1] ?? `#${k}`));
  }, [net]);
  const generators = useMemo(() => generatorNames(net), [net]);
  const name = useCallback((r: OutageRow) => [...r.branches.map(ends), ...(r.generators ?? []).map((k) => generators[k - 1])].join(" + "), [ends, generators]);
  const buses = useMemo(() => busNames(net), [net]);
  const named = (r: OutageRow) =>
    r.branches
      .map((k) => net?.branches[k - 1])
      .map((b) => b && endNames(buses, b.from, b.to))
      .filter(Boolean)
      .join(" + ") || null;
  const full = (r: OutageRow) => [name(r), named(r)].filter(Boolean).join(" ");

  const option = useMemo(() => {
    const top = ranked.filter((r) => r.status === "converged" && !r.secure).slice(0, DRAWN);
    if (!top.length) return null;
    return {
      grid: { left: 8, right: 20, top: 10, bottom: 30, containLabel: true },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v: number) => `${fmt(v, 1)} %` },
      xAxis: { type: "value", name: "highest branch loading (%)", nameLocation: "middle", nameGap: 22 },
      yAxis: { type: "category", data: top.map(name), inverse: true, axisLabel: { fontFamily: "IBM Plex Mono", fontSize: 10 } },
      series: [
        {
          type: "bar",
          barWidth: "65%",
          data: top.map((r) => {
            const label = r.lost_load_mw !== 0 ? `${fmt(r.lost_load_mw, 0)} MW lost` : null;
            const over = r.max_loading_percent ?? 0;
            return {
              value: over,
              itemStyle: { color: over > overload ? "#b3261e" : over > 0.9 * overload ? "#d9772b" : "#a9a9a1" },
              label: label ? { show: true, position: "insideLeft", formatter: label, color: "#fff", fontSize: 10 } : undefined,
            };
          }),
          markLine: { symbol: "none", silent: true, label: { show: false }, lineStyle: { color: "#b3261e", type: "dashed" }, data: [{ xAxis: overload }] },
        },
      ],
    };
  }, [ranked, name, overload]);

  /** A file is in this browser only, so it cannot be opened by a link; the set points after the loss of a generator need a power flow first. */
  const open = async (r: OutageRow) => {
    let network = screened!;
    let changes = `out=${r.branches.join(",")}`;
    if (r.generators) {
      const { result } = await solve({ network, method });
      const outage = withOutage(network, result, r);
      const set = generatorChanges(network, outage);
      if (set) changes = `${r.branches.length ? `${changes}&` : ""}set=${set}`;
      else [network, changes] = [outage, ""];
      if (set && caseId) {
        router.push(`/engineer/grid?case=${caseId}&${changes}${balance ? "&balance=1" : ""}`);
        return;
      }
    }
    try {
      handOver(network);
    } catch {
      setNote("This network is too large to hand over; use Import in the Grid workbench.");
      return;
    }
    router.push(`/engineer/grid?from=handoff&${changes}`);
  };

  return (
    <div className="grid cols-main-side" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
      <Figure
        title={`N-${depth} contingency screening`}
        sub={depth === 1 ? SUBTITLE[elements] : "each pair of in-service branches taken out of service together"}
        foot={
          <span>
            Every outage is a full power flow. It is secure when it converges, loses no load and adds no violation to the base case: no branch above {overload === 100 ? "rating A" : `${overload} % of rating A`} that was within it before (or is now more than 5 percentage points worse), and no new
            voltage-limit violation. Where an outage cuts buses off from every generator, their load counts as lost and the rest of the network is solved.{elements !== "branches" && " The other generators take over what a lost one produced, in proportion to the room each has up to its limit."} No remedial actions are modelled; generator reactive limits are not enforced.
          </span>
        }
      >
        {totals ? (
          <div className="readings">
            <div className="reading"><span className="k">Outages</span><span className="v">{fmt(totals.outages, 0)}</span></div>
            <div className="reading"><span className="k">Secure</span><span className="v" style={{ color: "var(--ok)" }}>{fmt(totals.secure, 0)}</span></div>
            <div className="reading"><span className="k">New violations</span><span className="v" style={{ color: "var(--bad)" }}>{fmt(totals.with_new_violations, 0)}</span></div>
            <div className="reading"><span className="k">Load lost</span><span className="v">{fmt(totals.with_lost_load, 0)}</span></div>
            <div className="reading"><span className="k">No solution</span><span className="v">{fmt(totals.without_solution, 0)}</span></div>
            {base && <div className="reading"><span className="k">Base-case overloads</span><span className="v">{base.overloads}</span></div>}
          </div>
        ) : (
          <Placeholder>Choose a network and run the experiment. The IEEE 118-bus case takes a fraction of a second.</Placeholder>
        )}
        {option && <p style={{ margin: "8px 0 0", fontSize: "var(--fs-sm)", color: "var(--text-2)" }}>Most severe outages with a solution, and the highest branch loading in each</p>}
        {option && <Chart option={option} height={460} ariaLabel="Most severe outages with a solution, by their highest branch loading" table={false} />}
      </Figure>
      <Figure title="Outages" sub="most severe first; select one for details">
        {rows ? (
          <>
            <div role="status" style={{ minHeight: 40, fontSize: "var(--fs-sm)" }}>
              {selected && (
                <>
                  <strong>{full(selected)}</strong>: {describe(selected, ends)}{" "}
                  {caseId && !selected.generators ? (
                    <Link href={`/engineer/grid?case=${caseId}&out=${selected.branches.join(",")}${balance ? "&balance=1" : ""}`}>Open in the workbench</Link>
                  ) : (
                    screened && <button onClick={() => void open(selected)}>Open in the workbench</button>
                  )}{" "}
                  {note}
                  {screened && selected.status === "converged" && hasNewViolation(selected) && (
                    <ViolationList key={key(selected)} net={screened} row={selected} method={method} overload={overload} name={ends} />
                  )}
                </>
              )}
            </div>
            <DataTable<OutageRow>
              rows={rows}
              rowKey={key}
              initialSort={{ key: "rank", dir: "asc" }}
              filterPlaceholder="Filter"
              csv={{ file: `${net?.name || "network"}-n-${depth}-outages.csv` }}
              maxHeight={560}
              maxRows={LISTED}
              onRowClick={(r) => setChosen(key(r))}
              rowLabel={(r) => `Outage ${full(r)}`}
              selectedKey={chosen}
              columns={[
                { key: "br", label: "Outage", value: full, format: (_, r) => <Ends short={name(r)} names={named(r)} />, title: "taken out of service" },
                { key: "out", label: "Outcome", value: outcome, format: (v) => <span className="status" style={{ color: COLOR[v as Outcome] }}>{v}</span> },
                { key: "ml", label: "Max load %", align: "r", value: (r) => r.max_loading_percent, format: (v) => fmt(v as number | null, 0), className: (r) => ((r.max_loading_percent ?? 0) > overload ? "bad" : undefined) },
                { key: "wb", label: "on branch", value: (r) => ends(r.max_loading_branch) },
                { key: "nov", label: "New overloads", align: "r", value: (r) => (r.status === "converged" ? r.new_overloads : null), className: (r) => (r.new_overloads ? "bad" : undefined) },
                { key: "vm", label: "V min", align: "r", value: (r) => r.vm_min_pu, format: pu },
                { key: "vv", label: "New V viol.", align: "r", value: (r) => (r.status === "converged" ? r.new_voltage_violations : null), className: (r) => (r.new_voltage_violations ? "bad" : undefined) },
                { key: "ll", label: "Load lost MW", align: "r", value: (r) => r.lost_load_mw, format: (v) => (v === 0 ? "–" : fmt(v as number, 1)) },
                { key: "rank", label: "Rank", align: "r", value: (r) => rank.get(r) ?? null },
              ]}
            />
          </>
        ) : (
          <Placeholder>No results yet</Placeholder>
        )}
      </Figure>
    </div>
  );
}

function describe(r: OutageRow, ends: (k: number | null) => string | null): string {
  if (r.status !== "converged") return `the power flow has no solution (${words(r.status)}), often a sign of voltage collapse.`;
  const parts: string[] = [];
  if (r.lost_generation_mw) parts.push(`the other generators take over ${fmt(r.lost_generation_mw, 1)} MW`);
  if (r.lost_buses.length) {
    const listed = r.lost_buses.slice(0, 5).join(", ") + (r.lost_buses.length > 5 ? ", …" : "");
    parts.push(`cuts off ${plural(r.lost_buses.length, "bus", "buses")} (${listed}) with ${fmt(r.lost_load_mw, 1)} MW of load`);
  }
  if (r.islands > 1) parts.push(`leaves ${r.islands} separate parts, each supplied by its own generation`);
  if (r.new_overloads) parts.push(`adds ${plural(r.new_overloads, "overload")}`);
  if (r.new_voltage_violations) parts.push(`adds ${plural(r.new_voltage_violations, "voltage violation")}`);
  if (r.max_loading_branch) parts.push(`highest loading ${fmt(r.max_loading_percent, 0)} % on ${ends(r.max_loading_branch)}`);
  if (r.vm_min_pu !== null) parts.push(`lowest voltage ${pu(r.vm_min_pu)} pu at bus ${r.vm_min_bus}`);
  return `${parts.join("; ")}.`;
}
