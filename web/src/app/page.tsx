import fs from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { CopyCode } from "@/components/CopyCode";
import { LiveNetwork } from "@/components/LiveNetwork";
import { StructuredData } from "@/components/StructuredData";
import { TeX } from "@/learn/math";
import { caseIndex } from "@/platform/caseLibrary";
import { REPO_URL, SITE_URL } from "@/site";

export const metadata: Metadata = { alternates: { canonical: "/" } };

interface Timing {
  label: string;
  seconds: number;
  ours?: boolean;
}
interface Comparison {
  machine: string;
  versions: string;
  groups: { title: string; note: string; timings: Timing[] }[];
}

function report<T>(name: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), "public", "reports", name), "utf8")) as T;
  } catch {
    return null;
  }
}

const STUDIES = [
  {
    href: "/engineer/lab?case=pglib_case118_ieee&experiment=n-2&method=ac&run=1",
    image: "study-outages.webp",
    alt: "Ranking of double outages by the overload that they cause.",
    title: "Lose any two lines at once",
    text: "All 17,205 pairs of branches of the IEEE 118-bus system, each a full AC power flow, ranked by what they overload.",
  },
  {
    href: "/engineer/lab?case=pglib_case39_epri&experiment=load-profile&balance=1&run=1",
    image: "study-year.webp",
    alt: "Load, highest branch loading and lowest and highest voltage in every hour of a year.",
    title: "Run a year in a second",
    text: "8,760 hourly power flows of the New England system for a made-up load year. Use your own profile, or the measured load of a country.",
  },
  {
    href: "/engineer/lab?case=pglib_case118_ieee&experiment=maximum-loading&direction=load_and_generation&run=1",
    image: "study-collapse.webp",
    alt: "PV curves of the weakest buses, bending back at the largest load.",
    title: "Load the grid until it collapses",
    text: "The PV curve up to the largest load the network can carry, and the bus where the voltage gives way.",
  },
  {
    href: "/engineer/grid?case=pglib_case118_ieee&out=96",
    image: "study-line.webp",
    alt: "Diagram of the IEEE 118-bus system with overloaded lines in red.",
    title: "Switch off a critical line",
    text: "Without the line between buses 38 and 65, sixteen branches are overloaded instead of ten. Look for a way out.",
  },
  {
    href: "/engineer/lab?case=pglib_case118_ieee&experiment=capacity&connect=generation&run=1",
    image: "study-capacity.webp",
    alt: "Drawing of a network in which darker buses can take more generation.",
    title: "Find room for a power plant",
    text: "The largest plant at every bus that keeps all limits, and what stops a larger one. Add the loss of any line with one tick.",
  },
  {
    href: "/learn/guides/flexible-connection#solar-on-the-same-connection",
    image: "study-share.webp",
    alt: "Hourly wind and solar power in one week, with the part above the limit of the grid in red.",
    title: "Put wind and solar on one connection",
    text: "Choose the size of both and see how much energy a full grid curtails, over 8,784 hours of a 110 kV test network.",
  },
];

const GH = (p: string) => `${REPO_URL}/blob/main/${p}`;

