import { describe, expect, it } from "vitest";
import { canShare, isUnbalanced, setPoints } from "./dispatch";
import type { NetworkDoc } from "./types";

describe("set points", () => {
  it("count what is in service at energized buses", () => {
    const net = {
      buses: [{ id: 1, kind: "slack" }, { id: 2, kind: "pq" }, { id: 3, kind: "isolated" }],
      generators: [{ bus: 1, p_mw: 60 }, { bus: 1, p_mw: 500, in_service: false }, { bus: 3, p_mw: 70 }, { bus: 1 }],
      loads: [{ bus: 2, p_mw: 100 }, { bus: 3, p_mw: 9 }],
    } as unknown as NetworkDoc;
    expect(setPoints(net)).toEqual({ generation: 60, load: 100 });
  });
  it("cannot share the load when only the slack bus generates", () => {
    const net = { buses: [{ id: 1, kind: "slack" }, { id: 2, kind: "pv" }], generators: [{ bus: 1 }, { bus: 2, in_service: false }] } as unknown as NetworkDoc;
    expect(canShare(net)).toBe(false);
    net.generators[1].in_service = true;
    expect(canShare(net)).toBe(true);
  });
  it("may differ by the losses", () => {
    expect(isUnbalanced({ generation: 104, load: 100 })).toBe(false);
    expect(isUnbalanced({ generation: 60, load: 100 })).toBe(true);
    expect(isUnbalanced({ generation: 120, load: 100 })).toBe(true);
    expect(isUnbalanced({ generation: 0, load: 0 })).toBe(false);
  });
});
