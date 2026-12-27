"use client";

import { Announce } from "@/components/Announce";
import { motorAt, phaseVoltage, pullOutSlip, synchronous, thevenin, type Motor, type Point } from "@/engine/inductionMotor";
import { short } from "@/engine/parameters";
import { Calculator, type Choice, type Field } from "./PerUnitTools";

const FIELDS = {
  v: { heading: "Supply", label: "Voltage, between lines", unit: "V", start: 480 },
  hz: { label: "Frequency", unit: "Hz", start: 60 },
  poles: { heading: "Motor", label: "Poles", unit: "", start: 6, must: "count" },
  rpm: { label: "Speed", unit: "rpm", start: 1170, must: "zero" },
  r1: { heading: "Circuit, per phase", label: "Stator resistance R₁", unit: "Ω", start: 0.461, must: "zero" },
  x1: { label: "Stator reactance X₁", unit: "Ω", start: 0.51 },
  r2: { label: "Rotor resistance R₂", unit: "Ω", start: 0.258 },
  x2: { label: "Rotor reactance X₂", unit: "Ω", start: 0.765 },
  xm: { label: "Magnetizing reactance", unit: "Ω", start: 30.74 },
  rotational: { label: "Friction, iron, stray losses", unit: "W", start: 1300, must: "zero" },
} satisfies Record<string, Field>;

const CHOICES = {
  winding: { label: "Winding", options: [["delta", "Delta"], ["star", "Star"]] },
} satisfies Record<string, Choice>;

const four = (x: number) => short(x, 4);
const kw = (watt: number) => `${four(watt / 1000)} kW`;
const nm = (x: number) => `${four(x)} Nm`;
const amps = (x: number) => `${four(x)} A`;

/** A round step that divides a range in three to six. */
function step(top: number) {
  const ten = 10 ** Math.floor(Math.log10(top));
  return [0.2, 0.25, 0.5, 1, 2].map((k) => k * ten).find((k) => top / k <= 6)!;
}

const [LEFT, RIGHT, TOP, BOTTOM] = [62, 420, 36, 260];

/** The torque from standstill to synchronous speed, with the point where the motor runs. */
function TorqueCurve({ m, now }: { m: Motor; now: Point }) {
  const ns = synchronous(m);
  const start = motorAt(m, 1);
  const best = motorAt(m, pullOutSlip(m));
  const high = best.torque * 1.12;
  const x = (rpm: number) => LEFT + ((RIGHT - LEFT) * rpm) / ns;
  const y = (t: number) => BOTTOM - ((BOTTOM - TOP) * t) / high;
  const path = Array.from({ length: 201 }, (_, k) => motorAt(m, 1 - k / 200)).map((p, k) => `${k ? "L" : "M"}${x(p.rpm).toFixed(1)} ${y(p.torque).toFixed(1)}`).join("");
  const label = `Torque against speed: ${nm(start.torque)} at standstill, at most ${nm(best.torque)} at ${four(best.rpm)} rpm, and ${nm(now.torque)} at ${four(now.rpm)} rpm`;
  const [sx, sy] = [step(ns), step(high)];
  const upTo = (top: number, by: number) => Array.from({ length: Math.floor(top / by + 1e-9) + 1 }, (_, k) => k * by);
  // The speeds keep clear of the last number, which is the synchronous speed.
  const speeds = [...upTo(ns, sx).filter((n) => x(n) < RIGHT - 45), ns];
  const stopped = pullOutSlip(m) === 1;
  return (
    <svg className="power-triangle fault-along motor-curve" viewBox="0 0 540 312" role="img" aria-label={label}>
      <title>{label}</title>
      {upTo(high, sy).map((t) => (
        <g key={t}>
          <line x1={LEFT} x2={RIGHT} y1={y(t)} y2={y(t)} className="grid" />
          <text x={LEFT - 6} y={y(t) + 5} textAnchor="end">
            {four(t)}
          </text>
        </g>
      ))}
      {speeds.map((n) => (
        <g key={n}>
          <line x1={x(n)} x2={x(n)} y1={TOP} y2={BOTTOM} className="grid" />
          <text x={x(n)} y={BOTTOM + 20} textAnchor="middle">
            {four(n)}
          </text>
        </g>
      ))}
      <path d={path} className="largest" />
      <circle cx={x(0)} cy={y(start.torque)} r={4} />
      {!stopped && <circle cx={x(best.rpm)} cy={y(best.torque)} r={4} />}
      <circle cx={x(now.rpm)} cy={y(now.torque)} r={6} className="now" />
      <text x={RIGHT + 12} y={y(now.torque) + 5}>
        {nm(now.torque)}
      </text>
      <text x={4} y={18}>
        torque, Nm
      </text>
      <text x={(LEFT + RIGHT) / 2} y={BOTTOM + 44} textAnchor="middle">
        speed, rpm
      </text>
    </svg>
  );
}

