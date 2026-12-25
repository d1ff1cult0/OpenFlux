"use client";

import { useId } from "react";
import { CopyValues, useLinkedValues } from "@/components/ShareValues";
import { check, inertia, pointByPoint, readValue, simulate, study, type Run, type Study, type Swing } from "@/engine/swing";

type Input = Record<"h" | "hz" | "pm" | "before" | "during" | "after" | "clearing" | "step", string>;
const START: Input = { h: "5", hz: "60", pm: "1", before: "2.1", during: "0.808", after: "1.5", clearing: "0.225", step: "0.05" };
const TERMINALS: Input = { h: "4", hz: "50", pm: "0.8", before: "1.1*1.0/0.5", during: "0", after: "1.1*1.0/0.5", clearing: "0.2", step: "0.05" };
const DISTANT: Input = { h: "4", hz: "50", pm: "0.6", before: "1.9", during: "1.3", after: "1.6", clearing: "0.5", step: "0.05" };

const DEG = 180 / Math.PI;
const n = (x: number, digits = 2) => (Number(x.toFixed(digits)) === 0 ? 0 : x).toFixed(digits).replace("-", "−");
const deg = (x: number, digits = 2) => `${n(x * DEG, digits)}°`;
const short = (x: number) => String(Number(x.toPrecision(5))).replace("-", "−");

interface Solved {
  s: Swing;
  clearing: number;
  step: number | null;
  r: Study;
  run: Run;
}

