import type { NetworkDoc } from "./types";

/** Active set points and load in MW, at energized buses. */
export function setPoints(net: NetworkDoc): { generation: number; load: number } {
  const isolated = new Set(net.buses.filter((b) => b.kind === "isolated").map((b) => b.id));
  const sum = (items: { bus: number; p_mw?: number; in_service?: boolean }[]) =>
    items.reduce((total, x) => (x.in_service === false || isolated.has(x.bus) ? total : total + (x.p_mw ?? 0)), 0);
  return { generation: sum(net.generators), load: sum(net.loads) };
}

/** Whether a generator in service is anywhere but at the slack bus, so that the load can be shared. */
export function canShare(net: NetworkDoc): boolean {
  const slack = new Set(net.buses.filter((b) => b.kind === "slack").map((b) => b.id));
  return net.generators.some((g) => g.in_service !== false && !slack.has(g.bus));
}

/** Whether the slack bus has to supply or absorb more than a tenth of the load. The CLI hints at the same point. */
export function isUnbalanced({ generation, load }: { generation: number; load: number }): boolean {
  return Math.abs(generation - load) > 0.1 * Math.abs(load);
}
