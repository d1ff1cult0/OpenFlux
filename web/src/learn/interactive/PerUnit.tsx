"use client";

import { useId, useState } from "react";
import { TeX } from "../math";
import { changeBase, iBaseKA, referImpedance, zBase } from "../physics";
import type { InteractiveProps } from "./index";

/** Formats a number with `sig` significant digits, without exponent for ordinary magnitudes. */
export function fmt(x: number, sig = 4): string {
  if (!Number.isFinite(x)) return "–";
  if (x === 0) return "0";
  const a = Math.abs(x);
  if (a >= 1e-3 && a < 1e6) return String(Number(x.toPrecision(sig)));
  return x.toExponential(sig - 1).replace("e", "\\times 10^{") + "}";
}

function Num({
  label,
  unit,
  value,
  onChange,
  min = 0,
  step = "any",
}: {
  label: string;
  unit: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  step?: string;
}) {
  const id = useId();
  return (
    <div className="num-field">
      <label htmlFor={id}>{label}</label>
      <span>
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={min}
          step={step}
          value={Number.isFinite(value) ? value : ""}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="unit">{unit}</span>
      </span>
    </div>
  );
}

const n = (v: number, def: number) => (typeof v === "number" && Number.isFinite(v) ? v : def);

/**
 * Per-unit calculator: base quantities from S_base and V_base, an impedance in
 * per unit, and optionally the same impedance seen from both sides of a
 * transformer (`transformer`) and a change of base (`changebase`).
 */
export function PerUnit(props: InteractiveProps) {
  const [s, setS] = useState(n(props.sbase as number, 100));
  const [v, setV] = useState(n(props.vbase as number, 150));
  const [r, setR] = useState(n(props.r as number, 9));
  const [x, setX] = useState(n(props.x as number, 45));
  const [v2, setV2] = useState(n(props.v2 as number, 36));
  const [sr, setSr] = useState(n(props.srated as number, 50));
  const [zr, setZr] = useState(n(props.zrated as number, 0.1));

  const valid = s > 0 && v > 0;
  const zb = zBase(v, s);
  const ib = iBaseKA(v, s);
  const rpu = r / zb;
  const xpu = x / zb;

  return (
    <div className="pu">
      <div className="pu-inputs" role="group" aria-label="Base values">
        <Num label="Base power, three-phase" unit="MVA" value={s} onChange={setS} />
        <Num label="Base voltage, line to line" unit="kV" value={v} onChange={setV} />
      </div>
      {!valid ? (
        <p className="pu-error">Both bases must be positive numbers.</p>
      ) : (
        <>
          <div className="pu-steps" aria-live="polite">
            <TeX
              display
              math={String.raw`Z_\text{base} = \frac{V_\text{base}^2}{S_\text{base}} = \frac{(${fmt(v)}\ \text{kV})^2}{${fmt(s)}\ \text{MVA}} = ${fmt(zb)}\ \Omega`}
            />
            <TeX
              display
              math={String.raw`I_\text{base} = \frac{S_\text{base}}{\sqrt{3}\,V_\text{base}} = \frac{${fmt(s)}\ \text{MVA}}{\sqrt{3}\cdot ${fmt(v)}\ \text{kV}} = ${fmt(ib * 1000)}\ \text{A}`}
            />
          </div>

          {!props.transformer && !props.changebase && (
            <>
              <h4 className="pu-h">An impedance on this base</h4>
              <div className="pu-inputs" role="group" aria-label="Impedance">
                <Num label="Resistance R" unit="Ω" value={r} onChange={setR} />
                <Num label="Reactance X" unit="Ω" value={x} onChange={setX} />
              </div>
              <div className="pu-steps" aria-live="polite">
                <TeX
                  display
                  math={String.raw`Z_\text{pu} = \frac{R + jX}{Z_\text{base}} = \frac{${fmt(r)} + j${fmt(x)}}{${fmt(zb)}} = ${fmt(rpu)} + j${fmt(xpu)}\ \text{pu}`}
                />
              </div>
            </>
          )}

          {props.transformer && (
            <>
              <h4 className="pu-h">The same impedance behind a transformer</h4>
              <p className="pu-note">
                A reactance of {fmt(x)} Ω (X<sub>pu</sub> = {fmt(xpu)} pu) sits on the {fmt(v)} kV side of a {fmt(v)}/{fmt(v2)} kV transformer. Seen from the other side,
                an ideal transformer scales it by the square of the voltage ratio. With a base voltage on each side equal to the rated voltage, the per-unit value does
                not change.
              </p>
              <div className="pu-inputs" role="group" aria-label="Transformer">
                <Num label="Reactance on this side" unit="Ω" value={x} onChange={setX} />
                <Num label="Voltage on the other side" unit="kV" value={v2} onChange={setV2} />
              </div>
              {v2 > 0 && (
                <div className="pu-steps" aria-live="polite">
                  <TeX
                    display
                    math={String.raw`X_2 = X\left(\frac{V_2}{V_1}\right)^2 = ${fmt(x)}\left(\frac{${fmt(v2)}}{${fmt(v)}}\right)^2 = ${fmt(referImpedance(x, v, v2))}\ \Omega`}
                  />
                  <TeX display math={String.raw`Z_\text{base,2} = \frac{V_2^2}{S_\text{base}} = \frac{${fmt(v2)}^2}{${fmt(s)}} = ${fmt(zBase(v2, s))}\ \Omega`} />
                  <TeX
                    display
                    math={String.raw`X_\text{pu,2} = \frac{${fmt(referImpedance(x, v, v2))}}{${fmt(zBase(v2, s))}} = ${fmt(referImpedance(x, v, v2) / zBase(v2, s))}\ \text{pu} = X_\text{pu}`}
                  />
                </div>
              )}
            </>
          )}

          {props.changebase && (
            <>
              <h4 className="pu-h">From the equipment rating to the system base</h4>
              <p className="pu-note">
                Manufacturers give impedances in per unit on the equipment&apos;s own rating. Here the rated voltage equals the system base voltage of {fmt(v)} kV.
              </p>
              <div className="pu-inputs" role="group" aria-label="Equipment rating">
                <Num label="Rated power" unit="MVA" value={sr} onChange={setSr} />
                <Num label="Reactance on the rating" unit="pu" value={zr} onChange={setZr} />
              </div>
              {sr > 0 && (
                <div className="pu-steps" aria-live="polite">
                  <TeX
                    display
                    math={String.raw`x_\text{sys} = x_\text{rated}\,\frac{S_\text{base}}{S_\text{rated}}\left(\frac{V_\text{rated}}{V_\text{base}}\right)^2 = ${fmt(zr)}\cdot\frac{${fmt(s)}}{${fmt(sr)}}\cdot 1^2 = ${fmt(changeBase(zr, sr, v, s, v))}\ \text{pu}`}
                  />
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
