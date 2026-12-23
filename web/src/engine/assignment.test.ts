import { describe, expect, it, vi } from "vitest";
import { tableCsv } from "../components/chartTable";
import { answersOf, isRated, keyTable, makeVariants, questionText, randomFrom, removableLines, studentTable, variantNetwork, workbenchPath, type Assignment } from "./assignment";
import { embedCode } from "./embed";
import { parseGridQuery } from "./gridLink";
import type { NetworkDoc, PowerFlowResult } from "./types";

/** A ring of eight buses with a transformer in it, a line to a ninth bus and a pair of parallel lines to a tenth. */
const net = (): NetworkDoc => ({
  format: "openflux.network",
  version: 0,
  base_mva: 100,
  buses: Array.from({ length: 10 }, (_, i) => ({ id: 10 * (i + 1), kind: i ? "pq" : "slack", base_kv: 110 })),
  branches: [
    ...Array.from({ length: 8 }, (_, i) => ({ from: 10 * (i + 1), to: 10 * (((i + 1) % 8) + 1), r_pu: 0.01, x_pu: 0.1, kind: i === 2 ? ("transformer" as const) : ("line" as const) })),
    { from: 10, to: 90, r_pu: 0.01, x_pu: 0.1 },
    { from: 20, to: 100, r_pu: 0.01, x_pu: 0.1 },
    { from: 20, to: 100, r_pu: 0.01, x_pu: 0.1 },
    { from: 20, to: 50, r_pu: 0.01, x_pu: 0.1, in_service: false },
  ],
  generators: [{ bus: 10, p_mw: 10 }],
  loads: [{ bus: 20, p_mw: 30, q_mvar: 10 }, { bus: 30, p_mw: 7 }],
  shunts: [],
});

const result = (losses: number, vm: number[], loading: (number | null)[]): PowerFlowResult =>
  ({
    status: "converged",
    summary: { branch_losses_mw: losses },
    buses: vm.map((vm_pu, i) => ({ id: 10 * (i + 1), vm_pu })),
    branches: loading.map((loading_percent, i) => ({ index: i + 1, loading_percent })),
  }) as PowerFlowResult;

/** Stands in for the engine: every line and load level has answers of its own. */
const solve = async (n: NetworkDoc) => {
  const out = n.branches.slice(0, 11).findIndex((b) => b.in_service === false);
  return result(n.loads[0].p_mw + out / 7, [1, 0.95, 0.96], [50, 100 + out, null]);
};
const make = (students: number, seed = "a", solver: (n: NetworkDoc) => Promise<PowerFlowResult> = solve) => makeVariants({ caseId: "x", net: net(), students, seed }, solver);

