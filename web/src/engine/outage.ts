import { MAX_LINK } from "./gridLink";
import type { NetworkDoc, OutageRow, PowerFlowResult } from "./types";

/**
 * The network of one screened outage, as the engine solves it: elements out of
 * service, and what lost generators produced shared over the others in proportion
 * to the room each has up to its limit (screening.rs and batch.rs, "share").
 * `before` is the power flow of `net`.
 */
export function withOutage(net: NetworkDoc, before: PowerFlowResult, row: Pick<OutageRow, "branches" | "generators">): NetworkDoc {
  const out = structuredClone(net);
  for (const k of row.branches) out.branches[k - 1].in_service = false;
  const lost = (row.generators ?? []).filter((k) => out.generators[k - 1].in_service !== false);
  for (const k of lost) out.generators[k - 1].in_service = false;
  const output = new Map((before.generators ?? []).map((g) => [g.index, g.p_mw]));
  const part = parts(out);
  const missing = new Map<number, number>();
  for (const k of lost) {
    const i = part.get(net.generators[k - 1].bus);
    if (i !== undefined) missing.set(i, (missing.get(i) ?? 0) + (output.get(k) ?? 0));
  }
  for (const [i, power] of missing) {
    const others = out.generators.flatMap((g, k) => (g.in_service !== false && part.get(g.bus) === i ? [{ g, now: output.get(k + 1) ?? 0 }] : []));
    const room = others.map(({ g, now }) => Math.max(0, power > 0 ? (g.p_max_mw ?? Infinity) - now : now - (g.p_min_mw ?? -Infinity)));
    const finite = room.filter(Number.isFinite).reduce((a, b) => a + b, 0);
    const unlimited = room.filter((r) => !Number.isFinite(r)).length;
    const size = Math.abs(power);
    others.forEach(({ g }, k) => {
      const share = Number.isFinite(room[k]) ? (finite > 0 ? room[k] * Math.min(1, size / finite) : 0) : Math.max(0, size - finite) / unlimited;
      g.p_mw = (g.p_mw ?? 0) + Math.sign(power) * share;
    });
  }
  return out;
}

/** The connected part of the network of every bus that is not isolated. */
function parts(net: NetworkDoc): Map<number, number> {
  const next = new Map(net.buses.filter((b) => b.kind !== "isolated").map((b) => [b.id, [] as number[]]));
  for (const b of net.branches) {
    if (b.in_service === false || !next.has(b.from) || !next.has(b.to)) continue;
    next.get(b.from)!.push(b.to);
    next.get(b.to)!.push(b.from);
  }
  const part = new Map<number, number>();
  for (const start of next.keys()) {
    if (part.has(start)) continue;
    const queue = [start];
    part.set(start, start);
    for (let bus = queue.pop(); bus !== undefined; bus = queue.pop()) {
      const found = next.get(bus)!.filter((other) => !part.has(other));
      for (const other of found) part.set(other, start);
      queue.push(...found);
    }
  }
  return part;
}

/**
 * The change from `net` to `out` for a link to the workbench (gridLink.ts): the
 * generators out of service, and set points to 0.1 kW. Null if it is too long.
 */
export function generatorChanges(net: NetworkDoc, out: NetworkDoc): string | null {
  const set = out.generators
    .flatMap((g, i) => {
      const was = net.generators[i];
      if (g.in_service === false) return was.in_service === false ? [] : [`g${i + 1}s:0`];
      return g.p_mw === was.p_mw ? [] : [`g${i + 1}p:${Number(g.p_mw!.toFixed(4))}`];
    })
    .join(",");
  return set.length <= MAX_LINK ? set : null;
}
