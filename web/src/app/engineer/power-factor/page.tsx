import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { correct } from "@/engine/powerFactor";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { PowerFactorTool } from "@/views/PowerFactorTool";

export const metadata = pageMetadata("/engineer/power-factor");

const NOW = [0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9];
const TARGETS = [0.9, 0.95, 0.98, 1];
const kvarPerKw = (now: number, target: number) => (target > now ? correct({ kw: 1, v: 400, now, target, hz: 50, phases: 3 }).kvar.toFixed(3) : "");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/power-factor" />
      <PageHead title="Power factor correction calculator" lead="The capacitors that raise the power factor of a load, in kvar and in µF, and what they save in current and losses." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <PowerFactorTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            A motor takes active power, which does work, and reactive power, which goes back and forth. Both need current. Capacitors beside the motor supply the reactive power, so it no longer has to come through the cable. The active power stays the same:
          </p>
          <TeX display math={String.raw`Q_c = P\,(\tan\varphi_1 - \tan\varphi_2)`} />
          <p>
            For three phases, with <TeX math="V" /> between the lines:
          </p>
          <TeX display math={String.raw`C_\Delta = \frac{Q_c}{3 \cdot 2\pi f\,V^2}, \qquad C_Y = 3\,C_\Delta`} />
          <p>The last steps to 1 need many capacitors and save little current, as the table shows. That is why targets are often about 0.95.</p>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Table: kvar for each kW</h2>
          <p>The power factor now is in the first column, the one that is wanted in the top row. Multiply by the active power in kW.</p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Capacitors for each kW">
            <table>
              <thead>
                <tr>
                  <th scope="col">cos φ</th>
                  {TARGETS.map((target) => (
                    <th key={target} scope="col">
                      {target}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {NOW.map((now) => (
                  <tr key={now}>
                    <th scope="row">{now}</th>
                    {TARGETS.map((target) => (
                      <td key={target}>{kvarPerKw(now, target)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>For example, a load of 100 kW from 0.75 to 0.95: 100 × 0.553 = 55.3 kvar.</p>
        </section>
        <section className="prose" aria-labelledby="input">
          <h2 id="input">If your data looks different</h2>
          <ul>
            <li>
              Apparent power in kVA: multiply it by the power factor to get kW.
            </li>
            <li>
              Reactive power instead of a power factor: <TeX math={String.raw`\cos\varphi = P / \sqrt{P^2 + Q^2}`} />.
            </li>
            <li>The power on the plate of a motor is what its shaft gives. Divide it by the efficiency to get what it takes.</li>
            <li>One phase: enter the voltage across the load. The capacitor goes in parallel with it.</li>
          </ul>
          <p>
            This is the size for sine-shaped currents at one load. With variable-speed drives or other power electronics nearby, capacitors and the supply can resonate at a harmonic. Check that before installing any. And when the load drops, capacitors that stay on make the current lead, so real banks switch in steps.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/power-factor" />
            </li>
            <li>
              Why reactive power also lowers the voltage: <Link href="/learn/power-flow-fundamentals/three-phase">three-phase power and voltage drop</Link>.
            </li>
            <li>
              What a leading or lagging load does at the end of a line: <Link href="/engineer/transmission-line">the transmission line calculator</Link>.
            </li>
          </ul>
          <p>
            It gives the answers of{" "}
            <a href="https://eng.libretexts.org/Bookshelves/Electrical_Engineering/Electronics/AC_Electrical_Circuit_Analysis%3A_A_Practical_Approach_(Fiore)/09%3A_Polyphase_Power/9.4%3A_Power_Factor_Correction">an example in an open textbook</a>. The <a href={`${REPO_URL}/blob/main/web/src/engine/powerFactor.test.ts`}>tests</a> also connect the capacitors to the load and calculate the current again. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="power-factor" />
      </div>
    </>
  );
}
