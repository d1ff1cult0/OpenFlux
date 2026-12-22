"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Chart } from "@/components/Chart";
import { DataTable, fmt } from "@/components/DataTable";
import { Ends } from "@/components/Ends";
import { Figure, Placeholder } from "@/components/Figure";
import { networkAtStep } from "@/engine/client";
import { keep } from "@/engine/current";
import { busNames, endNames } from "@/engine/names";
import { bySeverity, summarize, withinLimits, type Profile, type SeriesRun } from "@/engine/series";
import type { SeriesBranch, SeriesBus, SeriesRequest, SeriesStep } from "@/engine/types";

/** Rows listed in the table; the CSV file has all of them. */
const LISTED = 500;

const pu = (v: number | string | null) => (v === null ? "–" : (v as number).toFixed(3));
const LIMIT = { symbol: "none", silent: true, lineStyle: { color: "#5b6772", type: "dashed", width: 1.5 } };

function state(r: SeriesStep): string {
  if (r.status !== "converged") return "no solution";
  const parts = [r.overloads ? "overloads" : "", r.voltage_violations ? "voltages" : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : "within limits";
}

/** Result of the "Load profile" experiment: loadings and voltages over time, the worst steps, and every branch and bus. `request` is what was solved. */
export function LoadProfile({ run, request, profile }: { run: SeriesRun | null; request: SeriesRequest | null; profile: Profile | null }) {
  const router = useRouter();
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const net = request?.network ?? null;
  const names = useMemo(() => busNames(net), [net]);
  const totals = useMemo(() => (run ? summarize(run.steps) : null), [run]);
  const rank = useMemo(() => new Map([...(run?.steps ?? [])].sort(bySeverity).map((r, i) => [r, i + 1])), [run]);
  const at = useMemo(() => new Map(run?.steps.map((s) => [s.step, s.time])), [run]);
  const selected = run?.steps.find((s) => String(s.step) === chosen) ?? null;
  const ends = (k: number | null) => (k === null ? null : `${net?.branches[k - 1]?.from}–${net?.branches[k - 1]?.to}`);
  const file = (table: string) => `${net?.name || "network"}-profile-${table}.csv`;

  const option = useMemo(() => {
    if (!run) return null;
    const axis = (i: number, last: boolean) => ({ type: "category", gridIndex: i, data: run.steps.map((s) => s.time), boundaryGap: false, axisLabel: { show: last, hideOverlap: true }, axisTick: { show: last } });
    const value = (i: number, name: string) => ({ type: "value", gridIndex: i, scale: true, splitNumber: 3, name, nameLocation: "end", nameTextStyle: { align: "left", padding: [0, 0, 0, -44] } });
    const line = (i: number, name: string, color: string, data: (number | null)[], extra: object = {}) => ({ name, type: "line", xAxisIndex: i, yAxisIndex: i, symbol: "none", sampling: "minmax", color, lineStyle: { width: 1.4 }, data, ...extra });
    const grid = (top: number, height: number) => ({ left: 56, right: 18, top, height });
    const rated = run.steps.some((s) => s.max_loading_percent !== null);
    return {
      grid: [grid(24, 90), grid(156, 110), grid(308, 110)],
      tooltip: { trigger: "axis", valueFormatter: (v: number | null) => (v === null || v === undefined ? "–" : fmt(v, v < 3 ? 3 : 1)) },
      axisPointer: { link: [{ xAxisIndex: "all" }] },
      dataZoom: [{ type: "slider", xAxisIndex: [0, 1, 2], bottom: 4, height: 22 }],
      xAxis: [axis(0, false), axis(1, false), axis(2, true)],
      yAxis: [value(0, "load (MW)"), { ...value(1, rated ? "highest branch loading (%); the dashed line is the rating" : "highest branch loading: the network has no ratings"), min: 0 }, value(2, "lowest and highest bus voltage (pu)")],
      series: [
        line(0, "load (MW)", "#5b6772", run.steps.map((s) => s.load_mw)),
        line(1, "highest loading (%)", "#d9853b", run.steps.map((s) => s.max_loading_percent), rated ? { markLine: { ...LIMIT, label: { show: false }, data: [{ yAxis: 100 }] } } : {}),
        line(2, "highest voltage (pu)", "#2d5fa8", run.steps.map((s) => s.vm_max_pu)),
        line(2, "lowest voltage (pu)", "#2d5fa8", run.steps.map((s) => s.vm_min_pu)),
      ],
    };
  }, [run]);

  const openStep = async (s: SeriesStep) => {
    setError(null);
    try {
      const network = await networkAtStep(request!, s.step);
      const id = keep({ network: { ...network, name: `${network.name || "network"}, ${s.time}` }, notes: [] });
      router.push(`/engineer/grid?from=${id}`);
    } catch (e) {
      setError(`This step cannot be opened in the workbench: ${(e as Error).message}`);
    }
  };
  const when = (step: number | null) => (step === null ? null : (at.get(step) ?? String(step)));

  return (
    <>
      <div className="grid cols-main-side" style={{ gridTemplateColumns: "minmax(0,1.2fr) minmax(0,1fr)" }}>
        <Figure
          title="Load profile"
          sub={profile ? `a power flow for every step: ${profile.name}${profile.status === "synthetic" ? " (synthetic)" : ""}` : "a power flow for every step of the profile"}
          foot={
            <span>
              {profile?.source && (
                <>
                  Load: {profile.source.attribution}, <a href={profile.source.licence_url}>licence</a>; divided by its peak of {fmt(profile.source.peak_mw, 0)} MW and applied to the loads of this network, which is not a model of that country.
                  {profile.source.missing_intervals ? ` ${fmt(profile.source.missing_intervals, 0)} interval(s) without data left out.` : ""}{" "}
                </>
              )}
              Generators without a column of their own share the change in load within their limits; the slack bus supplies the losses and what does not fit. With &ldquo;Generation follows load&rdquo; off it supplies the whole change. Every step
              stands alone: no storage, ramp limits or switching. Generator reactive limits are not enforced.
            </span>
          }
        >
          {totals ? (
            <div className="readings">
              <div className="reading"><span className="k">Steps</span><span className="v">{fmt(totals.steps, 0)}</span></div>
              <div className="reading"><span className="k">Within limits</span><span className="v" style={{ color: "var(--ok)" }}>{fmt(totals.within_limits, 0)}</span></div>
              <div className="reading"><span className="k">With overloads</span><span className="v" style={{ color: totals.with_overloads ? "var(--bad)" : undefined }}>{fmt(totals.with_overloads, 0)}</span></div>
              <div className="reading"><span className="k">Voltage violations</span><span className="v" style={{ color: totals.with_voltage_violations ? "var(--bad)" : undefined }}>{fmt(totals.with_voltage_violations, 0)}</span></div>
              <div className="reading"><span className="k">No solution</span><span className="v">{fmt(totals.without_solution, 0)}</span></div>
              <div className="reading"><span className="k">Branch losses</span><span className="v">{fmt(totals.losses_percent_of_load, 2)}<small>% of load</small></span></div>
            </div>
          ) : (
            <Placeholder>
              Run the experiment with the example year or the measured load of a country, or import a CSV file with a line per step: a <code>time</code> column, and <code>load</code> (a factor on all loads), <code>load_mw</code> (their total) or <code>load_mw@12</code> (at bus 12). The
              same names with <code>generation</code> set generators.
            </Placeholder>
          )}
          {option && <Chart option={option} height={490} ariaLabel="Load, highest branch loading, and lowest and highest voltage in every step of the profile" table={false} credit={profile?.source?.attribution ?? (profile?.status === "synthetic" ? "synthetic load profile" : undefined)} />}
        </Figure>
        <Figure title="Steps" sub="most severe first; select one for details">
          {run ? (
            <>
              <div role="status" style={{ minHeight: 40, fontSize: "var(--fs-sm)" }}>
                {selected && (
                  <>
                    <strong>{selected.time}</strong>: {describe(selected, ends)}{" "}
                    <button type="button" className="linklike" onClick={() => void openStep(selected)}>Open this step in the workbench</button>
                  </>
                )}
                {error && <div role="alert">{error}</div>}
              </div>
              <DataTable<SeriesStep>
                rows={run.steps}
                rowKey={(r) => String(r.step)}
                initialSort={{ key: "rank", dir: "asc" }}
                filterPlaceholder="Filter steps"
                csv={{ file: file("steps") }}
                maxHeight={560}
                maxRows={LISTED}
                onRowClick={(r) => setChosen(String(r.step))}
                rowLabel={(r) => `Step ${r.time}`}
                selectedKey={chosen}
                columns={[
                  { key: "t", label: "Step", value: (r) => r.time },
                  { key: "st", label: "State", value: state, format: (v, r) => <span className="status" style={{ color: withinLimits(r) ? "var(--ok)" : "var(--bad)" }}>{v}</span> },
                  { key: "l", label: "Load MW", align: "r", value: (r) => r.load_mw, format: (v) => fmt(v as number, 0) },
                  { key: "ml", label: "Max load %", align: "r", value: (r) => r.max_loading_percent, format: (v) => fmt(v as number | null, 0), className: (r) => ((r.max_loading_percent ?? 0) > 100 ? "bad" : undefined) },
                  { key: "wb", label: "on branch", value: (r) => ends(r.max_loading_branch) },
                  { key: "o", label: "Overloads", align: "r", value: (r) => (r.status === "converged" ? r.overloads : null) },
                  { key: "vn", label: "V min", align: "r", value: (r) => r.vm_min_pu, format: pu },
                  { key: "vx", label: "V max", align: "r", value: (r) => r.vm_max_pu, format: pu },
                  { key: "vv", label: "V viol.", align: "r", value: (r) => r.voltage_violations },
                  { key: "s", label: "Slack MW", align: "r", value: (r) => r.slack_mw, format: (v) => fmt(v as number | null, 0), title: "output of the generators at the slack bus" },
                  { key: "rank", label: "Rank", align: "r", value: (r) => rank.get(r) ?? null },
                ]}
              />
            </>
          ) : (
            <Placeholder>No results yet</Placeholder>
          )}
        </Figure>
      </div>
      {run && (
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))" }}>
          <Figure title="Branches" sub="highest loading over the profile">
            <DataTable<SeriesBranch>
              rows={run.branches}
              rowKey={(b) => String(b.index)}
              initialSort={{ key: "ml", dir: "desc" }}
              filterPlaceholder="Filter branches"
              csv={{ file: file("branches") }}
              maxHeight={420}
              maxRows={LISTED}
              columns={[
                { key: "i", label: "#", align: "r", value: (b) => b.index },
                { key: "e", label: "From–to", value: (b) => [ends(b.index), endNames(names, b.from, b.to)].filter(Boolean).join(" "), format: (_, b) => <Ends short={`${b.from}–${b.to}`} names={endNames(names, b.from, b.to)} /> },
                { key: "ml", label: "Max load %", align: "r", value: (b) => b.max_loading_percent, format: (v) => fmt(v as number | null, 0), className: (b) => ((b.max_loading_percent ?? 0) > 100 ? "bad" : undefined) },
                { key: "at", label: "at step", value: (b) => when(b.max_loading_step) },
                { key: "n", label: "Steps overloaded", align: "r", value: (b) => b.steps_overloaded, format: (v) => fmt(v as number, 0) },
              ]}
            />
          </Figure>
          <Figure title="Buses" sub="voltages over the profile">
            <DataTable<SeriesBus>
              rows={run.buses}
              rowKey={(b) => String(b.id)}
              initialSort={{ key: "n", dir: "desc" }}
              filterPlaceholder="Filter buses"
              csv={{ file: file("buses") }}
              maxHeight={420}
              maxRows={LISTED}
              columns={[
                { key: "id", label: "Bus", align: "r", value: (b) => b.id },
                ...(names.size ? [{ key: "name", label: "Name", value: (b: SeriesBus) => names.get(b.id) ?? null }] : []),
                { key: "vn", label: "V min", align: "r", value: (b) => b.vm_min_pu, format: pu },
                { key: "na", label: "at step", value: (b) => when(b.vm_min_step) },
                { key: "vx", label: "V max", align: "r", value: (b) => b.vm_max_pu, format: pu },
                { key: "xa", label: "at step", value: (b) => when(b.vm_max_step) },
                { key: "n", label: "Steps outside limits", align: "r", value: (b) => b.steps_outside_limits, format: (v) => fmt(v as number, 0) },
              ]}
            />
          </Figure>
        </div>
      )}
    </>
  );
}

function describe(r: SeriesStep, ends: (k: number | null) => string | null): string {
  if (r.status !== "converged") return `the power flow has no solution (${r.status.replaceAll("_", " ")}) with ${fmt(r.load_mw, 0)} MW of load.`;
  const parts = [`${fmt(r.load_mw, 0)} MW of load, of which the slack bus supplies ${fmt(r.slack_mw, 0)} MW`];
  if (r.max_loading_branch) parts.push(`highest loading ${fmt(r.max_loading_percent, 0)} % on ${ends(r.max_loading_branch)}`);
  parts.push(`voltages from ${pu(r.vm_min_pu)} pu at bus ${r.vm_min_bus} to ${pu(r.vm_max_pu)} pu at bus ${r.vm_max_bus}`);
  return `${parts.join("; ")}.`;
}
