import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { SymmetricalTool } from "@/views/SymmetricalTool";

export const metadata = pageMetadata("/engineer/symmetrical-components");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/symmetrical-components" />
      <PageHead title="Symmetrical components calculator" lead="Three unbalanced voltages or currents as zero, positive and negative sequence, and back again, with the phasors and every step." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <SymmetricalTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            Any three phasors are the sum of three balanced sets. In the positive sequence the phases follow each other as a, b, c. In the negative sequence they follow as a, c, b. In the zero sequence all three are the same. With <TeX math={String.raw`a = 1\angle 120^\circ`} />, which turns a phasor by 120°:
          </p>
          <TeX
            display
            math={String.raw`\begin{bmatrix} V_0 \\ V_1 \\ V_2 \end{bmatrix} = \frac{1}{3} \begin{bmatrix} 1 & 1 & 1 \\ 1 & a & a^2 \\ 1 & a^2 & a \end{bmatrix} \begin{bmatrix} V_a \\ V_b \\ V_c \end{bmatrix}`}
          />
          <p>The components are those of phase a. The components of b and c have the same magnitudes at other angles, as the figures show.</p>
        </section>
        <section className="prose" aria-labelledby="meaning">
          <h2 id="meaning">What the numbers say</h2>
          <ul>
            <li>
              <strong>Only a positive sequence:</strong> the three phases are balanced.
            </li>
            <li>
              <strong>Negative sequence:</strong> a measure of unbalance. In a motor it makes a field that turns against the rotor and heats it.
            </li>
            <li>
              <strong>Zero sequence:</strong> only there if the three do not add up to zero, so if a current returns through the neutral or the earth. Voltages between lines never have it.
            </li>
            <li>
              <strong>Positive and negative swapped?</strong> Then the phases are in the order a, c, b. Swap b and c.
            </li>
          </ul>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/symmetrical-components" />
            </li>
            <li>
              What they are for: <Link href="/engineer/short-circuit">the short-circuit calculator</Link> connects the three sequence networks for every kind of fault.
            </li>
            <li>
              Move the phasors yourself in <Link href="/learn/power-flow-fundamentals/three-phase">the chapter on three-phase systems</Link>.
            </li>
            <li>
              The same in NumPy: <Link href="/learn/guides/short-circuit-python">short circuits in Python</Link>.
            </li>
          </ul>
          <p>
            It gives the voltages of <a href="https://library.e.abb.com/public/d7f7e098beb9e7e085257ba300736a86/Symmetrical%20Components%20Examples%20and%20Application.pdf">an example of ABB</a> (slide 53) in both directions, up to its rounding. The <a href={`${REPO_URL}/blob/main/web/src/engine/symmetrical.test.ts`}>tests</a> also add the sets up again. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="symmetrical-components" />
      </div>
    </>
  );
}
