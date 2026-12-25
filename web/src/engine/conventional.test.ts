import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { conventionalLayout, IEEE_14 } from "./conventional";
import { computeLayout } from "./forceLayout";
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
