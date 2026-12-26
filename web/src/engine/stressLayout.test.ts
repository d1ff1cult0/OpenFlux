import { describe, expect, it } from "vitest";
import { stressLayout } from "./stressLayout";

const line = (n: number, from = 0) => Array.from({ length: n - 1 }, (_, i) => ({ a: from + i, b: from + i + 1 }));

describe("stressLayout", () => {
  it("draws a short chain straight, from the left", () => {
    stressLayout(9, line(9)).forEach((p, i) => {
      expect(p.x).toBeCloseTo(i, 0);
      expect(Math.abs(p.y)).toBeLessThan(0.2);
    });
  });

  it("folds a long chain into rows, with neighbours next to each other", () => {
    const at = stressLayout(60, line(60));
    for (const { a, b } of line(60)) expect(Math.hypot(at[a].x - at[b].x, at[a].y - at[b].y)).toBe(1);
    expect(new Set(at.map((p) => `${p.x} ${p.y}`)).size).toBe(60);
    expect(Math.max(...at.map((p) => p.x))).toBeLessThan(12);
  });

  it("puts the neighbours of a ring and a star at about the same distance", () => {
    const ring = [...line(12), { a: 11, b: 0 }];
    const star = Array.from({ length: 7 }, (_, i) => ({ a: 0, b: i + 1 }));
    for (const [n, links] of [[12, ring], [8, star]] as const) {
      const at = stressLayout(n, links);
      const lengths = links.map(({ a, b }) => Math.hypot(at[a].x - at[b].x, at[a].y - at[b].y));
      expect(Math.max(...lengths) / Math.min(...lengths)).toBeLessThan(1.15);
    }
  });

  it("keeps islands apart", () => {
    const at = stressLayout(10, [...line(4), ...line(4, 4)]);
    for (let i = 0; i < 10; i++) for (let j = 0; j < i; j++) expect(Math.hypot(at[i].x - at[j].x, at[i].y - at[j].y)).toBeGreaterThan(0.7);
    expect(stressLayout(0, [])).toEqual([]);
  });
});
