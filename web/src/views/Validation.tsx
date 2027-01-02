"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Chart } from "@/components/Chart";
import "@/components/chartsSoon";
import { DataTable, fmt } from "@/components/DataTable";
import { Figure, Placeholder } from "@/components/Figure";
import { PageHead } from "@/components/Shell";

interface CheckError { quantity: string; max_abs_error: number; tolerance: number; location: string }
interface Check {
  case: string;
  formulation: string;
  status: string;
  detail?: string;
  errors: CheckError[];
  iterations?: number;
  solve_seconds?: number;
  peak_heap_bytes?: number;
}
interface CaseRow { id: string; buses: number; branches: number; license: string; tier?: string; reason?: string; cross_check?: { oracle: string; version: string; converged: boolean; max_abs_vm_diff_pu?: number; max_abs_va_diff_deg?: number } }
export interface Report {
  score: number;
  passed: number;
  scored: number;
  published_at: string;
  formulations: Record<string, { checks: number; scored: number; passed: number; failed: number; both_nonconvergent: number; reference_nonconvergent: number; mean_solve_seconds?: number; max_errors: Record<string, [number, string]> }>;
  /** Cases that are checked in the same way but do not count towards the score. */
  other_tiers?: Record<string, { passed: number; scored: number }>;
  tolerances: Record<string, Record<string, number>>;
  cases: CaseRow[];
  checks: Check[];
}
interface Phase { phase: string; reps: number; median_s: number; min_s: number; peak_heap_bytes: number }
interface BenchCase { case: string; kind: string; buses: number; branches: number; ac_iterations: number; jacobian_dim: number; jacobian_nnz: number; phases: Phase[] }
export interface Bench { reports: { machine: { os: string; arch: string; threads: number }; profile: string; file: string; published_at: string; cases: BenchCase[] }[] }

const STATUS: Record<string, { label: string; color: string; note: string }> = {
  pass: { label: "pass", color: "var(--ok)", note: "all quantities within tolerance" },
  mismatch: { label: "mismatch", color: "var(--bad)", note: "converged, but a quantity exceeds its tolerance" },
  solver_failed: { label: "solver failed", color: "var(--bad)", note: "reference converged, OpenFlux did not" },
  both_nonconvergent: { label: "both diverge", color: "var(--warn)", note: "neither OpenFlux nor the reference converges (not scored)" },
  reference_nonconvergent: { label: "reference diverges", color: "var(--warn)", note: "OpenFlux converged but the reference did not (not scored)" },
  harness_error: { label: "harness error", color: "var(--bad)", note: "the check could not be run" },
};

/** Formulations in display order; "ac-qlim" is AC with generator reactive limits enforced, "cpf" the maximum loading. */
const FORMULATIONS = ["ac", "dc", "ac-qlim", "cpf", "cpf-load"] as const;
const FORM_LABEL: Record<string, string> = { ac: "AC", dc: "DC", "ac-qlim": "AC, Q limits", cpf: "Max. loading", "cpf-load": "Max. loading, load only" };

function FormSwitch({ forms, form, setForm }: { forms: string[]; form: string; setForm: (f: string) => void }) {
  return (
    <div className="segmented" role="group" aria-label="Formulation">
      {forms.map((f) => (
        <button key={f} aria-pressed={form === f} onClick={() => setForm(f)}>
          {FORM_LABEL[f] ?? f}
        </button>
      ))}
    </div>
  );
}

/** The quantities of the report, in words. */
const QUANTITY: Record<string, string> = {
  vm_pu: "voltage magnitude",
  va_deg: "voltage angle",
  pg_mw: "generator P",
  qg_mvar: "generator Q",
  pf_mw: "branch P, from end",
  qf_mvar: "branch Q, from end",
  pt_mw: "branch P, to end",
  qt_mvar: "branch Q, to end",
};
const inWords = (quantity: string) => QUANTITY[quantity] ?? quantity.replaceAll("_", " ");

