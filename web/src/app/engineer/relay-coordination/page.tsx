import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { CURVES, tripTime } from "@/engine/relay";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { RelayTool } from "@/views/RelayTool";

export const metadata = pageMetadata("/engineer/relay-coordination");

const MULTIPLES = [1.5, 2, 3, 4, 5, 6, 8, 10, 15, 20];
const curves = Object.values(CURVES);
const digits = (t: number) => (t >= 10 ? t.toFixed(1) : t.toFixed(2));

export default function Page() {
  return (
    <>
      <PageData href="/engineer/relay-coordination" />
      <PageHead title="Overcurrent relay coordination" lead="When an overcurrent relay trips, and the time multiplier that lets the relay behind it wait long enough, with the curves of IEC 60255 and IEEE C37.112." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <RelayTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>An inverse-time relay trips faster the more the current exceeds its pick-up current:</p>
          <TeX display math={String.raw`t = \mathrm{TMS}\left(\frac{a}{(I/I_s)^p - 1} + b\right)`} />
          <p>
            <TeX math="I_s" /> is the pick-up current, and TMS the time multiplier, on an IEEE relay the time dial. For the IEC curves <TeX math="b" /> is 0.
          </p>
          <p>
            Two relays in series see the same fault. The one nearest to it should trip, and the other only if that fails, so the second waits for the breaker of the first, plus a reserve for errors. That is the grading margin.
          </p>
          <p>
            With the same kind of curve, the two come closest at the largest fault current, and checking there is enough. With different curves they can come closer, or even cross, at a smaller current. The calculator checks every current from 1.05 times the pick-up current of relay 2.
          </p>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Table: trip time in seconds with a multiplier of 1</h2>
          <p>For another multiplier, multiply the time by it. The first column is the current divided by the pick-up current.</p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Trip time by current and curve">
            <table>
              <thead>
                <tr>
                  <th scope="col">I / I pick-up</th>
                  {curves.map((c) => (
                    <th key={c.name} scope="col">
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MULTIPLES.map((m) => (
                  <tr key={m}>
                    <th scope="row">{m}</th>
                    {curves.map((c) => (
                      <td key={c.name}>{digits(tripTime(c, 1, m))}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="prose" aria-labelledby="constants">
          <h2 id="constants">Table: constants of the curves</h2>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Constants of the curves">
            <table>
              <thead>
                <tr>
                  <th scope="col">Curve</th>
                  <th scope="col">a</th>
                  <th scope="col">p</th>
                  <th scope="col">b</th>
                </tr>
              </thead>
              <tbody>
                {curves.map((c) => (
                  <tr key={c.name}>
                    <th scope="row">{c.name}</th>
                    <td>{c.a}</td>
                    <td>{c.p}</td>
                    <td>{c.b}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="prose" aria-labelledby="input">
          <h2 id="input">What to fill in</h2>
          <ul>
            <li>
              <strong>Pick-up current:</strong> in the line, so the setting of the relay times the ratio of its current transformer. A setting of 1 A behind a 200/1 transformer is 200 A.
            </li>
            <li>
              <strong>Largest fault current:</strong> for a fault just behind relay 1, with everything in service that feeds it. The <Link href="/engineer/transformer-short-circuit">short-circuit calculator</Link> gives it for a transformer and a cable.
            </li>
            <li>
              <strong>Grading margin:</strong> 0.3 to 0.4 s is common. It covers the time of the breaker, the errors of both relays and their current transformers, and a reserve.
            </li>
          </ul>
          <p>
            It leaves out the load that relay 2 carries besides the fault, instantaneous stages, and the largest multiple up to which a relay follows its curve: many keep the same time above it. It is for learning and a first estimate. For the settings of a real network, follow the manual of the relay and the rules of the operator.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/relay-coordination" />
            </li>
            <li>
              More than two relays, also in a loop: <Link href="/learn/guides/relay-coordination-python">relay coordination in Python</Link>, as a linear program.
            </li>
            <li>
              Faults to ground and between two phases: <Link href="/engineer/short-circuit">the short-circuit calculator</Link>.
            </li>
            <li>
              How long a fault may last before a generator loses synchronism: <Link href="/engineer/transient-stability">critical clearing time</Link>.
            </li>
          </ul>
          <p>
            The <a href={`${REPO_URL}/blob/main/web/src/engine/relay.test.ts`}>tests</a> compare six curves with the trip times in <a href="https://www.gegridsolutions.com/products/manuals/f60/f60man-w1.pdf">a relay manual of GE</a> (tables 5-15 and 5-17). The long-time curve has the constants of <a href="https://library.e.abb.com/public/eccfd9ab4d23ca1dc125795f0042c8db/DAHandbook_Section_08p02_Relay_Coordination_757285_ENa.pdf">ABB&apos;s handbook on relay coordination</a>. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="relay-coordination" />
      </div>
    </>
  );
}
