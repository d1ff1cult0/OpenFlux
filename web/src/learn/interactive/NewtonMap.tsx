"use client";

import { type PointerEvent, useDeferredValue, useEffect, useId, useRef, useState } from "react";
import { MAX_ITERATIONS, newton, paint, phasor, solutions, type View } from "../newtonMap";
import type { InteractiveProps } from "./index";
import { Slider } from "./Slider";

/** Where Newton-Raphson ends for every starting voltage of a two-bus network, and the steps from one of them. */

const LINE = { r: 0.02, x: 0.2 };
const ALL: View = { a0: -180, a1: 180, v0: 0, v1: 1.6 };
const FLAT = { a: 0, v: 1 };
const COLOURS = { high: [92, 205, 196], low: [246, 168, 48], none: [22, 32, 42] };
const PIXELS = { width: 720, height: 400 };

const W = 720;
const H = 450;
const BOX = { left: 48, right: 8, top: 22, bottom: 38 };
const css = (c: number[]) => `rgb(${c.join(" ")})`;

/** About five round values between `from` and `to`. */
function ticks(from: number, to: number): number[] {
  const rough = (to - from) / 5;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = to - from === 360 ? 60 : size * (rough / size < 2 ? 2 : rough / size < 5 ? 5 : 10);
  return Array.from({ length: 12 }, (_, i) => (Math.ceil(from / step - 1e-9) + i) * step).filter((t) => t <= to + step * 1e-9);
}
const label = (t: number, span: number) => t.toFixed(Math.max(0, Math.ceil(-Math.log10(span / 10))));

