import { describe, expect, it } from "vitest";
import { monthName, parseCountryMonth, pastMonths, toProfile, type GenerationResponse } from "./countryLoad";

const response = (values: (number | null)[]): GenerationResponse => ({
  timestamps: values.map((_, i) => `2026-11-01T0${i}:00:00Z`),
  series: [
    { key: "Solar", values: values.map(() => 1) },
    { key: "Load", values },
  ],
  licence: { name: "CC BY 4.0", url: "https://example.org/by", attribution: ["Source"], changes: "Averaged." },
  provenance: [{ retrieved_at: "2026-12-01T00:00:00Z" }],
});

describe("the load of a country", () => {
  it("becomes factors with a peak of 1, without the gaps", () => {
    const p = toProfile({ country: "be", month: "2026-11" }, response([8000, null, 10000, 5000]));
    expect(p.csv).toBe("time,load\n2026-11-01 00:00,0.800000\n2026-11-01 02:00,1.000000\n2026-11-01 03:00,0.500000\n");
    expect(p).toMatchObject({ name: "load of Belgium, November 2026", status: "measured", source: { attribution: "Source", licence: "CC BY 4.0", peak_mw: 10000, missing_intervals: 1 } });
  });
  it("is an error if there is none", () => {
    expect(() => toProfile({ country: "be", month: "2026-11" }, response([null]))).toThrow("no load of Belgium");
  });
});

describe("months", () => {
  it("are complete and go back over the new year", () => {
    expect(pastMonths(Date.UTC(2027, 1, 28, 23), 3)).toEqual(["2027-01", "2026-12", "2026-11"]);
    expect(pastMonths(Date.UTC(2026, 11, 31), 1)).toEqual(["2026-11"]);
    expect(monthName("2026-03")).toBe("March 2026");
  });
  it("and countries are checked", () => {
    expect(parseCountryMonth("de", "2026-11")).toEqual({ country: "de", month: "2026-11" });
    for (const [c, m] of [["xx", "2026-11"], ["de", "2026-13"], ["de", "2014-12"], ["de", undefined], [undefined, "2026-11"]]) expect(parseCountryMonth(c, m)).toBeNull();
  });
});
