/**
 * An assignment with a different case for every student: a load level and a
 * line out of service, with the answers of the AC power flow. The seed text
 * fixes the cases, so nothing has to be stored.
 */

import type { ChartTable } from "../components/chartTable";
import type { NetworkDoc, PowerFlowResult } from "./types";

/**
 * Networks of the library with enough cases for the largest group. Left out are
 * those that have no solution with most lines out or at other loads.
 */
export const ASSIGNMENT_CASES = [
  "pglib_case14_ieee",
  "pglib_case24_ieee_rts",
  "pglib_case30_ieee",
  "pglib_case30_as",
  "pglib_case39_epri",
  "pglib_case57_ieee",
  "pglib_case118_ieee",
];
export const MAX_STUDENTS = 200;

/** In percent. Levels near 100 % are left out: students compare with the unchanged network. */
const LOAD_LEVELS = Array.from({ length: 41 }, (_, i) => 80 + i).filter((p) => Math.abs(p - 100) >= 5);
/** Below this a solution exists on paper only. */
const LOWEST_VOLTAGE = 0.8;
/** The lowest voltage and the highest loading lead the next one by this much, so that a table shows which it is. */
const VOLTAGE_LEAD = 0.0005;
const LOADING_LEAD = 0.1;

export interface Answers {
  losses_mw: number;
  lowest_voltage_pu: number;
  lowest_voltage_bus: number;
  /** This and what follows is null in a network without ratings. */
  highest_loading_percent: number | null;
  /** From 1, as in the workbench. */
  highest_loading_branch: number | null;
  overloads: number | null;
}

export interface Variant {
  student: number;
  load_percent: number;
  /** Position of the line that is out, from 1. */
  line: number;
  answers: Answers;
}

/** Numbers from 0 up to 1 that depend only on the text (FNV-1a into mulberry32). */
export function randomFrom(text: string): () => number {
  let state = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) state = Math.imul(state ^ byte, 0x01000193);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Text for a new set of variants that nobody can guess, such as `k3fp-9xwm-t7qa`. */
