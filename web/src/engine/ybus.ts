/** The bus admittance matrix from a list of lines, with what every element is made of. */

import type { NetworkDoc } from "./types";

export interface Complex {
  re: number;
  im: number;
}

export interface Line {
  from: number;
  to: number;
  r: number;
  x: number;
  /** Charging susceptance of the whole line; half of it is at each end. */
  b: number;
  /** Tap ratio at the first bus, and phase shift in degrees. */
  tap: number;
  shift: number;
}
export interface Shunt {
  bus: number;
  g: number;
  b: number;
}

/** One term of an element, such as the admittance of a line. */
export interface Term {
  label: string;
  value: Complex;
}
export interface Ybus {
  buses: number[];
  /** By row and column, in the order of `buses`. */
  terms: Term[][][];
  matrix: Complex[][];
}

/** Larger matrices do not fit on a page. */
export const MAX_BUSES = 30;

function cells(line: string, at: string): string[] {
  const text = line
    .replace(/[%#].*/, "")
    .replace(/[;[\]]/g, " ")
    .trim();
  // "1 2 0,02 0,1": read as separators, these commas would silently give other numbers.
  if (/\d,\d/.test(text) && /\s/.test(text.replace(/,\s+/g, ","))) throw new Error(`${at}: use a point for decimals, as in 0.02.`);
  return text.split(/[\s,]+/).filter(Boolean);
}

function rows(text: string, what: string): { at: string; values: number[] }[] {
  return text.split(/\r\n|\r|\n/).flatMap((line, i) => {
    const parts = cells(line, `${what} ${i + 1}`);
    if (!parts.length) return [];
    const values = parts.map(Number);
    const bad = values.findIndex((v) => !Number.isFinite(v));
    if (bad >= 0) throw new Error(`${what} ${i + 1}: "${parts[bad]}" is not a number.`);
    return [{ at: `${what} ${i + 1}`, values }];
  });
}

const isBus = (n: number) => Number.isInteger(n) && n > 0;

/** Reads lines as "from to r x [b [tap [shift]]]", or as branch rows of a MATPOWER case. */
export function parseLines(text: string): Line[] {
  const lines = rows(text, "Row").flatMap(({ at, values }) => {
    const [from, to, r, x, b = 0] = values;
    let [, , , , , tap = 1, shift = 0] = values;
    if (values.length >= 11) {
      // from to r x b rateA rateB rateC ratio angle status ...
      if (values[10] === 0) return [];
      [tap, shift] = [values[8], values[9]];
    } else if (values.length < 4 || values.length > 7) throw new Error(`${at}: give the two buses, r and x, and if there are any b, the tap ratio and the phase shift.`);
    if (!isBus(from) || !isBus(to)) throw new Error(`${at}: a bus number must be a whole number above 0.`);
    if (from === to) throw new Error(`${at}: the line starts and ends at bus ${from}.`);
    if (r === 0 && x === 0) throw new Error(`${at}: r and x are both 0, so the admittance would be infinite.`);
    if (tap < 0) throw new Error(`${at}: the tap ratio must be above 0.`);
    // MATPOWER writes 0 for a line.
    if (tap === 0) tap = 1;
    return [{ from, to, r, x, b, tap, shift }];
  });
  if (!lines.length) throw new Error("Enter at least one line.");
  return lines;
}

/** Reads shunts as "bus g b". */
export function parseShunts(text: string): Shunt[] {
  return rows(text, "Shunt").map(({ at, values }) => {
    const [bus, g, b] = values;
    if (values.length !== 3) throw new Error(`${at}: give the bus, g and b.`);
    if (!isBus(bus)) throw new Error(`${at}: a bus number must be a whole number above 0.`);
    return { bus, g, b };
  });
}

const add = (a: Complex, b: Complex): Complex => ({ re: a.re + b.re, im: a.im + b.im });

export function ybus(lines: Line[], shunts: Shunt[] = []): Ybus {
  const buses = [...new Set([...lines.flatMap((l) => [l.from, l.to]), ...shunts.map((s) => s.bus)])].sort((a, b) => a - b);
  if (buses.length > MAX_BUSES) throw new Error(`This page is for up to ${MAX_BUSES} buses, and these are ${buses.length}. In Python, openflux.matrices.admittance has no limit.`);
  const at = new Map(buses.map((b, i) => [b, i]));
  const terms: Term[][][] = buses.map(() => buses.map(() => []));
  const put = (row: number, column: number, label: string, value: Complex) => terms[at.get(row)!][at.get(column)!].push({ label, value });
  for (const { from, to, r, x, b, tap, shift } of lines) {
    const d = r * r + x * x;
    const y = { re: r / d, im: -x / d };
    const name = `${from}–${to}`;
    const angle = (shift * Math.PI) / 180;
    const plain = tap === 1 && shift === 0;
    const scaled = (k: number) => ({ re: y.re * k, im: y.im * k });
    put(from, from, plain ? `y of ${name}` : `y of ${name}, divided by the tap ratio squared`, scaled(1 / tap ** 2));
    put(to, to, `y of ${name}`, y);
    if (b !== 0) {
      put(from, from, `half of the charging of ${name}${tap === 1 ? "" : ", divided by the tap ratio squared"}`, { re: 0, im: b / 2 / tap ** 2 });
      put(to, to, `half of the charging of ${name}`, { re: 0, im: b / 2 });
    }
    // -y / conj(t) towards the tap side, -y / t the other way, with t = tap at an angle of `shift`.
    const [c, s] = [Math.cos(angle) / tap, Math.sin(angle) / tap];
    const label = plain ? `minus y of ${name}` : `minus y of ${name}, divided by the tap ratio${shift ? " with its phase shift" : ""}`;
    put(from, to, label, { re: -(y.re * c - y.im * s), im: -(y.re * s + y.im * c) });
    put(to, from, label, { re: -(y.re * c + y.im * s), im: -(y.im * c - y.re * s) });
  }
  for (const { bus, g, b } of shunts) put(bus, bus, `shunt at bus ${bus}`, { re: g, im: b });
  return { buses, terms, matrix: terms.map((row) => row.map((t) => t.reduce((sum, { value }) => add(sum, value), { re: 0, im: 0 }))) };
}

/** Lines and shunts of a network as the text that this page reads. */
export function linesOf(net: NetworkDoc): { lines: string; shunts: string } {
  const n = (v: number) => String(Number(v.toPrecision(12)));
  const lines = net.branches
    .filter((b) => b.in_service !== false)
    .map((b) => {
      const [charging, tap, shift] = [b.b_pu ?? 0, b.tap_ratio ?? 1, b.phase_shift_deg ?? 0];
      const rest = shift ? [charging, tap, shift] : tap !== 1 ? [charging, tap] : charging ? [charging] : [];
      return [b.from, b.to, b.r_pu, b.x_pu, ...rest].map(n).join("  ");
    });
  const shunts = (net.shunts ?? []).filter((s) => s.in_service !== false).map((s) => [s.bus, (s.g_mw ?? 0) / net.base_mva, (s.b_mvar ?? 0) / net.base_mva].map(n).join("  "));
  return { lines: lines.join("\n"), shunts: shunts.join("\n") };
}

/** A number without "-0.0000". */
const fixed = (v: number, digits: number) => (Number(v.toFixed(digits)) === 0 ? 0 : v).toFixed(digits);

export function rectangular({ re, im }: Complex, digits = 4): string {
  const j = fixed(im, digits);
  return `${fixed(re, digits)} ${j.startsWith("-") ? "−" : "+"} j${j.replace("-", "")}`.replace(/^-/, "−");
}

export function polar({ re, im }: Complex, digits = 4): string {
  const size = Math.hypot(re, im);
  return `${fixed(size, digits)} ∠ ${size ? fixed((Math.atan2(im, re) * 180) / Math.PI, 2).replace("-", "−") : "0.00"}°`;
}

export type Language = "python" | "matlab" | "latex" | "csv";

/** The matrix as code, to paste into another program or a report. */
export function code({ buses, matrix }: Ybus, language: Language): string {
  const number = (c: Complex, unit: string, digits = 6) => {
    const im = fixed(c.im, digits);
    return `${fixed(c.re, digits)}${im.startsWith("-") ? "" : "+"}${im}${unit}`;
  };
  const list = buses.join(", ");
  if (language === "python") return `import numpy as np\n\n# Buses: ${list}\nY = np.array([\n${matrix.map((r) => `    [${r.map((c) => number(c, "j")).join(", ")}],`).join("\n")}\n])`;
  if (language === "matlab") return `% Buses: ${list}\nY = [\n${matrix.map((r) => `    ${r.map((c) => number(c, "i")).join(", ")};`).join("\n")}\n];`;
  if (language === "csv") return [["bus", ...buses.flatMap((b) => [`g_${b}`, `b_${b}`])], ...matrix.map((r, i) => [buses[i], ...r.flatMap((c) => [fixed(c.re, 6), fixed(c.im, 6)])])].map((r) => r.join(",")).join("\n");
  const tex = (c: Complex) => {
    if (!c.re && !c.im) return "0";
    const im = fixed(c.im, 4);
    return `${fixed(c.re, 4)} ${im.startsWith("-") ? "-" : "+"} j${im.replace("-", "")}`;
  };
  // Without this, amsmath stops at ten columns.
  const wide = buses.length > 10 ? `\\setcounter{MaxMatrixCols}{${buses.length}}\n` : "";
  return `% Needs \\usepackage{amsmath}. Buses: ${list}\n${wide}\\[\n  Y = \\begin{bmatrix}\n${matrix.map((r) => `    ${r.map(tex).join(" & ")} \\\\`).join("\n")}\n  \\end{bmatrix}\n\\]`;
}
