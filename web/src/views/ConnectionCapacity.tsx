"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { DataTable, fmt } from "@/components/DataTable";
import { Figure, Placeholder } from "@/components/Figure";
import { classes, classOf, explain, limitText, outageOf, workbenchLink } from "@/engine/capacity";
import { refQuery, type NetworkRef } from "@/engine/current";
import { layoutNetwork } from "@/engine/layout";
import { branchNames, busNames } from "@/engine/names";
import { placeNetwork, type Placing } from "@/engine/placing";
import type { CapacityResult, CapacityRow, NetworkDoc, Rating } from "@/engine/types";

/** From little to much room; the outline keeps the lightest one visible. */
const RAMP = ["#dcefed", "#a5d3cf", "#66afa9", "#2b8680", "#08524e"];
/** Load at which to look at generation again: near the lowest of a year in many distribution networks. */
const LOW_LOAD = 0.25;
/** The classes over the ramp, whose ends are always used. */
const colour = (k: number, count: number) => RAMP[count < 2 ? 2 : Math.round((k * (RAMP.length - 1)) / (count - 1))];

/** Result of the "Connection capacity" experiment: a map of the network and a table of the buses. */
export function ConnectionCapacity({ rating, net, result, network, balance, running }: { rating: Rating; net: NetworkDoc | null; result: CapacityResult | null; network: NetworkRef | null; balance: boolean; running: boolean }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const [placing, setPlacing] = useState<{ net: NetworkDoc; placing: Placing } | null>(null);
  useEffect(() => {
    if (!net) return;
    const stop = new AbortController();
    void Promise.resolve(layoutNetwork(net, stop.signal)).then((layout) => {
      if (!stop.signal.aborted) setPlacing({ net, placing: placeNetwork(net, layout) });
    });
    return () => stop.abort();
  }, [net]);
  const branches = useMemo(() => branchNames(net), [net]);
  const names = useMemo(() => busNames(net), [net]);
  const rows = useMemo(() => [...(result?.buses ?? [])].sort((a, b) => a.max_mw - b.max_mw), [result]);
  const bounds = useMemo(() => (rows.length ? classes(rows.map((r) => r.max_mw)) : []), [rows]);
  const row = rows.find((r) => r.bus === chosen) ?? null;
  const load = result?.direction === "load";
  const secure = !!result?.outages?.length;
  const choose = (bus: number) => setChosen(bus === chosen ? null : bus);
  const largest = result?.max_considered_mw ?? 0;
  const middle = rows[Math.floor(rows.length / 2)];

  return (
    <div className="grid cols-main-side" style={{ gridTemplateColumns: "minmax(0,1.2fr) minmax(0,1fr)" }}>
      <Figure
        title="Connection capacity"
        sub={result ? `the largest ${load ? "load" : "generation"} at one bus at a time${secure ? `, also after the outage of any branch${rating === "a" ? "" : `, on rating ${rating.toUpperCase()}`}` : ""}` : "how much can be connected at every bus"}
        foot={
          <span>
            Power is added at one bus until the AC power flow overloads a branch or takes a voltage out of its range that the network keeps without it. The slack bus compensates it, and it brings no reactive power.{" "}
            {secure && "What an outage violates by itself is not held against the bus, unless the addition makes it clearly worse; the N-1 experiment lists those outages. "}The buses are
            separate questions: two capacities cannot be added. The drawing is arranged by a computer and is not a map.
          </span>
        }
      >
        {rows.length > 0 && (
          <div className="readings">
            <div className="reading"><span className="k">Least room</span><span className="v">{fmt(rows[0].max_mw, 1)}<small>MW at bus {rows[0].bus}</small></span></div>
            <div className="reading"><span className="k">Median</span><span className="v">{fmt(middle.max_mw, 1)}<small>MW</small></span></div>
            <div className="reading"><span className="k">No limit up to {fmt(largest, largest < 10 ? 1 : 0)} MW</span><span className="v">{rows.filter((r) => !r.limit).length}<small>of {rows.length} buses</small></span></div>
          </div>
        )}
        {result && net && placing?.net === net ? (
          <>
            <CapacityMap placing={placing.placing} rows={rows} bounds={bounds} row={row} out={row && outageOf(result, row)} branches={branches} onChoose={choose} />
            <ul className="capacity-key" aria-label="Colours of the buses, in MW">
              {Array.from({ length: bounds.length + 1 }, (_, k) => (
                <li key={k}>
                  <span style={{ background: colour(k, bounds.length + 1) }} />
                  {k === 0 ? (bounds.length ? `below ${fmt(bounds[0])}` : "all buses") : k === bounds.length ? `${fmt(bounds[k - 1])} or more` : `${fmt(bounds[k - 1])} to ${fmt(bounds[k])}`}
                  {k === bounds.length && bounds.length ? " MW" : ""}
                </li>
              ))}
            </ul>
            <p className="capacity-text" aria-live="polite">
              {row ? (
                <>
                  {explain(net, result, row)}{" "}
                  {network && !balance && row.max_mw > 0 && <Link href={workbenchLink(network, net, result, row)}>See it in the workbench</Link>}
                </>
              ) : running ? (
                "More buses follow."
              ) : (
                "Choose a bus in the drawing or in the table to see what limits it."
              )}
            </p>
            {!load && !running && network && network.loadScale !== LOW_LOAD && (
              <p className="capacity-text">
                Solar and wind often have less room when the load is low.{" "}
                <Link href={`/engineer/lab?${refQuery({ ...network, loadScale: LOW_LOAD }, "scale")}&experiment=capacity&connect=generation${secure ? "&secure=1" : ""}${rating === "a" ? "" : `&rating=${rating}`}${balance ? "&balance=1" : ""}&run=1`}>
                  Calculate this again at {100 * LOW_LOAD} % load
                </Link>
              </p>
            )}
          </>
        ) : (
          <Placeholder>{result ? "Drawing the network…" : "Run the experiment to see how much every bus can take."}</Placeholder>
        )}
      </Figure>
      <Figure title="Buses" sub="least room first">
        {rows.length ? (
          <DataTable<CapacityRow>
            rows={rows}
            rowKey={(r) => String(r.bus)}
            initialSort={{ key: "mw", dir: "asc" }}
            filterPlaceholder="Filter"
            selectedKey={chosen === null ? null : String(chosen)}
            onRowClick={(r) => choose(r.bus)}
            rowLabel={(r) => `Show bus ${r.bus}`}
            maxHeight={560}
            maxRows={500}
            csv={{ file: `openflux-capacity-${load ? "load" : "generation"}.csv` }}
            columns={[
              { key: "id", label: "Bus", align: "r", value: (r) => r.bus },
              ...(names.size ? [{ key: "name", label: "Name", value: (r: CapacityRow) => names.get(r.bus) ?? null }] : []),
              { key: "mw", label: "Room MW", align: "r", value: (r) => r.max_mw, format: (v, r) => `${r.limit ? "" : "≥ "}${fmt(v as number, 1)}` },
              { key: "limit", label: "Limited by", value: (r) => limitText(branches, r) },
              ...(secure ? [{ key: "out", label: "After outage of", value: (r: CapacityRow) => { const k = outageOf(result!, r); return k === null ? null : branches[k - 1]; } }] : []),
            ]}
          />
        ) : (
          <Placeholder>No results yet</Placeholder>
        )}
      </Figure>
    </div>
  );
}

