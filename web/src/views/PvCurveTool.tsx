"use client";

import { Announce } from "@/components/Announce";
import { short } from "@/engine/parameters";
import { curve, lineAt, loadAtVoltage, nose, resonance, source, voltages, type Feeder, type LoadPoint } from "@/engine/voltageStability";
import { Calculator, type Choice, type Field } from "./PerUnitTools";

const FIELDS = {
  kv: { heading: "Source and line", label: "Voltage, between lines", unit: "kV", start: 110 },
  r: { label: "Line resistance", unit: "Ω", start: 12, must: "zero" },
  x: { label: "Line reactance", unit: "Ω", start: 40 },
  mw: { heading: "Load", label: "Load now", unit: "MW", start: 45 },
  pf: { label: "Power factor", unit: "", start: 0.95, must: "share" },
  mvar: { label: "Capacitors at the load", unit: "Mvar", start: 0, must: "zero" },
  least: { label: "Lowest voltage allowed", unit: "pu", start: 0.9 },
} satisfies Record<string, Field>;

const CHOICES = {
  current: { label: "The current of the load", options: [["lags", "Lags"], ["leads", "Leads"]] },
} satisfies Record<string, Choice>;

const four = (x: number) => short(x, 4);
const mw = (x: number) => `${four(x)} MW`;
const pu = (x: number) => x.toFixed(3);

/** A round step that divides a range in three to six. */
function step(top: number) {
  const ten = 10 ** Math.floor(Math.log10(top));
  return [0.2, 0.25, 0.5, 1, 2].map((k) => k * ten).find((k) => top / k <= 6)!;
}
const upTo = (top: number, by: number) => Array.from({ length: Math.floor(top / by + 1e-9) + 1 }, (_, k) => k * by);

const [LEFT, RIGHT, TOP, BOTTOM] = [52, 500, 36, 290];

function Curve({ f, now, least }: { f: Feeder; now: LoadPoint | null; least: number }) {
  const top = nose(f);
  const bare = f.mvar ? { ...f, mvar: 0 } : null;
  const most = Math.max(top.mw, bare ? nose(bare).mw : 0, now?.mw ?? 0) * 1.06;
  const points = curve(f);
  const high = Math.max(1, ...points.map((p) => p.kv / f.kv)) * 1.06;
  const x = (p: number) => LEFT + ((RIGHT - LEFT) * p) / most;
  const y = (v: number) => BOTTOM - ((BOTTOM - TOP) * v) / high;
  const path = (list: { mw: number; kv: number }[]) => list.map((p, k) => `${k ? "L" : "M"}${x(p.mw).toFixed(1)} ${y(p.kv / f.kv).toFixed(1)}`).join("");
  const half = (points.length - 1) / 2;
  const label = `PV curve: the voltage falls from ${pu(points[0].kv / f.kv)} pu without load to ${pu(top.kv / f.kv)} pu at the largest load, ${mw(top.mw)}${now ? `; now ${pu(now.kv / f.kv)} pu at ${mw(now.mw)}` : ""}`;
  return (
    <svg className="power-triangle fault-along motor-curve pv-curve" viewBox="0 0 540 342" role="img" aria-label={label}>
      <title>{label}</title>
      {upTo(high, 0.2).map((v) => (
        <g key={v}>
          <line x1={LEFT} x2={RIGHT} y1={y(v)} y2={y(v)} className="grid" />
          <text x={LEFT - 6} y={y(v) + 5} textAnchor="end">
            {v.toFixed(1)}
          </text>
        </g>
      ))}
      {upTo(most, step(most)).map((p) => (
        <g key={p}>
          <line x1={x(p)} x2={x(p)} y1={TOP} y2={BOTTOM} className="grid" />
          <text x={x(p)} y={BOTTOM + 20} textAnchor="middle">
            {four(p)}
          </text>
        </g>
      ))}
      {least < high && <line x1={LEFT} x2={RIGHT} y1={y(least)} y2={y(least)} className="least" />}
      {bare && <path d={path(curve(bare))} className="bare" />}
      <path d={path(points.slice(0, half + 1))} className="largest" />
      <path d={path(points.slice(half))} className="largest unstable" />
      <circle cx={x(top.mw)} cy={y(top.kv / f.kv)} r={4} />
      {now && <circle cx={x(now.mw)} cy={y(now.kv / f.kv)} r={6} className="now" />}
      <text x={4} y={18}>
        voltage at the load, pu
      </text>
      <text x={(LEFT + RIGHT) / 2} y={BOTTOM + 44} textAnchor="middle">
        load, MW
      </text>
    </svg>
  );
}

