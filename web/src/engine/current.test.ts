import { beforeEach, describe, expect, it, vi } from "vitest";
import { current, keep, kept, parseRef, refQuery, remember } from "./current";
import type { NetworkDoc } from "./types";

const net = (name: string) => ({ format: "openflux.network", name }) as NetworkDoc;

/** A storage with room for `size` characters. */
function storage(size: number) {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    removeItem: (k: string) => void items.delete(k),
    setItem: (k: string, v: string) => {
      const others = [...items].filter(([other]) => other !== k).reduce((n, [, text]) => n + text.length, 0);
      if (others + v.length > size) throw new Error("quota");
      items.set(k, v);
    },
  };
}

beforeEach(() => vi.stubGlobal("sessionStorage", storage(100_000)));

describe("networks kept in the tab", () => {
  it("come back by their id, the last five of them", () => {
    const ids = ["a", "b", "c", "d", "e", "f"].map((name) => keep({ network: net(name), notes: [name] }));
    expect(kept(ids[0])).toBeNull();
    expect(ids.slice(1).map((id) => kept(id)?.network.name)).toEqual(["b", "c", "d", "e", "f"]);
    expect(kept("other")).toBeNull();
  });
  it("can be replaced", () => {
    const id = keep({ network: net("a"), notes: [] });
    expect(keep({ network: net("b"), notes: [] }, id)).toBe(id);
    expect(kept(id)?.network.name).toBe("b");
  });
  it("make room for a large one, and say when there is none", () => {
    vi.stubGlobal("sessionStorage", storage(3000));
    const small = keep({ network: net("small"), notes: ["x".repeat(1000)] });
    const large = keep({ network: net("large"), notes: ["x".repeat(2500)] });
    expect(kept(small)).toBeNull();
    expect(kept(large)?.network.name).toBe("large");
    expect(() => keep({ network: net("huge"), notes: ["x".repeat(4000)] })).toThrow("quota");
  });
});

describe("the network that is open", () => {
  it("is remembered unless it is the usual one or no longer there", () => {
    expect(current("pglib_case118_ieee")).toBeNull();
    remember({ caseId: "pglib_case118_ieee" });
    expect(current("pglib_case118_ieee")).toBeNull();
    remember({ caseId: "pglib_case118_ieee", loadScale: 1.1 });
    expect(current("pglib_case118_ieee")).toEqual({ caseId: "pglib_case118_ieee", loadScale: 1.1 });
    remember({ from: "gone" });
    expect(current("pglib_case118_ieee")).toBeNull();
    const from = keep({ network: net("a"), notes: [] });
    remember({ from });
    expect(current("pglib_case118_ieee")).toEqual({ from });
  });
  it("survives the round trip through an address", () => {
    const ref = { caseId: "x", add: "l5", set: "b3s:0,l1p:-5.5", loadScale: 1.25 };
    for (const factor of ["load", "scale"] as const) {
      const query = new URLSearchParams(refQuery(ref, factor));
      expect(parseRef((name) => query.get(name) ?? undefined, factor)).toEqual(ref);
    }
    expect(refQuery({ from: "abc", loadScale: 1 }, "load")).toBe("from=abc");
  });
});
