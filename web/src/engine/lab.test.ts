import { describe, expect, it } from "vitest";
import { EXPERIMENTS, labQuery, parseLabQuery, type Experiment, type LabSettings } from "./lab";

const parse = (q: string) => {
  const p = new URLSearchParams(q);
  return parseLabQuery((name) => p.get(name) ?? undefined);
};

describe("lab links", () => {
  const settings: LabSettings = { caseId: "pglib_case14_ieee", experiment: "n-1", method: "dc", direction: "load_only", step: 0.02, follow: false, balance: true };
  it("survive the round trip with the settings that matter", () => {
    const used: Record<Experiment, (keyof LabSettings)[]> = {
      "n-1": ["method"],
      "n-2": ["method"],
      "load-scaling": ["method", "step"],
      "maximum-loading": ["direction"],
      "load-profile": ["follow"],
    };
    for (const experiment of Object.keys(EXPERIMENTS) as Experiment[]) {
      const expected = Object.fromEntries((["caseId", "experiment", "balance", ...used[experiment]] as const).map((k) => [k, { ...settings, experiment }[k]]));
      expect(parse(labQuery({ ...settings, experiment }))).toEqual(expected);
    }
  });
  it("ignore anything invalid", () => {
    expect(parse("case=../../etc&experiment=toString&method=xx&direction=up&step=9&generation=no&balance=yes")).toEqual({});
  });
});
