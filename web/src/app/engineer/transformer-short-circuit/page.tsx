import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { pageMetadata, REPO_URL } from "@/site";
import { SupplyFaultTool } from "@/views/SupplyFaultTool";

export const metadata = pageMetadata("/engineer/transformer-short-circuit");

const SIZES = [50, 100, 160, 250, 400, 630, 800, 1000, 1250, 1600, 2000, 2500];
const rated = (kva: number) => kva / (Math.sqrt(3) * 0.4);

export default function Page() {
  return (
    <>
      <PageData href="/engineer/transformer-short-circuit" />
      <PageHead title="Short-circuit current behind a transformer" lead="The largest and the smallest short-circuit current at a distribution transformer and at the end of a cable, with the method of IEC 60909 and every step." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <SupplyFaultTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>The grid, the transformer and the cable are impedances in series. A short circuit leaves only those to limit the current:</p>
          <TeX display math={String.raw`I''_k = \frac{c\,V}{\sqrt{3}\,\sqrt{R^2 + X^2}}, \qquad i_p = \kappa\sqrt{2}\,I''_k`} />
          <p>
            The factor <TeX math="c" /> covers that the voltage before the fault is not known exactly. For the largest current it is 1.05 or 1.1, by the tolerance of the voltage; for the smallest, 0.95 or 0.9. The first peak is higher than <TeX math={String.raw`\sqrt{2}\,I''_k`} />, because the current starts with a direct part that dies out. The larger <TeX math="R/X" />, the faster it does.
          </p>
          <p>
            This holds for a network without loops, far from generators. Motors nearby add to the current in the first cycles, and are not in here.
          </p>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Table: short-circuit current by transformer size</h2>
          <p>
            A quick estimate at 400 V: the rated current divided by the short-circuit voltage, <TeX math={String.raw`I_n / u_k`} />. It leaves out the grid, which lowers the current, and the factor <TeX math="c" />, which raises it.
          </p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Short-circuit current by transformer size">
            <table>
              <thead>
                <tr>
                  <th scope="col">kVA</th>
                  <th scope="col">Rated</th>
                  <th scope="col">4 %</th>
                  <th scope="col">6 %</th>
                </tr>
              </thead>
              <tbody>
                {SIZES.map((kva) => (
                  <tr key={kva}>
                    <th scope="row">{kva}</th>
                    <td>{rated(kva).toFixed(0)} A</td>
                    <td>{(rated(kva) / 40).toFixed(1)} kA</td>
                    <td>{(rated(kva) / 60).toFixed(1)} kA</td>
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
              <strong>Grid:</strong> the operator of the medium-voltage grid can give its short-circuit power. For the smallest current, use the smallest value they give.
            </li>
            <li>
              <strong>Transformer:</strong> the rated power and the short-circuit voltage are on its plate. The load losses are in its datasheet, and matter little for the current at the transformer.
            </li>
            <li>
              <strong>Cables side by side:</strong> two of the same count as one of half the length.
            </li>
            <li>
              <strong>Temperature after the fault:</strong> a hot cable has more resistance. The limits are usually 160 °C for PVC and 250 °C for XLPE insulation.
            </li>
          </ul>
          <p>It is for learning and first estimates. For the design of an installation, follow the standard and the rules of your country.</p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              Practise it, with new numbers every time: <Link href="/learn/practice/short-circuit">three-phase short circuits</Link>.
            </li>
            <li>
              Faults to ground, sequence networks and more than one source: <Link href="/engineer/short-circuit">the short-circuit calculator</Link>.
            </li>
            <li>
              The settings of the relays that must switch it off: <Link href="/engineer/relay-coordination">overcurrent relay coordination</Link>.
            </li>
            <li>
              A whole network in code: <Link href="/learn/guides/short-circuit-python">short circuits in Python</Link>.
            </li>
            <li>
              The same cable in normal use: <Link href="/engineer/voltage-drop">voltage drop</Link>.
            </li>
          </ul>
          <p>
            The <a href={`${REPO_URL}/blob/main/web/src/engine/supplyFault.test.ts`}>tests</a> compare it with the IEC 60909 calculation of <a href="https://pandapower.readthedocs.io/en/latest/shortcircuit.html">pandapower</a> for four supplies from 100 to 2500 kVA. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="transformer-short-circuit" />
      </div>
    </>
  );
}
