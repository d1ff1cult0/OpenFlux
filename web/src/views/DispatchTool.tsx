"use client";

import { useId } from "react";
import { Announce } from "@/components/Announce";
import { CopyValues, useLinkedValues } from "@/components/ShareValues";
import { costOf, dispatch, marginalOf, parseUnits, range, type Dispatch, type Unit } from "@/engine/economic";
import { toNumber } from "@/engine/table";

type Input = Record<"units" | "demand", string>;
const START: Input = { units: "500  5.3  0.004  200  450\n400  5.5  0.006  150  350\n200  5.8  0.009  100  225", demand: "800" };
const LOSSES: Input = { units: "200  7.0  0.008  10  85  0.000218\n180  6.3  0.009  10  80  0.000228\n140  6.8  0.007  10  70  0.000179", demand: "150" };
const MERIT: Input = { units: "0  0  0  0  80\n0  12  0  0  100\n0  45  0  0  120\n0  78  0  0  90", demand: "240" };

const n = (x: number, digits = 2) => (Number(x.toFixed(digits)) === 0 ? 0 : x).toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace("-", "−");
/** As typed, without the noise of binary fractions. */
const short = (x: number) => String(Number(x.toPrecision(6))).replace("-", "−");

function solve(text: Input): { units: Unit[]; demand: number; limits: [number, number]; d: Dispatch } | { error: string; limits?: [number, number] } {
  let limits: [number, number] | undefined;
  try {
    const units = parseUnits(text.units);
    limits = range(units);
    const demand = toNumber(text.demand);
    if (Number.isNaN(demand)) throw new Error("The demand must be a number, in MW.");
    return { units, demand, limits, d: dispatch(units, demand) };
  } catch (e) {
    return { error: (e as Error).message, limits };
  }
}

const W = 220;
const H = 150;
const BOX = { left: 38, right: 10, top: 12, bottom: 30 };

/** Marginal cost of every unit against its output, on one scale, with the price across all of them. */
function Panels({ units, d, free }: { units: Unit[]; d: Dispatch; free: boolean }) {
  // Towards the load: with losses, the marginal cost times the penalty factor is what is equal.
  const price = (u: Unit, p: number) => marginalOf(u, p) / (1 - 2 * u.loss * p);
  const all = units.flatMap((u) => [price(u, u.min), price(u, u.max)]).concat(free ? d.lambda : []);
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const room = (high - low || 1) * 0.12;
  const top = high + room;
  const bottom = low - room;
  const most = Math.max(...units.map((u) => u.max));
  const x = (p: number) => BOX.left + (p / (most || 1)) * (W - BOX.left - BOX.right);
  const y = (c: number) => H - BOX.bottom - ((c - bottom) / (top - bottom)) * (H - BOX.top - BOX.bottom);
  const digits = high - low > 20 ? 0 : 1;
  return (
    <div className="dispatch-panels">
      {units.map((u, i) => {
        const s = d.shares[i];
        const line = Array.from({ length: 25 }, (_, k) => u.min + ((u.max - u.min) * k) / 24).map((p, k) => `${k ? "L" : "M"}${x(p).toFixed(1)},${y(price(u, p)).toFixed(1)}`);
        const label = `${u.name}: ${n(s.p, 1)} MW at ${n(s.marginal)} per MWh${s.at ? `, its ${s.at === "max" ? "largest" : "smallest"} output` : ""}`;
        return (
          <figure key={i}>
            <figcaption>
              <b>{u.name}</b> {n(s.p, 1)} MW{s.at && <span>, at its {s.at === "max" ? "maximum" : "minimum"}</span>}
            </figcaption>
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
              <title>{label}</title>
              {[low, high].map((c, k) => (
                <text key={k} x={BOX.left - 9} y={y(c) + 4} textAnchor="end">
                  {high === low && k ? "" : n(c, digits)}
                </text>
              ))}
              <line x1={BOX.left} x2={W - BOX.right} y1={H - BOX.bottom} y2={H - BOX.bottom} className="axis" />
              <text x={BOX.left} y={H - BOX.bottom + 14} textAnchor="middle">
                0
              </text>
              <text x={W - BOX.right} y={H - BOX.bottom + 14} textAnchor="end">
                {short(most)} MW
              </text>
              {free && <line x1={BOX.left} x2={W - BOX.right} y1={y(d.lambda)} y2={y(d.lambda)} className="price" />}
              <path d={line.join(" ")} className="curve" />
              <circle cx={x(s.p)} cy={y(price(u, s.p))} r={5} className={s.at ? "point held" : "point"} />
            </svg>
          </figure>
        );
      })}
    </div>
  );
}

