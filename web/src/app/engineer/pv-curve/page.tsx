import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { nose } from "@/engine/voltageStability";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { PvCurveTool } from "@/views/PvCurveTool";

export const metadata = pageMetadata("/engineer/pv-curve");

const FACTORS: [string, number, boolean][] = [["0.8 lagging", 0.8, false], ["0.9 lagging", 0.9, false], ["0.95 lagging", 0.95, false], ["1", 1, false], ["0.95 leading", 0.95, true], ["0.9 leading", 0.9, true]];
/** Of 1 kV behind 1 Ω: what stands before E²/X, and the voltage in per unit. */
const lossless = (pf: number, leading: boolean) => nose({ kv: 1, r: 0, x: 1, pf, leading, mvar: 0 });
const LAB = "/engineer/lab?case=pglib_case118_ieee&experiment=maximum-loading&direction=load_and_generation&run=1";

export default function Page() {
  return (
    <>
      <PageData href="/engineer/pv-curve" />
      <PageHead title="PV curve calculator" lead="How the voltage falls when the load at the end of a line grows, the largest load the line can carry, and how far away that is." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <PvCurveTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            A source with a constant voltage <TeX math="E" /> feeds a load <TeX math="S" /> with a constant power factor, through a line <TeX math="R + jX" />. All voltages are between lines and the power is that of three phases. The voltage at the load follows from:
          </p>
          <TeX display math={String.raw`V^4 + \left(2S\,(R\cos\varphi + X\sin\varphi) - E^2\right)V^2 + Z^2S^2 = 0`} />
          <p>
            For a small load there are two solutions. The high one is where the network runs. When the load grows they move towards each other, and at the nose of the curve they meet:
          </p>
          <TeX display math={String.raw`S_\text{max} = \frac{E^2}{2\,(Z + R\cos\varphi + X\sin\varphi)}, \qquad V = \sqrt{Z\,S_\text{max}}`} />
          <p>
            Beyond it there is no voltage at which the line can carry the load. When demand in a real network goes there, the voltage collapses. With a lagging current <TeX math={String.raw`\sin\varphi`} /> is positive, with a leading one it is negative.
          </p>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Table: the nose without resistance</h2>
          <p>
            With <TeX math="R = 0" /> the largest load is a factor times <TeX math="E^2/X" />, and the voltage at the nose depends on the power factor only.
          </p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Largest load without resistance">
            <table>
              <thead>
                <tr>
                  <th scope="col">Power factor</th>
                  <th scope="col">Largest load, times E²/X</th>
                  <th scope="col">Voltage at the nose</th>
                </tr>
              </thead>
              <tbody>
                {FACTORS.map(([name, pf, leading]) => {
                  const n = lossless(pf, leading);
                  return (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      <td>{n.mw.toFixed(3)}</td>
                      <td>{n.kv.toFixed(3)} pu</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p>For example, 110 kV behind 40 Ω with a power factor of 1: 0.5 × 110² / 40 = 151 MW, at 0.707 pu.</p>
        </section>
        <section className="prose" aria-labelledby="read">
          <h2 id="read">What the curve tells</h2>
          <ul>
            <li>
              <strong>The voltage is a poor warning.</strong> Capacitors raise the whole curve, also at the nose. A network with many of them can have a normal voltage and still be close to collapse. Look at the margin in MW.
            </li>
            <li>
              <strong>The limit on the voltage usually comes first.</strong> The calculator gives the load at which the voltage reaches the lowest one you allow.
            </li>
            <li>
              <strong>The current may be the limit before that.</strong> Compare it with what the line can carry. Short lines are limited by heat, long ones by voltage.
            </li>
            <li>
              <strong>The load is a constant power here.</strong> Lamps and heaters take less when the voltage falls, which helps. Tap changers bring their voltage back, and with it the load.
            </li>
          </ul>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              A whole network: <Link href={LAB}>the PV curve of the IEEE 118-bus system</Link>, or of <Link href="/engineer/lab?experiment=maximum-loading">your own file</Link>, in the Simulation lab.
            </li>
            <li>
              In Python: <Link href="/learn/guides/pv-curve">PV curve and maximum loading</Link> and <Link href="/learn/guides/qv-curve-python">QV curve and reactive margin</Link>.
            </li>
            <li>
              <PracticeFor href="/engineer/pv-curve" />
            </li>
            <li>
              The theory: <Link href="/learn/power-flow-fundamentals/security">security and voltage collapse</Link>.
            </li>
          </ul>
          <p>
            The <a href={`${REPO_URL}/blob/main/web/src/engine/voltageStability.test.ts`}>tests</a> compare it with the continuation power flow of OpenFlux, which finds the nose in another way, and calculate the source back from every voltage. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="pv-curve" />
      </div>
    </>
  );
}
