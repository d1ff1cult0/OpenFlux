import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NetworkPlay } from "@/components/NetworkPlay";
import { NetworkSketch } from "@/components/NetworkSketch";
import { PageHead } from "@/components/Shell";
import { StructuredData } from "@/components/StructuredData";
import { fmt, powerDigits } from "@/components/format";
import { ORIGINAL_CASES, originalPath } from "@/engine/originalCases";
import { PRINT_BUSES } from "@/engine/networkDiagram";
import { PLAY_BUSES } from "@/engine/placing";
import type { NetworkDoc } from "@/engine/types";
import { caseDiagram } from "@/platform/caseDiagram";
import { caseIndex, caseLicence, caseNetwork, caseSolution, caseTitle, type CaseMeta } from "@/platform/caseLibrary";
import { casePlacing } from "@/platform/casePlacing";
import { NETWORK_NOTES, PGLIB_PAPER } from "@/platform/networkNotes";
import { breadcrumbs } from "@/components/PageData";
import { pageTitle, SITE_URL } from "@/site";

type Params = { params: Promise<{ id: string }> };

/** Rows of a table; the files have all of them. */
const ROWS = 300;

export const dynamicParams = false;

export async function generateStaticParams() {
  return (await caseIndex()).map(({ id }) => ({ id }));
}

/** "a, b and c" */
const list = (items: string[]) => items.join(", ").replace(/, ([^,]*)$/, " and $1");

/** 380, 20 or 12.66 */
const kilovolts = (kv: number) => String(Number(kv.toFixed(2)));

const count = (n: number, one: string, many = `${one}s`) => `${fmt(n, 0)} ${n === 1 ? one : many}`;

function facts(net: NetworkDoc) {
  const transformers = net.branches.filter((b) => b.kind === "transformer").length;
  const levels = [...new Set(net.buses.map((b) => b.base_kv ?? 0).filter((kv) => kv > 1))].sort((a, b) => b - a);
  const load = net.loads.filter((l) => l.in_service !== false).reduce((a, l) => a + l.p_mw, 0);
  const generation = net.generators.filter((g) => g.in_service !== false).reduce((a, g) => a + (g.p_mw ?? 0), 0);
  return { generation, transformers, lines: net.branches.length - transformers, levels, load };
}

function sentence(net: NetworkDoc): string {
  const f = facts(net);
  const kv = f.levels.length > 0 && f.levels.length <= 6 ? ` at ${list(f.levels.map((l) => kilovolts(l)))} kV` : "";
  return `${count(net.buses.length, "bus", "buses")}${kv}, ${count(f.lines, "line")}, ${f.transformers ? `${count(f.transformers, "transformer")}, ` : ""}${count(net.generators.length, "generator")} and ${fmt(f.load, powerDigits(f.load))} MW of load.`;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const meta = (await caseIndex()).find((c) => c.id === id);
  const net = await caseNetwork(id);
  if (!meta || !net) return { title: "Network not found" };
  return {
    title: pageTitle(`${caseTitle(meta)}: data and power flow`),
    description: `${caseTitle(meta)}: ${sentence(net)} Bus and branch data, solved AC power flow, and downloads as MATPOWER, PSS/E RAW, JSON and CSV.`,
    alternates: { canonical: `/engineer/networks/${id}` },
  };
}

/** For search engines that index datasets: https://schema.org/Dataset */
function dataset(c: CaseMeta, net: NetworkDoc, about: string, cite: string[]) {
  const licence = caseLicence(c);
  const file = (name: string, type: string, title: string) => ({ "@type": "DataDownload", name: title, encodingFormat: type, contentUrl: `${SITE_URL}/cases/${name}` });
  return {
    "@type": "Dataset",
    name: caseTitle(c),
    alternateName: net.name,
    description: `${sentence(net)} ${about}`,
    url: `${SITE_URL}/engineer/networks/${c.id}`,
    license: licence.url,
    creditText: licence.attribution.join("; "),
    citation: cite,
    isAccessibleForFree: true,
    ...(c.buses <= PRINT_BUSES && { image: `${SITE_URL}/engineer/networks/${c.id}/diagram.svg` }),
    keywords: ["power flow", "test case", "electricity grid", `${net.buses.length} buses`, "MATPOWER", "PSS/E"],
    distribution: [
      file(`${c.id}.m`, "text/x-matlab", "MATPOWER case"),
      file(`${c.id}.raw`, "text/plain", "PSS/E RAW file, version 33"),
      file(`${c.id}.json`, "application/json", "openflux.network document"),
      ...(c.dispatch ? [file(`${c.id}-buses.csv`, "text/csv", "Bus voltages of the AC power flow"), file(`${c.id}-branches.csv`, "text/csv", "Branch flows of the AC power flow")] : []),
    ],
  };
}