export function NewtonMap(props: InteractiveProps) {
  const [p, setP] = useState(typeof props.p === "number" ? props.p : 1);
  const [q, setQ] = useState(typeof props.q === "number" ? props.q : 0.3);
  const [start, setStart] = useState(FLAT);
  const [view, setView] = useState(ALL);
  const area = useId();
  const canvas = useRef<HTMLCanvasElement>(null);

  // The picture may lag behind a slider that is being dragged.
  const shown = useDeferredValue(JSON.stringify({ p, q, view }));
  useEffect(() => {
    const now = JSON.parse(shown) as { p: number; q: number; view: View };
    const { width, height } = PIXELS;
    canvas.current?.getContext("2d")?.putImageData(new ImageData(paint({ ...LINE, p: now.p, q: now.q }, now.view, width, height, COLOURS), width, height), 0, 0);
  }, [shown]);

  const net = { ...LINE, p, q };
  const both = solutions(net);
  const end: [number, number] = [0, 0];
  const path: { v: number; a: number; mismatch: number }[] = [];
  const k = newton(net, start.v, (start.a * Math.PI) / 180, end, path);
  const last = phasor(end[0], end[1]);
  const high = both !== null && last.v > (both[0] + both[1]) / 2;

  const x = (deg: number) => BOX.left + ((deg - view.a0) / (view.a1 - view.a0)) * (W - BOX.left - BOX.right);
  const y = (v: number) => H - BOX.bottom - ((v - view.v0) / (view.v1 - view.v0)) * (H - BOX.top - BOX.bottom);
  const dots = path.map((s) => phasor(s.v, s.a)).map((s) => ({ x: x(s.deg), y: y(s.v) }));
  const zoom = (view.a1 - view.a0) / 360;

  const pick = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const [i, j] = [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
    setStart({ a: view.a0 + i * (view.a1 - view.a0), v: Math.max(0.001, view.v1 - j * (view.v1 - view.v0)) });
  };
  const zoomIn = () => {
    const [da, dv] = [(view.a1 - view.a0) / 8, (view.v1 - view.v0) / 8];
    setView({ a0: start.a - da, a1: start.a + da, v0: start.v - dv, v1: start.v + dv });
  };

  return (
    <div className="tp">
      <div className="newton-map">
        <canvas ref={canvas} {...PIXELS} aria-hidden="true" style={{ left: `${(100 * BOX.left) / W}%`, top: `${(100 * BOX.top) / H}%`, width: `${(100 * (W - BOX.left - BOX.right)) / W}%`, height: `${(100 * (H - BOX.top - BOX.bottom)) / H}%` }} />
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Map of starting voltages, with the angle from ${label(view.a0, view.a1 - view.a0)} to ${label(view.a1, view.a1 - view.a0)} degrees and the magnitude from ${label(view.v0, view.v1 - view.v0)} to ${label(view.v1, view.v1 - view.v0)} per unit. The colour tells which solution Newton's method reaches.`}
        >
          <defs>
            <clipPath id={area}>
              <rect x={BOX.left} y={BOX.top} width={W - BOX.left - BOX.right} height={H - BOX.top - BOX.bottom} />
            </clipPath>
          </defs>
          {ticks(view.v0, view.v1).map((v) => (
            <text key={v} x={BOX.left - 6} y={y(v) + 4} textAnchor="end" className="tp-axis">
              {label(v, view.v1 - view.v0)}
            </text>
          ))}
          {ticks(view.a0, view.a1).map((a) => (
            <text key={a} x={x(a)} y={H - BOX.bottom + 16} textAnchor={x(a) > W - 24 ? "end" : "middle"} className="tp-axis">
              {label(a, view.a1 - view.a0)}
            </text>
          ))}
          <text x={BOX.left} y={14} className="tp-axis">
            starting magnitude, pu
          </text>
          <text x={W - BOX.right} y={H - 4} textAnchor="end" className="tp-axis">
            starting angle, degrees
          </text>
          <g clipPath={`url(#${area})`} pointerEvents="none">
            <polyline points={dots.map((d) => `${d.x},${d.y}`).join(" ")} fill="none" stroke="#fff" strokeWidth={3.5} strokeOpacity={0.75} />
            <polyline points={dots.map((d) => `${d.x},${d.y}`).join(" ")} fill="none" stroke="#16202a" strokeWidth={1.5} />
            {dots.map((d, i) => (
              <circle key={i} cx={d.x} cy={d.y} r={i === 0 ? 7 : 3.5} fill={i === 0 ? "#fff" : "#16202a"} stroke={i === 0 ? "#16202a" : "#fff"} strokeWidth={i === 0 ? 2.5 : 1.2} />
            ))}
          </g>
          <rect x={BOX.left} y={BOX.top} width={W - BOX.left - BOX.right} height={H - BOX.top - BOX.bottom} fill="transparent" className="newton-map-hit" onPointerDown={pick} />
        </svg>
      </div>
      <ul className="newton-map-key">
        <li>
          <i style={{ background: css(COLOURS.high) }} /> ends at the high voltage, where networks operate
        </li>
        <li>
          <i style={{ background: css(COLOURS.low) }} /> ends at the low voltage
        </li>
        <li>
          <i style={{ background: css(COLOURS.none) }} /> no solution in {MAX_ITERATIONS} iterations
        </li>
        <li>Darker: more iterations.</li>
      </ul>
      <div className="tp-presets" role="group" aria-label="Map">
        <button type="button" className="ghost" onClick={() => setStart(FLAT)}>
          Flat start
        </button>
        <button type="button" className="ghost" onClick={zoomIn} disabled={zoom < 1e-7}>
          Zoom in on the start
        </button>
        <button type="button" className="ghost" onClick={() => setView(ALL)} disabled={zoom === 1}>
          Whole map
        </button>
      </div>
      <div className="pv-controls">
        <Slider label="Load P" unit=" pu" value={p} min={0} max={3} step={0.05} onChange={setP} />
        <Slider label="Load Q" unit=" pu" value={q} min={-0.5} max={1.5} step={0.05} onChange={setQ} />
        <Slider label="Start angle" unit="°" value={start.a} min={-180} max={180} step={1} onChange={(a) => setStart({ ...start, a })} />
        <Slider label="Start magnitude" unit=" pu" value={start.v} min={0.01} max={1.6} step={0.01} onChange={(v) => setStart({ ...start, v })} />
      </div>
      <dl className="tp-results" aria-live="polite">
        <div>
          <dt>From this start</dt>
          <dd>{k < 0 ? "no convergence" : `${last.v.toFixed(3)} pu at ${last.deg.toFixed(1)}° in ${k} iterations, the ${high ? "high" : "low"} solution`}</dd>
        </div>
        <div>
          <dt>Solutions</dt>
          <dd>{both ? `${both[0].toFixed(3)} and ${both[1].toFixed(3)} pu` : "none: the load is beyond the nose of the PV curve"}</dd>
        </div>
      </dl>
    </div>
  );
}