function worst(c: Check): CheckError | null {
  return c.errors.reduce<CheckError | null>((w, e) => (!w || e.max_abs_error / e.tolerance > w.max_abs_error / w.tolerance ? e : w), null);
}

export function ValidationView({ report: r, bench, names }: { report: Report | null; bench: Bench | null; /** Names of the networks that have a page, by case. */ names: Record<string, string> }) {
  const caseName = (id: string) => (names[id] ? <Link className="table-name" href={`/engineer/networks/${id}`} title={id}>{names[id]}</Link> : id);
  const [form, setForm] = useState<string>("ac");
  const forms = useMemo(() => FORMULATIONS.filter((f) => r?.formulations[f]), [r]);
  const caseInfo = useMemo(() => new Map((r?.cases ?? []).map((c) => [c.id, c])), [r]);
  const rows = useMemo(() => (r?.checks ?? []).filter((c) => c.formulation === form && (caseInfo.get(c.case)?.tier ?? "core") === "core"), [r, form, caseInfo]);
  const difficult = useMemo(() => {
    const status = new Map((r?.checks ?? []).map((c) => [`${c.case}/${c.formulation}`, c]));
    return (r?.cases ?? []).filter((c) => c.tier === "difficult").map((c) => ({ ...c, checks: Object.fromEntries(FORMULATIONS.map((f) => [f, status.get(`${c.id}/${f}`)])) as Record<string, Check | undefined> }));
  }, [r]);

  const errOption = useMemo(() => {
    if (!r) return null;
    const pts = rows
      .filter((c) => c.status === "pass" || c.status === "mismatch")
      .flatMap((c) =>
        c.errors.map((e) => ({ value: [caseInfo.get(c.case)?.buses ?? 0, Math.max(e.max_abs_error / e.tolerance, 1e-12)], name: `${names[c.case] ?? c.case}: ${inWords(e.quantity)} = ${e.max_abs_error.toExponential(2)} (tol ${e.tolerance})`, q: e.quantity })),
      );
    const qs = [...new Set(pts.map((p) => p.q))];
    return {
      grid: { left: 66, right: 16, top: 72, bottom: 40 },
      legend: { top: 0, left: 0 },
      tooltip: { trigger: "item", formatter: (p: { name: string }) => p.name },
      xAxis: { type: "log", name: "buses", nameLocation: "middle", nameGap: 26, min: 1, max: 10000 },
      yAxis: { type: "log", name: "max error / tolerance", nameLocation: "middle", nameGap: 48, min: 1e-12, max: 10, axisLabel: { formatter: (v: number) => v.toExponential(0) } },
      series: qs.map((q) => ({
        name: inWords(q),
        type: "scatter",
        symbolSize: 6,
        data: pts.filter((p) => p.q === q),
        markLine: q === qs[0] ? { symbol: "none", silent: true, lineStyle: { color: "#b3261e", type: "dashed" }, label: { formatter: "tolerance", position: "insideEndTop", color: "#b3261e", fontSize: 10 }, data: [{ yAxis: 1 }] } : undefined,
      })),
    };
  }, [r, rows, caseInfo, names]);

  const b = bench?.reports[0];
  const scaling = useMemo(() => {
    if (!b) return null;
    const phases = ["ac_end_to_end", "ac_solve_prepared", "ac_resolve_after_load_change_warm", "dc_solve_prepared"];
    const labels: Record<string, string> = {
      ac_end_to_end: "AC: build + solve",
      ac_solve_prepared: "AC: solve (prepared)",
      ac_resolve_after_load_change_warm: "AC: re-solve after load change (warm)",
      dc_solve_prepared: "DC: solve (prepared)",
    };
    const cs = [...b.cases].sort((a, z) => a.buses - z.buses);
    return {
      grid: { left: 66, right: 16, top: 52, bottom: 40 },
      legend: { top: 0, left: 0 },
      tooltip: { trigger: "item", formatter: (p: { seriesName: string; data: { value: [number, number]; name: string } }) => `${p.data.name}<br/>${p.seriesName}: <b>${fmt(p.data.value[1], 3)} ms</b>` },
      xAxis: { type: "log", name: "buses", nameLocation: "middle", nameGap: 26 },
      yAxis: { type: "log", name: "median time (ms)", nameLocation: "middle", nameGap: 48 },
      series: phases.map((ph) => ({
        name: labels[ph],
        type: "line",
        symbol: "circle",
        symbolSize: 6,
        data: cs
          .map((c) => ({ c, p: c.phases.find((x) => x.phase === ph) }))
          .filter((x) => x.p)
          .map(({ c, p }) => ({ value: [c.buses, p!.median_s * 1000], name: `${c.case} (${c.kind})` })),
      })),
    };
  }, [b]);

  return (
    <>
      <PageHead
        title="Validation & benchmarks"
        lead="Every network is solved by OpenFlux and by PYPOWER, an independent program, and each voltage and flow is compared. What does not pass or cannot be compared is listed too."
      />
      <div className="content">
        {!r && <div className="notice bad">There is no validation report on this server.</div>}
        {r && (
          <div className="grid cols-2">
            <Figure
              title="Agreement with PYPOWER"
              sub={`report published ${r.published_at.slice(0, 10)}`}
              foot={
                <span>
                  Reference: PYPOWER 5.1.21 (a Python port of MATPOWER&apos;s Newton–Raphson) solved at 1e-10 pu; pandapower as an independent cross-check. Corpus: PGLib-OPF v23.07 (CC BY 4.0) and hand-made OpenFlux edge cases.
                  Reproduce with <code className="mono">cargo run --release -p openflux-validate</code>.
                </span>
              }
            >
              <div className="readings">
                <div className="reading"><span className="k">Score</span><span className="v">{fmt(r.score, 1)}<small>%</small></span></div>
                <div className="reading"><span className="k">Checks passed</span><span className="v">{r.passed}<small>of {r.scored} scored</small></span></div>
                {forms.map((f) => (
                  <div className="reading" key={f}>
                    <span className="k">{FORM_LABEL[f]}</span>
                    <span className="v">
                      {r.formulations[f].passed}/{r.formulations[f].scored}
                      <small>{r.formulations[f].both_nonconvergent ? `+ ${r.formulations[f].both_nonconvergent} unscored` : ""}</small>
                    </span>
                  </div>
                ))}
              </div>
              <div className="table-wrap" style={{ marginTop: 8 }} tabIndex={0} role="region" aria-label="Tolerances and largest errors of all cases">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Quantity</th>
                      <th className="r">AC tolerance</th>
                      <th className="r">AC error</th>
                      <th className="r">DC tolerance</th>
                      <th className="r">DC error</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ["vm_pu", "voltage magnitude (pu)"],
                      ["va_deg", "voltage angle (°)"],
                      ["pg_mw", "generator P (MW)"],
                      ["qg_mvar", "generator Q (MVAr)"],
                      ["pf_mw", "branch P from (MW)"],
                      ["qf_mvar", "branch Q from (MVAr)"],
                    ].map(([q, label]) => {
                      const tolKey = q.startsWith("p") ? "p_mw" : q.startsWith("q") ? "q_mvar" : q;
                      const ac = r.formulations.ac.max_errors[q];
                      const dc = r.formulations.dc.max_errors[q];
                      return (
                        <tr key={q}>
                          <td>{label}</td>
                          <td className="r">{r.tolerances.ac[tolKey] ?? "–"}</td>
                          <td className="r" title={ac?.[1]}>{ac ? ac[0].toExponential(1) : "–"}</td>
                          <td className="r">{r.tolerances.dc[tolKey] ?? "–"}</td>
                          <td className="r" title={dc?.[1]}>{dc ? dc[0].toExponential(1) : "–"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Figure>
            <Figure title="Error relative to tolerance" sub="one dot per quantity and network; below the line passes" actions={<FormSwitch forms={forms} form={form} setForm={setForm} />}>
              {errOption ? <Chart option={errOption} height={300} ariaLabel="Scatter of validation errors relative to tolerance by network size" /> : <Placeholder>Loading…</Placeholder>}
            </Figure>
          </div>
        )}
        {r && (
          <Figure title={`Every network (${FORM_LABEL[form] ?? form})`} sub="click a column to sort" actions={<FormSwitch forms={forms} form={form} setForm={setForm} />} foot={
            <span>
              &ldquo;Both diverge&rdquo; means the reference implementation fails as well; these PGLib cases are OPF benchmarks whose stored dispatch has no power-flow solution from the given starting point. They are reported but not scored, and solve once their generation is balanced. Cross-check columns compare pandapower with the reference.
              &ldquo;AC, Q limits&rdquo; enforces generator reactive limits by switching buses from PV to PQ, as MATPOWER does with <code className="mono">ENFORCE_Q_LIMS</code>; its reference runs MATPOWER&apos;s loop around PYPOWER&apos;s solver, with the same AC tolerances.
              &ldquo;Max. loading&rdquo; compares the nose of the PV curve with a point-of-collapse solution built on PYPOWER, a different method from the engine&apos;s continuation.
            </span>
          }>
            <DataTable<Check>
              rows={rows}
              rowKey={(c) => c.case}
              filterPlaceholder="Filter networks"
              initialSort={{ key: "buses", dir: "asc" }}
              maxHeight={560}
              columns={[
                { key: "case", label: "Network", value: (c) => (names[c.case] ? `${names[c.case]} (${c.case})` : c.case), format: (_, c) => caseName(c.case) },
                { key: "status", label: "Status", value: (c) => c.status, format: (v, c) => <span className="status" style={{ color: STATUS[v as string]?.color }} title={c.detail || STATUS[v as string]?.note}>{STATUS[v as string]?.label ?? v}</span> },
                { key: "buses", label: "Buses", align: "r", value: (c) => caseInfo.get(c.case)?.buses ?? null },
                { key: "worst", label: "Largest error in", value: (c) => { const w = worst(c); return w && inWords(w.quantity); } },
                { key: "err", label: "Error / tolerance", align: "r", value: (c) => { const w = worst(c); return w ? w.max_abs_error / w.tolerance : null; }, format: (v) => (v === null ? "–" : (v as number).toExponential(1)) },
                { key: "it", label: "Iterations", align: "r", value: (c) => c.iterations ?? null },
                { key: "t", label: "Solve ms", align: "r", value: (c) => (c.solve_seconds ?? 0) * 1000, format: (v) => fmt(v as number, 2) },
                { key: "pp", label: "ΔV of pandapower, pu", align: "r", value: (c) => (c.formulation !== "ac" && c.formulation !== "dc" ? null : (caseInfo.get(c.case)?.cross_check?.max_abs_vm_diff_pu ?? null)), format: (v) => (v === null ? "–" : (v as number).toExponential(1)) },
              ]}
            />
          </Figure>
        )}
        {r?.other_tiers?.difficult && (
          <Figure
            title="Difficult cases"
            sub={`${r.other_tiers.difficult.passed} of ${r.other_tiers.difficult.scored} scored checks pass; not part of the score above`}
            foot={
              <span>
                Networks chosen because a power flow is hard on them, compared with the same reference and the same tolerances. The four whose name starts with ofd are synthetic, written for this purpose; the others are PGLib-OPF v23.07 (CC BY 4.0), one of them with its loads scaled.
              </span>
            }
          >
            <DataTable<(typeof difficult)[number]>
              rows={difficult}
              rowKey={(c) => c.id}
              initialSort={{ key: "buses", dir: "asc" }}
              columns={[
                { key: "case", label: "Network", value: (c) => (names[c.id] ? `${names[c.id]} (${c.id})` : c.id), format: (_, c) => caseName(c.id) },
                { key: "buses", label: "Buses", align: "r", value: (c) => c.buses },
                { key: "reason", label: "Why it is hard", value: (c) => c.reason ?? "", format: (v) => <span className="table-text">{v}</span> },
                ...forms.map((f) => ({
                  key: f,
                  label: FORM_LABEL[f],
                  value: (c: (typeof difficult)[number]) => c.checks[f]?.status ?? null,
                  format: (v: string | number | null) => (v === null ? "–" : <span className="status" style={{ color: STATUS[v]?.color }} title={STATUS[v]?.note}>{STATUS[v]?.label ?? v}</span>),
                })),
              ]}
            />
          </Figure>
        )}
        {b && (
          <div className="grid cols-2">
            <Figure title="Runtime scaling" sub={`${b.profile} build, ${b.machine.os}/${b.machine.arch}, single thread`} foot={<span>Median of repeated runs. Synthetic grids are generated deterministically and labelled as such. Reproduce with <code className="mono">cargo run --release -p openflux-bench</code>; baseline file <code className="mono">{b.file}</code>.</span>}>
              {scaling && <Chart option={scaling} height={300} ariaLabel="Runtime versus network size, log-log" />}
            </Figure>
            <Figure title="Benchmark detail" sub="median wall time per phase">
              <DataTable<BenchCase>
                rows={b.cases}
                rowKey={(c) => c.case}
                initialSort={{ key: "buses", dir: "asc" }}
                columns={[
                  { key: "case", label: "Case", value: (c) => c.case.replace("pglib_opf_", "") },
                  { key: "kind", label: "Kind", value: (c) => c.kind },
                  { key: "buses", label: "Buses", align: "r", value: (c) => c.buses },
                  { key: "it", label: "Iter.", align: "r", value: (c) => c.ac_iterations },
                  { key: "nnz", label: "J nnz", align: "r", value: (c) => c.jacobian_nnz },
                  { key: "e2e", label: "AC total ms", align: "r", value: (c) => (c.phases.find((p) => p.phase === "ac_end_to_end")?.median_s ?? NaN) * 1000, format: (v) => fmt(v as number, 2) },
                  { key: "warm", label: "Re-solve ms", align: "r", value: (c) => (c.phases.find((p) => p.phase === "ac_resolve_after_load_change_warm")?.median_s ?? NaN) * 1000, format: (v) => fmt(v as number, 2) },
                  { key: "mem", label: "Peak MB", align: "r", value: (c) => (c.phases.find((p) => p.phase === "ac_end_to_end")?.peak_heap_bytes ?? NaN) / 1048576, format: (v) => fmt(v as number, 1) },
                ]}
              />
            </Figure>
          </div>
        )}
        <section className="prose">
          <h2>Known limitations</h2>
          <ul>
            <li>Generator reactive-power limits are enforced only on request, without switching back from PQ to PV, and never along the PV curve.</li>
            <li>The slack bus covers the whole mismatch during a power flow; &ldquo;Balance generation&rdquo; shares it over the generators as a separate step. No controllable transformer taps or phase shifters, no HVDC.</li>
            <li>The sparse LU uses a general ordering; very large meshed 2-D grids show heavy fill-in (30 000-bus synthetic grid ≈ 0.8 s, ≈ 270 MB).</li>
            <li>The pandapower cross-check converts an equivalent case, because pandapower&apos;s own MATPOWER import changes the model in five ways; they are explained in <Link href="/learn/guides/pandapower-from-ppc">a guide of its own</Link>.</li>
          </ul>
          <h2>Contribute a solver</h2>
          <p>
            The validation harness is the contribution interface: implement a new solver or formulation, run <code>openflux-validate</code>, and the report tells you exactly how it compares
            with the reference on every case. Reference outputs are generated by a pinned oracle and are never edited by hand; see <code>validation/README.md</code>.
          </p>
        </section>
      </div>
    </>
  );
}
