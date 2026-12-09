// Publishes the validation report and benchmark baseline to the web app
// (public/reports/). Run after `openflux-validate` and `openflux-bench`.
// The website shows exactly these files, failures included.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, "..", ".."));
const out = path.join(import.meta.dirname, "..", "public", "reports");
fs.mkdirSync(out, { recursive: true });

const val = path.join(root, "validation", "reports", "latest.json");
if (fs.existsSync(val)) {
  const report = JSON.parse(fs.readFileSync(val, "utf8"));
  report.published_at = new Date(fs.statSync(val).mtimeMs).toISOString();
  fs.writeFileSync(path.join(out, "validation.json"), JSON.stringify(report));
  console.log("published validation report");
} else console.warn(`no validation report at ${val}; run openflux-validate first`);

const benchDir = path.join(root, "benchmarks");
const benches = fs.readdirSync(benchDir).filter((f) => f.startsWith("baseline-") && f.endsWith(".json"));
const reports = benches.map((f) => {
  const r = JSON.parse(fs.readFileSync(path.join(benchDir, f), "utf8"));
  r.file = `benchmarks/${f}`;
  r.published_at = new Date(fs.statSync(path.join(benchDir, f)).mtimeMs).toISOString();
  return r;
});
fs.writeFileSync(path.join(out, "benchmarks.json"), JSON.stringify({ reports }));
console.log(`published ${reports.length} benchmark report(s)`);
