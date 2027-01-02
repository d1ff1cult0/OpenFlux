import Link from "next/link";
import { Cite } from "@/components/Cite";
import { CopyCode } from "@/components/CopyCode";
import { PageHead } from "@/components/Shell";
import { pageMetadata, REPO_URL } from "@/site";

export const metadata = pageMetadata("/engineer/install");

const install = `cargo install --locked --git ${REPO_URL} openflux-cli`;
const commands = `# AC power flow; replace the built-in example by your own file
openflux solve example:ieee118

# Every outage of one branch; add --pairs for two at a time
openflux screen example:ieee118

# How much generation every bus can take, also after every outage
openflux capacity example:ieee118 --n-1

# Maximum loading, and the bus that limits it
openflux cpf example:ieee118`;

const COLAB = (name: string) => `${REPO_URL.replace("https://github.com", "https://colab.research.google.com/github")}/blob/main/examples/${name}.ipynb`;
const pip = `pip install openflux-engine --find-links ${REPO_URL}/releases/expanded_assets/v0.23.0`;
const python = `import openflux
import pandas as pd

net = openflux.load("example:ieee118")   # or your own file, such as "grid.raw"

result = openflux.solve(net)
print(result)
print(result.buses["vm_pu"].min())       # NumPy arrays
print(pd.DataFrame(result.buses))        # or a table; every result works like this

n1 = openflux.screen(net)                # every outage of one branch
print(n1.summary)
print(pd.DataFrame(n1.outages))

# Load factors per hour; a DataFrame or a CSV file works too
day = openflux.solve_profile(net, {"load": [0.6, 0.7, 0.9, 1.0]})
print(day.steps["max_loading_percent"])

limit = openflux.maximum_loading(net)
print(limit.critical_bus, limit.curve_load_mw[-1])

# Another load and a new line, then save it
doc = net.to_dict()
doc["loads"][0]["p_mw"] = 80
doc["branches"].append({"from": 38, "to": 59, "r_pu": 0.03, "x_pu": 0.2})
changed = openflux.Network.from_dict(doc)
print(openflux.solve(changed))
changed.save("changed.m")                # or .json, or .raw for PSS/E`;

/** From crates/openflux-python/README.md, measured with benchmarks/n_minus_1.py. */
const SPEED = [
  ["OpenFlux, 6 cores", "0.03", "0.42"],
  ["OpenFlux, 1 thread", "0.13", "2.00"],
  ["pandapower with lightsim2grid, 1 thread", "0.37", "2.08"],
  ["pandapower runpp in a loop", "19.5", "32.0"],
];

const pypsa = `import openflux
from openflux.pypsa import from_pypsa, pf, screen

pf(n)                                  # n: your pypsa.Network
print(n.buses_t.v_mag_pu)

screen(n).outages                      # AC N-1 of every snapshot, as a DataFrame
case = from_pypsa(n, n.snapshots[0])   # one snapshot, for the other studies
print(openflux.maximum_loading(case.network).lambda_max)`;

const pandapower = `import numpy as np
import pandapower.networks as pn
import pandas as pd
import openflux
from openflux.pandapower import from_pandapower, run_timeseries, runpp

net = pn.case118()                     # or your own: pandapower.from_json("net.json")
result = runpp(net)
print(result.res_bus.vm_pu)            # the same index as net.bus
result.write_to(net)                   # fills net.res_bus and all other tables, as pp.runpp(net) does

# A power flow for every time step: a row per step, a column per load
factors = np.linspace(0.6, 1.1, 96)
load_p_mw = pd.DataFrame(np.outer(factors, net.load.p_mw), columns=net.load.index)
year = run_timeseries(net, {("load", "p_mw"): load_p_mw})
print(year["res_bus.vm_pu"].max())

case = from_pandapower(net)            # for the other studies
print(case.screen())                   # N-1 as a DataFrame that names lines and transformers
print(openflux.maximum_loading(case.network).critical_bus)`;

const docker = `git clone ${REPO_URL}
cd OpenFlux
docker compose up --build`;

const CONTENTS = [
  ["python", "Python"],
  ["pandapower", "With pandapower"],
  ["pypsa", "With PyPSA"],
  ["command-line", "Command line"],
  ["assistant", "With an AI assistant"],
  ["limits", "What it does not replace"],
  ["cite", "In a paper or thesis"],
  ["platform", "The whole platform"],
  ["other", "Other ways in"],
];

