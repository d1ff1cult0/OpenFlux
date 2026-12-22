import type { NetworkDoc } from "./types";

/** sessionStorage key of a network handed to the Grid workbench, for this tab only. */
const KEY = "openflux.handoff.network";

export interface Handoff {
  network: NetworkDoc;
  /** What an import left out or approximated. */
  notes: string[];
}

/** Leaves a network for the Grid workbench; `/engineer/grid?from=handoff` opens it. Throws if it is too large for the browser's storage. */
export function handOver(network: NetworkDoc, notes: string[] = []): void {
  sessionStorage.setItem(KEY, JSON.stringify({ network, notes } satisfies Handoff));
}

export function readHandoff(): Handoff | null {
  const h = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Handoff | null;
  return h?.network?.format === "openflux.network" ? h : null;
}
