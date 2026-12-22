import type { NetworkDoc } from "./types";

/** Names of the buses that have one, by bus number. Many files just repeat the number; that is no name. */
export function busNames(net: Pick<NetworkDoc, "buses"> | null): Map<number, string> {
  return new Map((net?.buses ?? []).filter((b) => b.name && b.name !== String(b.id)).map((b) => [b.id, b.name!]));
}

/** "WEST 400 – EAST 400", with the number for a bus without a name; null if neither end has one. */
export function endNames(names: Map<number, string>, from: number, to: number): string | null {
  if (!names.has(from) && !names.has(to)) return null;
  return `${names.get(from) ?? from} – ${names.get(to) ?? to}`;
}