export function newSeed(): string {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789";
  const picked = Array.from(crypto.getRandomValues(new Uint32Array(12)), (n) => letters[n % letters.length]);
  return [0, 4, 8].map((i) => picked.slice(i, i + 4).join("")).join("-");
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The lines, from 1, that can go out of service without cutting off a part of the network. */
export function removableLines(net: NetworkDoc): number[] {
  const parts = (without: number) => {
    const parent = new Map(net.buses.map((b) => [b.id, b.id]));
    const root = (id: number) => {
      while (parent.get(id) !== id) id = parent.get(id)!;
      return id;
    };
    net.branches.forEach((b, i) => i !== without && b.in_service !== false && parent.set(root(b.from), root(b.to)));
    return net.buses.filter((b) => parent.get(b.id) === b.id).length;
  };
  const whole = parts(-1);
  return net.branches.flatMap((b, i) => (b.kind !== "transformer" && b.in_service !== false && parts(i) === whole ? [i + 1] : []));
}

/** Whether enough branches have a rating to ask which one is loaded most. */
export const isRated = (net: NetworkDoc) => net.branches.filter((b) => b.in_service !== false && (b.rate_a_mva ?? 0) > 0).length > 1;

/** The network of a variant, with the same arithmetic as the load slider of the workbench. */
export function variantNetwork(net: NetworkDoc, loadPercent: number, line?: number): NetworkDoc {
  const n = structuredClone(net);
  const scale = loadPercent / 100;
  for (const l of n.loads) {
    l.p_mw *= scale;
    if (l.q_mvar !== undefined) l.q_mvar *= scale;
  }
  if (line) n.branches[line - 1].in_service = false;
  return n;
}

/** The answers, or null without a solution or if two buses or branches could both be the answer. */
export function answersOf(r: PowerFlowResult, rated = true): Answers | null {
  if (r.status !== "converged" || !r.summary) return null;
  const voltages = (r.buses ?? []).filter((b) => b.vm_pu > 0).sort((a, b) => a.vm_pu - b.vm_pu);
  const loadings = (r.branches ?? []).flatMap((b) => (b.loading_percent == null ? [] : { index: b.index, pct: b.loading_percent })).sort((a, b) => b.pct - a.pct);
  if (voltages.length < 2 || voltages[1].vm_pu - voltages[0].vm_pu < VOLTAGE_LEAD) return null;
  const common = { losses_mw: r.summary.branch_losses_mw, lowest_voltage_pu: voltages[0].vm_pu, lowest_voltage_bus: voltages[0].id };
  if (!rated) return { ...common, highest_loading_percent: null, highest_loading_branch: null, overloads: null };
  if (loadings.length < 2 || loadings[0].pct - loadings[1].pct < LOADING_LEAD) return null;
  return {
    ...common,
    highest_loading_percent: loadings[0].pct,
    highest_loading_branch: loadings[0].index,
    overloads: loadings.filter((b) => b.pct > 100).length,
  };
}

/** The answers as precisely as the workbench shows them; no two students get the same. */
const shown = (a: Answers) =>
  [a.losses_mw.toFixed(1), a.lowest_voltage_pu.toFixed(3), a.lowest_voltage_bus, a.highest_loading_percent?.toFixed(1), a.highest_loading_branch, a.overloads].join();

/**
 * One variant per student. Lines are dealt out in turn, so that neighbours in the list
 * have different ones. A larger group starts with the variants of a smaller one.
 */
export async function makeVariants(
  { caseId, net, students, seed, rated = true }: { caseId: string; net: NetworkDoc; students: number; seed: string; rated?: boolean },
  solve: (network: NetworkDoc) => Promise<PowerFlowResult>,
  { onProgress, signal }: { onProgress?: (done: number) => void; signal?: AbortSignal } = {},
): Promise<Variant[]> {
  if (!Number.isInteger(students) || students < 1 || students > MAX_STUDENTS) throw new RangeError(`the number of students is not from 1 to ${MAX_STUDENTS}`);
  const random = randomFrom(`${caseId}\n${seed.trim().normalize()}`);
  if (!removableLines(net).length) throw new Error("every line of this network feeds a part of it on its own, so none can go out of service; add a line that closes a ring");
  const deals = shuffled(removableLines(net), random).map((line) => ({ line, loads: shuffled(LOAD_LEVELS, random) }));
  const out: Variant[] = [];
  const taken = new Set<string>();
  for (let round = 0; round < LOAD_LEVELS.length; round++) {
    for (const { line, loads } of deals) {
      const answers = answersOf(await solve(variantNetwork(net, loads[round], line)), rated);
      signal?.throwIfAborted();
      if (!answers || answers.lowest_voltage_pu < LOWEST_VOLTAGE || taken.has(shown(answers))) continue;
      taken.add(shown(answers));
      out.push({ student: out.length + 1, load_percent: loads[round], line, answers });
      onProgress?.(out.length);
      if (out.length === students) return out;
    }
  }
  throw new Error(`this network has only ${out.length} different cases`);
}

/** Address of a network in the workbench, or of a variant of it. */
export function workbenchPath({ caseId, balance, fragment }: Pick<Assignment, "caseId" | "balance" | "fragment">, variant?: Pick<Variant, "line" | "load_percent">): string {
  const query = [!fragment && `case=${caseId}`, balance && "balance=1", variant && `out=${variant.line}&load=${variant.load_percent / 100}`].filter(Boolean).join("&");
  return `/engineer/grid${query && `?${query}`}${fragment ? `#${fragment}` : ""}`;
}

export interface Assignment {
  /** Of the library, or a short name for a network of one's own. */
  caseId: string;
  /** The part of an address that holds a network of one's own (sharedNetwork.ts). */
  fragment?: string;
  /** Title of the network. */
  title: string;
  /** The generation of the file is balanced first, as it has no solution otherwise. */
  balance: boolean;
  net: NetworkDoc;
  variants: Variant[];
  /** Address of the site, for complete links. */
  site: string;
}

/** Whether the answers have loadings. */
export const hasLoadings = (a: Pick<Assignment, "variants">) => a.variants[0]?.answers.highest_loading_percent != null;

const round = (v: number, digits: number) => Number(v.toFixed(digits));

/** What the students get, without answers. */
export function studentTable({ caseId, balance, fragment, net, variants, site }: Assignment): ChartTable {
  return {
    columns: ["student", "network", "load_percent", "line", "from_bus", "to_bus", "link"],
    rows: variants.map((v) => {
      const b = net.branches[v.line - 1];
      return [v.student, caseId, v.load_percent, v.line, b.from, b.to, site + workbenchPath({ caseId, balance, fragment }, v)];
    }),
  };
}

/** The same with the answers, more precise than the page shows them. */
export function keyTable(a: Assignment): ChartTable {
  const students = studentTable(a);
  const loadings = hasLoadings(a);
  return {
    columns: [
      ...students.columns,
      "losses_mw",
      "lowest_voltage_pu",
      "lowest_voltage_bus",
      ...(loadings ? ["highest_loading_percent", "highest_loading_branch", "highest_loading_from_bus", "highest_loading_to_bus", "overloaded_branches"] : []),
    ],
    rows: students.rows.map((row, i) => {
      const x = a.variants[i].answers;
      const b = a.net.branches[(x.highest_loading_branch ?? 0) - 1];
      return [
        ...row,
        round(x.losses_mw, 3),
        round(x.lowest_voltage_pu, 4),
        x.lowest_voltage_bus,
        ...(loadings ? [round(x.highest_loading_percent!, 2), x.highest_loading_branch, b.from, b.to, x.overloads] : []),
      ];
    }),
  };
}

/** The assignment as plain text for a course page. */
export function questionText(a: Omit<Assignment, "net">): string {
  const loadings = hasLoadings(a);
  return `A line out of service: ${a.title}

Find your number in the list. It gives you a load level and a line.

1. Open the network: ${a.site}${workbenchPath(a)}
   ${a.balance ? "Its generation is balanced; with the set points of the original file it has no solution. " : ""}To use another program, download it there with Export.
2. Set all loads, active and reactive, to your load level and take your line out of service. Leave the set points of the generators as they are: the slack bus covers the difference. Do not enforce the reactive limits of the generators.
3. Solve the AC power flow and give
   a) the total losses in the branches, in MW
   b) the lowest voltage, in per unit, and its bus${
     loadings
       ? `
   c) the highest loading of a branch, in percent of its rating, and which branch it is. The loading is the apparent power in MVA at the end where it is larger, divided by the rating
   d) the number of overloaded branches (above 100 %)`
       : ""
   }
4. Explain in your own words
   a) why the voltage is lowest at that bus. Where does its power come from, and did the loss of your line change that?
   b) how the losses differ from those of the unchanged network. Try the load level and the line one at a time. Why are the losses not proportional to the load?
   c) one measure that ${loadings ? "lowers the highest loading" : "raises the lowest voltage"} without disconnecting load. Try it, and say why it works. What does it cost, and does it make anything worse?

The link in your row opens your case in OpenFlux, so that you can check your numbers.`;
}
