import { PILLARS } from "./site";

const GROUPS: [title: string, pages: string[]][] = [
  ["Load flow", ["newton-raphson", "y-bus", "ptdf-lodf", "pv-curve"]],
  ["Lines and transformers", ["per-unit", "transformer-tests", "transmission-line", "line-parameters", "line-rating", "sag-tension"]],
  ["Cables and loads", ["three-phase-power", "voltage-drop", "power-factor"]],
  ["Machines and stability", ["induction-motor", "synchronous-generator", "transient-stability", "frequency-control"]],
  ["Faults and protection", ["transformer-short-circuit", "symmetrical-components", "short-circuit", "relay-coordination"]],
  ["Dispatch and prices", ["economic-dispatch", "locational-prices"]],
];

/** Every calculator of the site map, by subject. */
export function calculatorGroups() {
  const items = PILLARS.flatMap((p) => p.items).filter((it) => it.within === "/engineer/calculators");
  const groups = GROUPS.map(([title, pages]) => ({ title, items: pages.map((page) => items.find((it) => it.href === `/engineer/${page}`)!) }));
  const lost = items.find((it) => !groups.some((g) => g.items.includes(it)));
  if (lost) throw new Error(`${lost.href} is in no group of calculators`);
  return groups;
}
