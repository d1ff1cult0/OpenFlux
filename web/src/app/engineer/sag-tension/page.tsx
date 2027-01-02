import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { changed, hang, load, rulingSpan, type Conductor } from "@/engine/sagTension";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { SagTensionTool } from "@/views/SagTensionTool";

export const metadata = pageMetadata("/engineer/sag-tension");

const MANUAL = "https://www.usbr.gov/tsc/techreferences/mands/mands-pdfs/TrnsLine.pdf";
/** Figure 9 of the manual: °C, sag in m, tension at the support in N. Its steps are of 30 °F. */
const PUBLISHED = [[-18, 13.495, 20061], [-1, 14.033, 19312], [15.5, 14.556, 18638], [32, 15.063, 18029], [49, 15.557, 17475]];
const DRAKE: Conductor = { mass: 1.628, diameter: 28.14, area: 468, modulus: 74.188, expansion: 18.9 };
const SPAN = { length: 366, rise: 0 };
// At the support the tension is w · sag more than the horizontal one.
const COLD = hang(SPAN, load(DRAKE), PUBLISHED[0][2] - load(DRAKE).down * PUBLISHED[0][1]);
const SECTION = [250, 300, 400];

export default function Page() {
  return (
    <>
      <PageData href="/engineer/sag-tension" />
      <PageHead title="Sag and tension calculator" lead="How far an overhead line hangs down, how hard it pulls, and what heat, ice, wind and creep change." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <SagTensionTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            A conductor that bends freely hangs as a catenary. Its horizontal tension <TeX math="H" /> is the same everywhere. With the weight <TeX math="w" /> per metre and the span <TeX math="S" />, between supports at the same height:
          </p>
          <TeX display math={String.raw`D = \frac{H}{w}\left(\cosh\frac{wS}{2H} - 1\right) \approx \frac{wS^2}{8H}, \qquad L = \frac{2H}{w}\sinh\frac{wS}{2H} \approx S + \frac{8D^2}{3S}`} />
          <p>The approximations are those of a parabola, and good as long as the sag is small compared with the span. To get the tension from a sag that you measured, turn the first one around: <TeX math="H = wS^2/8D" />.</p>
          <p>
            A warmer conductor is longer, so it hangs lower. That lowers its tension, which makes it a little shorter again. Both together give the change-of-state equation, here for the parabola:
          </p>
          <TeX display math={String.raw`H_2^2\left(H_2 + \frac{EA\,w_1^2S^2}{24H_1^2} + EA\,\alpha\,\Delta\theta - H_1\right) = \frac{EA\,w_2^2S^2}{24}`} />
          <p>
            Ice adds weight and wind pushes sideways, so <TeX math={String.raw`w_2 = \sqrt{(w + w_\text{ice})^2 + w_\text{wind}^2}`} />. The calculator solves the same balance with the catenary itself, also for supports at different heights, where the sag is the largest distance to the straight line between them.
          </p>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Compared with a published example</h2>
          <p>
            The <a href={MANUAL}>Transmission Line Design Manual</a> of the United States Bureau of Reclamation (1980, figure 9) has a span of {SPAN.length} m with a conductor of type ACSR 26/7 Drake. From its tension at −18 °C, this page calculates the other rows:
          </p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Comparison with the manual">
            <table>
              <thead>
                <tr>
                  <th scope="col">Conductor</th>
                  <th scope="col">Sag, manual</th>
                  <th scope="col">Sag, here</th>
                  <th scope="col">Tension, manual</th>
                  <th scope="col">Tension, here</th>
                </tr>
              </thead>
              <tbody>
                {PUBLISHED.map(([celsius, sag, tension], k) => {
                  const s = changed(SPAN, DRAKE, COLD, load(DRAKE), (k * 30) / 1.8);
                  return (
                    <tr key={celsius}>
                      <th scope="row">{String(celsius).replace("-", "−")} °C</th>
                      <td>{sag.toFixed(2)} m</td>
                      <td>{s.sag.toFixed(2)} m</td>
                      <td>{(tension / 1000).toFixed(2)} kN</td>
                      <td>{(s.left / 1000).toFixed(2)} kN</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p>The tension here is that at the support, where it is largest.</p>
        </section>
        <section className="prose" aria-labelledby="use">
          <h2 id="use">What to look at</h2>
          <ul>
            <li>
              <strong>The lowest point is on a hot day, or with ice.</strong> Current heats the conductor far above the air. How low it may hang then often sets how much a line can carry.
            </li>
            <li>
              <strong>The largest pull is with ice and wind, or in hard frost.</strong> The towers and the conductor must hold it.
            </li>
            <li>
              <strong>A tight conductor vibrates.</strong> Less sag allows lower towers, but wind then wears the strands. The manual allows 18 % of the strength at 15.5 °C, after creep and without ice or wind.
            </li>
            <li>
              <strong>Creep.</strong> Aluminium stretches for years under tension and does not come back. The manual counts 0.47 mm per metre in ten years for the conductor above.
            </li>
            <li>
              <strong>Several spans in a row</strong> between two strain towers share one horizontal tension when their insulators can swing. Calculate them as one span of <TeX math={String.raw`\sqrt{\sum S^3 / \sum S}`} /> metres, the ruling span. For {SECTION.join(", ").replace(/, (\d+)$/, " and $1")} m it is {rulingSpan(SECTION).toFixed(0)} m. The sag of each then goes with the square of its own span.
            </li>
          </ul>
        </section>
        <section className="prose" aria-labelledby="limits">
          <h2 id="limits">What is left out</h2>
          <p>
            The modulus of elasticity is one constant. A real conductor stretches more at its first heavy load, and in steel-reinforced ones the aluminium goes slack when it is hot, after which the steel alone carries. Enter that lasting stretch as creep, or use the stress-strain curves of the manufacturer. Do not build or string a line from this page alone.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/sag-tension" />
            </li>
            <li>
              How many amperes make the line that hot: <Link href="/engineer/line-rating">line rating by the weather</Link>.
            </li>
            <li>
              In Python: <Link href="/learn/guides/sag-tension-python">how low does a hot line hang</Link>, with the highest temperature for a clearance.
            </li>
            <li>
              The electrical side of the same line: <Link href="/engineer/line-parameters">resistance, reactance and capacitance from the tower</Link>. Take the height of the conductors less two thirds of the sag.
            </li>
            <li>
              What it carries over its length: <Link href="/engineer/transmission-line">the transmission line calculator</Link>.
            </li>
          </ul>
          <p>
            The <a href={`${REPO_URL}/blob/main/web/src/engine/sagTension.test.ts`}>tests</a> also compare the ice, the wind and the creep of the manual, and add up the curve in 20,000 pieces to check its length, on slopes too. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="sag-tension" />
      </div>
    </>
  );
}
