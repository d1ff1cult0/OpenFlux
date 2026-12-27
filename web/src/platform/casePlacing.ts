import { placeNetwork, type Placing } from "@/engine/placing";
import type { NetworkDoc } from "@/engine/types";
import { caseIndex, caseNetwork } from "./caseLibrary";

/**
 * The layouts of the test networks: always the same, and a second of work for thousands of buses.
 * Global, because the start of the server and the pages each have their own copy of this module.
 */
const shared = globalThis as { openfluxPlacings?: Map<string, Placing> };
const placings = (shared.openfluxPlacings ??= new Map());

export function casePlacing(id: string, net: NetworkDoc): Placing {
  let placing = placings.get(id);
  if (!placing) placings.set(id, (placing = placeNetwork(net)));
  return placing;
}

/** Makes them all after the start of the server, so that no visitor waits for one. In between it answers requests. */
export async function placeAll(): Promise<void> {
  for (const { id } of await caseIndex()) {
    const net = await caseNetwork(id);
    if (net) casePlacing(id, net);
    await new Promise((next) => setTimeout(next, 100));
  }
}