export default async function NetworkPage({ params }: Params) {
  const { id } = await params;
  const cases = await caseIndex();
  const c = cases.find((x) => x.id === id);
  const net = await caseNetwork(id);
  if (!c || !net) notFound();
  const solution = await caseSolution(c);
  const s = solution?.summary;
  const pglib = c.license === "CC-BY-4.0";
  const note = NETWORK_NOTES[id];
  const about = note?.about ?? c.reason ?? "";
  const cite = [...(note?.cite ?? []), ...(pglib ? [PGLIB_PAPER] : [])];
  const licence = caseLicence(c);
  const f = facts(net);
  const digits = powerDigits(f.load) + 1;
  const balanced = c.dispatch === "balanced";
  const link = (path: string, query = "") => `/engineer/${path}?case=${id}${query}${balanced ? "&balance=1" : ""}`;

  const diagram = c.buses <= PRINT_BUSES ? caseDiagram(c, net) : null;

  const at = (list: { bus: number; p_mw?: number; in_service?: boolean }[]) => {
    const sums = new Map<number, number>();
    for (const x of list) if (x.in_service !== false) sums.set(x.bus, (sums.get(x.bus) ?? 0) + (x.p_mw ?? 0));
    return sums;
  };
  const loads = at(net.loads);
  // The neighbours in a list by size, so every network is linked from others.
  const bySize = cases.toSorted((a, b) => a.buses - b.buses || a.id.localeCompare(b.id));
  const place = bySize.findIndex((x) => x.id === id);
  const first = Math.max(0, Math.min(place - 2, bySize.length - 5));
  const similar = bySize.slice(first, first + 5).filter((x) => x.id !== id);
  const reactive = at(net.loads.map((l) => ({ ...l, p_mw: l.q_mvar })));
  const generators = at(net.generators);
  const voltages = new Map(solution?.buses?.map((b) => [b.id, b]));

  return (
    <>
      <StructuredData data={{ "@graph": [breadcrumbs({ name: "Engineer", path: "/engineer" }, { name: "Test networks", path: "/engineer/networks" }, { name: caseTitle(c), path: `/engineer/networks/${id}` }), dataset(c, net, about, cite)] }} />
      <PageHead title={caseTitle(c)} lead={sentence(net)}>
        <Link className="btn primary" href={link("grid")}>
          Open in the workbench
        </Link>
        <a className="btn" href={`/cases/${id}.m`} download>
          MATPOWER file
        </a>
        <a className="btn" href={`/cases/${id}.raw`} download>
          PSS/E file
        </a>
      </PageHead>
      <div className="content network-page">
        <div className="network-top">
          <div className="prose">
            <p>{about}</p>
            {s && (
              <p>
                {balanced
                  ? `The generators in the file are set to ${fmt(f.generation, 0)} MW for ${fmt(f.load, 0)} MW of load, and the AC power flow has no solution with that. With the difference shared over all generators it has one, shown here: `
                  : "The AC power flow with the set points of the file: "}
                losses of {fmt(s.branch_losses_mw, digits)} MW, voltages from {fmt(s.vm_min_pu, 3)} to {fmt(s.vm_max_pu, 3)} pu and{" "}
                {s.overloaded_branches ? `${count(s.overloaded_branches, "overloaded branch", "overloaded branches")}.` : "no overloaded branch."}
              </p>
            )}
            {!s && <p>The AC power flow has no solution with the set points of the file, nor with the generation balanced over all generators.</p>}
            {pglib && (
              <p>
                This is the version of the Power Grid Library, made for optimal power flow, with its own generator set points, limits and branch ratings. Voltages and flows
                therefore differ from solutions published for the original data.
                {/^pglib_case(14|30|57|118|300)_ieee$/.test(id) && (
                  <>
                    {" "}
                    A guide <Link href="/learn/guides/ieee-test-case-versions">compares the versions</Link>.
                  </>
                )}
                {ORIGINAL_CASES[id] && (
                  <>
                    {" "}
                    To compare with a textbook, open it <Link href={originalPath(id)}>with the original set points</Link>: losses of {fmt(ORIGINAL_CASES[id].losses, 2)} MW.
                    {id === "pglib_case14_ieee" && (
                      <>
                        {" "}
                        All values are in the guide <Link href="/learn/guides/ieee-14-bus">IEEE 14-bus power flow solution</Link>.
                      </>
                    )}
                  </>
                )}
              </p>
            )}
            <h2>Try it</h2>
            <ul>
              <li>
                <Link href={link("grid")}>Solve and change it</Link>: take lines out, scale the load, move generation
              </li>
              {note?.example && (
                <li>
                  <Link href={link("grid", note.example.query)}>{note.example.link}</Link>
                  {note.example.text}
                </li>
              )}
              <li>
                <Link href={link("lab", "&experiment=n-1&run=1")}>Screen every outage</Link> (N-1)
              </li>
              <li>
                <Link href={link("lab", "&experiment=maximum-loading&run=1")}>Find its maximum loading</Link> and the PV curve
              </li>
              {c.buses <= PLAY_BUSES && (
                <li>
                  <Link href={link("lab", "&experiment=load-profile&run=1")}>Run a year of hours</Link> with a synthetic load profile
                </li>
              )}
            </ul>
            <h2>Download</h2>
            <ul>
              <li>
                <a href={`/cases/${id}.m`} download>{`${id}.m`}</a>: the {c.tier === "distribution" ? "" : "original "}MATPOWER case
              </li>
              <li>
                <a href={`/cases/${id}.raw`} download>{`${id}.raw`}</a>: PSS/E RAW data, version 33 (<Link href="/learn/guides/matpower-to-psse">what is written in another way</Link>)
              </li>
              <li>
                <a href={`/cases/${id}.json`} download>{`${id}.json`}</a>: the network as OpenFlux JSON
              </li>
              {solution && (
                <li>
                  <a href={`/cases/${id}-buses.csv`} download>Bus voltages</a> and{" "}
                  <a href={`/cases/${id}-branches.csv`} download>branch flows</a> of the power flow as CSV
                </li>
              )}
            </ul>
          </div>
          {net.buses.length <= PLAY_BUSES ? (
            <NetworkPlay caseId={id} title={caseTitle(c)} placing={casePlacing(id, net)} balance={balanced} site={SITE_URL} />
          ) : (
            <NetworkSketch placing={casePlacing(id, net)} label={`Diagram of the ${caseTitle(c)}: buses as dots, generators marked, arranged by a computer rather than by location.`} />
          )}
        </div>

        {diagram && (
          <section aria-labelledby="diagram">
            <h2 id="diagram">Diagram for a report or slide</h2>
            <p>
              <a href={`/engineer/networks/${id}/diagram.svg`} download={`${id}-diagram.svg`}>
                Download as SVG
              </a>
              , which Word, PowerPoint and Inkscape open. Use it freely with the credit in it. To move buses or show voltages and flows, open the network{" "}
              <Link href={link("grid")}>in the workbench</Link> and choose Export.
            </p>
            {/* An SVG needs no other sizes. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="network-diagram" src={`/engineer/networks/${id}/diagram.svg`} width={diagram.width} height={diagram.height} loading="lazy" alt={`Diagram of the ${caseTitle(c)} with numbered buses: ${sentence(net)}`} />
          </section>
        )}

        <section aria-labelledby="buses">
          <h2 id="buses">Buses</h2>
          {net.buses.length > ROWS && <p>The first {ROWS} of {fmt(net.buses.length, 0)}; the files have all of them.</p>}
          <div className="table-wrap network-table" tabIndex={0} role="region" aria-labelledby="buses">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Bus</th>
                  <th scope="col">Type</th>
                  <th scope="col" className="r">Base kV</th>
                  <th scope="col" className="r">Load MW</th>
                  <th scope="col" className="r">Load Mvar</th>
                  <th scope="col" className="r">Generation in file MW</th>
                  <th scope="col" className="r">V pu</th>
                  <th scope="col" className="r">Angle °</th>
                </tr>
              </thead>
              <tbody>
                {net.buses.slice(0, ROWS).map((b) => {
                  const v = b.kind === "isolated" ? undefined : voltages.get(b.id);
                  return (
                    <tr key={b.id}>
                      <td>{b.id}</td>
                      <td>{b.kind}</td>
                      <td className="r">{b.base_kv ? kilovolts(b.base_kv) : ""}</td>
                      <td className="r">{loads.has(b.id) ? fmt(loads.get(b.id), digits) : ""}</td>
                      <td className="r">{reactive.has(b.id) ? fmt(reactive.get(b.id), digits) : ""}</td>
                      <td className="r">{generators.has(b.id) ? fmt(generators.get(b.id), digits) : ""}</td>
                      <td className="r">{v ? fmt(v.vm_pu, 4) : ""}</td>
                      <td className="r">{v ? fmt(v.va_deg, 2) : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="branches">
          <h2 id="branches">Lines and transformers</h2>
          <p>
            Impedances in per unit on {fmt(net.base_mva, 0)} MVA{solution ? "; the flow enters at the first bus" : ""}.
            {net.branches.length > ROWS && ` The first ${ROWS} of ${fmt(net.branches.length, 0)}.`}
          </p>
          <div className="table-wrap network-table" tabIndex={0} role="region" aria-labelledby="branches">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col" className="r">#</th>
                  <th scope="col">From–to</th>
                  <th scope="col">Kind</th>
                  <th scope="col" className="r">r</th>
                  <th scope="col" className="r">x</th>
                  <th scope="col" className="r">b</th>
                  <th scope="col" className="r">Tap</th>
                  <th scope="col" className="r">Rating MVA</th>
                  <th scope="col" className="r">Flow MW</th>
                  <th scope="col" className="r">Loading %</th>
                </tr>
              </thead>
              <tbody>
                {net.branches.slice(0, ROWS).map((b, i) => {
                  const flow = b.in_service === false ? undefined : solution?.branches?.[i];
                  return (
                    <tr key={i}>
                      <td className="r">{i + 1}</td>
                      <td>{`${b.from}–${b.to}`}</td>
                      <td>{b.in_service === false ? "out of service" : b.kind}</td>
                      <td className="r">{b.r_pu}</td>
                      <td className="r">{b.x_pu}</td>
                      <td className="r">{b.b_pu ?? 0}</td>
                      <td className="r">{(b.tap_ratio ?? 1) !== 1 ? b.tap_ratio : ""}</td>
                      <td className="r">{b.rate_a_mva ? fmt(b.rate_a_mva, 0) : ""}</td>
                      <td className="r">{flow ? fmt(flow.p_from_mw, digits) : ""}</td>
                      <td className={(flow?.loading_percent ?? 0) > 100 ? "r bad" : "r"}>{flow?.loading_percent != null ? fmt(flow.loading_percent, 0) : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="prose" aria-labelledby="source">
          <h2 id="source">Source and licence</h2>
          <p>
            {licence.url ? <a href={licence.url}>{licence.name}</a> : licence.name}. {licence.attribution.join("; ")}. {c.tier === "distribution" ? licence.changes : "The MATPOWER file is unchanged; the RAW and JSON files are conversions."}
          </p>
          {cite.length > 0 && (
            <>
              <p>When you publish results, cite:</p>
              <ul>
                {cite.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="prose" aria-labelledby="similar">
          <h2 id="similar">Networks of a similar size</h2>
          <ul>
            {similar.map((x) => (
              <li key={x.id}>
                <Link href={`/engineer/networks/${x.id}`}>{caseTitle(x)}</Link>: {fmt(x.buses, 0)} buses, {fmt(x.branches, 0)} branches
              </li>
            ))}
          </ul>
          <p>
            <Link href="/engineer/networks">All test networks</Link>
          </p>
        </section>
      </div>
    </>
  );
}
