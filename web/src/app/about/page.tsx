import type { Metadata } from "next";
import Link from "next/link";
import { PageHead } from "@/components/Shell";

export const metadata: Metadata = {
  title: "About",
  alternates: { canonical: "/about" },
  description: "OpenFlux is an open-source engineering platform for understanding, analysing and simulating energy systems.",
};

export default function Page() {
  return (
    <>
      <PageHead title="About OpenFlux" lead="An open-source, extensible engineering platform for understanding, analysing and simulating energy systems, from European electricity markets to individual grids." />
      <div className="content prose">
        <h2>Two products that reinforce each other</h2>
        <p>
          <b>The engine</b> is a Rust library for power-system analysis: a typed network model, AC Newton–Raphson and DC power flow, a CLI, an HTTP server and a WebAssembly build.
          It works without this website and is validated case by case against an independent reference.
        </p>
        <p>
          <b>The platform</b> is this web application: European energy data with explicit provenance and licences, and interactive workbenches that run the engine directly in your browser.
        </p>
        <h2>Principles</h2>
        <ol>
          <li>Scientific correctness over feature count.</li>
          <li>Open formats and interoperability over lock-in; MATPOWER and pandapower are partners, not competitors.</li>
          <li>Reproducibility over opaque results: every simulation result carries the engine version, solver settings and an input hash.</li>
          <li>Good user experience over exposing every internal detail.</li>
          <li>Modular architecture over one enormous application.</li>
        </ol>
        <h2>Start here</h2>
        <ul>
          <li><Link href="/engineer/grid">Grid workbench</Link>: open a network, change it, see voltages and line loadings respond.</li>
          <li><Link href="/engineer/lab">Simulation lab</Link>: contingency screening, load scaling and maximum loading (PV curves), exported as reproducible experiments.</li>
          <li><Link href="/trust/validation">Validation &amp; benchmarks</Link>: how far the engine can be trusted, failures included.</li>
          <li><Link href="/explore/overview">Energy overview</Link> and <Link href="/explore/markets">Market explorer</Link>: open European electricity data.</li>
        </ul>
        <h2>What it does not do</h2>
        <p>
          OpenFlux computes power flows in steady state, for balanced three-phase networks. Its engine has no optimal power flow, unit commitment,
          dynamics or unbalanced phases. Short circuits, the stability of one machine, and prices with line limits are only in <Link href="/engineer/calculators">calculators</Link> for small systems, with the methods of textbooks. <Link href="/engineer/install#limits">The page on installing it</Link> says when pandapower, PyPSA or MATPOWER is the better choice.
        </p>
        <h2>Licence</h2>
        <p>Software: Apache License 2.0. Data: see <Link href="/trust/sources">Data sources &amp; licences</Link>.</p>
      </div>
    </>
  );
}