/** The method of equal incremental cost, with its numbers. */
function ByHand({ units, demand, d }: { units: Unit[]; demand: number; d: Dispatch }) {
  if (!d.rounds) {
    const losses = units.some((u) => u.loss > 0);
    return (
      <p>
        {losses ? (
          <>
            With losses, what is equal is the marginal cost times the penalty factor, <i>L</i> = 1 / (1 − 2<i>BP</i>). <i>P</i> = (λ − <i>b</i>) / (2(<i>c</i> + λ<i>B</i>)) for each unit, and λ is
            the value at which the output less the losses is the demand. It has no closed form, so it is found by halving an interval.
          </>
        ) : (
          <>
            A unit with <i>c</i> = 0 costs the same for every MWh. Such units are used in the order of their cost, the merit order: each at its maximum, until the demand is met. The last one that
            is needed sets the price.
          </>
        )}
      </p>
    );
  }
  const held = new Map<number, "min" | "max">();
  return (
    <ol className="fault-steps">
      {d.rounds.map((r, k) => {
        const before = new Map(held);
        r.fixed.forEach((f) => held.set(f.unit, f.at));
        const free = units.map((_, i) => i).filter((i) => !before.has(i));
        const rest = demand - [...before].reduce((sum, [i, at]) => sum + units[i][at], 0);
        return (
          <li key={k}>
            {before.size === 0 ? "Leave the limits out." : `With ${[...before].map(([i, at]) => `${units[i].name.toLowerCase()} at ${short(units[i][at])} MW`).join(" and ")}, ${short(rest)} MW remain for the others.`}{" "}
            λ = ({short(rest)} + {free.map((i) => `${short(units[i].b)}/${short(2 * units[i].c)}`).join(" + ")}) / ({free.map((i) => `1/${short(2 * units[i].c)}`).join(" + ")}) = <b>{n(r.lambda, 4)}</b>, so{" "}
            {free.map((i) => `P${i + 1} = (${n(r.lambda, 4)} − ${short(units[i].b)}) / ${short(2 * units[i].c)} = ${n(r.p[i], 2)} MW`).join(", ")}.{" "}
            {r.fixed.length > 0
              ? `${r.fixed.map((f) => `${units[f.unit].name} would be ${f.at === "max" ? "above its maximum" : "below its minimum"}, so it stays at ${short(units[f.unit][f.at])} MW`).join("; ")}.`
              : "All are within their limits: this is the cheapest dispatch."}
          </li>
        );
      })}
    </ol>
  );
}

