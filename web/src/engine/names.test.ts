import { expect, it } from "vitest";
import { branchNames, busNames, endNames, withVoltages } from "./names";

it("names the ends of a branch if at least one has a name", () => {
  const names = busNames({ buses: [{ id: 1, name: "WEST 400", kind: "pq", base_kv: 400 }, { id: 2, name: "", kind: "pq", base_kv: 400 }, { id: 3, name: "3", kind: "pq", base_kv: 400 }] });
  expect(names.size).toBe(1);
  expect(endNames(names, 1, 2)).toBe("WEST 400 – 2");
  expect(endNames(names, 2, 3)).toBeNull();
});

it("counts parallel circuits, in either direction", () => {
  const line = (from: number, to: number) => ({ from, to, r_pu: 0, x_pu: 0.1 });
  expect(branchNames({ branches: [line(1, 2), line(15, 21), line(21, 15), line(15, 21)] })).toEqual(["1–2", "15–21 #1", "21–15 #2", "15–21 #3"]);
  expect(branchNames({ branches: [{ ...line(1, 2), id: "2" }, { ...line(2, 1), id: "N" }] })).toEqual(["1–2 #2", "2–1 #N"]);
  expect(branchNames({ branches: [{ ...line(1, 2), id: "2" }, line(1, 2)] })).toEqual(["1–2 #1", "1–2 #2"]);
});

it("puts solved voltages in a network, but not those of isolated buses", () => {
  const net = { format: "openflux.network/v0", base_mva: 100, buses: [{ id: 1, kind: "slack", base_kv: 1, vm_pu: 1 }, { id: 2, kind: "isolated", base_kv: 1, vm_pu: 0.99 }] } as unknown as Parameters<typeof withVoltages>[0];
  const buses = [{ id: 1, kind: "slack", vm_pu: 1.02, va_deg: 3 }, { id: 2, kind: "isolated", vm_pu: 0, va_deg: 0 }];
  const solved = withVoltages(net, buses);
  expect(solved.buses.map((b) => [b.vm_pu, b.va_deg])).toEqual([[1.02, 3], [0.99, undefined]]);
  expect(net.buses[0].vm_pu).toBe(1);
});
