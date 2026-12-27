import { applyChanges } from "./gridLink";
import type { NetworkDoc } from "./types";

/**
 * Set points of the IEEE cases as published: the Power Grid Library replaces the
 * generator voltages and outputs, but keeps buses, branches and loads. With these the
 * AC power flow is the one in textbooks. Voltages and outputs are from the cases of
 * MATPOWER as PYPOWER 5 and pandapower 3.5.6 ship them; on 14, 57 and 118 buses the
 * voltages agree with PYPOWER within 3e-12 pu, on 30 buses with pandapower's case.
 */
export interface OriginalCase {
  /** As in a link to the Grid workbench (gridLink.ts). */
  set: string;
  /** Branch losses in MW, to recognise the solution by. */
  losses: number;
}

export const ORIGINAL_CASES: Record<string, OriginalCase> = {
  pglib_case14_ieee: {
    set: "g1v:1.06,g1p:232.4,g2v:1.045,g2p:40,g3v:1.01,g4v:1.07,g5v:1.09",
    losses: 13.393,
  },
  pglib_case30_ieee: {
    set: "g1v:1.06,g2v:1.045,g2p:40,g3v:1.01,g4v:1.01,g5v:1.082,g6v:1.071",
    losses: 17.557,
  },
  pglib_case57_ieee: {
    set: "g1v:1.04,g2v:1.01,g3v:0.985,g3p:40,g4v:0.98,g5v:1.005,g5p:450,g6v:0.98,g7v:1.015,g7p:310",
    losses: 27.864,
  },
  pglib_case118_ieee: {
    set: [
      "g1v:0.955,g2v:0.998,g3v:0.99,g4v:1.015,g5v:1.05,g5p:450,g6v:0.99,g6p:85,g7v:0.97,g8v:0.973,g9v:0.962,g10v:0.992,g11v:1.05,g11p:220",
      "g12v:1.015,g12p:314,g13v:0.968,g14v:0.967,g14p:7,g15v:0.963,g16v:0.984,g17v:0.98,g18v:0.97,g19v:0.985,g20v:1.005,g20p:19,g21v:1.025,g21p:204",
      "g22v:0.955,g22p:48,g23v:0.952,g24v:0.954,g25v:0.985,g25p:155,g26v:0.995,g26p:160,g27v:0.998,g28v:1.005,g28p:391,g29v:1.05,g30v:1.035",
      "g31v:0.984,g32v:0.98,g33v:0.991,g34v:0.958,g35v:0.943,g36v:1.006,g37v:1.04,g37p:477,g38v:0.985,g39v:1.015,g39p:4,g40v:1.005,g40p:607",
      "g41v:0.985,g42v:0.98,g43v:0.99,g44v:1.01,g45v:1.017,g45p:252,g46v:1.01,g46p:40,g47v:0.971,g48v:0.965,g49v:0.952,g50v:0.973,g51v:0.98,g51p:36",
      "g52v:0.975,g53v:0.993,g54v:1.005",
    ].join(","),
    losses: 132.863,
  },
};

/** Address of the original case in the workbench. */
export const originalPath = (caseId: string) => `/engineer/grid?case=${caseId}&set=${ORIGINAL_CASES[caseId].set}`;

export function applyOriginal(net: NetworkDoc, caseId: string): void {
  applyChanges(net, { set: ORIGINAL_CASES[caseId].set });
}

/** The changes in `set` besides the original set points, in any order; null if those are not all in it. */
export function besidesOriginal(caseId: string | undefined, set: string | undefined): string | null {
  const wanted = (caseId && ORIGINAL_CASES[caseId]?.set.split(",")) || null;
  const asked = set?.split(",") ?? [];
  if (!wanted?.every((token) => asked.includes(token))) return null;
  return asked.filter((token) => !wanted.includes(token)).join(",");
}