describe("the variants", () => {
  it("are the same for the same seed and network, and different for another", async () => {
    expect(await make(30)).toEqual(await make(30, " a "));
    expect(await make(30, "b")).not.toEqual(await make(30));
    // Fixed values: a change of the generator would change assignments that were handed out.
    const random = randomFrom("OpenFlux");
    expect([random(), random()].map((x) => x.toFixed(6))).toEqual(["0.903099", "0.795618"]);
    expect((await make(4)).map((v) => [v.line, v.load_percent])).toEqual([[7, 106], [11, 81], [10, 80], [6, 110]]);
  });

  it("of a small group are the first of a larger one", async () => {
    expect((await make(40)).slice(0, 12)).toEqual(await make(12));
  });

  it("have a load level away from 100 % and a line whose loss cuts nothing off", async () => {
    expect(removableLines(net())).toEqual([1, 2, 4, 5, 6, 7, 8, 10, 11]);
    const variants = await make(200);
    expect(variants.map((v) => v.student)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
    expect(new Set(variants.map((v) => `${v.line} ${v.load_percent}`)).size).toBe(200);
    // Dealt out in turn.
    expect(new Set(variants.slice(0, 9).map((v) => v.line)).size).toBe(9);
    for (const v of variants) {
      expect(removableLines(net())).toContain(v.line);
      expect(v.load_percent).toBeGreaterThanOrEqual(80);
      expect(v.load_percent).toBeLessThanOrEqual(120);
      expect(Math.abs(v.load_percent - 100)).toBeGreaterThanOrEqual(5);
    }
  });

  it("leave out what has no clear or no new answer", async () => {
    expect(answersOf({ ...result(1, [1, 0.9], [1, 2]), status: "not_converged" })).toBeNull();
    // Two buses with the lowest voltage, two parallel lines with the highest loading.
    expect(answersOf(result(1, [1, 0.9, 0.9002], [50, 40]))).toBeNull();
    expect(answersOf(result(1, [1, 0.9], [50, 50.01]))).toBeNull();
    // A bus without voltage does not count, and neither does a branch without rating.
    expect(answersOf(result(1.25, [0, 0.9, 1], [100, 100.2, null, 130]))).toEqual({
      losses_mw: 1.25,
      lowest_voltage_pu: 0.9,
      lowest_voltage_bus: 20,
      highest_loading_percent: 130,
      highest_loading_branch: 4,
      overloads: 2,
    });
    await expect(make(1, "a", async () => result(1, [1, 0.7], [1, 2]))).rejects.toThrow("only 0 different cases");
    await expect(make(2, "a", async () => result(1, [1, 0.9], [1, 2]))).rejects.toThrow("only 1 different cases");
  });

  it("need a line that can go out", async () => {
    const radial = { ...net(), branches: [{ from: 10, to: 20, r_pu: 0.01, x_pu: 0.1 }] };
    radial.buses = radial.buses.slice(0, 2);
    await expect(makeVariants({ caseId: "x", net: radial, students: 1, seed: "" }, solve)).rejects.toThrow("closes a ring");
  });

  it("are for 1 to 200 students, and stop when asked", async () => {
    for (const n of [0, 201, 1.5, NaN]) await expect(make(n)).rejects.toThrow(RangeError);
    const stop = new AbortController();
    const solver = vi.fn(async (n: NetworkDoc) => {
      stop.abort();
      return solve(n);
    });
    await expect(makeVariants({ caseId: "x", net: net(), students: 5, seed: "" }, solver, { signal: stop.signal })).rejects.toThrow();
    expect(solver).toHaveBeenCalledTimes(1);
  });
});

describe("the files and the question", () => {
  const assignment = async (balance = false): Promise<Assignment> => ({ caseId: "x", title: "Test system", balance, net: net(), variants: await make(3), site: "https://example.org" });

  it("link to exactly the network of the answers", async () => {
    const a = await assignment(true);
    for (const v of a.variants) {
      const query = new URL(workbenchPath(a, v), a.site).searchParams;
      const link = parseGridQuery((name) => query.get(name) ?? undefined);
      expect(link).toEqual({ caseId: "x", outages: [v.line], loadScale: v.load_percent / 100, balance: true });
      const n = variantNetwork(a.net, v.load_percent, v.line);
      expect(n.loads).toEqual([{ bus: 20, p_mw: 30 * link.loadScale!, q_mvar: 10 * link.loadScale! }, { bus: 30, p_mw: 7 * link.loadScale! }]);
      expect(n.branches.flatMap((b, i) => (b.in_service === false ? [i + 1] : []))).toEqual([v.line, 12]);
    }
    expect(a.net).toEqual(net());
  });

  it("give the students no answers", async () => {
    const a = await assignment();
    a.variants[0] = { student: 1, load_percent: 85, line: 4, answers: { losses_mw: 12.34567, lowest_voltage_pu: 0.912345, lowest_voltage_bus: 30, highest_loading_percent: 101.234, highest_loading_branch: 9, overloads: 1 } };
    const students = tableCsv(studentTable(a)).split("\r\n");
    expect(students[0]).toBe("student,network,load_percent,line,from_bus,to_bus,link");
    expect(students[1]).toBe("1,x,85,4,40,50,https://example.org/engineer/grid?case=x&out=4&load=0.85");
    expect(students).toHaveLength(5);
    const key = tableCsv(keyTable(a)).split("\r\n");
    expect(key[0]).toBe(`${students[0]},losses_mw,lowest_voltage_pu,lowest_voltage_bus,highest_loading_percent,highest_loading_branch,highest_loading_from_bus,highest_loading_to_bus,overloaded_branches`);
    expect(key[1]).toBe(`${students[1]},12.346,0.9123,30,101.23,9,10,90,1`);
  });

  it("carry a network of one's own in every link", async () => {
    const a = { ...(await assignment()), caseId: "own", fragment: "network=ab-_&at=1_2" };
    expect(questionText(a)).toContain("https://example.org/engineer/grid#network=ab-_&at=1_2\n");
    expect(workbenchPath(a, a.variants[0])).toBe(`/engineer/grid?out=${a.variants[0].line}&load=${a.variants[0].load_percent / 100}#network=ab-_&at=1_2`);
  });

  it("do not ask about loadings without ratings", async () => {
    expect(isRated(net())).toBe(false);
    const rated = net();
    for (const b of rated.branches.slice(0, 2)) b.rate_a_mva = 100;
    expect(isRated(rated)).toBe(true);
    const variants = await makeVariants({ caseId: "x", net: net(), students: 3, seed: "a", rated: false }, async (n) => ({ ...(await solve(n)), branches: [] }));
    const a = { ...(await assignment()), variants };
    expect(questionText(a)).not.toMatch(/rating|overloaded|highest loading/);
    expect(questionText(a)).toContain("raises the lowest voltage");
    const key = keyTable(a);
    expect(key.columns.at(-1)).toBe("lowest_voltage_bus");
    for (const row of key.rows) expect(row).toHaveLength(key.columns.length);
    expect(questionText(await assignment())).toContain("lowers the highest loading");
  });

  it("start from the unchanged network", async () => {
    expect(questionText(await assignment())).toContain("https://example.org/engineer/grid?case=x\n");
    const balanced = questionText(await assignment(true));
    expect(balanced).toContain("https://example.org/engineer/grid?case=x&balance=1\n");
    expect(balanced).toContain("Its generation is balanced");
  });

  it("embed a network with an address that is valid HTML", () => {
    expect(embedCode({ site: "https://example.org", caseId: "x", title: "Test system", query: "out=1&load=1.1" })).toContain('src="https://example.org/embed/x?out=1&amp;load=1.1" title="Test system, ');
    expect(embedCode({ site: "https://example.org", caseId: "x", title: "Test system", query: "" })).toContain('/embed/x" ');
  });
});
