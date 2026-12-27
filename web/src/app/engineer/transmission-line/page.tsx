import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { TransmissionTool } from "@/views/TransmissionTool";

export const metadata = pageMetadata("/engineer/transmission-line");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/transmission-line" />
      <PageHead title="Transmission line calculator" lead="Voltage, current, regulation and efficiency at the sending end, from the load at the other end of a three-phase line. With the short, medium and long line models side by side." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <TransmissionTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            Per phase, with <TeX math="Z = (r + jx)\,\ell" /> and <TeX math="Y = jb\,\ell" /> of the whole line. The voltage at the load is the reference, and its current is{" "}
            <TeX math={String.raw`I_R = \dfrac{P}{\sqrt{3}\,V_R \cos\varphi}`} />, behind the voltage if it lags. Then
          </p>
          <TeX display math={String.raw`V_S = A\,V_R + B\,I_R, \qquad I_S = C\,V_R + D\,I_R`} />
          <div className="transmission-scroll formulas" tabIndex={0} role="region" aria-label="Constants of the line models">
          <table>
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">
                  <TeX math="A = D" />
                </th>
                <th scope="col">
                  <TeX math="B" />
                </th>
                <th scope="col">
                  <TeX math="C" />
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Short: no capacitance</th>
                <td>
                  <TeX math="1" />
                </td>
                <td>
                  <TeX math="Z" />
                </td>
                <td>
                  <TeX math="0" />
                </td>
              </tr>
              <tr>
                <th scope="row">Medium: half of Y at each end</th>
                <td>
                  <TeX math="1 + ZY/2" />
                </td>
                <td>
                  <TeX math="Z" />
                </td>
                <td>
                  <TeX math="Y(1 + ZY/4)" />
                </td>
              </tr>
              <tr>
                <th scope="row">Long: evenly spread</th>
                <td>
                  <TeX math={String.raw`\cosh\gamma\ell`} />
                </td>
                <td>
                  <TeX math={String.raw`Z_c \sinh\gamma\ell`} />
                </td>
                <td>
                  <TeX math={String.raw`\sinh(\gamma\ell)/Z_c`} />
                </td>
              </tr>
            </tbody>
          </table>
          </div>
          <p>
            with <TeX math={String.raw`\gamma\ell = \sqrt{ZY}`} /> and <TeX math={String.raw`Z_c = \sqrt{Z/Y}`} />. Textbooks often use the short model up to 80 km and the medium one up to
            250 km. The calculator shows how much that matters for your line.
          </p>
          <p>
            The voltage regulation is how much the voltage at the load rises when it is switched off and the sending end stays the same:
          </p>
          <TeX display math={String.raw`\frac{|V_S|/|A| - |V_R|}{|V_R|} \times 100\ \%`} />
        </section>
        <section className="prose" aria-labelledby="input">
          <h2 id="input">If your data looks different</h2>
          <ul>
            <li>
              The positions of the conductors instead of the reactance: <Link href="/engineer/line-parameters">line parameters from the geometry</Link>.
            </li>
            <li>
              Capacitance instead of susceptance: <TeX math="b = 2\pi f\,C" />. For example, 9 nF/km at 50 Hz is 2.83 µS/km.
            </li>
            <li>Values of the whole line, in ohm and siemens: enter them with a length of 1 km. The calculation only uses the products.</li>
            <li>Miles: enter the length in miles and the values per mile, for the same reason.</li>
            <li>Apparent power: multiply it by the power factor to get the active power. The example has 150 MVA at 0.85.</li>
            <li>The voltage at the sending end is given instead: that is a load flow. Open the line in the workbench and change the voltage of bus 1.</li>
          </ul>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/transmission-line" />
            </li>
            <li>
              The same line in per unit, for a network file: <Link href="/engineer/per-unit">the per-unit calculator</Link>.
            </li>
            <li>
              Why a line without load raises the voltage, and what the natural load is: <Link href="/learn/power-flow-fundamentals/exercises">worked exercises</Link>.
            </li>
            <li>
              Several lines and loads: <Link href="/learn/guides/three-bus-load-flow">a 3-bus load flow, step by step</Link>.
            </li>
          </ul>
          <p>
            The example at the start is a{" "}
            <a href="https://www.site.uottawa.ca/~rhabash/ELG3311L10.pdf">published problem of the University of Ottawa</a>, with the resistance of
            0.12 Ω/km that its solution uses. For a short line the calculator gives its answers at all three power factors, up to the rounding there. The long line agrees with one in 2,000 small pieces; the <a href={`${REPO_URL}/blob/main/web/src/engine/transmission.test.ts`}>tests</a> have the numbers. Everything is calculated in your
            browser.
          </p>
        </section>
        <CalculatorEmbed id="transmission-line" />
      </div>
    </>
  );
}