function solve(text: Input): Solved | { error: string } {
  try {
    const [h, hz, pm, before, during, after, clearing, step] = [text.h, text.hz, text.pm, text.before, text.during, text.after, text.clearing, text.step].map(readValue);
    const s = check({ h, hz, pm, before, during, after });
    if (!(clearing >= 0 && clearing <= 5)) throw new Error("The clearing time must be from 0 to 5 s.");
    return { s, clearing, step: step >= 0.001 && step <= 0.2 ? step : null, r: study(s), run: simulate(s, clearing) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const W = 460;
const H = 290;
const BOX = { left: 46, right: 14, top: 16, bottom: 34 };
const down = H - BOX.bottom;
const across = W - BOX.left - BOX.right;

/** Power against angle, with the two areas. */
function Areas({ s, r, run }: Solved) {
  const top = 1.08 * Math.max(s.before, s.pm);
  const x = (delta: number) => BOX.left + (delta / Math.PI) * across;
  const y = (p: number) => down - (p / top) * (down - BOX.top);
  const line = (pmax: number, from = 0, to = Math.PI) => Array.from({ length: 61 }, (_, i) => from + ((to - from) * i) / 60).map((d, i) => `${i ? "L" : "M"}${x(d).toFixed(1)},${y(pmax * Math.sin(d)).toFixed(1)}`).join("");
  const between = (pmax: number, from: number, to: number) => `${line(pmax, from, to)}L${x(to).toFixed(1)},${y(s.pm).toFixed(1)}L${x(from).toFixed(1)},${y(s.pm).toFixed(1)}Z`;
  const cleared = Math.min(run.cleared.delta, Math.PI);
  const last = run.peak ?? r.limit;
  const label = `Power against angle. The rotor starts at ${deg(r.start, 1)}, the fault is cleared at ${deg(run.cleared.delta, 1)}, and ${run.peak ? `it turns back at ${deg(run.peak, 1)}` : "it does not turn back"}.`;
  // Curves with the same power are one curve with one name.
  const curves = [
    { p: s.before, name: s.before === s.after ? "before and after" : "before", kind: "before" },
    ...(s.after < s.before ? [{ p: s.after, name: s.after === s.during ? "during and after" : "after", kind: "after" }] : []),
    ...(s.during < s.after ? [{ p: s.during, name: "during the fault", kind: "during" }] : []),
  ];
  return (
    <figure>
      <figcaption>
        <b>Power against angle</b>, in pu
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <title>{label}</title>
        {cleared > r.start && <path d={between(s.during, r.start, cleared)} className="gain" />}
        {last !== null && last > cleared && <path d={between(s.after, cleared, last)} className="brake" />}
        <line x1={BOX.left} x2={W - BOX.right} y1={down} y2={down} className="axis" />
        {[0, 45, 90, 135, 180].map((d) => (
          <text key={d} x={x(d / DEG)} y={down + 16} textAnchor={d === 180 ? "end" : "middle"}>
            {d}°
          </text>
        ))}
        {curves.map((c) => (
          <g key={c.kind}>
            <path d={line(c.p)} className={`curve ${c.kind}`} />
            <text x={x(Math.PI / 2)} y={y(c.p) - 5} textAnchor="middle">
              {c.name}
            </text>
          </g>
        ))}
        <line x1={BOX.left} x2={W - BOX.right} y1={y(s.pm)} y2={y(s.pm)} className="level" />
        <text x={BOX.left - 6} y={y(s.pm) + 4} textAnchor="end">
          Pm
        </text>
        <line x1={x(cleared)} x2={x(cleared)} y1={y(s.pm)} y2={y(s.after * Math.sin(cleared))} className="moment" />
      </svg>
    </figure>
  );
}

/** The angle over time. */
function Swinging({ r, run, clearing }: Solved) {
  const highest = Math.max(...run.samples.map((p) => p.delta));
  const top = run.stable ? Math.max((r.limit ?? 0) * 1.12, highest * 1.08) : 1.5 * Math.PI;
  const lowest = Math.min(0, ...run.samples.map((p) => p.delta));
  const cut = run.samples.findIndex((p) => p.delta > top);
  const shown = cut < 0 ? run.samples : run.samples.slice(0, cut);
  const end = run.stable ? run.samples.at(-1)!.t : Math.max(shown.at(-1)!.t * 1.15, clearing * 1.05);
  const x = (t: number) => BOX.left + (t / end) * across;
  const y = (d: number) => down - ((d - lowest) / (top - lowest)) * (down - BOX.top);
  const every = [0.1, 0.2, 0.5, 1, 2, 5].find((k) => end / k <= 6)!;
  const label = `Angle over time. ${run.stable ? `It swings to ${deg(run.peak!, 1)} and comes back.` : "It keeps growing: the machine loses synchronism."}`;
  const path = shown.filter((_, i) => i % 3 === 0 || i === shown.length - 1).map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.delta).toFixed(1)}`);
  return (
    <figure>
      <figcaption>
        <b>Angle of the rotor over time</b>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <title>{label}</title>
        {[0, 90, 180, 270].filter((d) => d / DEG <= top).map((d) => (
          <g key={d}>
            <line x1={BOX.left} x2={W - BOX.right} y1={y(d / DEG)} y2={y(d / DEG)} className={d ? "grid" : "axis"} />
            <text x={BOX.left - 6} y={y(d / DEG) + 4} textAnchor="end">
              {d}°
            </text>
          </g>
        ))}
        {Array.from({ length: Math.floor(end / every + 1e-9) + 1 }, (_, i) => i * every).map((t) => (
          <text key={t} x={x(t)} y={down + 16} textAnchor="middle">
            {Number(t.toFixed(1))} s
          </text>
        ))}
        {r.limit !== null && (
          <>
            <line x1={BOX.left} x2={W - BOX.right} y1={y(r.limit)} y2={y(r.limit)} className="level" />
            <text x={W - BOX.right} y={y(r.limit) - 5} textAnchor="end">
              limit {deg(r.limit, 1)}
            </text>
          </>
        )}
        <line x1={x(clearing)} x2={x(clearing)} y1={BOX.top} y2={down} className="moment" />
        <text x={x(clearing) + 5} y={down - 6}>
          cleared
        </text>
        <path d={path.join("")} className={`curve ${run.stable ? "after" : "lost"}`} />
      </svg>
    </figure>
  );
}

function ByHand({ s, r }: Solved) {
  const c = r.critical;
  return (
    <ol className="fault-steps">
      <li>
        Before the fault the powers are equal: sin δ₀ = Pm / Pmax = {short(s.pm)} / {short(s.before)}, so δ₀ = <b>{deg(r.start)}</b> = {n(r.start, 4)} rad.
      </li>
      {r.limit === null ? (
        <li>
          After the fault the line carries at most {short(s.after)} pu, not more than Pm = {short(s.pm)}. There is no angle where the rotor stops speeding up.
        </li>
      ) : (
        <li>
          After the fault they are equal at asin({short(s.pm)} / {short(s.after)}) = {deg(r.end!)}, and once more at δmax = 180° − {deg(r.end!)} = <b>{deg(r.limit)}</b> = {n(r.limit, 4)} rad. Past δmax the rotor speeds up again.
        </li>
      )}
      {c.kind === "time" && (
        <>
          <li>
            The two areas are equal at the critical angle: cos δc = (Pm (δmax − δ₀) + P₃ cos δmax − P₂ cos δ₀) / (P₃ − P₂) = ({short(s.pm)} · {n(r.limit! - r.start, 4)} + {short(s.after)} · ({n(Math.cos(r.limit!), 4)}) −{" "}
            {short(s.during)} · {n(Math.cos(r.start), 4)}) / {short(s.after - s.during)} = {n(Math.cos(c.angle), 4)}, so δc = <b>{deg(c.angle)}</b>. P₂ and P₃ are Pmax during and after the fault.
          </li>
          <li>
            {s.during === 0 ? (
              <>
                During the fault the acceleration is constant, as no power leaves the machine: t = √(2H (δc − δ₀) / (π f Pm)) = √(2 · {short(s.h)} · {n(c.angle - r.start, 4)} / (π · {short(s.hz)} · {short(s.pm)})) = <b>{n(c.time, 3)} s</b>.
              </>
            ) : (
              <>
                The time to get there has no formula, because the acceleration changes on the way. Integrating H/(πf) · δ″ = Pm − P₂ sin δ from δ₀, the rotor is at δc after <b>{n(c.time, 3)} s</b>.
              </>
            )}
          </li>
        </>
      )}
      {c.kind === "always" && <li>During the fault the rotor turns back by itself at {deg(c.largest)}, where the areas are equal already. From there it can still brake after clearing, so there is no critical time.</li>}
      {c.kind === "never" && c.reason === "too little" && <li>Even if the fault is cleared at once, the area up to δmax in which the rotor brakes is smaller than the one in which it speeds up.</li>}
    </ol>
  );
}

function Table({ s, clearing, step, stable }: { s: Swing; clearing: number; step: number; stable: boolean }) {
  const points = pointByPoint(s, clearing, step, Math.min(40, Math.round(1 / step)));
  // Beyond half a turn the machine is lost, and the numbers say nothing more.
  const lost = points.findIndex((p) => p.delta > Math.PI);
  return (
    <>
      {stable && lost >= 0 && <p className="notice">With these steps the machine is lost, and with small ones it comes back: so close to the critical time the steps are too large.</p>}
      <div className="ybus-scroll" tabIndex={0} role="region" aria-label="Point by point">
        <table>
          <thead>
            <tr>
              <th scope="col">t, s</th>
              <th scope="col">δ</th>
              <th scope="col">Pm − Pe, pu</th>
              <th scope="col">Δδ of the step</th>
            </tr>
          </thead>
          <tbody>
            {(lost < 0 ? points : points.slice(0, lost + 1)).map((p) => (
              <tr key={p.t}>
                <th scope="row">{n(p.t, step < 0.01 ? 3 : 2)}</th>
                <td>{deg(p.delta)}</td>
                <td>
                  {n(p.accelerating, 4)}
                  {p.mean && " (mean)"}
                </td>
                <td>{deg(p.change)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const FIELDS: { key: keyof Input; label: string; help: string }[] = [
  { key: "h", label: "H, s", help: "inertia constant" },
  { key: "hz", label: "f, Hz", help: "frequency" },
  { key: "pm", label: "Pm, pu", help: "power of the turbine" },
  { key: "before", label: "Pmax before", help: "or EV/X: 1.1*1.0/0.5" },
  { key: "during", label: "Pmax during", help: "0 at the terminals" },
  { key: "after", label: "Pmax after", help: "with the line out" },
];

export function SwingTool() {
  const id = useId();
  const [text, set] = useLinkedValues("swing", START);
  const solved = solve(text);
  const ok = "s" in solved ? solved : null;
  const c = ok?.r.critical;
  const most = c?.kind === "time" ? Math.min(5, Math.max(0.3, Math.ceil(c.time * 20) / 10)) : 1;
  return (
    <div className="ybus steps faults swing">
      <div className="swing-in">
        {FIELDS.map(({ key, label, help }) => (
          <div key={key}>
            <label htmlFor={id + key}>{label}</label>
            <input id={id + key} type="text" value={text[key]} onChange={(e) => set({ [key]: e.target.value })} aria-describedby={`${id}${key}help`} aria-invalid={Number.isNaN(readValue(text[key]))} />
            <span id={`${id}${key}help`}>{help}</span>
          </div>
        ))}
      </div>
      <div className="swing-clear">
        <label htmlFor={`${id}clearing`}>Fault cleared after, s</label>
        <div className="dispatch-demand">
          <input id={`${id}clearing`} type="text" inputMode="decimal" value={text.clearing} onChange={(e) => set({ clearing: e.target.value })} />
          <input type="range" aria-label="Clearing time" min={0} max={most} step={0.005} value={ok ? Math.min(ok.clearing, most) : 0} onChange={(e) => set({ clearing: e.target.value })} />
        </div>
        <div className="ybus-actions">
          <button type="button" onClick={() => set(START)}>
            Fault on one of two lines
          </button>
          <button type="button" onClick={() => set(TERMINALS)}>
            Fault at the terminals
          </button>
          <button type="button" onClick={() => set(DISTANT)}>
            Distant fault
          </button>
        </div>
      </div>

      {!ok || !c ? (
        <p className="notice bad" role="alert">
          {"error" in solved && solved.error}
        </p>
      ) : (
        <>
          <div className="ybus-head">
            <h2>{c.kind === "time" ? `Critical clearing time ${n(c.time, 3)} s, at ${deg(c.angle, 1)}` : c.kind === "always" ? "Stable, however long the fault lasts" : "Unstable, however fast the fault is cleared"}</h2>
            <CopyValues name="swing" values={text} />
          </div>
          <p role="status" className={ok.run.stable ? "swing-verdict" : "swing-verdict lost"}>
            Cleared after {n(ok.clearing, 3)} s at {deg(ok.run.cleared.delta, 1)}: {ok.run.stable ? `stable, the rotor turns back at ${deg(ok.run.peak!, 1)}.` : "the machine loses synchronism."}
          </p>
          <section className="swing-charts" aria-label="Areas and swing">
            <Areas {...ok} />
            <Swinging {...ok} />
          </section>
          <p className="fault-power">
            <span className="swing-key gain" /> the rotor speeds up <span className="swing-key brake" /> {ok.run.stable ? "it brakes: both areas are equal." : "it brakes, but the area up to the limit is too small."}
          </p>
          <section className="steps-detail">
            <h3>How this comes about</h3>
            <ByHand {...ok} />
          </section>
          <details>
            <summary>The swing curve by hand, point by point</summary>
            <section>
              <p>
                Δδ of a step is that of the step before plus (πf/H) Δt² (Pm − Pe)
                {ok.step !== null && <> = {short(DEG * (ok.step ** 2 / inertia(ok.s)))}° · (Pm − Pe)</>}. When the fault starts, and when it ends exactly at a point, Pm − Pe is the mean of just before and just after.
              </p>
              <p className="swing-step">
                <label htmlFor={`${id}step`}>Δt, s</label> <input id={`${id}step`} type="text" inputMode="decimal" value={text.step} onChange={(e) => set({ step: e.target.value })} />
              </p>
              {ok.step === null ? <p role="alert">Δt must be from 0.001 to 0.2 s.</p> : <Table s={ok.s} clearing={ok.clearing} step={ok.step} stable={ok.run.stable} />}
            </section>
          </details>
        </>
      )}
    </div>
  );
}