export default function Page() {
  return (
    <>
      <PageHead
        title="Python and the command line"
        lead="The engine behind this site as a Python package, a command or your own copy of the whole platform. Same code, same results, Apache License 2.0."
      />
      <div className="content prose with-contents">
        <nav className="page-contents" aria-label="On this page">
          <ul>
            {CONTENTS.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`}>{label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <div>
        <h2 id="python">Python</h2>
        <CopyCode label="install the Python package">{pip}</CopyCode>
        <p>
          For Python 3.10 or later on Linux, macOS and Windows; nothing is compiled, and only NumPy is needed. The package is called <code>openflux-engine</code>, because{" "}
          <code>openflux</code> on PyPI is another project. Or <a href={COLAB("python-tour")}>try it in Google Colab</a> without installing anything.
        </p>
        <CopyCode label="Python example">{python}</CopyCode>
        <p>
          Results are NumPy arrays, and screening uses all cores. Look things up in the <Link href="/engineer/python">reference of all functions</Link>. These notebooks have their results in them:
        </p>
        <ul>
          <li>
            <a href={`${REPO_URL}/blob/main/examples/python-tour.ipynb`}>A tour</a> with thousands of scenarios, PV curves and outage tables
          </li>
          <li>
            <a href={`${REPO_URL}/blob/main/examples/linear-factors.ipynb`}>What a linear outage screening misses</a>, with the PTDF and LODF tables of <code>openflux.matrices</code>
          </li>
          <li>
            <a href={`${REPO_URL}/blob/main/examples/feeder-reconfiguration.ipynb`}>Every radial layout of a distribution feeder</a>
          </li>
          <li>
            <a href={`${REPO_URL}/blob/main/examples/simbench-year.ipynb`}>When the voltage is too high in a year</a>
          </li>
        </ul>

        <p id="speed">Time per outage in an N-1 analysis, every outage a full AC solution:</p>
        <div className="table-wrap">
          <table className="data" aria-labelledby="speed">
            <thead>
              <tr>
                <th scope="col">Function</th>
                <th scope="col" className="r">118 buses</th>
                <th scope="col" className="r">1,354 buses</th>
              </tr>
            </thead>
            <tbody>
              {SPEED.map(([name, small, large]) => (
                <tr key={name}>
                  <td style={{ whiteSpace: "normal" }}>{name}</td>
                  <td className="r">{small} ms</td>
                  <td className="r">{large} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          Measured on an Intel i5-8400 with pandapower 3.5.6 and lightsim2grid 0.13.1, all with tolerance 1e-8 per unit. The time of <code>runpp</code> includes
          building its model and result tables. <a href={`${REPO_URL}/blob/main/crates/openflux-python/benchmarks/n_minus_1.py`}>The script</a> measures it on your computer.
        </p>

        <h2 id="pandapower">With pandapower</h2>
        <p>OpenFlux solves pandapower networks and returns the results under the names you know. Elements it has no model for raise an error.</p>
        <CopyCode label="pandapower example">{pandapower}</CopyCode>
        <p>
          A year of quarter-hours on a SimBench network of 97 buses takes 1.4 s. pandapower&apos;s own time series takes 3.2 minutes, or 1.6 with lightsim2grid. How to do that is in the{" "}
          <Link href="/learn/guides/pandapower-time-series">guide on time series</Link>. <Link href="/learn/guides/n-1-every-hour">N-1 for every hour of a year</Link> on a 110 kV network,
          887,000 power flows, takes 27 s. <Link href="/learn/guides/tap-changer-python">Tap changers</Link> move from step to step as in pandapower. A <Link href="/learn/guides/connection-capacity">map of the connection capacity</Link> shows how much every substation can still take.
        </p>

        <p>
          Guides with complete examples: <Link href="/learn/guides/n-1-python">N-1 analysis</Link>, <Link href="/learn/guides/ptdf-lodf-python">PTDF and LODF</Link>,{" "}
          <Link href="/learn/guides/pypsa-ac-power-flow">PyPSA snapshots</Link>, <Link href="/learn/guides/pypsa-n-1">N-1 for a PyPSA dispatch</Link> and <Link href="/learn/guides/pandapower-from-ppc">why pandapower and MATPOWER can differ</Link>. Each has a link that runs it in Google Colab.
        </p>

        <h2 id="pypsa">With PyPSA</h2>
        <p>
          <code>pf(n)</code> solves all snapshots together and fills the same tables as <code>n.pf()</code>. A month of hours on PyPSA&apos;s German example network, 585 buses, takes
          0.7 s instead of 12 s, and 1.2 s instead of 46 s with a distributed slack (Intel i5-8400, PyPSA 1.4.0;{" "}
          <a href={`${REPO_URL}/blob/main/crates/openflux-python/benchmarks/pypsa_series.py`}>the script</a>).
        </p>
        <CopyCode label="PyPSA example">{pypsa}</CopyCode>

        <h2 id="command-line">Command line</h2>
        <p>
          Download the program for Linux, macOS or Windows from the <a href={`${REPO_URL}/releases/latest`}>latest release</a>, or build it with <a href="https://rustup.rs">Rust</a> 1.85 or
          later in a minute or two:
        </p>
        <CopyCode label="install the command">{install}</CopyCode>
        <p>
          It reads MATPOWER <code>.m</code>, PSS/E <code>.raw</code> and OpenFlux <code>.json</code> files; <code>openflux help</code> lists everything it can do. To turn a RAW file into a MATPOWER case: <code>openflux convert grid.raw -o grid.m</code>.
        </p>
        <CopyCode label="first commands">{commands}</CopyCode>

        <h2 id="assistant">With an AI assistant</h2>
        <p>
          <code>openflux mcp</code> offers the studies as tools to assistants that support the <a href="https://modelcontextprotocol.io">Model Context Protocol</a> and run on your
          computer. Install the command first. In Claude Code, for all your folders:
        </p>
        <CopyCode label="add the tools to Claude Code">claude mcp add --scope user openflux -- /full/path/to/openflux mcp</CopyCode>
        <p>
          For Claude Desktop, open Settings, Developer, Edit Config, add this, and restart it. Many other programs take the same in their own settings:
        </p>
        <CopyCode label="settings for Claude Desktop and others">{`{ "mcpServers": { "openflux": { "command": "/full/path/to/openflux", "args": ["mcp"] } } }`}</CopyCode>
        <p>
          The steps for VS Code, Codex and Windows, and the extension for Claude Desktop, are in the{" "}
          <a href={`${REPO_URL}/blob/main/crates/openflux-cli/README.md#with-an-ai-assistant`}>guide of the command</a>.
        </p>
        <p>
          Then ask, for example: &ldquo;Use OpenFlux to take the line between buses 38 and 65 of example:ieee118 out of service. What is overloaded?&rdquo; For your own network, name the
          file with its full path. The engine computes the answer on your computer and only reads the files it is given. What it returns is read by the assistant, so it reaches the company that runs the model.
        </p>

        <h2 id="limits">Can it replace pandapower, PyPSA or MATPOWER?</h2>
        <p>For power flows, outage screening, load profiles and PV curves of balanced transmission networks: yes, and the results are checked against theirs. For other work, no:</p>
        <ul>
          <li>There is no optimal power flow, unit commitment or investment planning.</li>
          <li>There are no dynamics and no unbalanced phases. Short circuits are only in <Link href="/engineer/short-circuit">a calculator on this website</Link>, by the method of textbooks.</li>
          <li>
            Tap changers are controlled for <Link href="/learn/guides/tap-changer-python">pandapower networks</Link> only. Phase shifters stay where the file puts them, and HVDC
            lines have no model of their own.
          </li>
          <li>Reactive limits of generators are reported, and enforced only if you ask for it. They are not enforced along a PV curve.</li>
        </ul>
        <p>
          <Link href="/learn/guides/load-flow-software">Which free program for which job</Link> compares ten of them. The two connections above exist for this reason: keep your model in pandapower or PyPSA, and let OpenFlux solve the many power flows. The full list is in the{" "}
          <a href={`${REPO_URL}#what-it-does-not-do`}>README</a>, and the comparison with PYPOWER on <Link href="/trust/validation">Validation &amp; benchmarks</Link>.
        </p>

        <h2 id="cite">In a paper or thesis</h2>
        <p>
          Name the version that you used, so that others can install the same one; <code>openflux.__version__</code> has it. The result of a power flow or a study
          also carries a record with the version, the options and hashes of the input, to keep next to your figures: <code>result.reproducibility</code>. What the results are checked against is on{" "}
          <Link href="/trust/validation">Validation &amp; benchmarks</Link>.
        </p>
        <Cite />

        <h2 id="platform">The whole platform</h2>
        <p>This website with its own engine, on your computer or server, with Docker. It opens at http://localhost:3000. File formats are at version 0 and can still change.</p>
        <CopyCode label="start the platform">{docker}</CopyCode>
        <p>
          For a public address, follow the <a href={`${REPO_URL}/blob/main/deploy/README.md`}>deployment guide</a>.
        </p>

        <h2 id="other">Other ways in</h2>
        <ul>
          <li>
            <Link href="/engineer/api">HTTP API</Link>: nothing to install; power flows, the case library and European energy data as JSON.
          </li>
          <li>
            <Link href="/engineer/grid">Grid workbench</Link> and <Link href="/engineer/lab">Simulation lab</Link>: import a file and work in the browser; it is not uploaded.
          </li>
          <li>
            Rust: the crates <code>openflux-core</code>, <code>openflux-solver</code> and <code>openflux-io</code> as Git dependencies.
          </li>
        </ul>
        <p>
          Tried it on a network of your own? <a href={`${REPO_URL}/issues/1`}>Tell us how it went</a>, also if everything was fine.
        </p>
        </div>
      </div>
    </>
  );
}
