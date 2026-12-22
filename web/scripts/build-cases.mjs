// Converts the validation corpus into static openflux.network JSON files in
// public/cases/ so the Grid Workbench and Simulation Lab work fully in the
// browser (no engine server needed). Usage:
//   node scripts/build-cases.mjs [path/to/openflux-cli] [repo-root]
// Every case keeps its source and licence; PGLib-OPF cases are CC BY 4.0.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[3] ?? path.join(import.meta.dirname, "..", ".."));
const cli = process.argv[2] ?? path.join(root, "target", "release", "openflux");
const corpus = JSON.parse(fs.readFileSync(path.join(root, "validation", "corpus.json"), "utf8"));
const out = path.join(import.meta.dirname, "..", "public", "cases");
fs.mkdirSync(out, { recursive: true });

const DESCRIPTIONS = {
  of_2bus: "Two buses with a closed-form solution (OpenFlux analytical test)",
  of_3bus_xfmr: "Three buses with an off-nominal tap and phase-shifting transformer",
  of_5bus_edge: "Edge cases: isolated bus, out-of-service branch, generator limits",
  pglib_case14_ieee: "IEEE 14-bus system",
  pglib_case24_ieee_rts: "IEEE Reliability Test System",
  pglib_case30_ieee: "IEEE 30-bus system",
  pglib_case39_epri: "New England 39-bus system",
  pglib_case57_ieee: "IEEE 57-bus system",
  pglib_case89_pegase: "PEGASE 89-bus (European transmission, reduced)",
  pglib_case118_ieee: "IEEE 118-bus system",
  pglib_case300_ieee: "IEEE 300-bus system",
  pglib_case1354_pegase: "PEGASE 1354-bus (European high-voltage transmission)",
  pglib_case2383wp_k: "Polish transmission system, winter peak",
  ofd_tie_impedance: "Difficult: bus couplers next to long lines",
  ofd_negative_reactance: "Difficult: series capacitor and negative reactances",
  ofd_two_islands: "Difficult: two islands and an isolated bus",
  ofd_long_feeder: "Difficult: long radial feeder",
  pglib_case118_ieee_near_nose: "Difficult: IEEE 118-bus system just below voltage collapse",
  pglib_case30_as_api: "Difficult: 30-bus system, heavily loaded",
  pglib_case1354_pegase_api: "Difficult: PEGASE 1354-bus, heavily loaded",
  pglib_case2853_sdet_api: "Difficult: 2853-bus system, ill-conditioned",
};

const index = [];
for (const c of corpus.cases) {
  const src = path.join(root, "validation", c.path);
  const json = execFileSync(cli, ["convert", src], { maxBuffer: 64 << 20 }).toString();
  const net = JSON.parse(json);
  fs.writeFileSync(path.join(out, `${c.id}.json`), JSON.stringify(net));
  index.push({
    id: c.id,
    name: net.name,
    description: DESCRIPTIONS[c.id] ?? null,
    tier: c.tier,
    // Why a case outside the core tier is there, for example "heavily loaded".
    reason: c.reason ?? null,
    buses: net.buses.length,
    branches: net.branches.length,
    source: c.source,
    license: c.license,
    tags: c.tags ?? [],
  });
}
index.sort((a, b) => a.buses - b.buses);
fs.writeFileSync(path.join(out, "index.json"), JSON.stringify({ format: "openflux.case-index/v0", cases: index }, null, 1));
console.log(`wrote ${index.length} cases to ${out}`);
