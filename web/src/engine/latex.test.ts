import { describe, expect, it } from "vitest";
import { escapeLatex, latexTables } from "./latex";
import type { NetworkDoc, PowerFlowResult } from "./types";

const net = { name: "A_b 100%", buses: [{ id: 1, name: "Harbour & \\ Sea" }, { id: 2 }], branches: [], generators: [], loads: [] } as unknown as NetworkDoc;
const branch = { index: 1, from: 1, to: 2, in_service: true, p_from_mw: -50.004, q_from_mvar: -0.0001, p_to_mw: 50.3, q_to_mvar: 0, p_loss_mw: 0.2959, q_loss_mvar: 1, loading_percent: null };
const result = {
  status: "converged",
  buses: [
    { id: 1, kind: "slack", vm_pu: 1, va_deg: 0, p_injection_mw: 50.3, q_injection_mvar: 22 },
    { id: 2, kind: "pq", vm_pu: 0.97309, va_deg: -2.827, p_injection_mw: -50, q_injection_mvar: -20 },
  ],
  branches: [branch, { ...branch, index: 2, in_service: false }],
} as unknown as PowerFlowResult;

describe("tables for LaTeX", () => {
  it("escape what LaTeX would read as a command", () => {
    expect(escapeLatex("50% & #1_{a} $x$ ^~\\")).toBe("50\\% \\& \\#1\\_\\{a\\} \\$x\\$ \\textasciicircum{}\\textasciitilde{}\\textbackslash{}");
    expect(escapeLatex("a\n\\input{b}")).toBe("a \\textbackslash{}input\\{b\\}");
  });

  it("have the voltages, flows and names", () => {
    const text = latexTables(net, result, "ac");
    expect(text).toContain("1 & Harbour \\& \\textbackslash{} Sea & 1.0000 & 0.00 & 50.30 & 22.00 \\\\");
    expect(text).toContain("2 &  & 0.9731 & $-$2.83 & $-$50.00 & $-$20.00 \\\\");
    expect(text).toContain("1 & 2 & $-$50.00 & 0.00 & 0.296 \\\\");
    expect(text).toContain("1 & 2 & out & -- & -- \\\\");
    expect(text).not.toContain("Loading");
    expect(text).not.toContain("longtable");
  });

  it("leave out what a DC power flow does not have", () => {
    const text = latexTables(net, result, "dc");
    expect(text).toContain("DC power flow");
    expect(text).not.toMatch(/\|V\||Mvar|Losses/);
    expect(text).toContain("2 &  & $-$2.83 & $-$50.00 \\\\");
  });

  it("break over pages when they are long", () => {
    const buses = Array.from({ length: 60 }, (_, i) => ({ ...result.buses![1], id: i + 1 }));
    const text = latexTables(net, { ...result, buses }, "ac");
    expect(text).toContain("\\usepackage{longtable}");
    expect(text).toContain("\\begin{longtable}{rlrrrr}");
    expect(text).toContain("\\begin{tabular}{rrrrr}");
  });
});