export function DispatchTool() {
  const id = useId();
  const [text, set] = useLinkedValues("dispatch", START);
  const s = solve(text);
  const [least, most] = s.limits ?? [0, 0];
  const result = "d" in s ? s : null;
  const free = !!result?.d.shares.some((x, i) => !x.at || (result.units[i].c === 0 && result.units[i].loss === 0 && Math.abs(result.units[i].b - result.d.lambda) < 1e-6));
  const saved = result?.d.proportional != null ? result.d.proportional - result.d.cost : null;
  return (
    <div className="ybus steps faults">
      <Announce>{result ? `${free ? `λ is ${n(result.d.lambda, 4)}. ` : ""}${result.d.shares.map((x, i) => `${result.units[i].name} ${n(x.p)} MW`).join(", ")}, ${n(result.d.cost)} per hour.` : ""}</Announce>
      <div className="ybus-in">
        <div>
          <label htmlFor={`${id}units`}>Units</label>
          <p id={`${id}help`}>One per row: a, b and c of the cost a + bP + cP² per hour, then the smallest and the largest output in MW. A sixth number is the loss coefficient B, in 1/MW.</p>
          <textarea id={`${id}units`} className="mono" rows={5} spellCheck={false} value={text.units} onChange={(e) => set({ units: e.target.value })} aria-describedby={`${id}help`} aria-invalid={!s.limits} />
        </div>
        <div>
          <label htmlFor={`${id}demand`}>Demand, MW</label>
          <p>{s.limits ? `These units can serve ${n(least, 0)} to ${n(most, 0)} MW.` : "First correct the units."}</p>
          <div className="dispatch-demand">
            <input id={`${id}demand`} type="text" inputMode="decimal" value={text.demand} onChange={(e) => set({ demand: e.target.value })} />
            {s.limits && most > least && (
              <input
                type="range"
                aria-label="Demand"
                min={Math.ceil(least)}
                max={Math.floor(most)}
                step={1}
                value={result ? result.demand : least}
                onChange={(e) => set({ demand: e.target.value })}
              />
            )}
          </div>
          <div className="ybus-actions">
            <button type="button" onClick={() => set(START)}>
              Three units
            </button>
            <button type="button" onClick={() => set(LOSSES)}>
              With losses
            </button>
            <button type="button" onClick={() => set(MERIT)}>
              Merit order
            </button>
          </div>
        </div>
      </div>

      {!result ? (
        <p className="notice bad" role="alert">
          {"error" in s && s.error}
        </p>
      ) : (
        <>
          <div className="ybus-head">
            <h2>{free ? `λ = ${n(result.d.lambda, 4)} per MWh` : "Every unit is at a limit"}</h2>
            <CopyValues name="dispatch" values={text} />
          </div>
          <section aria-label="Marginal cost of every unit">
            <Panels units={result.units} d={result.d} free={free} />
            <p className="fault-power">
              Marginal cost{result.d.losses > 0 && " times the penalty factor"} against output. {free ? "The dashed line is λ: every unit between its limits is on it." : "No unit can move both ways, so more than one price fits."}
            </p>
          </section>
          <section>
            <div className="ybus-scroll" tabIndex={0} role="region" aria-label="Dispatch">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Unit</th>
                    <th scope="col">Output, MW</th>
                    <th scope="col">Marginal cost</th>
                    {result.d.losses > 0 && <th scope="col">Penalty factor</th>}
                    <th scope="col">Cost per hour</th>
                    <th scope="col">Limit</th>
                  </tr>
                </thead>
                <tbody>
                  {result.units.map((u, i) => {
                    const x = result.d.shares[i];
                    return (
                      <tr key={i}>
                        <th scope="row">{u.name}</th>
                        <td>{n(x.p)}</td>
                        <td>{n(x.marginal, 4)}</td>
                        {result.d.losses > 0 && <td>{n(x.penalty, 4)}</td>}
                        <td>{n(costOf(u, x.p))}</td>
                        <td>{x.at ? (x.at === "max" ? "maximum" : "minimum") : "–"}</td>
                      </tr>
                    );
                  })}
                  <tr className="chosen">
                    <th scope="row">together</th>
                    <td>{n(result.d.shares.reduce((sum, x) => sum + x.p, 0))}</td>
                    <td />
                    {result.d.losses > 0 && <td />}
                    <td>{n(result.d.cost)}</td>
                    <td />
                  </tr>
                </tbody>
              </table>
            </div>
            {result.d.losses > 0 && <p className="fault-power">Of this, {n(result.d.losses, 3)} MW are losses.</p>}
            {saved !== null && saved > 0.005 && (
              <p className="fault-power">
                If all units ran at the same percentage of their maximum, it would cost {n(saved)} per hour more ({n((100 * saved) / result.d.cost)} %).
              </p>
            )}
          </section>
          <section className="steps-detail">
            <h3>How this comes about</h3>
            <ByHand units={result.units} demand={result.demand} d={result.d} />
          </section>
        </>
      )}
    </div>
  );
}
