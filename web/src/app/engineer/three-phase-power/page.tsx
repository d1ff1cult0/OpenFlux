import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { powerOf } from "@/engine/threePhase";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { LoadImpedanceCalculator, LoadPowerCalculator } from "@/views/ThreePhaseTool";

export const metadata = pageMetadata("/engineer/three-phase-power");

const LOADS = [1.5, 2.2, 3, 4, 5.5, 7.5, 11, 15, 22, 30, 45, 55, 75, 110];
const FACTORS = [0.8, 0.85, 0.9, 1];
const amps = (load: number, pf: number) => powerOf({ v: 400, load, known: "kw", pf, leading: false, phases: 3 }).amps.toPrecision(3);

export default function Page() {
  return (
    <>
      <PageData href="/engineer/three-phase-power" />
      <PageHead title="Three-phase power calculator" lead="From kW to ampere and back, with kvar and kVA, and what one phase of the load sees in star and in delta." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="From power or current">
          <LoadPowerCalculator />
        </section>
        <section aria-labelledby="impedance">
          <h2 id="impedance">From an impedance in star or delta</h2>
          <LoadImpedanceCalculator />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            With <TeX math="V" /> between two lines, <TeX math="I" /> in each line, and the power of the three phases together:
          </p>
          <TeX display math={String.raw`P = \sqrt{3}\,V I \cos\varphi, \qquad Q = \sqrt{3}\,V I \sin\varphi, \qquad S = \sqrt{3}\,V I`} />
          <p>These hold for star and for delta. The difference is inside the load:</p>
          <TeX display math={String.raw`\text{star: } V_\text{phase} = \frac{V}{\sqrt{3}},\; I_\text{phase} = I \qquad \text{delta: } V_\text{phase} = V,\; I_\text{phase} = \frac{I}{\sqrt{3}}`} />
          <p>
            Both have one <TeX math={String.raw`\sqrt{3}`} />, so the power formula is the same. But the same three impedances take three times the power in delta. That is why a motor can start in star, with a third of the current, and then run in delta.
          </p>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Table: kW to ampere at 400 V</h2>
          <p>Current in each line of a three-phase load, by the active power it takes (first column, kW) and its power factor (top row).</p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Current by power at 400 V">
            <table>
              <thead>
                <tr>
                  <th scope="col">kW, cos φ</th>
                  {FACTORS.map((pf) => (
                    <th key={pf} scope="col">
                      {pf}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {LOADS.map((kw) => (
                  <tr key={kw}>
                    <th scope="row">{kw}</th>
                    {FACTORS.map((pf) => (
                      <td key={pf}>{amps(kw, pf)} A</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>At another voltage, multiply by 400 and divide by that voltage. At 230 V between the lines, for example, the current is 1.74 times as high.</p>
        </section>
        <section className="prose" aria-labelledby="input">
          <h2 id="input">If your data looks different</h2>
          <ul>
            <li>
              Voltage between a line and neutral, such as 230 V: multiply it by <TeX math={String.raw`\sqrt{3}`} /> for three phases, which gives 400 V.
            </li>
            <li>The power on the plate of a motor is what its shaft gives. Divide it by the efficiency to get what it takes. One hp is 0.746 kW.</li>
            <li>
              Reactive power instead of a power factor: <TeX math={String.raw`\cos\varphi = P / \sqrt{P^2 + Q^2}`} />.
            </li>
            <li>A capacitor has a negative reactance.</li>
            <li>
              Phases with different currents: <Link href="/engineer/symmetrical-components">symmetrical components</Link>. These formulas are for a balanced load.
            </li>
          </ul>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/three-phase-power" />
            </li>
            <li>
              Where the formulas come from: <Link href="/learn/power-flow-fundamentals/three-phase">three-phase power and voltage drop</Link>.
            </li>
            <li>
              The cable for this current: <Link href="/engineer/voltage-drop">voltage drop in a cable</Link>.
            </li>
            <li>
              Less current for the same power: <Link href="/engineer/power-factor">power factor correction</Link>.
            </li>
          </ul>
          <p>
            It gives the answers of{" "}
            <a href="https://eng.libretexts.org/Bookshelves/Electrical_Engineering/Electronics/AC_Electrical_Circuit_Analysis%3A_A_Practical_Approach_(Fiore)/09%3A_Polyphase_Power/9.3%3A_Three-Phase_Connections">five examples in an open textbook</a>. The <a href={`${REPO_URL}/blob/main/web/src/engine/threePhase.test.ts`}>tests</a> also calculate the three phases with phasors. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="three-phase-power" />
      </div>
    </>
  );
}
