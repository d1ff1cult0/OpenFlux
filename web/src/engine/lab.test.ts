import { describe, expect, it } from "vitest";
import { EXPERIMENTS, labQuery, parseLabQuery, type Experiment, type LabSettings } from "./lab";

const parse = (q: string) => {
  const p = new URLSearchParams(q);
  return parseLabQuery((name) => p.get(name) ?? undefined);
};

describe("lab links", () => {
  const settings: LabSettings = { caseId: "pglib_case14_ieee", experiment: "n-1", method: "dc", direction: "load_only", step: 0.02, connect: "load", secure: true, elements: "all", overload: 120, qLimits: true, follow: false, load: { country: "de", month: "2026-11" }, balance: true };
  it("survive the round trip with the settings that matter", () => {
    const used: Record<Experiment, (keyof LabSettings)[]> = {
      "n-1": ["method", "elements", "overload"],
      "n-2": ["method", "overload"],
      capacity: ["connect", "secure"],
      "load-scaling": ["method", "step"],
      "maximum-loading": ["direction"],
      "load-profile": ["follow", "load"],
    };
    for (const experiment of Object.keys(EXPERIMENTS) as Experiment[]) {
      const expected = Object.fromEntries((["caseId", "experiment", "balance", ...used[experiment]] as const).map((k) => [k, { ...settings, experiment }[k]]));
      expect(parse(labQuery({ ...settings, experiment }))).toEqual(expected);
    }
  });
  it("hold the reactive limits of an AC screening, and the changes to the network", () => {
    const query = labQuery({ ...settings, method: "ac", set: "b3s:0,l1p:50", loadScale: 1.1 });
    expect(query).toBe("case=pglib_case14_ieee&set=b3s:0,l1p:50&scale=1.1&experiment=n-1&method=ac&elements=all&overload=120&qlimits=1&balance=1");
    expect(parse(query)).toMatchObject({ qLimits: true, set: "b3s:0,l1p:50", loadScale: 1.1 });
    expect(parse(labQuery({ ...settings, caseId: undefined, from: "a1b2c3" }))).toMatchObject({ from: "a1b2c3" });
  });
  it("ignore anything invalid", () => {
    expect(parse("case=../../etc&experiment=toString&method=xx&direction=up&step=9&generation=no&connect=both&secure=yes&elements=buses&overload=20&load=xx&month=2026-11&balance=yes")).toEqual({});
  });
});
