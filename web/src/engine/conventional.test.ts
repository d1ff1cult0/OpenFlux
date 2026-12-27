import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { conventionalLayout, IEEE_14 } from "./conventional";
import { computeLayout } from "./forceLayout";
import solution from "./ieee14Solution.json";
import { besidesOriginal, ORIGINAL_CASES } from "./originalCases";
import type { NetworkDoc } from "./types";

const read = (id: string) => JSON.parse(readFileSync(path.resolve(__dirname, `../../public/cases/${id}.json`), "utf8")) as NetworkDoc;

it("draws the IEEE 14-bus system in the usual way", () => {
  const net = read("pglib_case14_ieee");
  const at = computeLayout(net);
  expect([...at.keys()]).toEqual(net.buses.map((b) => b.id));
  // Bus 12 is at the top left, bus 3 at the bottom and bus 8 on the right.
  expect(at.get(12)!.x).toBeLessThan(at.get(8)!.x);
  expect(at.get(12)!.y).toBeLessThan(at.get(3)!.y);
  expect(Object.keys(IEEE_14)).toHaveLength(14);
});

it("does not take another network for it", () => {
  const net = read("pglib_case14_ieee");
  // In reverse order a line is still the same line.
  expect(conventionalLayout({ ...net, branches: net.branches.map((b) => ({ ...b, from: b.to, to: b.from })) })).not.toBeNull();
  expect(conventionalLayout({ ...net, branches: net.branches.slice(1) })).toBeNull();
  expect(conventionalLayout({ ...net, buses: net.buses.map((b) => ({ ...b, id: b.id + 100 })) })).toBeNull();
  expect(conventionalLayout(read("pglib_case30_ieee"))).toBeNull();
});

it("has the published solution for the diagram of the home page", () => {
  const voltages = [1.06, 1.045, 1.01, 1.018, 1.02, 1.07, 1.062, 1.09, 1.056, 1.051, 1.057, 1.055, 1.05, 1.036];
  expect(solution.status).toBe("converged");
  for (const [i, v] of voltages.entries()) expect(Math.abs(solution.buses[i].vm_pu - v)).toBeLessThan(6e-4);
  expect(solution.summary.branch_losses_mw).toBeCloseTo(ORIGINAL_CASES.pglib_case14_ieee.losses, 3);
  const net = read("pglib_case14_ieee");
  expect(solution.branches.map((b) => [b.from, b.to])).toEqual(net.branches.map((b) => [b.from, b.to]));
});

it("knows the original set points in a link, in any order", () => {
  const { set } = ORIGINAL_CASES.pglib_case14_ieee;
  expect(besidesOriginal("pglib_case14_ieee", set)).toBe("");
  expect(besidesOriginal("pglib_case14_ieee", `b3s:0,${set.split(",").reverse().join(",")}`)).toBe("b3s:0");
  expect(besidesOriginal("pglib_case14_ieee", set.replace("1.06", "1.08"))).toBeNull();
  expect(besidesOriginal("pglib_case14_ieee", undefined)).toBeNull();
  expect(besidesOriginal("pglib_case5_pjm", set)).toBeNull();
});
