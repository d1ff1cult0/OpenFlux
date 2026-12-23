/**
 * Distribution factors of the linear (DC) power flow for a small network. The formulation and
 * its conventions are those of crates/openflux-solver/src/sensitivity.rs.
 */

import type { Line } from "./ybus";

/** Larger tables do not fit on a page. */
export const MAX_BUSES = 30;

export interface Factors {
  buses: number[];
  /** "1–2", and "1–2 (2)" for a second line between the same buses. */
  names: string[];
  /** Flow on a line (row) per MW that enters at a bus (column) and leaves at the slack. */
  ptdf: number[][];
  /** Share of the flow of a line (column) that moves to another (row); null if its outage splits the network. */
  lodf: (number | null)[][];
}

/** Buses that are reached from the first one, without one of the lines. */
export function reached(lines: Line[], without = -1): Set<number> {
  const seen = new Set([lines[0].from]);
  for (let before = -1; before !== seen.size; ) {
    before = seen.size;
    lines.forEach((l, k) => {
      if (k !== without && (seen.has(l.from) || seen.has(l.to))) seen.add(l.from).add(l.to);
    });
  }
  return seen;
}

/** Inverse by Gauss-Jordan elimination with row exchanges; null if a pivot is nothing next to `scale`. */
function inverse(matrix: number[][], scale: number): number[][] | null {
  const n = matrix.length;
  const m = matrix.map((row, i) => [...row, ...row.map((_, k) => (i === k ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-12 * scale) return null;
    [m[c], m[p]] = [m[p], m[c]];
    const d = m[c][c];
    m[c] = m[c].map((v) => v / d);
    for (let r = 0; r < n; r++) {
      const f = m[r][c];
      if (r !== c && f !== 0) m[r] = m[r].map((v, k) => v - f * m[c][k]);
    }
  }
  return m.map((row) => row.slice(n));
}

/** `slack` is the bus where the power leaves; null spreads it equally over all buses. */
export function factors(lines: Line[], slack: number | null): Factors {
  const buses = [...new Set(lines.flatMap((l) => [l.from, l.to]))].sort((a, b) => a - b);
  if (buses.length > MAX_BUSES) throw new Error(`This page is for up to ${MAX_BUSES} buses, and these are ${buses.length}. In Python, openflux.matrices has no limit.`);
  const count = new Map<string, number>();
  const names = lines.map(({ from, to, x }) => {
    const name = `${from}–${to}`;
    if (x === 0) throw new Error(`Line ${name} has x = 0. The linear power flow uses only x, so it needs a value.`);
    const pair = `${Math.min(from, to)}–${Math.max(from, to)}`;
    const nth = (count.get(pair) ?? 0) + 1;
    count.set(pair, nth);
    return nth > 1 ? `${name} (${nth})` : name;
  });
  const connected = reached(lines);
  const apart = buses.find((b) => !connected.has(b));
  if (apart !== undefined) throw new Error(`Bus ${apart} is not connected to bus ${lines[0].from}. The factors need one connected network.`);

  // B without the row and column of one bus. Which one does not matter if the slack is spread.
  const at = new Map(buses.map((b, i) => [b, i]));
  const fixed = at.get(slack ?? buses[0]) ?? 0;
  const free = buses.map((_, i) => i).filter((i) => i !== fixed);
  const susceptance = lines.map((l) => 1 / (l.x * l.tap));
  const full = buses.map(() => buses.map(() => 0));
  lines.forEach((l, k) => {
    const [f, t, b] = [at.get(l.from)!, at.get(l.to)!, susceptance[k]];
    full[f][f] += b;
    full[t][t] += b;
    full[f][t] -= b;
    full[t][f] -= b;
  });
  const small = inverse(
    free.map((i) => free.map((k) => full[i][k])),
    Math.max(...susceptance.map(Math.abs)),
  );
  if (!small) throw new Error("These reactances cancel each other, so the flows have no unique solution.");
  const angle = buses.map(() => buses.map(() => 0));
  free.forEach((i, r) => free.forEach((k, c) => (angle[i][k] = small[r][c])));

  const ptdf = lines.map((l, k) => {
    const row = buses.map((_, i) => susceptance[k] * (angle[at.get(l.from)!][i] - angle[at.get(l.to)!][i]));
    const mean = slack === null ? row.reduce((a, b) => a + b, 0) / row.length : 0;
    return row.map((v) => v - mean);
  });
  const splits = lines.map((_, o) => reached(lines, o).size < buses.length);
  const lodf = lines.map((_, k) =>
    lines.map((out, o) => {
      const share = (row: number) => ptdf[row][at.get(out.from)!] - ptdf[row][at.get(out.to)!];
      const rest = 1 - share(o);
      if (splits[o] || Math.abs(rest) < 1e-9) return null;
      return k === o ? -1 : share(k) / rest;
    }),
  );
  return { buses, names, ptdf, lodf };
}

export interface Transfer {
  from: number;
  to: number;
  mw: number;
  /** Index of the line that is out of service; null for none. */
  out: number | null;
}

/** Change of the flow on every line by a transfer; null if the outage splits the network. */
export function transferFlows({ buses, ptdf, lodf }: Factors, { from, to, mw, out }: Transfer): (number | null)[] {
  const [f, t] = [buses.indexOf(from), buses.indexOf(to)];
  const flow = ptdf.map((row) => mw * (row[f] - row[t]));
  if (out === null) return flow;
  return flow.map((p, k) => (lodf[k][out] === null ? null : k === out ? 0 : p + lodf[k][out] * flow[out]));
}

/** Four digits after the point, and no "-0.0000". */
export const factor = (v: number, digits = 4) => (Number(v.toFixed(digits)) === 0 ? 0 : v).toFixed(digits);

export type Language = "python" | "matlab" | "latex" | "csv";

/** One of the tables as code, to paste into another program or a report. */
export function tableCode(name: "PTDF" | "LODF", rows: string[], columns: (string | number)[], table: (number | null)[][], language: Language): string {
  const line = (row: (number | null)[], none: string, between: string, digits = 6) => row.map((v) => (v === null ? none : factor(v, digits))).join(between);
  // Outside the page, a minus sign and a dash are the plain ones.
  const plain = (list: (string | number)[]) => list.map((x) => String(x).replace("–", "-"));
  const [r, c] = [plain(rows), plain(columns)];
  const head = `Rows: lines ${r.join(", ")}. Columns: ${name === "PTDF" ? "buses" : "outages of"} ${c.join(", ")}`;
  if (language === "python") return `import numpy as np\n\n# ${head}\n${name} = np.array([\n${table.map((row) => `    [${line(row, "np.nan", ", ")}],`).join("\n")}\n])`;
  if (language === "matlab") return `% ${head}\n${name} = [\n${table.map((row) => `    ${line(row, "NaN", ", ")};`).join("\n")}\n];`;
  if (language === "csv") return [["line", ...c].join(","), ...table.map((row, k) => `${r[k]},${line(row, "", ",")}`)].join("\n");
  const tex = table.map((row, k) => `  ${r[k].replace("-", "--")} & ${row.map((v) => (v === null ? "--" : `$${factor(v)}$`)).join(" & ")} \\\\`);
  return `% ${name}\n\\begin{tabular}{l${"r".repeat(c.length)}}\n  \\hline\n  Line & ${c.map((x) => x.replace("-", "--")).join(" & ")} \\\\\n  \\hline\n${tex.join("\n")}\n  \\hline\n\\end{tabular}`;
}
