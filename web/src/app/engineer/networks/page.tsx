import Link from "next/link";
import { fmt, powerDigits } from "@/components/format";
import { PageHead } from "@/components/Shell";
import { caseIndex, caseSolution, caseTitle, type CaseMeta } from "@/platform/caseLibrary";
import { pageMetadata } from "@/site";

export const metadata = pageMetadata("/engineer/networks");

async function List({ cases, label }: { cases: CaseMeta[]; label: string }) {
  const rows = await Promise.all(cases.map(async (c) => ({ c, s: (await caseSolution(c))?.summary })));
  return (
    <div className="table-wrap">
      <table className="data" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">Network</th>
            <th scope="col" className="r">Buses</th>
            <th scope="col" className="r">Branches</th>
            <th scope="col" className="r">Load MW</th>
            <th scope="col" className="r">Losses MW</th>
            <th scope="col" className="r">V min pu</th>
            <th scope="col" className="r">V max pu</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ c, s }) => (
            <tr key={c.id}>
              <td>
                <Link href={`/engineer/networks/${c.id}`}>{caseTitle(c)}</Link>
              </td>
              <td className="r">{fmt(c.buses, 0)}</td>
              <td className="r">{fmt(c.branches, 0)}</td>
              <td className="r">{fmt(s?.load_mw, powerDigits(s?.load_mw))}</td>
              <td className="r">{fmt(s?.branch_losses_mw, powerDigits(s?.load_mw) + 1)}</td>
              <td className="r">{fmt(s?.vm_min_pu, 3)}</td>
              <td className="r">{fmt(s?.vm_max_pu, 3)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function NetworksPage() {
  const cases = await caseIndex();
  const core = cases.filter((c) => c.tier === "core");
  const distribution = cases.filter((c) => c.tier === "distribution");
  const difficult = cases.filter((c) => c.tier === "difficult");
  return (
    <>
      <PageHead
        title="Test networks"
        lead={`${cases.length} electricity networks for teaching, research and testing software, from 2 to ${fmt(Math.max(...cases.map((c) => c.buses)), 0)} buses. Each has its data, a solved AC power flow and downloads, and opens in the browser without an account.`}
      />
      <div className="content network-list">
        <List cases={core} label="Test networks" />
        <h2 id="distribution">Distribution networks and CIGRE benchmarks</h2>
        <p>For studies of feeders, reconfiguration and distributed generation. The guides use the 33-bus feeder for a <Link href="/learn/guides/backward-forward-sweep">backward/forward sweep</Link> and for <Link href="/learn/guides/feeder-reconfiguration">all its radial layouts</Link>.</p>
        <List cases={distribution} label="Distribution networks" />
        <h2>Difficult on purpose</h2>
        <p>Heavily loaded or numerically awkward networks, to find out what a power-flow program can take.</p>
        <List cases={difficult} label="Difficult networks" />
        <p>
          Most networks are from the <a href="https://github.com/power-grid-lib/pglib-opf">IEEE PES Power Grid Library</a> (CC BY 4.0), and the distribution networks from <a href="https://www.pandapower.org">pandapower</a> (BSD). The engine is{" "}
          <Link href="/trust/validation">checked against PYPOWER</Link> on the networks of the first and the last table. Programs can fetch them through the <Link href="/engineer/api">API</Link>.
        </p>
      </div>
    </>
  );
}
