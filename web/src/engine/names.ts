import type { NetworkDoc } from "./types";

/** Names of the buses that have one, by bus number. Many files just repeat the number; that is no name. */
export function busNames(net: Pick<NetworkDoc, "buses"> | null): Map<number, string> {
  return new Map((net?.buses ?? []).filter((b) => b.name && b.name !== String(b.id)).map((b) => [b.id, b.name!]));
}

/** "49–54" for a branch; where several connect the same buses, "49–54 #66" with its number in the network. */
export function branchNames(net: Pick<NetworkDoc, "branches"> | null): string[] {
  const ends = (net?.branches ?? []).map((b) => [Math.min(b.from, b.to), Math.max(b.from, b.to)].join());
  const count = new Map<string, number>();
  for (const e of ends) count.set(e, (count.get(e) ?? 0) + 1);
  return (net?.branches ?? []).map((b, i) => `${b.from}–${b.to}${count.get(ends[i])! > 1 ? ` #${i + 1}` : ""}`);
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
