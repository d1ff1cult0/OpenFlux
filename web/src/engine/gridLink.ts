/**
 * Links to a state of the Grid workbench: a library case with the edits made
 * to it. `add=l5,g7` adds a load at bus 5 and a generator at bus 7, and
 * `set=b17s:0,l3p:50` takes branch 17 out of service and sets load 3 to 50 MW
 * (positions count from 1 and include what was added).
 */

import type { NetworkDoc } from "./types";

export interface GridLink {
  caseId?: string;
  /** Branches to take out of service, 1-based. */
  outages?: number[];
  balance?: boolean;
  add?: string;
  set?: string;
  loadScale?: number;
  method?: "ac" | "dc";
  qLimits?: boolean;
}

/** Longer links get cut off by mail and chat programs. */
export const MAX_LINK = 4000;
export const LOAD_SCALE = { min: 0.5, max: 1.6 };

/** The edits the workbench offers, by the code of the element and of the field. */
const FIELDS = {
  b: { list: "branches", fields: { r: "r_pu", x: "x_pu", t: "tap_ratio", a: "rate_a_mva", s: "in_service" } },
  g: { list: "generators", fields: { p: "p_mw", v: "vm_setpoint_pu", s: "in_service" } },
  l: { list: "loads", fields: { p: "p_mw", q: "q_mvar", s: "in_service" } },
} as const;

type Row = Record<string, unknown>;
const rows = (n: NetworkDoc, code: keyof typeof FIELDS) => n[FIELDS[code].list] as unknown as Row[];

/** The "Add load" of the workbench. */
export function addLoad(n: NetworkDoc, bus: number): void {
  n.loads.push({ bus, p_mw: 10, q_mvar: 0, in_service: true });
}

/** The "Add generator" of the workbench; its bus holds its voltage from then on. */
export function addGenerator(n: NetworkDoc, bus: number): void {
  n.generators.push({ bus, p_mw: 50, q_mvar: 0, vm_setpoint_pu: 1, q_min_mvar: -50, q_max_mvar: 50, in_service: true });
  const at = n.buses.find((b) => b.id === bus);
  if (at?.kind === "pq") at.kind = "pv";
}

/** Applies the edits of a link to `n` and returns how many do not fit this network. */
export function applyChanges(n: NetworkDoc, { add, set }: Pick<GridLink, "add" | "set">): number {
  let unfit = 0;
  const buses = new Set(n.buses.map((b) => b.id));
  for (const token of add?.split(",") ?? []) {
    const m = /^([lg])(\d+)$/.exec(token);
    if (!m || !buses.has(Number(m[2]))) unfit++;
    else if (m[1] === "l") addLoad(n, Number(m[2]));
    else addGenerator(n, Number(m[2]));
  }
  for (const token of set?.split(",") ?? []) {
    const m = /^([bgl])(\d+)([a-z]):([-.\de]+|none)$/.exec(token);
    const code = m?.[1] as keyof typeof FIELDS;
    const row = m && rows(n, code)[Number(m[2]) - 1];
    const field = m && (FIELDS[code].fields as Record<string, string>)[m[3]];
    const value = m && (m[4] === "none" ? null : Number(m[4]));
    if (!row || !field || (value !== null && !Number.isFinite(value)) || (value === null) !== (m[4] === "none") || (value === null && field !== "rate_a_mva")) unfit++;
    else row[field] = field === "in_service" ? value !== 0 : value;
  }
  return unfit;
}

/** Equality of JSON values, whatever the order of the fields. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => same((a as Row)[k], (b as Row)[k]));
}

/**
 * The query of a link that rebuilds `edited` from the library case `original`,
 * or null if a link cannot: too many changes, or one it has no code for.
 */
export function gridQuery(s: { caseId: string; original: NetworkDoc; edited: NetworkDoc; loadScale: number; method: "ac" | "dc"; qLimits: boolean }): string | null {
  const { original, edited } = s;
  const add = [
    ...edited.loads.slice(original.loads.length).map((l) => `l${l.bus}`),
    ...edited.generators.slice(original.generators.length).map((g) => `g${g.bus}`),
  ].join(",");
  const rebuilt = structuredClone(original);
  applyChanges(rebuilt, { add: add || undefined });
  const changes: string[] = [];
  for (const code of Object.keys(FIELDS) as (keyof typeof FIELDS)[]) {
    const now = rows(edited, code);
    rows(rebuilt, code).forEach((before, i) => {
      for (const [f, field] of Object.entries(FIELDS[code].fields)) {
        const v = now[i]?.[field];
        if (v === undefined || Object.is(v, before[field])) continue;
        // "1e+30" as "1e30": a plus sign means a space in a query.
        changes.push(`${code}${i + 1}${f}:${v === null ? "none" : String(Number(v)).replace("+", "")}`);
      }
    });
  }
  const set = changes.join(",");
  if (applyChanges(rebuilt, { set: set || undefined }) > 0 || !same(rebuilt, edited)) return null;
  const query = [
    `case=${s.caseId}`,
    add && `add=${add}`,
    set && `set=${set}`,
    s.loadScale !== 1 && `load=${s.loadScale}`,
    s.method === "dc" && "method=dc",
    s.qLimits && "qlimits=1",
  ]
    .filter(Boolean)
    .join("&");
  return query.length <= MAX_LINK ? query : null;
}

export function parseGridQuery(get: (name: string) => string | undefined): GridLink {
  const out: GridLink = {};
  const [caseId, outages, add, set, load, method] = ["case", "out", "add", "set", "load", "method"].map(get);
  if (caseId && /^[a-z0-9_]+$/i.test(caseId)) out.caseId = caseId;
  if (outages && /^[1-9]\d{0,6}(,[1-9]\d{0,6}){0,9}$/.test(outages)) out.outages = outages.split(",").map(Number);
  if (get("balance") === "1") out.balance = true;
  if (add && add.length <= MAX_LINK) out.add = add;
  if (set && set.length <= MAX_LINK) out.set = set;
  if (load && Number(load) >= LOAD_SCALE.min && Number(load) <= LOAD_SCALE.max) out.loadScale = Number(load);
  if (method === "dc") out.method = method;
  if (get("qlimits") === "1") out.qLimits = true;
  return out;
}
