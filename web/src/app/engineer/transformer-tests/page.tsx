import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { TransformerTestTool } from "@/views/TransformerTestTool";

export const metadata = pageMetadata("/engineer/transformer-tests");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/transformer-tests" />
      <PageHead title="Transformer open-circuit and short-circuit test" lead="From the six meter readings to the equivalent circuit, the voltage regulation and the efficiency at any load, for one or three phases." />
      <div className="content per-unit-page transmission-page transformer-page">
        <section aria-label="Calculator">
          <TransformerTestTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">Why two tests are enough</h2>
          <p>
            <b>Open circuit.</b> One side has its rated voltage, and nothing is connected to the other. The small current goes through the iron only, so the meters show the branch across the terminals. With values per phase:
          </p>
          <TeX display math={String.raw`R_c = \frac{V_{oc}^2}{P_{oc}}, \qquad X_m = \frac{V_{oc}}{\sqrt{I_{oc}^2 - (P_{oc}/V_{oc})^2}}`} />
          <p>
            <b>Short circuit.</b> One side is short-circuited, and the voltage at the other is raised until the rated current flows. That takes only a few percent of the rated voltage, so the iron does almost nothing, and the meters show the impedance in series:
          </p>
          <TeX display math={String.raw`R = \frac{P_{sc}}{I_{sc}^2}, \qquad X = \sqrt{\left(\frac{V_{sc}}{I_{sc}}\right)^2 - R^2}`} />
          <p>
            <b>Under load</b>, with the rated voltage at the load, a share <TeX math="k" /> of the rated current, and <TeX math={String.raw`\varphi`} /> positive for a current that lags:
          </p>
          <TeX display math={String.raw`\frac{|V + kI\,(\cos\varphi - j\sin\varphi)(R + jX)| - V}{V}, \qquad \eta = \frac{k S \cos\varphi}{k S \cos\varphi + k^2 P_{cu} + P_{fe}}`} />
          <p>
            The first is the voltage regulation. The efficiency is highest where <TeX math={String.raw`k^2 P_{cu} = P_{fe}`} />: the losses in the copper and in the iron are equal there.
          </p>
        </section>
        <section className="prose" aria-labelledby="input">
          <h2 id="input">If your data looks different</h2>
          <ul>
            <li>
              A test from the other side: bring the readings over first. With the ratio <TeX math="a = V_h / V_l" />, multiply a low-side voltage by <TeX math="a" /> and divide its current by <TeX math="a" /> for the high side, or the reverse. The power stays the same.
            </li>
            <li>Three phases: enter the power of the three phases together, the voltages between the lines, and the current in a line. The impedances are then those of the equal star, also for a delta winding.</li>
            <li>
              Short-circuit voltage, copper losses and no-load current from a datasheet instead: <Link href="/engineer/per-unit#transformer">the per-unit calculator</Link> takes those.
            </li>
            <li>Tests at another voltage or current than the rated one are fine. The impedances come from the readings themselves, and the losses are moved to the rated voltage and the current of the load.</li>
          </ul>
          <p>Some books take the voltage at the source side for the iron losses instead of the rated one. That changes the efficiency by a few hundredths of a percent.</p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/transformer-tests" />
            </li>
            <li>
              What a tap changer does to the voltage: <Link href="/learn/guides/transformer-tap-y-bus">a transformer in the Y-bus</Link>.
            </li>
            <li>
              Voltage drop over the line behind it: <Link href="/engineer/transmission-line">the transmission line calculator</Link>.
            </li>
          </ul>
          <p>
            The example at the start is from <a href="https://www.uomus.edu.iq/img/lectures21/MUCLecture_2024_101322499.pdf">a lecture of Al-Mustaqbal University</a>, and the three-phase case is checked with{" "}
            <a href="https://www.site.uottawa.ca/~rhabash/ELG4125LN22012.pdf">one of the University of Ottawa</a>. The <a href={`${REPO_URL}/blob/main/web/src/engine/transformerTests.test.ts`}>tests</a> have the numbers. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="transformer-tests" />
      </div>
    </>
  );
}
