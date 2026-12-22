import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dayLabel, type Hours, worstWeek, yearOf } from "./curtailment";

const hours: Hours = JSON.parse(readFileSync(path.join(process.cwd(), "public/data/flexible-connection.json"), "utf8"));
const guide = readFileSync(path.join(process.cwd(), "../content/learn/guides/chapters/flexible-connection.md"), "utf8");

describe("curtailment", () => {
  it("counts what is above the limit", () => {
    const h: Hours = { start: "2016-01-01", room_mw: [10, 10, 10], wind: [1, 0.5, 0], sun: [0, 0.5, 0.2] };
    const y = yearOf(h, 12, 20);
    expect(y.possibleGWh).toBeCloseTo(0.032, 12);
    expect(y.deliveredGWh).toBeCloseTo(0.024, 12);
    expect(y.lost).toBeCloseTo(0.25, 12);
    expect(y.hoursCurtailed).toBe(2);
    expect(yearOf(h, 0, 0).lost).toBe(0);
  });

  it("gives the numbers printed in the guide", () => {
    expect(hours.room_mw).toHaveLength(8784);
    const rows = [...guide.matchAll(/^(\d+) +([\d.]+) +([\d.]+) +([\d.]+) +([\d.]+)$/gm)];
    expect(rows).toHaveLength(8);
    for (const [, size, possible, delivered, lost, curtailed] of rows) {
      const y = yearOf(hours, Number(size), 0);
      expect(Math.abs(y.possibleGWh - Number(possible))).toBeLessThan(0.06);
      expect(Math.abs(y.deliveredGWh - Number(delivered))).toBeLessThan(0.06);
      expect(Math.abs(100 * y.lost - Number(lost))).toBeLessThan(0.06);
      expect(Math.abs(y.hoursCurtailed - Number(curtailed))).toBeLessThanOrEqual(1);
    }
    for (const [, solar, extra] of guide.matchAll(/^30 MW wind \+ (\d+) MW solar: ([\d.]+) GWh more/gm)) {
      const more = yearOf(hours, 30, Number(solar)).deliveredGWh - yearOf(hours, 30, 0).deliveredGWh;
      expect(Math.abs(more - Number(extra))).toBeLessThan(0.06);
    }
  });

  it("finds the week with the most curtailment, and names its days", () => {
    const wind = new Array(400).fill(0);
    wind[200] = 1;
    expect(worstWeek({ start: "2016-01-01", room_mw: new Array(400).fill(1), wind, sun: new Array(400).fill(0) }, 5, 0)).toBe(1);
    expect(dayLabel("2016-01-01", 0)).toBe("1 Jan");
    expect(dayLabel("2016-01-01", 59 * 24)).toBe("29 Feb");
  });
});