function CapacityMap({ placing, rows, bounds, row, out, branches, onChoose }: { placing: Placing; rows: CapacityRow[]; bounds: number[]; row: CapacityRow | null; out: number | null; branches: string[]; onChoose: (bus: number) => void }) {
  const at = useMemo(() => new Map(placing.buses.map((b) => [b.id, b])), [placing]);
  const room = useMemo(() => new Map(rows.map((r) => [r.bus, r])), [rows]);
  const { dot } = placing;
  const small = placing.buses.length <= 40;
  const path = (k: number) => {
    const b = placing.branches[k - 1];
    const [p, q] = [at.get(b.from)!, at.get(b.to)!];
    return `M${p.x} ${p.y}L${q.x} ${q.y}`;
  };
  const all = useMemo(() => placing.branches.filter((b) => b.on).map((b) => `M${at.get(b.from)!.x} ${at.get(b.from)!.y}L${at.get(b.to)!.x} ${at.get(b.to)!.y}`).join(""), [placing, at]);
  const { limit } = row ?? {};
  const chosen = row && at.get(row.bus);
  const low = limit?.kind === "voltage" ? at.get(limit.bus) : null;
  return (
    <div className="network-sketch capacity-map">
      <svg viewBox={placing.viewBox} role="img" aria-label="Diagram of the network. Darker buses have more room; the table has the numbers.">
        <path className="line" d={all} strokeWidth={dot / 6} />
        {limit?.kind === "loading" && (
          <path className="over" d={path(limit.branch)} strokeWidth={dot / 2}>
            <title>{`${branches[limit.branch - 1]} is the first to be overloaded`}</title>
          </path>
        )}
        {out !== null && (
          <>
            <path d={path(out)} stroke="var(--paper)" strokeWidth={dot / 2} />
            <path className="gone" d={path(out)} strokeWidth={dot / 3} strokeDasharray={`${dot / 2} ${dot / 1.5}`}>
              <title>{`${branches[out - 1]} is out of service`}</title>
            </path>
          </>
        )}
        {placing.buses.map((b) => {
          const r = room.get(b.id);
          return (
            <g key={b.id} className={r ? "bus-choice" : undefined} onClick={r && (() => onChoose(b.id))}>
              <title>{r ? `Bus ${b.id}: ${r.limit ? "" : "at least "}${fmt(r.max_mw, 1)} MW` : `Bus ${b.id}`}</title>
              <circle cx={b.x} cy={b.y} r={0.7 * dot} fill={r ? colour(classOf(bounds, r.max_mw), bounds.length + 1) : "var(--paper)"} strokeWidth={dot / 12} />
              {small && <text x={b.x} y={b.y - dot}>{b.id}</text>}
            </g>
          );
        })}
        {low && <circle className="violated" cx={low.x} cy={low.y} r={1.35 * dot} strokeWidth={dot / 4} />}
        {chosen && <circle className="chosen" cx={chosen.x} cy={chosen.y} r={1.05 * dot} strokeWidth={dot / 4} />}
      </svg>
      {row && (
        <p className="marks">
          <span><i className="mark-chosen" />bus {row.bus}</span>
          {limit?.kind === "voltage" && <span><i className="mark-violated" />voltage limit at bus {limit.bus}</span>}
          {limit?.kind === "loading" && <span><i className="mark-over" />rating of {branches[limit.branch - 1]}</span>}
          {out !== null && <span><i className="mark-gone" />{branches[out - 1]} out of service</span>}
        </p>
      )}
    </div>
  );
}