const AUDIENCES = [
  {
    title: "Students",
    text: "Theory with figures that compute, next to the tool that solves the same network.",
    links: [
      { href: "/learn/power-flow-fundamentals", label: "Course: power flow fundamentals" },
      { href: "/learn/power-flow-fundamentals/power-flow", label: "How Newton-Raphson works" },
      { href: "/engineer/grid?case=pglib_case14_ieee", label: "Solve the IEEE 14-bus system" },
      { href: "/learn/guides/three-bus-load-flow", label: "A 3-bus problem, step by step" },
      { href: "/engineer/per-unit", label: "Per-unit calculator" },
      { href: "/engineer/y-bus", label: "Y-bus calculator" },
      { href: "/engineer/transmission-line", label: "Transmission line calculator" },
      { href: "/engineer/ptdf-lodf", label: "PTDF and LODF calculator" },
    ],
  },
  {
    title: "Researchers",
    text: "Test systems, bulk power flows from Python, and results that others can repeat.",
    links: [
      { href: "/engineer/networks", label: "Test networks with solutions" },
      { href: "/engineer/install", label: "Python, pandapower and PyPSA" },
      { href: "/learn/guides/pypsa-n-1", label: "Is 70 % line loading N-1 secure?" },
      { href: "/learn/guides/pandapower-time-series", label: "A year on a pandapower net in seconds" },
      { href: "/learn/guides/hosting-capacity", label: "PV hosting capacity, 10,000 samples" },
      { href: "/learn/guides", label: "Guides: PV curves, N-1, PTDF and LODF" },
      { href: "/trust/validation", label: "Validation against PYPOWER" },
    ],
  },
  {
    title: "Engineers",
    text: "Your own MATPOWER or PSS/E case, screened in the browser. The file is not uploaded.",
    links: [
      { href: "/engineer/lab", label: "Screen N-1 and N-2 outages" },
      { href: "/engineer/convert", label: "Convert a PSS/E file" },
      { href: "/engineer/lab?case=pglib_case118_ieee&experiment=capacity&connect=generation&run=1", label: "How much can each bus take?" },
      { href: "/learn/guides/connection-capacity", label: "Make a connection-capacity map" },
      { href: "/learn/guides/flexible-connection", label: "What curtailment costs a wind farm" },
      { href: "/learn/guides/n-1-every-hour", label: "N-1 for every hour of a year" },
      { href: "/engineer/api", label: "HTTP API" },
    ],
  },
  {
    title: "Teachers",
    text: "Open lessons, live networks for your course page, and an assignment with another case for every student.",
    links: [
      { href: "/teach#assignment", label: "Make an assignment with answers" },
      { href: "/teach", label: "Embed a live network" },
      { href: "/learn", label: "Lessons under CC BY 4.0" },
      { href: GH("content/learn/README.md"), label: "Write or adapt a course" },
    ],
  },
];

const PYTHON = `import openflux

net = openflux.load("example:ieee118")    # or your own file
result = openflux.solve(net)
print(result)
# generation  4486.1 MW, losses 244.1 MW
# loading     at most 196.7 %, branch 69-77; 10 overloaded
# ...

limit = openflux.maximum_loading(net)
limit.lambda_max, limit.critical_bus      # 1.043, 38

openflux.solve_outages(net)               # every N-1 outage, all cores
# <openflux.BatchResult: 185 of 186 outages converged>`;

const BIBTEX = `@software{openflux,
  title  = {OpenFlux: open-source power-system analysis},
  author = {{The OpenFlux contributors}},
  year   = {2026},
  url    = {${REPO_URL}},
  note   = {Apache-2.0. Version 0.9.0}
}`;

const YEAR = `import simbench
from openflux.pandapower import run_timeseries

net = simbench.get_simbench_net("1-MV-rural--0-sw")
profiles = simbench.get_absolute_values(net, True)

year = run_timeseries(net, profiles)      # 35,136 power flows
(year["res_bus.vm_pu"] > net.bus.max_vm_pu).any(axis=1).sum() / 4
# 688 hours with a voltage above its limit`;

const time = (s: number) => {
  if (s >= 60) return `${(s / 60).toFixed(1)} min`;
  return s >= 0.1 ? `${s.toFixed(s < 1 ? 2 : 1)} s` : `${(1000 * s).toFixed(s < 0.001 ? 2 : 1)} ms`;
};

