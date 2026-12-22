import fs from "node:fs";
import path from "node:path";
import Image from "next/image";
import Link from "next/link";
import { LiveNetwork } from "@/components/LiveNetwork";
import { TeX } from "@/learn/math";
import { REPO_URL } from "@/site";

/** Figures quoted on this page come from the published reports, never from hand-typed numbers. */
function reports() {
  const dir = path.join(process.cwd(), "public", "reports");
  try {
    const v = JSON.parse(fs.readFileSync(path.join(dir, "validation.json"), "utf8"));
    const b = JSON.parse(fs.readFileSync(path.join(dir, "benchmarks.json"), "utf8"));
    const report = b.reports?.[0];
    const pegase = report?.cases?.find((c: { case: string }) => c.case === "pglib_opf_case1354_pegase");
    const e2e = pegase?.phases?.find((p: { phase: string }) => p.phase === "ac_end_to_end");
    return {
      passed: v.passed as number,
      scored: v.scored as number,
      // The score covers the core tier only.
      cases: Array.isArray(v.cases) ? v.cases.filter((c: { tier?: string }) => (c.tier ?? "core") === "core").length : null,
      pegaseMs: e2e ? e2e.median_s * 1000 : null,
      machine: report ? `${report.machine.os}/${report.machine.arch}` : null,
    };
  } catch {
    return null;
  }
}

const LAB = "/engineer/lab?case=pglib_case118_ieee&experiment=";
const EXPERIMENTS = [
  {
    href: `${LAB}n-2&method=ac&run=1`,
    title: "Lose any two lines at once",
    text: "All 17,205 pairs of branches, each a full AC power flow, ranked by what they overload. Takes a few seconds.",
  },
  {
    href: "/engineer/lab?case=pglib_case39_epri&experiment=load-profile&balance=1&run=1",
    title: "Run a year in a second",
    text: "8,760 hourly power flows of the New England test system for a made-up load year. Which hours overload a line? Import your own profile as CSV.",
  },
  {
    href: `${LAB}maximum-loading&direction=load_and_generation&run=1`,
    title: "Load the grid until it collapses",
    text: "The PV curve up to the largest load the network can carry, and the bus where the voltage gives way.",
  },
  {
    href: "/engineer/grid?case=pglib_case118_ieee&out=96",
    title: "Switch off a critical line",
    text: "Without the line between buses 38 and 65, sixteen branches are overloaded instead of ten, and three more voltages leave their limits. Look for a way out.",
  },
  {
    href: "/engineer/lab",
    title: "Bring your own network",
    text: "Import a MATPOWER or PSS/E case and screen its outages. The file stays in your browser.",
  },
  {
    href: "/engineer/convert",
    title: "Convert a PSS/E file",
    text: "From RAW to a MATPOWER case or JSON, with a list of what was approximated or left out. Nothing is uploaded.",
  },
];

const GH = (p: string) => `${REPO_URL}/blob/main/${p}`;

