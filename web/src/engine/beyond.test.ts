import { expect, it } from "vitest";
import { beyondLimits, movedSlack } from "./beyond";
import type { NetworkDoc, PowerFlowResult } from "./types";

const net = {
  generators: [
    { bus: 1, p_mw: 50, p_min_mw: 0, p_max_mw: 100, q_min_mvar: -10, q_max_mvar: 10 },
    { bus: 2, p_mw: 80, p_max_mw: 60, q_max_mvar: 15 },
    { bus: 3, p_mw: 20, q_min_mvar: 0 },
  ],
} as NetworkDoc;
const result = (p: number[], q: number[], method = "ac-newton-raphson") =>
  ({ method, generators: p.map((p_mw, i) => ({ index: i + 1, bus: i + 1, in_service: true, p_mw, q_mvar: q[i] })) }) as PowerFlowResult;

it("names outputs beyond the limits, the furthest first", () => {
  expect(beyondLimits(net, result([130, 80, 20], [10.00001, 28.8, -40]))).toEqual({
    active: [{ bus: 1, output: 130, limit: 100 }],
    reactive: [
      { bus: 3, output: -40, limit: 0 },
      { bus: 2, output: 28.8, limit: 15 },
    ],
  });
  expect(beyondLimits(net, result([-5, 80, 20], [0, 99, 0], "dc"))).toEqual({ active: [{ bus: 1, output: -5, limit: 0 }], reactive: [] });
});

it("finds the bus that took over as slack bus", () => {
  const buses = [{ id: 1, kind: "slack" }, { id: 2, kind: "pv" }, { id: 3, kind: "pv" }] as NetworkDoc["buses"];
  expect(movedSlack({ ...net, buses }, result([130, 80, 20], [0, 0, 0]))).toBeNull();
  expect(movedSlack({ ...net, buses }, result([130, 80, 17], [0, 0, 0]))).toBe(3);
});
