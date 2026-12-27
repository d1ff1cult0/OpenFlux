import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { BaseCalculator, LineCalculator, TransformerCalculator } from "@/views/PerUnitTools";

export const metadata = pageMetadata("/engineer/per-unit");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/per-unit" />
      <PageHead
        title="Per-unit calculator"
        lead="From the datasheet of a line or transformer to the values of a network file, with a row for MATPOWER to copy."
      >
        <nav className="tool-group" aria-label="Calculators on this page">
          <a className="btn" href="#line">
            Line
          </a>
          <a className="btn" href="#transformer">
            Transformer
          </a>
          <a className="btn" href="#base">
            Change of base
          </a>
        </nav>
      </PageHead>
      <div className="content per-unit-page">
        <section aria-labelledby="line">
          <h2 id="line">Line or cable</h2>
          <LineCalculator />
          <div className="prose">
            <p>
              With the length <TeX math="\ell" />, <TeX math="n" /> parallel circuits and the values <TeX math="R'" />, <TeX math="X'" /> and <TeX math="C'" /> per kilometre:
            </p>
            <TeX
              display
              math={String.raw`Z_\text{base} = \frac{V_\text{base}^2}{S_\text{base}}, \qquad r + jx = \frac{(R' + jX')\,\ell}{n\,Z_\text{base}}, \qquad b = 2\pi f\,C'\,\ell\,n\,Z_\text{base}`}
            />
            <p>
              The rating is <TeX math={String.raw`\sqrt{3}\,V I n`} />. <TeX math="b" /> is the charging of the whole line; the network model puts half of it at each end. At the
              natural load, <TeX math={String.raw`V^2/\sqrt{X/B}`} />, a line consumes as much reactive power as it produces. For a long line, the page also gives the π-model
              that is exact at both ends.
            </p>
          </div>
        </section>

        <section aria-labelledby="transformer">
          <h2 id="transformer">Transformer</h2>
          <TransformerCalculator />
          <div className="prose">
            <p>
              The short-circuit test gives the impedance on the transformer&apos;s own rating. It then moves to the base of the network, here at the low side:
            </p>
            <TeX
              display
              math={String.raw`z = \frac{u_k}{100}, \qquad r = \frac{P_k}{S_n}, \qquad x = \sqrt{z^2 - r^2}, \qquad \text{each}\ \times \frac{S_\text{base}}{S_n}\left(\frac{V_{n,2}}{V_\text{base,2}}\right)^2`}
            />
            <TeX display math={String.raw`\text{tap ratio} = \frac{V_{n,1}\,(1 + \text{steps} \cdot \text{step size})}{V_\text{base,1}} \cdot \frac{V_\text{base,2}}{V_{n,2}}`} />
            <p>
              Put the high side at the first bus of the row, because the tap ratio belongs to that bus. The core is a shunt at the low side: enter Gs and Bs in the row of
              that bus, or leave them out in a rough study. The row has no phase shift. For a transformer with a vector group such as Dyn11, which matters where a network has
              loops with different groups, enter the angle yourself.
            </p>
          </div>
        </section>

        <section aria-labelledby="base">
          <h2 id="base">Change of base</h2>
          <BaseCalculator />
          <div className="prose">
            <p>
              The impedance in ohm stays the same, so the per-unit value changes with the base impedance. This also reads a value from a network file back in ohm.
            </p>
            <TeX
              display
              math={String.raw`z_\text{new} = z_\text{old}\,\frac{S_\text{new}}{S_\text{old}}\left(\frac{V_\text{old}}{V_\text{new}}\right)^2, \qquad Z = z_\text{old}\,\frac{V_\text{old}^2}{S_\text{old}}`}
            />
          </div>
        </section>

        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/per-unit" />
            </li>
            <li>
              You only know the tower and the conductor: <Link href="/engineer/line-parameters">line parameters from the geometry</Link>.
            </li>
            <li>
              A transformer from its open-circuit and short-circuit test: <Link href="/engineer/transformer-tests">the transformer calculator</Link>.
            </li>
            <li>
              Voltage drop, regulation and efficiency of the same line: <Link href="/engineer/transmission-line">the transmission line calculator</Link>.
            </li>
            <li>
              Why engineers calculate this way: <Link href="/learn/power-flow-fundamentals/per-unit">the lesson on the per-unit system</Link>, and{" "}
              <Link href="/learn/power-flow-fundamentals/network-model">the branch model with tap ratio</Link>.
            </li>
            <li>
              Use the values: press New in the <Link href="/engineer/grid">Grid workbench</Link> to build a network with them, or run <Link href="/learn/guides/matpower-without-matlab">a MATPOWER case without MATLAB</Link>.
            </li>
          </ul>
          <p>
            The results agree with those of pandapower for a line with two circuits and a transformer with other rated voltages and a tap; the{" "}
            <a href={`${REPO_URL}/blob/main/web/src/engine/parameters.test.ts`}>tests</a> have the numbers. The values at the start are examples, not data of a real line
            or transformer; the standard types come from pandapower. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="per-unit" />
      </div>
    </>
  );
}
