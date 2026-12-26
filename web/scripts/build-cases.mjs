// Converts the validation corpus into static openflux.network JSON files in
// public/cases/ so the Grid Workbench and Simulation Lab work fully in the
// browser (no engine server needed). Usage:
//   node scripts/build-cases.mjs [path/to/openflux-cli] [repo-root]
// Next to every network go the original MATPOWER file, a PSS/E RAW file and its AC power
// flow, as JSON for the page of the network and as CSV.
// Every case keeps its source and licence; PGLib-OPF cases are CC BY 4.0. The distribution
// networks of web/library come from pandapower (BSD-3-Clause) and are not part of the validation.
import { execFileSync, spawnSync } from "node:child_process";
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
  pglib_case3_lmbd: "3-bus system of Lesieutre, Molzahn, Borden and DeMarco",
  pglib_case5_pjm: "PJM 5-bus system",
  pglib_case14_ieee: "IEEE 14-bus system",
  pglib_case24_ieee_rts: "IEEE Reliability Test System",
  pglib_case30_as: "30-bus system of Alsac and Stott",
  pglib_case30_ieee: "IEEE 30-bus system",
  pglib_case39_epri: "New England 39-bus system",
  pglib_case57_ieee: "IEEE 57-bus system",
  pglib_case60_c: "Nordic32 test system, 60 buses",
  pglib_case73_ieee_rts: "IEEE Reliability Test System 1996 (RTS-96), 73 buses",
  pglib_case89_pegase: "PEGASE 89-bus (European transmission, reduced)",
  pglib_case118_ieee: "IEEE 118-bus system",
  pglib_case162_ieee_dtc: "IEEE 17-generator dynamic test case, 162 buses",
  pglib_case179_goc: "WECC 179-bus system",
  pglib_case197_snem: "Synthetic Tasmanian grid (S-NEM), 197 buses",
  pglib_case200_activ: "Illinois 200-bus synthetic system (ACTIVSg200)",
  pglib_case240_pserc: "WECC 240-bus reduced system",
  pglib_case500_goc: "500-bus synthetic system",
  pglib_case588_sdet: "588-bus synthetic system (SDET)",
  pglib_case793_goc: "793-bus synthetic system (SDET)",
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

/**
 * The AC power flow of a case, by the command. If the set points in the file have
 * no solution, that of the case with its generation shared over all generators.
 */
function solve(src) {
  const run = (file, ...args) => spawnSync(cli, ["solve", file, ...args], { maxBuffer: 256 << 20, encoding: "utf8" });
  let file = src;
  let dispatch = "file";
  if (run(file).status !== 0) {
    file = path.join(out, "balanced.tmp.json");
    dispatch = "balanced";
    if (spawnSync(cli, ["balance", src, "-o", file]).status !== 0) return { dispatch: null };
  }
  const json = run(file, "--format", "json");
  if (json.status !== 0) return { dispatch: null };
  const csv = (table) => run(file, "--format", "csv", "--table", table).stdout;
  return { dispatch, result: JSON.parse(json.stdout), buses: csv("buses"), branches: csv("branches") };
}

/**
 * The case as a PSS/E RAW file. Its second title line, of at most 60 characters, has the
 * source and licence, as the format has no other place for them.
 */
function psse(c, src) {
  const { status, stdout } = spawnSync(cli, ["convert", src, "--to", "raw"], { maxBuffer: 64 << 20, encoding: "utf8" });
  if (status !== 0) throw new Error(`${c.id}: no RAW file`);
  const lines = stdout.split("\n");
  const change = c.source.includes("scaled") ? "loads scaled" : "converted";
  lines[2] = c.license === "CC-BY-4.0" ? `From PGLib-OPF, CC BY 4.0, ${change} by OpenFlux` : c.tier === "distribution" ? `From ${c.source}, ${c.license}, converted by OpenFlux` : `From OpenFlux, ${c.license}`;
  return lines.join("\n");
}

const library = path.join(import.meta.dirname, "..", "library");
const extra = JSON.parse(fs.readFileSync(path.join(library, "cases.json"), "utf8")).map((c) => ({ ...c, file: path.join(library, `${c.id}.m`), tier: "distribution", source: "pandapower 3.5.6", license: "BSD-3-Clause" }));

const index = [];
for (const c of [...corpus.cases, ...extra]) {
  const src = c.file ?? path.join(root, "validation", c.path);
  const json = execFileSync(cli, ["convert", src], { maxBuffer: 64 << 20 }).toString();
  const net = JSON.parse(json);
  fs.writeFileSync(path.join(out, `${c.id}.json`), JSON.stringify(net));
  fs.copyFileSync(src, path.join(out, `${c.id}.m`));
  fs.writeFileSync(path.join(out, `${c.id}.raw`), psse(c, src));
  const { dispatch, result, buses, branches } = solve(src);
  if (result) {
    const { summary } = result;
    fs.writeFileSync(path.join(out, `${c.id}.solution.json`), JSON.stringify({ dispatch, summary, buses: result.buses, branches: result.branches }));
    fs.writeFileSync(path.join(out, `${c.id}-buses.csv`), buses);
    fs.writeFileSync(path.join(out, `${c.id}-branches.csv`), branches);
  }
  index.push({
    id: c.id,
    name: net.name,
    description: c.description ?? DESCRIPTIONS[c.id] ?? null,
    tier: c.tier,
    // Why a case outside the core tier is there, for example "heavily loaded".
    reason: c.reason ?? null,
    buses: net.buses.length,
    branches: net.branches.length,
    source: c.source,
    license: c.license,
    tags: c.tags ?? [],
    // Whose set points the solution has: "file", "balanced", or null without one.
    dispatch,
  });
}
fs.rmSync(path.join(out, "balanced.tmp.json"), { force: true });
index.sort((a, b) => a.buses - b.buses);
fs.writeFileSync(path.join(out, "index.json"), JSON.stringify({ format: "openflux.case-index/v0", cases: index }, null, 1));
console.log(`wrote ${index.length} cases to ${out}`);