function Steps({ m, p }: { m: Motor; p: Point }) {
  const ns = synchronous(m);
  const t = thevenin(m);
  const v = phaseVoltage(m);
  const complex = (z: { re: number; im: number }) => `${four(z.re)} ${z.im < 0 ? "−" : "+"} j${four(Math.abs(z.im))} Ω`;
  return (
    <ol className="fault-steps">
      <li>
        Synchronous speed: 120 f / poles = 120 × {four(m.hz)} / {m.poles} = <b>{four(ns)} rpm</b>. Slip: ({four(ns)} − {four(p.rpm)}) / {four(ns)} = <b>{four(100 * p.slip)} %</b>.
      </li>
      <li>
        The rotor is R₂ / s + jX₂ = {complex({ re: m.r2 / p.slip, im: m.x2 })}, parallel to jX<sub>m</sub>. With the stator in series: Z = <b>{complex(p.z)}</b>.
      </li>
      <li>
        Current in a phase: {four(v)} V / {four(Math.hypot(p.z.re, p.z.im))} Ω = <b>{amps(p.i1)}</b>.{" "}
        {m.delta ? (
          <>
            In delta the line has √3 times that, <b>{amps(p.line)}</b>.
          </>
        ) : (
          "In star the line has the same."
        )}
      </li>
      <li>
        From the grid: 3 V I cos φ = <b>{kw(p.input)}</b>. The stator winding loses 3 I² R₁ = {kw(p.statorLoss)}, so {kw(p.gap)} crosses the air gap.
      </li>
      <li>
        Torque: air-gap power over the synchronous angular speed, {kw(p.gap)} / {four((ns * Math.PI) / 30)} rad/s = <b>{nm(p.torque)}</b>.
      </li>
      <li>
        The rotor winding loses the share s of it, {kw(p.rotorLoss)}. {kw(p.mechanical)} becomes mechanical, and less {four(m.rotational)} W of friction, iron and stray losses, <b>{kw(p.shaft)}</b> is left at the shaft.
      </li>
      <li>
        Largest torque: the stator and X<sub>m</sub> are to the rotor a source of {four(t.v)} V behind {complex(t.z)}. The torque is largest at s = R₂ / √(R<sub>th</sub>² + (X<sub>th</sub> + X₂)²) = <b>{four(100 * pullOutSlip(m))} %</b>.
      </li>
    </ol>
  );
}

export function InductionMotorTool() {
  return (
    <Calculator name="Motor" fields={FIELDS} choices={CHOICES}>
      {({ rpm, ...values }, { winding }) => {
        const m: Motor = { ...values, delta: winding === "delta" };
        if (m.poles % 2) return <p role="alert">Poles come in pairs: the number must be even.</p>;
        const ns = synchronous(m);
        if (rpm >= ns) return <p role="alert">A motor runs slower than its synchronous speed, here {four(ns)} rpm. Above it the machine is a generator, which is not in this calculator.</p>;
        const p = motorAt(m, (ns - rpm) / ns);
        const start = motorAt(m, 1);
        const best = motorAt(m, pullOutSlip(m));
        const rows: [string, string][] = [
          ["Line current", amps(p.line)],
          ["Power factor", p.pf.toFixed(3)],
          ["Slip", `${four(100 * p.slip)} %`],
          ["Torque", nm(p.torque)],
          ["Power at the shaft", p.shaft > 0 ? kw(p.shaft) : "none"],
          ["Efficiency", p.efficiency === null ? "none" : `${(100 * p.efficiency).toFixed(1)} %`],
          ["Largest torque", `${nm(best.torque)} at ${four(best.rpm)} rpm`],
          ["At the start", `${nm(start.torque)}, ${amps(start.line)}`],
          ...(m.delta ? [["Started in star", `${nm(start.torque / 3)}, ${amps(start.line / 3)}`] as [string, string]] : []),
        ];
        return (
          <>
            <Announce>{`Line current ${amps(p.line)}, torque ${nm(p.torque)}, slip ${four(100 * p.slip)} %`}</Announce>
            <dl>
              {rows.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <TorqueCurve m={m} now={p} />
            <h3>By hand</h3>
            <Steps m={m} p={p} />
          </>
        );
      }}
    </Calculator>
  );
}
