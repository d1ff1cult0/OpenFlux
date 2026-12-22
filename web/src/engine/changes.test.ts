import { describe, expect, it } from "vitest";
import { biggestChanges } from "./changes";
import type { BranchResult, PowerFlowResult } from "./types";

const branch = (index: number, loading_percent: number | null, in_service = true) => ({ index, from: index, to: index + 1, in_service, loading_percent }) as BranchResult;
const result = (branches: BranchResult[], vm: number[], loss: number) =>
  ({ status: "converged", branches, buses: vm.map((vm_pu, i) => ({ id: i + 1, vm_pu })), summary: { branch_losses_mw: loss } }) as unknown as PowerFlowResult;

describe("biggestChanges", () => {
  it("lists the largest changes first and leaves out what did not change", () => {
    const c = biggestChanges(
      result([branch(1, 50), branch(2, 80), branch(3, 20), branch(4, null)], [1, 1.02, 0.98], 5),
      result([branch(1, 0, false), branch(2, 112), branch(3, 20.1), branch(4, null)], [1, 1.0, 0.975], 7),
    );
    expect(c.branches).toEqual([
      { index: 1, from: 1, to: 2, before: 50, now: null },
      { index: 2, from: 2, to: 3, before: 80, now: 112 },
    ]);
    expect(c.buses.map((b) => b.id)).toEqual([2, 3]);
    expect(c.overloads).toEqual([0, 1]);
    expect(c.losses).toEqual([5, 7]);
  });
});
