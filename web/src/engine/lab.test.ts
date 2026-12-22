import { describe, expect, it } from "vitest";
import { EXPERIMENTS, labQuery, parseLabQuery, type Experiment, type LabSettings } from "./lab";

const parse = (q: string) => {
  const p = new URLSearchParams(q);
  return parseLabQuery((name) => p.get(name) ?? undefined);
};

describe("lab links", () => {
  const settings: LabSettings = { caseId: "pglib_case14_ieee", experiment: "n-1", method: "dc", direction: "load_only", step: 0.02, elements: "all", overload: 120, follow: false, load: { country: "de", month: "2026-11" }, balance: true };
  it("survive the round trip with the settings that matter", () => {
    const used: Record<Experiment, (keyof LabSettings)[]> = {
      "n-1": ["method", "elements", "overload"],
      "n-2": ["method", "overload"],
      "load-scaling": ["method", "step"],
      "maximum-loading": ["direction"],
      "load-profile": ["follow", "load"],
    };
    for (const experiment of Object.keys(EXPERIMENTS) as Experiment[]) {
      const expected = Object.fromEntries((["caseId", "experiment", "balance", ...used[experiment]] as const).map((k) => [k, { ...settings, experiment }[k]]));
      expect(parse(labQuery({ ...settings, experiment }))).toEqual(expected);
    }
  });
  it("ignore anything invalid", () => {
    expect(parse("case=../../etc&experiment=toString&method=xx&direction=up&step=9&generation=no&elements=buses&overload=20&load=xx&month=2026-11&balance=yes")).toEqual({});
  });
});