function Steps({ f, load, now }: { f: Feeder; load: number; now: LoadPoint | null }) {
  const s = source(f);
  const top = nose(f);
  const sin = (f.leading ? -1 : 1) * Math.sqrt(1 - f.pf ** 2);
  const drop = s.r * f.pf + s.x * sin;
  const mva = load / f.pf;
  const middle = s.kv ** 2 / 2 - drop * mva;
  const ohm = (r: number, x: number) => `${four(r)} ${x < 0 ? "−" : "+"} j${four(Math.abs(x))} Ω`;
  return (
    <ol className="fault-steps">
      {f.mvar > 0 && (
        <li>
          The capacitors belong to the line. They have B = Q / V² = {four(f.mvar)} / {four(f.kv)}² = {four(f.mvar / f.kv ** 2)} S, and 1 + jB (R + jX) has the size {four(f.kv / s.kv)}. By Thévenin the load sees E = {four(f.kv)} / {four(f.kv / s.kv)} = <b>{four(s.kv)} kV</b> behind <b>{ohm(s.r, s.x)}</b>.
        </li>
      )}
      <li>
        Impedance: Z = √(R² + X²) = √({four(s.r)}² + {four(s.x)}²) = <b>{four(s.z)} Ω</b>. For the load, sin φ = {four(sin)}, so R cos φ + X sin φ = {four(s.r)} × {four(f.pf)} + {four(s.x)} × {four(sin)} = <b>{four(drop)} Ω</b>.
      </li>
      <li>
        With S in MVA and E in kV, the voltage follows from V⁴ − 2aV² + Z²S² = 0, where a = E²/2 − (R cos φ + X sin φ) S. There is a solution as long as a ≥ Z S.
      </li>
      <li>
        At the nose a = Z S, which gives S = E² / (2 (Z + R cos φ + X sin φ)) = {four(s.kv)}² / (2 × ({four(s.z)} + {four(drop)})) = {four(top.mva)} MVA. Times cos φ: <b>{mw(top.mw)}</b>.
      </li>
      <li>
        The voltage there: V = √(Z S) = √({four(s.z)} × {four(top.mva)}) = <b>{four(top.kv)} kV</b>. The load then has the same impedance as the line, V² / S = {four(s.z)} Ω.
      </li>
      <li>
        At {mw(load)}: S = {four(mva)} MVA, a = {four(middle)} and Z S = {four(s.z * mva)}.{" "}
        {now ? (
          <>
            V = √(a + √(a² − Z²S²)) = <b>{four(now.kv)} kV</b>. With a minus sign in front of the inner root it is {four(voltages(f, load)![1])} kV, the lower half of the curve.
          </>
        ) : (
          <b>Now a is smaller, so no voltage carries this load.</b>
        )}
      </li>
    </ol>
  );
}

export function PvCurveTool() {
  return (
    <Calculator name="PV curve" fields={FIELDS} choices={CHOICES}>
      {({ mw: load, least, ...values }, { current }) => {
        const f: Feeder = { ...values, leading: current === "leads" };
        if (f.mvar >= resonance(f)) return <p role="alert">With {four(resonance(f))} Mvar or more the capacitors resonate with the line: the voltage without load has no limit. Enter less.</p>;
        const top = nose(f);
        const both = voltages(f, load);
        const mva = load / f.pf;
        const now: LoadPoint | null = both && { mw: load, mva, mvar: (f.leading ? -1 : 1) * Math.sqrt(mva ** 2 - load ** 2), kv: both[0] };
        const limit = loadAtVoltage(f, least * f.kv);
        const line = now && lineAt(f, now);
        const rows: [string, string][] = [
          ["Largest load", mw(top.mw)],
          ["Voltage there", `${pu(top.kv / f.kv)} pu, ${four(top.kv)} kV`],
          ["Voltage now", now ? `${pu(now.kv / f.kv)} pu, ${four(now.kv)} kV` : "no solution"],
          ["Margin to the nose", now ? `${mw(top.mw - load)}, ${four((100 * (top.mw - load)) / load)} %` : "none"],
          [`Load with ${four(least)} pu or more`, limit ? `up to ${mw(limit.mw)}` : "none"],
          ...(line ? [["Current and losses now", `${four(1000 * line.ka)} A, ${mw(line.lossMw)}`] as [string, string]] : []),
        ];
        const factors: [string, Feeder][] = [
          ["0.9 lagging", { ...f, pf: 0.9, leading: false }],
          ["0.95 lagging", { ...f, pf: 0.95, leading: false }],
          ["1", { ...f, pf: 1, leading: false }],
          ["0.95 leading", { ...f, pf: 0.95, leading: true }],
        ];
        return (
          <>
            <Announce>{`Largest load ${mw(top.mw)} at ${pu(top.kv / f.kv)} per unit`}</Announce>
            <dl>
              {rows.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {!now && <p role="alert">The line cannot carry {mw(load)}: that is beyond the nose of the curve. Lower the load, or add capacitors.</p>}
            <Curve f={f} now={now} least={least} />
            <p className="pv-key">
              Dashed: the lower half, where a network cannot run with a load of constant power. The thin line is the lowest voltage allowed{f.mvar > 0 && ", and the grey curve is without the capacitors"}.
            </p>
            <h3>What the power factor does</h3>
            <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Largest load by power factor">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Power factor</th>
                    <th scope="col">Largest load</th>
                    <th scope="col">Voltage there</th>
                    <th scope="col">Load with {four(least)} pu or more</th>
                  </tr>
                </thead>
                <tbody>
                  {factors.map(([name, g]) => {
                    const n = nose(g);
                    const at = loadAtVoltage(g, least * g.kv);
                    return (
                      <tr key={name}>
                        <th scope="row">{name}</th>
                        <td>{mw(n.mw)}</td>
                        <td>{pu(n.kv / g.kv)} pu</td>
                        <td>{at ? mw(at.mw) : "none"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <h3>By hand</h3>
            <Steps f={f} load={load} now={now} />
          </>
        );
      }}
    </Calculator>
  );
}
