import type { BusResult, NetworkDoc } from "./types";

/** Names of the buses that have one, by bus number. Many files just repeat the number; that is no name. */
export function busNames(net: Pick<NetworkDoc, "buses"> | null): Map<number, string> {
  return new Map((net?.buses ?? []).filter((b) => b.name && b.name !== String(b.id)).map((b) => [b.id, b.name!]));
}

/** "49–54" for a branch; where several connect the same buses, "49–54 #2" with the identifier from the file, or its number among them. */
export function branchNames(net: Pick<NetworkDoc, "branches"> | null): string[] {
  const ends = (net?.branches ?? []).map((b) => [Math.min(b.from, b.to), Math.max(b.from, b.to)].join());
  const count = new Map<string, number>();
  for (const e of ends) count.set(e, (count.get(e) ?? 0) + 1);
  const seen = new Map<string, number>();
  // Only if they tell all branches between two buses apart.
  const known = new Map<string, Set<string>>();
  (net?.branches ?? []).forEach((b, i) => known.set(ends[i], (known.get(ends[i]) ?? new Set()).add(b.id ?? "")));
  const identified = (e: string) => known.get(e)!.size === count.get(e) && !known.get(e)!.has("");
  return (net?.branches ?? []).map((b, i) => {
    const circuit = (seen.get(ends[i]) ?? 0) + 1;
    seen.set(ends[i], circuit);
    return `${b.from}–${b.to}${count.get(ends[i])! > 1 ? ` #${identified(ends[i]) ? b.id : circuit}` : ""}`;
  });
}

/** The network with the voltages of a solution as its starting point, so that an exported file holds a solved case. */
export function withVoltages(net: NetworkDoc, buses: Pick<BusResult, "id" | "kind" | "vm_pu" | "va_deg">[]): NetworkDoc {
  const solved = new Map(buses.filter((b) => b.kind !== "isolated" && b.vm_pu > 0).map((b) => [b.id, b]));
  return { ...net, buses: net.buses.map((b) => ({ ...b, vm_pu: solved.get(b.id)?.vm_pu ?? b.vm_pu, va_deg: solved.get(b.id)?.va_deg ?? b.va_deg })) };
}

/** "Generator at 12"; where a bus has several, "Generator 3 at 12" with its number in the network. */
export function generatorNames(net: Pick<NetworkDoc, "generators"> | null): string[] {
  const count = new Map<number, number>();
  for (const g of net?.generators ?? []) count.set(g.bus, (count.get(g.bus) ?? 0) + 1);
  return (net?.generators ?? []).map((g, i) => `Generator ${count.get(g.bus)! > 1 ? `${i + 1} ` : ""}at ${g.bus}`);
}

/** "WEST 400 – EAST 400", with the number for a bus without a name; null if neither end has one. */
export function endNames(names: Map<number, string>, from: number, to: number): string | null {
  if (!names.has(from) && !names.has(to)) return null;
  return `${names.get(from) ?? from} – ${names.get(to) ?? to}`;
}
