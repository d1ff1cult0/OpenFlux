"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { Chart } from "@/components/Chart";
import { recordsTable } from "@/components/chartTable";
import { DataTable, fmt } from "@/components/DataTable";
import { Ends } from "@/components/Ends";
import { Figure, Placeholder } from "@/components/Figure";
import { ViolationList } from "@/components/ViolationList";
import { keep, refQuery, remember, type NetworkRef } from "@/engine/current";
import { solve } from "@/engine/client";
import { withRating } from "@/engine/lab";
import { branchNames, busNames, endNames, generatorNames } from "@/engine/names";
import { generatorChanges, withOutage } from "@/engine/outage";
import { bySeverity, outcome, summarize, violations, type Elements, type OutageDepth, type Outcome } from "@/engine/screening";
import type { NetworkDoc, NetworkLimits, OutageRow, Rating } from "@/engine/types";

/** Outages drawn in the chart, and rows listed in the table. */
const DRAWN = 25;
const LISTED = 500;

const COLOR: Record<Outcome, string> = { secure: "var(--ok)", "load lost": "var(--warn)", "too little generation": "var(--warn)", "new violations": "var(--bad)", "no solution": "var(--bad)" };
const pu = (v: number | string | null) => (v === null ? "–" : (v as number).toFixed(3));
const words = (status: string) => status.replaceAll("_", " ");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const SUBTITLE: Record<Elements, string> = {
  branches: "each in-service branch taken out of service in turn",
  generators: "each in-service generator taken out of service in turn",
  all: "each in-service branch and generator taken out of service in turn",
};

