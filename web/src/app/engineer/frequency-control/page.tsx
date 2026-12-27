import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { firstSlope, overTime, type Grid } from "@/engine/frequency";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { FrequencyTool } from "@/views/FrequencyTool";

export const metadata = pageMetadata("/engineer/frequency-control");

const DROOPS = [2, 3, 4, 5, 6, 8];
/** The grid the calculator starts with, with another inertia. */
const grid = (inertia: number): Grid => ({ hz: 50, change: 30, damping: 1, inertia, governor: 0.2, turbine: 0.5, units: [{ rated: 100, output: 50, droop: 4 }, { rated: 200, output: 100, droop: 5 }] });
const INERTIAS = [2, 3, 4, 5, 6, 8].map((h) => ({ h, slope: -firstSlope(grid(h)), lowest: 50 + Math.min(...overTime(grid(h), 20, 2000).map((s) => s.df)) }));

export default function Page() {
  return (
    <>
      <PageData href="/engineer/frequency-control" />
      <PageHead title="Frequency control" lead="What the frequency does when load is switched on or a power plant trips: the first drop, the lowest point, and where the droop of the generators stops it." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <FrequencyTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            When the load grows, the extra power first comes from the rotating masses, so they slow down. The more energy they hold, the slower the frequency falls. With the inertia constant <TeX math="H" /> on the sum <TeX math="S" /> of the ratings:
          </p>
          <TeX display math={String.raw`\frac{2HS}{f_0}\,\frac{d\,\Delta f}{dt} = \sum \Delta P_m - \Delta P_L - D\,\Delta f`} />
          <p>
            The governor of each generator sees the frequency fall and opens the valve. Its droop <TeX math="R" /> says how much: with 5 %, a drop of 5 % would take the generator from zero to its rated power. The valve and the turbine take time, so the frequency first goes too low and then comes back. It settles where the powers are equal:
          </p>
          <TeX display math={String.raw`\Delta f = \frac{-\Delta P_L}{\sum \frac{P_\text{rated}}{R f_0} + D}`} />
          <p>
            Generators with the same droop share the load in proportion to their ratings. That is why the droop is in percent, and why it is not zero: without droop, two governors would each try to hold the frequency, and work against each other.
          </p>
          <p>
            <TeX math="D" /> is the help of the load: some motors take less power when they turn slower.
          </p>
        </section>
        <section className="prose" aria-labelledby="inertia">
          <h2 id="inertia">Table: what inertia changes</h2>
          <p>The two generators above, with 30 MW more load. Where the frequency settles does not depend on the inertia. How fast and how deep it falls does.</p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Lowest frequency by inertia">
            <table>
              <thead>
                <tr>
                  <th scope="col">H, s</th>
                  <th scope="col">First drop, Hz/s</th>
                  <th scope="col">Lowest, Hz</th>
                </tr>
              </thead>
              <tbody>
                {INERTIAS.map((r) => (
                  <tr key={r.h}>
                    <th scope="row">{r.h}</th>
                    <td>{r.slope.toFixed(2)}</td>
                    <td>{r.lowest.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Table: droop in megawatts</h2>
          <p>How much more a generator of 100 MW gives when the frequency is 0.1 Hz lower. For another size, scale it.</p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Response by droop">
            <table>
              <thead>
                <tr>
                  <th scope="col">Droop</th>
                  <th scope="col">50 Hz</th>
                  <th scope="col">60 Hz</th>
                </tr>
              </thead>
              <tbody>
                {DROOPS.map((r) => (
                  <tr key={r}>
                    <th scope="row">{r} %</th>
                    {[50, 60].map((hz) => (
                      <td key={hz}>{((0.1 * 100 * 100) / (r * hz)).toFixed(2)} MW</td>
                    ))}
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
              <strong>Change of the load:</strong> above zero for more load, below zero for less. A power plant that trips is like more load; take it out of the inertia too.
            </li>
            <li>
              <strong>More than two generators:</strong> add those with the same droop together. A generator that does not take part in the control has a very large droop, such as 10,000 %.
            </li>
            <li>
              <strong>Inertia constant:</strong> the seconds for which the rotating masses could give the rated power. Wind turbines and solar panels behind converters add none by themselves.
            </li>
          </ul>
          <p>
            The model has one frequency for the whole grid and one time constant for each governor and turbine. A steam turbine with reheat or a hydro turbine is slower, and its lowest point is deeper. It is for learning.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/frequency-control" />
            </li>
            <li>
              Simulate it yourself, with secondary control and two areas: <Link href="/learn/guides/frequency-control-python">load frequency control in Python</Link>.
            </li>
            <li>
              The same sharing in a power flow, with losses: <Link href="/learn/guides/distributed-slack-python">a distributed slack</Link>.
            </li>
            <li>
              When a generator loses synchronism instead: <Link href="/engineer/transient-stability">critical clearing time</Link>.
            </li>
            <li>
              What the generators should give after that: <Link href="/engineer/economic-dispatch">economic dispatch</Link>.
            </li>
          </ul>
          <p>
            The <a href={`${REPO_URL}/blob/main/web/src/engine/frequency.test.ts`}>tests</a> compare it with <a href="https://www.engineeringdevotion.com/electric-power-systems/lecture/chapter-33-load-frequency-control-and-automatic-generation-control.html">two worked examples</a> for where the frequency settles, and with <a href="https://tijer.org/tijer/papers/TIJER1708005.pdf">a published transfer function</a>, computed with SciPy, for the course over time. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="frequency-control" />
      </div>
    </>
  );
}
