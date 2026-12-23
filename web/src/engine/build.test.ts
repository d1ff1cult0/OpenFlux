import { describe, expect, it } from "vitest";
import { addBranch, addBus, addShunt, comparable, fits, makeSlack, newNetwork, placeNew, removeBus, removeGenerator } from "./build";
import { addGenerator } from "./gridLink";
import { computeLayout } from "./forceLayout";
import { packNetwork, packPlaces, placesIn, unpackNetwork, unpackPlaces } from "./sharedNetwork";
import type { PowerFlowResult } from "./types";

const kinds = (n: ReturnType<typeof newNetwork>) => n.buses.map((b) => b.kind);

describe("building a network", () => {
  it("starts with a source, a line and a load", () => {
    const n = newNetwork();
    expect(kinds(n)).toEqual(["slack", "pq"]);
    expect([n.branches[0].from, n.branches[0].to]).toEqual([1, 2]);
    expect(n.loads).toEqual([{ bus: 2, p_mw: 50, q_mvar: 20, in_service: true }]);
  });

  it("adds buses, and a transformer between voltage levels", () => {
    const n = newNetwork();
    expect(addBus(n, 2)).toBe(3);
    n.buses[2].base_kv = 20;
    addBranch(n, 1, 3);
    expect(n.branches.map((b) => b.kind)).toEqual(["line", "line", "transformer"]);
    addShunt(n, 3);
    expect(n.shunts[0].bus).toBe(3);
  });

  it("removes a bus with everything at it", () => {
    const n = newNetwork();
    addBus(n, 2);
    addShunt(n, 2);
    addGenerator(n, 2);
    removeBus(n, 2);
    expect(n.buses.map((b) => b.id)).toEqual([1, 3]);
    expect([n.branches, n.loads, n.shunts]).toEqual([[], [], []]);
    expect(n.generators.map((g) => g.bus)).toEqual([1]);
    expect(addBus(n, 1)).toBe(4);
  });

  it("keeps the kind of a bus in line with its generators", () => {
    const n = newNetwork();
    addGenerator(n, 2);
    makeSlack(n, 2);
    expect(kinds(n)).toEqual(["pv", "slack"]);
    removeGenerator(n, 0);
    expect(kinds(n)).toEqual(["pq", "slack"]);
  });

  it("knows whether a result belongs to the network", () => {
    const n = newNetwork();
    const result = { buses: [{ id: 1 }, { id: 2 }], branches: [{ from: 1, to: 2 }], generators: [{ bus: 1 }] } as PowerFlowResult;
    expect(fits(result, n)).toBe(true);
    addGenerator(n, 2);
    expect(fits(result, n)).toBe(false);
    expect(comparable(result, n)).toBe(true);
    addBranch(n, 1, 2);
    expect(fits(result, n)).toBe(false);
    expect(comparable(result, n)).toBe(false);
  });

  it("gives new buses a place of their own and leaves the others", () => {
    const n = newNetwork();
    const start = computeLayout(n);
    for (let k = 0; k < 6; k++) addBus(n, k < 3 ? 2 : n.buses.length);
    n.buses.push({ id: 50, kind: "pq", base_kv: 110 });
    const layout = placeNew(start, n);
    expect(layout.get(1)).toEqual(start.get(1));
    const points = n.buses.map((b) => layout.get(b.id)!);
    for (const [i, p] of points.entries()) for (const q of points.slice(i + 1)) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(5);
  });
});

describe("a network in a link", () => {
  it("comes back as it was", async () => {
    const n = newNetwork();
    n.name = "Übung 3";
    for (let k = 0; k < 12; k++) addBus(n, 1 + k);
    const fragment = (await packNetwork(n))!;
    expect(fragment).toMatch(/^network=[\w-]+$/);
    expect(fragment.length).toBeLessThan(1000);
    expect(JSON.parse((await unpackNetwork(`#${fragment}`))!)).toEqual(n);
  });

  it("keeps the places of the buses", async () => {
    const n = newNetwork();
    addBus(n, 1);
    const layout = new Map([[1, { x: 0, y: -12.34 }], [2, { x: 100.06, y: 7 }], [3, { x: -5, y: 0 }], [9, { x: 1, y: 1 }]]);
    const text = packPlaces(layout, n)!;
    expect(text).toBe("0_-123_1001_70_-50_0");
    const fragment = `#${await packNetwork(n, text)}`;
    expect(JSON.parse((await unpackNetwork(fragment))!)).toEqual(n);
    expect(unpackPlaces(placesIn(fragment), n)).toEqual(new Map([[1, { x: 0, y: -12.3 }], [2, { x: 100.1, y: 7 }], [3, { x: -5, y: 0 }]]));
    expect(placesIn("#at=1_2")).toBe("1_2");
    expect(placesIn("#inspector-panel")).toBeUndefined();
    // Of another network, or damaged.
    for (const bad of ["1_2", "1_2_3_4_5_", "1_2_3_4_5_x", "", undefined]) expect(unpackPlaces(bad, n)).toBeNull();
    expect(packPlaces(new Map([[1, { x: 0, y: 0 }]]), n)).toBeUndefined();
  });

  it("is refused when it is too long, damaged or a bomb", async () => {
    const n = newNetwork();
    let x = 1;
    for (let k = 0; k < 400; k++) {
      addBus(n, 1);
      x = (x * 48271) % 2147483647;
      n.branches[k].x_pu = x / 2147483647;
    }
    expect(await packNetwork(n)).toBeNull();
    expect(await unpackNetwork("#inspector-panel")).toBeNull();
    await expect(unpackNetwork("#network=AAAA")).rejects.toThrow();
    const bomb = (await packNetwork({ ...newNetwork(), name: "0".repeat(1_100_000) }))!;
    await expect(unpackNetwork(bomb)).rejects.toThrow("too large");
  });
});