/** Result of the N-1 and N-2 experiments: totals, the worst outages, and all of them. */
export function OutageScreening({ net, screened, method, overload, rating, depth, elements, base, rows, network, balance, qLimits }: {
  net: NetworkDoc | null;
  /** The network of the results, after balancing. */
  screened: NetworkDoc | null;
  method: "ac" | "dc";
  /** Loading in percent above which a branch counts as overloaded. */
  overload: number;
  /** The rating that applies after an outage. */
  rating: Rating;
  depth: OutageDepth;
  elements: Elements;
  base: NetworkLimits | null;
  rows: OutageRow[] | null;
  /** The network in an address; null if it is too large to keep. */
  network: NetworkRef | null;
  balance: boolean;
  qLimits: boolean;
}) {
  const router = useRouter();
  const [note, setNote] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const ranked = useMemo(() => (rows ? [...rows].sort(bySeverity) : []), [rows]);
  const rank = useMemo(() => new Map(ranked.map((r, i) => [r, i + 1])), [ranked]);
  const rated = useMemo(() => screened && withRating(screened, rating), [screened, rating]);
  const totals = useMemo(() => (rows ? summarize(rows) : null), [rows]);
  /** Separate parts of the network before any outage. */
  const parts = useMemo(() => rows?.reduce((n, r) => Math.min(n, r.islands), Infinity) ?? 1, [rows]);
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

  /** A row of the CSV file: everything, with names. */
  const record = (r: OutageRow) => ({
    outage: name(r),
    names: named(r),
    status: r.status,
    outcome: r.status === "converged" ? outcome(r) : "no solution",
    secure: r.secure,
    max_loading_percent: r.max_loading_percent,
    max_loading_branch: ends(r.max_loading_branch),
    new_overloads: r.new_overloads,
    worse_overloads: r.worse_overloads,
    overloaded_branches: r.affected_branches.map(ends).join("; "),
    vm_min_pu: r.vm_min_pu,
    vm_min_bus: r.vm_min_bus,
    vm_max_pu: r.vm_max_pu,
    vm_max_bus: r.vm_max_bus,
    new_voltage_violations: r.new_voltage_violations,
    separate_parts: r.islands,
    lost_buses: r.lost_buses.join("; "),
    lost_load_mw: r.lost_load_mw,
    lost_generation_mw: r.lost_generation_mw ?? 0,
    missing_generation_mw: r.missing_generation_mw,
  });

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
            const label = r.lost_load_mw !== 0 ? `${fmt(r.lost_load_mw, 0)} MW lost` : r.missing_generation_mw ? `${fmt(r.missing_generation_mw, 0)} MW short` : null;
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

  /** Balancing comes before the changes in the workbench and after them here, so a link cannot have both. */
  const linked = network?.caseId && !(balance && (network.set || network.add || (network.loadScale ?? 1) !== 1)) ? network : null;
  const limits = method === "ac" && qLimits ? "&qlimits=1" : "";
  const direct = (r: OutageRow, ref: NetworkRef) => `/engineer/grid?${refQuery(ref, "load")}${r.branches.length ? `&out=${r.branches.join(",")}` : ""}${balance && ref.caseId ? "&balance=1" : ""}${limits}`;

  /** The set points after the loss of a generator need a power flow first, and a network that is not linked has to be kept in the tab. */
  const open = async (r: OutageRow) => {
    let net = screened!;
    let ref = linked;
    if (r.generators) {
      const { result } = await solve({ network: net, method, options: { enforce_q_limits: method === "ac" && qLimits } });
      const outage = withOutage(net, result, r);
      const set = generatorChanges(net, outage);
      if (ref && set) ref = { ...ref, set: [ref.set, set].filter(Boolean).join(",") };
      else [net, ref] = [outage, null];
    }
    try {
      ref ??= { from: keep({ network: net, notes: [] }) };
    } catch {
      setNote("This network is too large to hand over; use Import in the Grid workbench.");
      return;
    }
    remember(ref);
    router.push(direct(r, ref));
  };

  return (
    <div className="grid cols-outages">
      <Figure
        title={`N-${depth} contingency screening`}
        sub={depth === 1 ? SUBTITLE[elements] : "each pair of in-service branches taken out of service together"}
        foot={
          <span>
            Every outage is a full power flow. It is secure when it converges, loses no load, leaves enough generation and adds no violation to the base case: no branch above {overload === 100 ? "" : `${overload} % of `}rating {rating.toUpperCase()} that was within it before (or is now more than 5 percentage points worse), and no new
            voltage-limit violation. Loading is the apparent power (MVA) at the end that carries more, in percent of the rating{rating !== "a" && ` (${rating.toUpperCase()}, or a lower one for branches without it)`}. Where an outage cuts buses off from every generator, their load counts as lost and the rest of the network is solved.{elements !== "branches" && " The other generators take over what a lost one produced, in proportion to the room each has up to its limit; if that is not enough, the outage is short of generation."} No remedial actions are modelled; generator reactive limits are {qLimits && method === "ac" ? "enforced" : "not enforced (see the setting Q limits)"}.
          </span>
        }
      >
        {totals ? (
          <div className="readings">
            <div className="reading"><span className="k">Outages</span><span className="v">{fmt(totals.outages, 0)}</span></div>
            <div className="reading"><span className="k">Secure</span><span className="v" style={{ color: "var(--ok)" }}>{fmt(totals.secure, 0)}</span></div>
            <div className="reading"><span className="k">New violations</span><span className="v" style={{ color: "var(--bad)" }}>{fmt(totals.with_new_violations, 0)}</span></div>
            <div className="reading"><span className="k">Load lost</span><span className="v">{fmt(totals.with_lost_load, 0)}</span></div>
            {(elements !== "branches" || totals.with_missing_generation > 0) && <div className="reading"><span className="k">Too little generation</span><span className="v">{fmt(totals.with_missing_generation, 0)}</span></div>}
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
                  {linked && !selected.generators ? (
                    <Link href={direct(selected, linked)}>Open in the workbench</Link>
                  ) : (
                    screened && <button onClick={() => void open(selected)}>Open in the workbench</button>
                  )}{" "}
                  {note}
                  {rated && selected.status === "converged" && violations(selected) > 0 && (
                    <ViolationList key={key(selected)} net={rated} row={selected} method={method} qLimits={qLimits} overload={overload} name={ends} />
                  )}
                </>
              )}
            </div>
            <DataTable<OutageRow>
              rows={rows}
              rowKey={key}
              initialSort={{ key: "rank", dir: "asc" }}
              filterPlaceholder="Filter"
              csv={{ file: `${net?.name || "network"}-n-${depth}-outages.csv`, table: () => recordsTable(ranked.map(record)) }}
              maxHeight={560}
              maxRows={LISTED}
              onRowClick={(r) => setChosen(key(r))}
              rowLabel={(r) => `Outage ${full(r)}`}
              selectedKey={chosen}
              columns={[
                { key: "br", label: "Outage", value: full, format: (_, r) => <Ends short={name(r)} names={named(r)} />, title: "taken out of service" },
                { key: "out", label: "Outcome", value: (r) => [outcome(r), r.islands > parts && r.status === "converged" && "splits the network"].filter(Boolean).join(", "), format: (v, r) => <span className="status" style={{ color: COLOR[outcome(r)] }}>{v}</span> },
                { key: "ml", label: "Highest loading", align: "r", value: (r) => r.max_loading_percent, format: (v, r) => (v === null ? "–" : `${fmt(v as number, 0)} % on ${ends(r.max_loading_branch)}`), className: (r) => ((r.max_loading_percent ?? 0) > overload ? "bad" : undefined) },
                { key: "nov", label: "Overloads", align: "r", title: "branches overloaded by the outage, and those that were and are now more than 5 percentage points worse", value: (r) => (r.status === "converged" ? r.new_overloads + r.worse_overloads : null), className: (r) => (r.new_overloads + r.worse_overloads ? "bad" : undefined) },
                { key: "vm", label: "V min", align: "r", value: (r) => r.vm_min_pu, format: pu },
                { key: "vx", label: "V max", align: "r", value: (r) => r.vm_max_pu, format: pu },
                { key: "vv", label: "V viol.", title: "buses that the outage takes outside their voltage limits", align: "r", value: (r) => (r.status === "converged" ? r.new_voltage_violations : null), className: (r) => (r.new_voltage_violations ? "bad" : undefined) },
                ...(totals?.with_lost_load ? [{ key: "ll", label: "Lost MW", title: "load cut off from every generator", align: "r" as const, value: (r: OutageRow) => r.lost_load_mw, format: (v: number | string | null) => (v === 0 ? "–" : fmt(v as number, 1)) }] : []),
                ...(totals?.with_missing_generation ? [{ key: "mg", label: "Short MW", title: "what the remaining generators would have to produce beyond their limits", align: "r" as const, value: (r: OutageRow) => r.missing_generation_mw, format: (v: number | string | null) => (v === 0 ? "–" : fmt(v as number, 1)) }] : []),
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
  if (r.missing_generation_mw) parts.push(`${r.lost_generation_mw ? `the outage takes away ${fmt(r.lost_generation_mw, 1)} MW, and ` : ""}the remaining generators are ${fmt(r.missing_generation_mw, 1)} MW short of what they can produce; the calculation lets the slack bus exceed its limit, in operation load would have to be shed`);
  else if (r.lost_generation_mw) parts.push(`the other generators take over ${fmt(r.lost_generation_mw, 1)} MW`);
  if (r.lost_buses.length) {
    const listed = r.lost_buses.slice(0, 5).join(", ") + (r.lost_buses.length > 5 ? ", …" : "");
    parts.push(`cuts off ${plural(r.lost_buses.length, "bus", "buses")} (${listed}) with ${fmt(r.lost_load_mw, 1)} MW of load`);
  }
  if (r.islands > 1) parts.push(`leaves ${r.islands} separate parts, each supplied by its own generation`);
  if (r.new_overloads) parts.push(`adds ${plural(r.new_overloads, "overload")}`);
  if (r.worse_overloads) parts.push(`makes ${plural(r.worse_overloads, "overload")} worse`);
  if (r.new_voltage_violations) parts.push(`adds ${plural(r.new_voltage_violations, "voltage violation")}`);
  if (r.max_loading_branch) parts.push(`highest loading ${fmt(r.max_loading_percent, 0)} % on ${ends(r.max_loading_branch)}`);
  if (r.vm_min_pu !== null) parts.push(`voltages from ${pu(r.vm_min_pu)} pu at bus ${r.vm_min_bus} to ${pu(r.vm_max_pu)} pu at bus ${r.vm_max_bus}`);
  return `${parts.join("; ")}.`;
}
