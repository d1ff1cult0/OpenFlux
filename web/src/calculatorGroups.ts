import { PILLARS } from "./site";

const GROUPS: [title: string, pages: string[]][] = [
  ["Load flow", ["newton-raphson", "y-bus", "ptdf-lodf", "pv-curve"]],
  ["Power, voltage and per unit", ["three-phase-power", "per-unit", "voltage-drop", "power-factor"]],
  ["Overhead lines", ["transmission-line", "line-parameters", "line-rating", "sag-tension"]],
  ["Transformers and machines", ["transformer-tests", "induction-motor", "synchronous-generator"]],
  ["Faults and protection", ["transformer-short-circuit", "symmetrical-components", "short-circuit", "relay-coordination"]],
  ["Stability, dispatch and prices", ["transient-stability", "frequency-control", "economic-dispatch", "locational-prices"]],
];

/** Every calculator of the site map, by subject. */
export function calculatorGroups() {
  const items = PILLARS.flatMap((p) => p.items).filter((it) => it.within === "/engineer/calculators");
  const groups = GROUPS.map(([title, pages]) => ({ id: title.toLowerCase().replaceAll(/[^a-z]+/g, "-"), title, items: pages.map((page) => items.find((it) => it.href === `/engineer/${page}`)!) }));
  const lost = items.find((it) => !groups.some((g) => g.items.includes(it)));
  if (lost) throw new Error(`${lost.href} is in no group of calculators`);
  return groups;
}
