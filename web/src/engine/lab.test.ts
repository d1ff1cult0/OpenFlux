import { describe, expect, it } from "vitest";
import { EXPERIMENTS, labQuery, parseLabQuery, ratingsOf, setRating, unrated, withRating, type Experiment, type LabSettings } from "./lab";

const parse = (q: string) => {
  const p = new URLSearchParams(q);
  return parseLabQuery((name) => p.get(name) ?? undefined);
};

describe("lab links", () => {
  const settings: LabSettings = { caseId: "pglib_case14_ieee", experiment: "n-1", method: "dc", direction: "load_only", step: 0.02, connect: "load", secure: true, elements: "all", overload: 120, rating: "b", qLimits: true, follow: false, load: { country: "de", month: "2026-11" }, balance: true };
  it("survive the round trip with the settings that matter", () => {
    const used: Record<Experiment, (keyof LabSettings)[]> = {
      "n-1": ["method", "elements", "overload", "rating"],
      "n-2": ["method", "overload", "rating"],
      capacity: ["connect", "secure", "rating"],
      "load-scaling": ["method", "step"],
      "maximum-loading": ["direction"],
      "load-profile": ["follow", "load"],
    };
    for (const experiment of Object.keys(EXPERIMENTS) as Experiment[]) {
      const expected = Object.fromEntries((["caseId", "experiment", "balance", ...used[experiment]] as const).map((k) => [k, { ...settings, experiment }[k]]));
      expect(parse(labQuery({ ...settings, experiment }))).toEqual(expected);
    }
  });
  it("have a rating for the capacity only with outages", () => {
    expect(labQuery({ ...settings, experiment: "capacity", secure: false })).not.toContain("rating");
  });
  it("hold the reactive limits of an AC screening, and the changes to the network", () => {
    const query = labQuery({ ...settings, method: "ac", set: "b3s:0,l1p:50", loadScale: 1.1 });
    expect(query).toBe("case=pglib_case14_ieee&set=b3s:0,l1p:50&scale=1.1&experiment=n-1&method=ac&elements=all&overload=120&rating=b&qlimits=1&balance=1");
    expect(parse(query)).toMatchObject({ qLimits: true, set: "b3s:0,l1p:50", loadScale: 1.1 });
    expect(parse(labQuery({ ...settings, caseId: undefined, from: "a1b2c3" }))).toMatchObject({ from: "a1b2c3" });
  });
  it("ignore anything invalid", () => {
    expect(parse("case=../../etc&experiment=toString&method=xx&direction=up&step=9&generation=no&connect=both&secure=yes&elements=buses&overload=20&rating=a&load=xx&month=2026-11&balance=yes")).toEqual({});
  });
});

it("falls back to the rating that a branch has", () => {
  const line = { from: 1, to: 2, r_pu: 0, x_pu: 0.1 };
  const net = { branches: [{ ...line, rate_a_mva: 100, rate_b_mva: 120, rate_c_mva: 140 }, { ...line, rate_a_mva: 100, rate_b_mva: 110 }, { ...line, rate_a_mva: 90 }, line] } as unknown as Parameters<typeof withRating>[0];
  const rates = (rating: "a" | "b" | "c") => withRating(net, rating).branches.map((b) => b.rate_a_mva);
  expect(rates("a")).toEqual([100, 100, 90, undefined]);
  expect(rates("b")).toEqual([120, 110, 90, undefined]);
  expect(rates("c")).toEqual([140, 110, 90, undefined]);
  expect(ratingsOf(net)).toEqual(["a", "b", "c"]);
  expect(ratingsOf({ branches: [line, { ...line, rate_a_mva: 5, rate_b_mva: 5, rate_c_mva: 5 }] })).toEqual(["a"]);
  const branch = { ...line, rate_a_mva: 5, rate_b_mva: 5, rate_c_mva: 8 };
  setRating(branch, 6);
  expect(branch).toMatchObject({ rate_a_mva: 6, rate_b_mva: 6, rate_c_mva: 8 });
});

it("counts the branches in service without a rating", () => {
  const line = { from: 1, to: 2, r_pu: 0, x_pu: 0.1 };
  expect(unrated({ branches: [line, { ...line, rate_a_mva: 0 }, { ...line, rate_a_mva: 10 }, { ...line, in_service: false }] })).toEqual({ without: 2, of: 3 });
  expect(unrated(null)).toEqual({ without: 0, of: 0 });
});