/** Times as bars on one linear scale, so that their lengths can be compared. */
function Timings({ title, note, timings }: Comparison["groups"][number]) {
  const max = Math.max(...timings.map((t) => t.seconds));
  return (
    <div className="timings">
      <h3>{title}</h3>
      <dl>
        {timings.map((t) => (
          <div key={t.label} className={t.ours ? "ours" : undefined}>
            <dt>{t.label}</dt>
            <dd>
              <span className="bar" style={{ width: `${(100 * t.seconds) / max}%` }} />
              <span>{time(t.seconds)}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p>{note}</p>
    </div>
  );
}

export default async function Home() {
  const validation = report<{ passed: number; scored: number }>("validation.json");
  const comparison = report<Comparison>("comparison.json");
  const networks = (await caseIndex().catch(() => [])).length;
  return (
    <div className="landing">
      <StructuredData
        data={{
          "@graph": [
            { "@type": "WebSite", name: "OpenFlux", url: SITE_URL },
            {
              "@type": "SoftwareApplication",
              name: "OpenFlux",
              description: "Open-source power-system analysis: AC and DC power flow, outage screening, load profiles and PV curves, in the browser, as a command and as a Python package.",
              url: SITE_URL,
              applicationCategory: "EducationalApplication",
              operatingSystem: "Any browser; Linux, macOS and Windows for the command and the Python package",
              license: "https://www.apache.org/licenses/LICENSE-2.0",
              offers: { "@type": "Offer", price: 0, priceCurrency: "EUR" },
              sameAs: [REPO_URL],
            },
          ],
        }}
      />
      <section className="hero">
        <div className="hero-text">
          <h1>Power-system analysis in your browser</h1>
          <p className="hero-lead">
            Solve a power flow, screen every outage, run a year of hours, and learn the theory behind it. Open source, checked against PYPOWER, and nothing to install.
          </p>
          <div className="hero-actions">
            <Link className="btn primary" href="/engineer/grid">
              Open the workbench
            </Link>
            <Link className="btn" href="/learn">
              Start learning
            </Link>
          </div>
          <p className="hero-repo">
            Also for <Link href="/engineer/install">Python and the command line</Link>. <a href={REPO_URL}>Source on GitHub</a>
          </p>
        </div>
        <LiveNetwork />
      </section>

      <section className="band" aria-labelledby="studies-h">
        <h2 id="studies-h">Run a study now</h2>
        <p className="band-lead">Each opens with its settings filled in and computes on your own machine, in a few seconds at most.</p>
        <ul className="studies">
          {STUDIES.map((x) => (
            <li key={x.href}>
              <Image src={`/screens/${x.image}`} alt={x.alt} width={960} height={540} />
              <h3>
                <Link href={x.href} prefetch={false}>
                  {x.title}
                </Link>
              </h3>
              <p>{x.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="band band-paper" aria-labelledby="for-h">
        <h2 id="for-h">What you can use it for</h2>
        <ul className="audiences">
          {AUDIENCES.map((a) => (
            <li key={a.title}>
              <h3>{a.title}</h3>
              <p>{a.text}</p>
              <ul>
                {a.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href}>{l.label}</Link>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <p className="scope">
          OpenFlux computes steady-state power flows of balanced networks. It has no optimal power flow, short circuits, dynamics or unbalanced phases.{" "}
          <Link href="/engineer/install#limits">When to use another tool</Link>
        </p>
      </section>

      <section className="band" aria-labelledby="python-h">
        <h2 id="python-h">Fast enough for thousands of cases</h2>
        <div className="two-col">
          <div>
            <p>
              The engine is written in Rust and solves outages, scenarios and hours on all cores. From Python it returns NumPy arrays and works with pandapower and PyPSA
              networks.
            </p>
            <CopyCode label="the Python example">{PYTHON}</CopyCode>
            <p>
              With load and generation profiles on a pandapower net, it answers <Link href="/learn/guides/pandapower-time-series">how many hours a year</Link> a limit is
              exceeded, and <Link href="/learn/guides/n-1-every-hour">how many it is not N-1 secure</Link>:
            </p>
            <CopyCode label="the time-series example">{YEAR}</CopyCode>
            <p>
              <Link href="/engineer/install">Install it</Link> or{" "}
              <a href={GH("examples/python-tour.ipynb").replace("https://github.com", "https://colab.research.google.com/github")}>try it in Google Colab</a> without installing anything.
            </p>
          </div>
          {comparison && (
            <div>
              {comparison.groups.map((g) => (
                <Timings key={g.title} {...g} />
              ))}
              <p className="fine">
                {comparison.machine}; {comparison.versions}. <a href={GH("benchmarks/README.md")}>How it was measured</a>
              </p>
            </div>
          )}
        </div>
      </section>

      <section className="band band-paper" aria-labelledby="learn-h">
        <div className="two-col">
          <div>
            <h2 id="learn-h">Learn how it works</h2>
            <p>
              The course goes from phasors and per-unit values to the Newton-Raphson method, outages and voltage collapse. Worked examples show every step, and the figures
              compute, so changing a value shows its consequence.
            </p>
            <p>
              <Link href="/learn/power-flow-fundamentals">Power flow fundamentals</Link>
            </p>
            <p>
              For a question from practice, there are <Link href="/learn/guides">short guides</Link>: from a PV curve in Python to the IEEE 14-bus solution.
            </p>
          </div>
          <div className="learn-sample" aria-label="Excerpt from the course on power flow">
            <p className="sample-kicker">From the chapter on the per-unit system</p>
            <p>The base impedance follows from the chosen base voltage and base power:</p>
            <TeX display math={String.raw`Z_\text{base} = \frac{V_\text{base}^2}{S_\text{base}}, \qquad Z_\text{pu} = \frac{Z}{Z_\text{base}}`} />
            <p>
              For a 150 kV network on a 100 MVA base, <TeX math={String.raw`Z_\text{base} = 150^2/100 = 225\ \Omega`} />, so a line of{" "}
              <TeX math={String.raw`9 + j45\ \Omega`} /> is <TeX math={String.raw`0.04 + j0.2`} /> per unit.
            </p>
          </div>
        </div>
      </section>

      <section className="band" aria-labelledby="explore-h">
        <div className="two-col">
          <Image
            className="shot"
            src="/screens/explore-overview.webp"
            alt="The energy overview: a map of day-ahead prices across Europe next to the price curve of one country."
            width={1280}
            height={800}
          />
          <div>
            <h2 id="explore-h">Follow the European grid</h2>
            <p>
              Day-ahead prices across bidding zones, generation by source, cross-border flows and an estimate of carbon intensity. Every figure states its source, its licence
              and how complete it is.
            </p>
            <p className="link-row">
              <Link href="/explore/overview">Energy overview</Link>
              <Link href="/explore/markets">Market explorer</Link>
            </p>
          </div>
        </div>
      </section>

      <section className="band band-paper" aria-labelledby="trust-h">
        <h2 id="trust-h">Results you can check, repeat and cite</h2>
        <div className="two-col">
          <dl className="principles">
            <div>
              <dt>Checked</dt>
              <dd>
                {validation ? `${validation.passed} of ${validation.scored} scored checks agree with PYPOWER within tolerance. ` : ""}
                The report shows the failures too. <Link href="/trust/validation">Validation and benchmarks</Link>
              </dd>
            </div>
            <div>
              <dt>Repeatable</dt>
              <dd>Every result records the engine version, the solver settings and a hash of the network. A study is a link, or one JSON file.</dd>
            </div>
            <div>
              <dt>Documented</dt>
              <dd>
                {networks ? `${networks} test networks with their origin and what to cite, ` : ""}the <a href={GH("spec/power-flow.md")}>equations</a> as implemented and the{" "}
                <a href={GH("spec/formats.md")}>file formats</a>.
              </dd>
            </div>
            <div>
              <dt>Open</dt>
              <dd>
                Code under Apache-2.0, lessons under CC BY 4.0, and the <Link href="/trust/sources">licence of every data source</Link>.{" "}
                <a href={GH("CONTRIBUTING.md")}>Contributions</a> are welcome.
              </dd>
            </div>
          </dl>
          <div>
            <h3>Cite OpenFlux</h3>
            <CopyCode label="the BibTeX entry">{BIBTEX}</CopyCode>
          </div>
        </div>
      </section>
    </div>
  );
}