export default function Home() {
  const r = reports();
  return (
    <div className="landing">
      <section className="hero">
        <div className="hero-text">
          <h1>An open workbench for energy systems</h1>
          <p className="hero-lead">
            OpenFlux brings together the theory of power systems, real European energy data and a validated simulation engine. Read how power flow works, change the network
            it describes and solve it, all in your browser.
          </p>
          <div className="hero-actions">
            <Link className="btn primary" href="/learn">
              Start learning
            </Link>
            <Link className="btn" href="/explore/overview">
              Explore energy data
            </Link>
            <Link className="btn" href="/engineer/grid">
              Open the grid workbench
            </Link>
          </div>
          <p className="hero-repo">
            Free and open source under the Apache License 2.0. <a href={REPO_URL}>Source code on GitHub</a>
          </p>
        </div>
        <LiveNetwork />
      </section>

      <section className="band about-band" aria-labelledby="what">
        <div className="band-inner two-col">
          <div>
            <h2 id="what">What OpenFlux is</h2>
            <p>
              Energy systems are taught in one place, measured in another and simulated in a third. OpenFlux puts the three side by side for students, engineers,
              researchers and developers: courses that explain the physics and the mathematics, open data that shows how European grids and markets behave, and engineering
              tools that compute on the same models the courses describe.
            </p>
            <p>
              Everything is open: the code, the lessons, the solver settings behind each result and the licence of each data source. Where a result has limits, the page says
              so.
            </p>
          </div>
          <dl className="principles">
            <div>
              <dt>Open source</dt>
              <dd>
                A Rust engine usable as a library, a command-line tool, an HTTP server or WebAssembly, and this web platform. Code under Apache-2.0, open lessons under CC BY
                4.0.
              </dd>
            </div>
            <div>
              <dt>Checked against a reference</dt>
              <dd>
                {r ? (
                  <>
                    {r.passed} of {r.scored} scored checks agree with PYPOWER within tolerance on the PGLib-OPF corpus{r.cases ? ` (${r.cases} cases)` : ""}, failures included in
                    the report.{" "}
                  </>
                ) : (
                  "Results are compared with PYPOWER on the PGLib-OPF corpus. "
                )}
                <Link href="/trust/validation">See the validation report</Link>
              </dd>
            </div>
            <div>
              <dt>Reproducible</dt>
              <dd>Every result records the engine version, the solver settings and a hash of the network. Experiments export as a single JSON file that anyone can re-run.</dd>
            </div>
            <div>
              <dt>Real data, with its licence</dt>
              <dd>
                Prices, generation and flows from public European sources. Each figure names its source, licence and data status; restricted data is not shown on a public
                server. <Link href="/trust/sources">Data sources and licences</Link>
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="pillar-row pillar-learn" aria-labelledby="learn-h">
        <div className="pillar-copy">
          <h2 id="learn-h">
            <Link href="/learn">Learn</Link>
          </h2>
          <p>
            Courses on energy systems, written to be read on any screen. Equations are typeset, worked examples show every step, and the interactive figures compute from the
            same equations as the text, so changing a value shows its consequence.
          </p>
          <ul>
            <li>Per-unit system with a calculator for base impedance and current</li>
            <li>Three-phase phasors, balanced and unbalanced</li>
            <li>Power flow on a small network, solved by the real engine</li>
          </ul>
          <Link href="/learn">Browse the courses</Link>
        </div>
        <div className="pillar-sample learn-sample" aria-label="Excerpt from the course on power flow">
          <p className="sample-kicker">From the chapter on the per-unit system</p>
          <p>The base impedance follows from the chosen base voltage and base power:</p>
          <TeX display math={String.raw`Z_\text{base} = \frac{V_\text{base}^2}{S_\text{base}}, \qquad Z_\text{pu} = \frac{Z}{Z_\text{base}}`} />
          <p>
            For a 150 kV network on a 100 MVA base, <TeX math={String.raw`Z_\text{base} = 150^2/100 = 225\ \Omega`} />, so a line of <TeX math={String.raw`9 + j45\ \Omega`} /> is{" "}
            <TeX math={String.raw`0.04 + j0.2`} /> per unit.
          </p>
        </div>
      </section>

      <section className="pillar-row pillar-explore" aria-labelledby="explore-h">
        <div className="pillar-copy">
          <h2 id="explore-h">
            <Link href="/explore">Explore</Link>
          </h2>
          <p>
            Open European electricity data: day-ahead prices across bidding zones, generation by source, cross-border flows and an estimate of carbon intensity. Every figure
            states where the numbers come from and how complete they are.
          </p>
          <p className="pillar-links">
            <Link href="/explore/overview">Energy overview</Link>
            <Link href="/explore/markets">Market explorer</Link>
          </p>
        </div>
        <Image className="pillar-shot" src="/screens/explore-overview.png" alt="The energy overview: a map of day-ahead prices across Europe next to the price curve of one country." width={1280} height={800} />
      </section>

      <section className="pillar-row pillar-engineer" aria-labelledby="engineer-h">
        <div className="pillar-copy">
          <h2 id="engineer-h">
            <Link href="/engineer">Engineer</Link>
          </h2>
          <p>
            Network models and simulations on the OpenFlux engine. Open one of the test networks or import a MATPOWER or PSS/E file, take lines out of service, scale the load, screen
            contingencies and export every experiment with the settings needed to repeat it.
          </p>
          <p className="pillar-links">
            <Link href="/engineer/grid">Grid workbench</Link>
            <Link href="/engineer/lab">Simulation lab</Link>
            <Link href="/engineer/forecasting">Forecasting lab</Link>
            <Link href="/engineer/convert">Convert files</Link>
          </p>
        </div>
        <Image className="pillar-shot" src="/screens/grid-workbench.png" alt="The grid workbench: the IEEE 118-bus network coloured by voltage, with the inspector listing overloaded branches." width={1280} height={800} />
      </section>

      <section className="band try-band" aria-labelledby="try-h">
        <div className="band-inner">
          <h2 id="try-h">Run an experiment now</h2>
          <p>Each link opens a tool or a study on a test network and computes it on your own machine, in this browser. Nothing to install, no account.</p>
          <ul className="starts">
            {EXPERIMENTS.map((x) => (
              <li key={x.href}>
                <Link href={x.href} prefetch={false}>
                  {x.title}
                </Link>
                <p>{x.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="band path-band" aria-labelledby="path-h">
        <div className="band-inner">
          <h2 id="path-h">From a lesson to a simulation</h2>
          <ol className="path">
            <li>
              <h3>Read the theory</h3>
              <p>The course on power flow explains bus types, the admittance matrix and the Newton-Raphson method, with the equations in full.</p>
            </li>
            <li>
              <h3>Change it in the text</h3>
              <p>Inside the chapter, change a base value or a load and see the per-unit values, voltages and flows follow.</p>
            </li>
            <li>
              <h3>Open it in the workbench</h3>
              <p>The same network opens in the grid workbench, where you can edit every element and run contingency studies.</p>
            </li>
            <li>
              <h3>Check it against reality</h3>
              <p>Compare the engine with PYPOWER on the validation page, and the textbook picture with real European data in Explore.</p>
            </li>
          </ol>
        </div>
      </section>

      <section className="band oss-band" aria-labelledby="oss-h">
        <div className="band-inner two-col">
          <div>
            <h2 id="oss-h">Open source, from the solver up</h2>
            <p>
              The engine is a set of Rust crates that work without the website. Use it from Python, Rust, the command line, an HTTP API or JavaScript through WebAssembly:{" "}
              <Link href="/engineer/install">run it yourself</Link>. Students can
              read the solver, researchers can cite a version and reproduce a result, and developers can add models and tools.
            </p>
            <p>
              {r?.pegaseMs ? `A full AC power flow of the 1354-bus PEGASE network takes ${r.pegaseMs.toFixed(1)} ms end to end on the reference machine (${r.machine}, release build). ` : ""}
              <Link href="/trust/validation">Validation and benchmarks</Link>
            </p>
            <p className="oss-links">
              <a className="btn primary" href={REPO_URL}>
                View on GitHub
              </a>
              <a className="btn" href={GH("CONTRIBUTING.md")}>
                How to contribute
              </a>
            </p>
          </div>
          <dl className="components">
            <div>
              <dt>openflux-core</dt>
              <dd>Network model, per-unit conventions, topology and validation</dd>
            </div>
            <div>
              <dt>openflux-solver</dt>
              <dd>Admittance matrix, AC Newton-Raphson and DC power flow on a sparse LU</dd>
            </div>
            <div>
              <dt>openflux-io</dt>
              <dd>MATPOWER and PSS/E import, the openflux.network JSON format and result documents</dd>
            </div>
            <div>
              <dt>openflux-cli, -server, -wasm</dt>
              <dd>The engine as a command-line tool, an HTTP service and a WebAssembly module</dd>
            </div>
            <div>
              <dt>openflux for Python</dt>
              <dd>
                Results as NumPy arrays, exchange with pandapower and PyPSA. <a href={GH("examples/python-tour.ipynb")}>Tour with results</a>
              </dd>
            </div>
            <div>
              <dt>Documentation</dt>
              <dd>
                <a href={GH("README.md")}>Read me</a>, <a href={GH("ARCHITECTURE.md")}>architecture</a>, <a href={GH("spec/power-flow.md")}>power-flow formulation</a>,{" "}
                <a href={GH("spec/formats.md")}>data formats</a>
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="band start-band" aria-labelledby="start-h">
        <div className="band-inner">
          <h2 id="start-h">Where to start</h2>
          <ul className="starts">
            <li>
              <Link href="/learn">I want to learn about energy systems</Link>
              <p>Start with the course on power flow, from phasors and per-unit values to the Newton-Raphson method.</p>
            </li>
            <li>
              <Link href="/explore/overview">I want to explore energy data</Link>
              <p>See today&apos;s prices across Europe and the generation mix of a country.</p>
            </li>
            <li>
              <Link href="/engineer/grid">I want to run engineering calculations</Link>
              <p>Open a test network or your own MATPOWER case and solve it in the browser.</p>
            </li>
            <li>
              <a href={GH("CONTRIBUTING.md")}>I want to contribute to the software</a>
              <p>Read the contribution guide, pick an item from the backlog and run the validation suite.</p>
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}
