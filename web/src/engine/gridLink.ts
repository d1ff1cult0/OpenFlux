/**
 * Links to a state of the Grid workbench: a library case with the edits made
 * to it. `add=l5,g7` adds a load at bus 5 and a generator at bus 7, and
 * `set=b17s:0,l3p:50` takes branch 17 out of service and sets load 3 to 50 MW
 * (positions count from 1 and include what was added).
 */

import { MAX_LINK, parseRef, refQuery, type NetworkRef } from "./current";
import type { NetworkDoc } from "./types";

export interface GridLink extends NetworkRef {
  /** Branches to take out of service, 1-based. */
  outages?: number[];
  balance?: boolean;
  method?: "ac" | "dc";
  qLimits?: boolean;
}

/** The edits the workbench offers, by the code of the element and of the field. */
const FIELDS = {
  b: { list: "branches", fields: { r: "r_pu", x: "x_pu", y: "b_pu", t: "tap_ratio", h: "phase_shift_deg", a: "rate_a_mva", b: "rate_b_mva", c: "rate_c_mva", s: "in_service" } },
  g: { list: "generators", fields: { p: "p_mw", q: "q_mvar", v: "vm_setpoint_pu", l: "q_min_mvar", h: "q_max_mvar", m: "p_max_mw", s: "in_service" } },
  l: { list: "loads", fields: { p: "p_mw", q: "q_mvar", s: "in_service" } },
  n: { list: "buses", fields: { k: "kind" } },
} as const;
/** Fields in which null means that there is no limit. */
const LIMITS = ["rate_a_mva", "rate_b_mva", "rate_c_mva", "q_min_mvar", "q_max_mvar", "p_max_mw"];

/** Kinds of a bus by their number in MATPOWER and PSS/E. A link changes only between these two. */
const KINDS = ["pq", "pv"];

type Row = Record<string, unknown>;
const rows = (n: NetworkDoc, code: keyof typeof FIELDS) => n[FIELDS[code].list] as unknown as Row[];

/** A load as `add` in a link adds it. */
export function addLoad(n: NetworkDoc, bus: number): void {
  n.loads.push({ bus, p_mw: 10, q_mvar: 0, in_service: true });
}

/** A generator as `add` in a link adds it; its bus holds its voltage from then on. */
export function addGenerator(n: NetworkDoc, bus: number): void {
  n.generators.push({ bus, p_mw: 50, q_mvar: 0, vm_setpoint_pu: 1, q_min_mvar: -50, q_max_mvar: 50, in_service: true });
  const at = n.buses.find((b) => b.id === bus);
  if (at?.kind === "pq") at.kind = "pv";
}

/** A round power that suits a network: a fifth of its load, and at most `most`. */
function fitting(n: NetworkDoc, most: number): number {
  const load = n.loads.reduce((sum, l) => sum + (l.in_service === false ? 0 : l.p_mw), 0);
  return load > 0 ? Math.min(most, Number((load / 5).toPrecision(1))) : most;
}

/**
 * The buttons "Add load" and "Add generator": 50 MW is too much for a feeder with a load of 4 MW.
 * Links count from the fixed values of `addLoad` and `addGenerator`, so those stay as they are.
 */
export function addFittingLoad(n: NetworkDoc, bus: number): void {
  const p_mw = fitting(n, 10);
  addLoad(n, bus);
  n.loads[n.loads.length - 1].p_mw = p_mw;
}
export function addFittingGenerator(n: NetworkDoc, bus: number): void {
  const p_mw = fitting(n, 50);
  addGenerator(n, bus);
  Object.assign(n.generators[n.generators.length - 1], { p_mw, q_min_mvar: -p_mw, q_max_mvar: p_mw });
  // A plant on a feeder rarely holds its voltage, and one that does hides the rise that people look for.
  const at = n.buses.find((b) => b.id === bus);
  const load = n.loads.reduce((sum, l) => sum + (l.in_service === false ? 0 : l.p_mw), 0);
  const feeder = at?.base_kv != null && at.base_kv > 1 && at.base_kv <= 36 && load < 100;
  if (feeder && at.kind === "pv" && n.generators.filter((g) => g.bus === bus && g.in_service !== false).length === 1) at.kind = "pq";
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
    const m = /^([bgln])(\d+)([a-z]):([-.\de]+|none)$/.exec(token);
    const code = m?.[1] as keyof typeof FIELDS;
    const row = m && rows(n, code)[Number(m[2]) - 1];
    const field = m && (FIELDS[code].fields as Record<string, string>)[m[3]];
    const value = m && (m[4] === "none" ? null : Number(m[4]));
    if (!row || !field || (value !== null && !Number.isFinite(value)) || (value === null) !== (m[4] === "none") || (value === null && !LIMITS.includes(field))) unfit++;
    else if (field === "kind") {
      const kind = KINDS[Number(value) - 1];
      if (kind && KINDS.includes(row.kind as string)) row.kind = kind;
      else unfit++;
    } else row[field] = field === "in_service" ? value !== 0 : value;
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

/** The loads of a network times `factor`. */
export function scaleLoads(n: NetworkDoc, factor: number): void {
  for (const l of n.loads) {
    l.p_mw *= factor;
    if (l.q_mvar !== undefined) l.q_mvar *= factor;
  }
}

/**
 * The changes that rebuild `edited` from `original` in a link, or null if a link
 * cannot: too many of them, or one it has no code for.
 */
export function changesOf(original: NetworkDoc, edited: NetworkDoc): Pick<NetworkRef, "add" | "set"> | null {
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
        changes.push(`${code}${i + 1}${f}:${v === null ? "none" : field === "kind" ? KINDS.indexOf(v as string) + 1 : String(Number(v)).replace("+", "")}`);
      }
    });
  }
  const set = changes.join(",");
  if (applyChanges(rebuilt, { set: set || undefined }) > 0 || !same(rebuilt, edited)) return null;
  if (add.length + set.length > MAX_LINK - 200) return null;
  return { ...(add && { add }), ...(set && { set }) };
}

/** The query of a state of the workbench. */
export function gridQuery({ method, qLimits, ...ref }: NetworkRef & { method: "ac" | "dc"; qLimits: boolean }): string {
  return [refQuery(ref, "load"), method === "dc" && "method=dc", qLimits && "qlimits=1"].filter(Boolean).join("&");
}

export function parseGridQuery(get: (name: string) => string | undefined): GridLink {
  const out: GridLink = parseRef(get, "load");
  const [outages, method] = ["out", "method"].map(get);
  if (outages && /^[1-9]\d{0,6}(,[1-9]\d{0,6}){0,9}$/.test(outages)) out.outages = outages.split(",").map(Number);
  if (get("balance") === "1") out.balance = true;
  if (method === "dc") out.method = method;
  if (get("qlimits") === "1") out.qLimits = true;
  return out;
}
