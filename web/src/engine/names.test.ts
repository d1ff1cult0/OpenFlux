import { expect, it } from "vitest";
import { busNames, endNames } from "./names";

it("names the ends of a branch if at least one has a name", () => {
  const names = busNames({ buses: [{ id: 1, name: "WEST 400", kind: "pq", base_kv: 400 }, { id: 2, name: "", kind: "pq", base_kv: 400 }, { id: 3, name: "3", kind: "pq", base_kv: 400 }] });
  expect(names.size).toBe(1);
  expect(endNames(names, 1, 2)).toBe("WEST 400 – 2");
  expect(endNames(names, 2, 3)).toBeNull();
});
