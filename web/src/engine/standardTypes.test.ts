import { describe, expect, it } from "vitest";
import { abs, argDeg } from "../learn/physics";
import { addBranch, newNetwork } from "./build";
import { applyChanges, changesOf } from "./gridLink";
import reference from "./standardTypes.reference.json";
import { branchFields, conductor, endsOf, fillBranch, hasFields, LINE_TYPES, lineOf, transformerOf, TRANSFORMER_TYPES, typesFor } from "./standardTypes";
import { newton, parseBuses, problem, textOf } from "./steps";
import type { NetworkDoc } from "./types";
import { parseLines, parseShunts } from "./ybus";

type Reference = (typeof reference.networks)[keyof typeof reference.networks];

/** The network of the reference, made as someone does in the workbench. */
function build({ base_mva, buses, branches }: Reference): NetworkDoc {
  const n: NetworkDoc = {
    ...newNetwork(),
    base_mva,
    buses: buses.map(([base_kv], i) => ({ id: i + 1, kind: i ? "pq" : "slack", base_kv })),
    branches: [],
    generators: [{ bus: 1, p_mw: 0, vm_setpoint_pu: 1.02 }],
    loads: buses.map(([, p_mw, q_mvar], i) => ({ bus: i + 1, p_mw, q_mvar })),
  };
  for (const [from, to, name, km, count] of branches as [number, number, string, number | null, number][]) {
    addBranch(n, from, to);
    const b = n.branches.at(-1)!;
    const ends = endsOf(n, b);
    const types = typesFor(ends);
    const data = "lines" in types ? lineOf(types.lines.find((t) => t.name === name)!, ends, km!, count) : transformerOf(types.transformers.find((t) => t.name === name)!, ends, count);
    fillBranch(b, branchFields(data));
  }
  return n;
}

describe("standard types", () => {
  // web/library/standard_types.py made the same networks in pandapower 3.5.6, with its own
  // create_line and create_transformer, and solved them to 1e-9 MVA.
  it.each(Object.entries(reference.networks))("give the power flow of pandapower: %s", (_, expected) => {
    const text = textOf(build(expected));
    const { steps, status } = newton(problem(parseLines(text.lines), parseShunts(text.shunts), parseBuses(text.buses)));
    expect(status).toBe("converged");
    const { v, s } = steps.at(-1)!;
    v.forEach((x, i) => {
      expect(Math.abs(abs(x) - expected.vm_pu[i])).toBeLessThan(1e-8);
      expect(Math.abs(argDeg(x) - expected.va_degree[i])).toBeLessThan(1e-6);
    });
    expect(Math.abs(s[0].re * expected.base_mva - expected.slack_mva[0])).toBeLessThan(1e-5);
    expect(Math.abs(s[0].im * expected.base_mva - expected.slack_mva[1])).toBeLessThan(1e-5);
    // What the no-load losses and current of the transformers change, which are left out.
    expect(Math.max(...expected.with_core.vm_pu.map((vm, i) => Math.abs(vm - expected.vm_pu[i])))).toBeLessThan(1e-4);
  });

  it("are offered only where the voltage is theirs", () => {
    const names = (from: number, to = from) => {
      const types = typesFor({ from, to, sbase: 100 });
      return "lines" in types ? types.lines.map((t) => `${t.kv}`) : types.transformers.map((t) => t.name);
    };
    for (const kv of [0.4, 10, 20, 110, 220, 380]) expect(new Set(names(kv))).toEqual(new Set([`${kv}`]));
    expect(new Set(names(400))).toEqual(new Set(["380"]));
    expect(new Set(names(11))).toEqual(new Set(["10"]));
    for (const kv of [0, 1, 6, 15, 33, 66, 132, 150, 500]) expect(names(kv)).toEqual([]);
    expect(names(110, 20)).toEqual(["40 MVA 110/20 kV", "25 MVA 110/20 kV"]);
    expect(names(20, 110)).toEqual(names(110, 20));
    expect(names(400, 150)).toEqual([]);
    expect(names(110, 115)).toEqual([]);
  });

  it("have a rating of the current at the voltage of the bus", () => {
    const line = LINE_TYPES.find((t) => t.name === "243-AL1/39-ST1A 110.0")!;
    expect(lineOf(line, { from: 110, to: 110, sbase: 100 }, 10, 2).rate).toBeCloseTo(Math.sqrt(3) * 110 * 1.29, 9);
    expect(transformerOf(TRANSFORMER_TYPES[0], { from: 380, to: 110, sbase: 100 }, 3).rate).toBe(480);
    expect(transformerOf(TRANSFORMER_TYPES[0], { from: 380, to: 110, sbase: 100 }, 3).tap).toBe(1);
  });

  it("say what their conductor is", () => {
    const of = (name: string) => conductor(LINE_TYPES.find((t) => t.name === name)!);
    expect(of("243-AL1/39-ST1A 110.0")).toBe("243 mm² of aluminium around 39 mm² of steel.");
    expect(of("NAYY 4x150 SE")).toBe("150 mm² of aluminium per phase.");
    expect(of("N2XS(FL)2Y 1x240 RM/35 64/110 kV")).toBe("240 mm² of copper per phase.");
  });

  it("replace all of what the branch was, also in a link", () => {
    const original = newNetwork();
    Object.assign(original.branches[0], { rate_a_mva: 100, rate_b_mva: 120, rate_c_mva: null });
    const n = structuredClone(original);
    const data = branchFields(lineOf(LINE_TYPES.find((t) => t.kv === 110)!, { from: 110, to: 110, sbase: 100 }, 10, 1));
    expect(hasFields(n.branches[0], data)).toBe(false);
    fillBranch(n.branches[0], data);
    expect(hasFields(n.branches[0], data)).toBe(true);
    expect(n.branches[0]).toMatchObject({ rate_b_mva: data.rate_a_mva, rate_c_mva: null });
    const rebuilt = structuredClone(original);
    expect(applyChanges(rebuilt, changesOf(original, n)!)).toBe(0);
    expect(rebuilt).toEqual(n);
  });

  it("turn a transformer into a line without a ratio or phase shift", () => {
    const n = newNetwork();
    Object.assign(n.branches[0], { kind: "transformer", tap_ratio: 0.95, phase_shift_deg: 30 });
    fillBranch(n.branches[0], branchFields(lineOf(LINE_TYPES[0], { from: 0.4, to: 0.4, sbase: 100 }, 1, 1)));
    expect(n.branches[0]).toMatchObject({ kind: "line", tap_ratio: 1, phase_shift_deg: 0 });
  });
});
