import { describe, expect, it } from "vitest";
import { parseTimeSeriesXml } from "./entsoe";

// Synthetic documents in the shape of ENTSO-E Publication_MarketDocument responses.
function doc(curveType: string | null, periods: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Publication_MarketDocument>
  <TimeSeries>
    ${curveType ? `<curveType>${curveType}</curveType>` : ""}
    ${periods.join("\n")}
  </TimeSeries>
</Publication_MarketDocument>`;
}

function period(start: string, end: string | null, resolution: string, points: [number, number][]): string {
  return `<Period>
      <timeInterval>
        <start>${start}</start>
        ${end ? `<end>${end}</end>` : ""}
      </timeInterval>
      <resolution>${resolution}</resolution>
      ${points.map(([p, v]) => `<Point><position>${p}</position><price.amount>${v}</price.amount></Point>`).join("\n")}
    </Period>`;
}

const T0 = Date.parse("2026-01-01T23:00Z");
const H = 3_600_000;

describe("parseTimeSeriesXml", () => {
  it("forward-fills positions omitted from an A03 curve within a period", () => {
    const xml = doc("A03", [
      period("2026-01-01T23:00Z", "2026-01-02T05:00Z", "PT60M", [
        [1, 10],
        [2, 12.5],
        [5, -3],
      ]),
    ]);
    const r = parseTimeSeriesXml(xml, "price.amount");
    expect(r.resolution).toBe(60);
    expect(r.points).toEqual([
      { t: T0, v: 10 },
      { t: T0 + H, v: 12.5 },
      { t: T0 + 2 * H, v: 12.5 },
      { t: T0 + 3 * H, v: 12.5 },
      { t: T0 + 4 * H, v: -3 },
      { t: T0 + 5 * H, v: -3 },
    ]);
  });

  it("does not invent a value before the first position of an A03 period", () => {
    const xml = doc("A03", [period("2026-01-01T23:00Z", "2026-01-02T02:00Z", "PT60M", [[2, 5]])]);
    expect(parseTimeSeriesXml(xml, "price.amount").points).toEqual([
      { t: T0 + H, v: 5 },
      { t: T0 + 2 * H, v: 5 },
    ]);
  });

  it("does not carry an A03 value across periods", () => {
    const xml = doc("A03", [
      period("2026-01-01T23:00Z", "2026-01-02T01:00Z", "PT60M", [[1, 1]]),
      period("2026-01-02T01:00Z", "2026-01-02T03:00Z", "PT60M", [[2, 2]]),
    ]);
    expect(parseTimeSeriesXml(xml, "price.amount").points).toEqual([
      { t: T0, v: 1 },
      { t: T0 + H, v: 1 },
      { t: T0 + 3 * H, v: 2 },
    ]);
  });

  it("leaves omitted positions missing for A01 (fixed blocks)", () => {
    const xml = doc("A01", [
      period("2026-01-01T23:00Z", "2026-01-02T03:00Z", "PT60M", [
        [1, 1],
        [4, 4],
      ]),
    ]);
    expect(parseTimeSeriesXml(xml, "price.amount").points).toEqual([
      { t: T0, v: 1 },
      { t: T0 + 3 * H, v: 4 },
    ]);
  });

  it("reads the resolution and spaces points accordingly", () => {
    const xml = doc("A01", [
      period("2026-01-01T23:00Z", "2026-01-01T23:45Z", "PT15M", [
        [1, 1],
        [2, 2],
        [3, 3],
      ]),
    ]);
    const r = parseTimeSeriesXml(xml, "price.amount");
    expect(r.resolution).toBe(15);
    expect(r.points.map((p) => p.t)).toEqual([T0, T0 + H / 4, T0 + H / 2]);
  });

  it("uses the highest position when a period has no end", () => {
    const xml = doc(null, [
      period("2026-01-01T23:00Z", null, "PT60M", [
        [1, 1],
        [3, 3],
      ]),
    ]);
    expect(parseTimeSeriesXml(xml, "price.amount").points).toEqual([
      { t: T0, v: 1 },
      { t: T0 + 2 * H, v: 3 },
    ]);
  });

  it("skips periods with an unsupported resolution or an invalid start", () => {
    const xml = doc("A01", [
      period("2026-01-01T23:00Z", "2026-01-02T23:00Z", "P1D", [[1, 1]]),
      period("not a date", "2026-01-02T23:00Z", "PT60M", [[1, 1]]),
    ]);
    expect(parseTimeSeriesXml(xml, "price.amount")).toEqual({ points: [], resolution: 60 });
  });

  it("only reads the requested value tag", () => {
    const xml = doc("A01", [period("2026-01-01T23:00Z", "2026-01-02T00:00Z", "PT60M", [[1, 42]])]);
    expect(parseTimeSeriesXml(xml, "quantity").points).toEqual([]);
  });
});
