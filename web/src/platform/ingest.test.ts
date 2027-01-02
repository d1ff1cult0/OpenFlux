import { describe, expect, it, vi } from "vitest";

const outages = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("./cache", async (original) => ({ ...(await original<typeof import("./cache")>()), hostOutages: () => outages.list }));

import { archiveWaits, refreshJobs } from "./ingest";

describe("scheduled ingestion", () => {
  it("starts with what was asked longest ago, so that a source that stops answering gets round to everything", () => {
    const names = refreshJobs(() => 0).map(([name]) => name);
    expect(names.slice(0, 3)).toEqual(["price BE", "price NL", "price FR"]);
    expect(names).toContain("flows be");
    // A round in which only three datasets got their turn.
    const asked: Record<string, number> = { "energy-charts:price:bzn=BE": 1_000, "energy-charts:price:bzn=NL": 2_000, "energy-charts:cbpf:country=be": 3_000 };
    const next = refreshJobs((dataset) => asked[dataset] ?? 0).map(([name]) => name);
    expect(next[0]).toBe("price FR");
    expect(next.slice(-3)).toEqual(["price BE", "price NL", "flows be"]);
    expect(next).toHaveLength(names.length);
  });

  it("leaves the few answers of a source in trouble to the prices of today, for a day at most", () => {
    const hour = 3_600_000;
    expect(archiveWaits(0, hour)).toBe(false);
    outages.list = [{ host: "example.invalid" }];
    expect(archiveWaits(0, hour)).toBe(true);
    expect(archiveWaits(0, 25 * hour)).toBe(false);
    outages.list = [];
  });
});
