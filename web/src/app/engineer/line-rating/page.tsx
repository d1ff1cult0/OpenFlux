import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { clearSky, convection, fromSun, radiated, rating, resistance, type Weather, type Wire } from "@/engine/lineRating";
import { TeX } from "@/learn/math";
import { pageMetadata, REPO_URL } from "@/site";
import { LineRatingTool } from "@/views/LineRatingTool";

export const metadata = pageMetadata("/engineer/line-rating");

/** The example of the standard, clause 4.6.1, with the radiation that it gives: 22.45 W/m = 0.8 · G · D. */
const DRAKE: Wire = { diameter: 28.14, r25: 0.07283, r75: 0.08688, emissivity: 0.8, absorptivity: 0.8 };
const WEATHER: Weather = { air: 40, wind: 0.61, angle: 90, sun: 22.45 / 0.8 / 0.02814, altitude: 0 };
const ROWS: [string, string, string][] = [
  ["Heat to the air", "82.10 W/m", `${convection(DRAKE, WEATHER, 100).heat.toFixed(2)} W/m`],
  ["Heat radiated", "39.11 W/m", `${radiated(DRAKE, WEATHER, 100).toFixed(2)} W/m`],
  ["Heat from the sun", "22.45 W/m", `${fromSun(DRAKE, WEATHER).toFixed(2)} W/m (given)`],
  ["Resistance at 100 °C", "0.09391 Ω/km", `${(1000 * resistance(DRAKE, 100)).toFixed(5)} Ω/km`],
  ["Rating", "1025 A", `${rating(DRAKE, WEATHER, 100)!.toFixed(0)} A`],
];
const HEIGHTS = [10, 20, 30, 45, 60, 90];

export default function Page() {
  return (
    <>
      <PageData href="/engineer/line-rating" />
      <PageHead title="Line rating calculator" lead="How much current an overhead line may carry in the weather of the moment, how hot it gets, and what more wind would allow." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <LineRatingTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            A conductor in steady weather has the temperature at which it loses as much heat as it gets. Per metre, the current <TeX math="I" /> and the sun bring heat in, and the air and radiation take it away:
          </p>
          <TeX display math={String.raw`I^2 R(T) + q_s = q_c + q_r \quad\Rightarrow\quad I = \sqrt{\frac{q_c + q_r - q_s}{R(T)}}`} />
          <p>
            With the highest temperature that is allowed for <TeX math="T" />, this current is the <strong>rating</strong> or ampacity. The other way around, the calculator looks for the temperature that belongs to the current now. The formulas for each part are those of IEEE 738, the standard for bare overhead conductors, and are written out with your numbers under the results.
          </p>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Compared with the example of the standard</h2>
          <p>A conductor of type ACSR 26/7 Drake at 100 °C, in air of 40 °C with 0.61 m/s of wind across the line:</p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Comparison with IEEE 738">
            <table>
              <thead>
                <tr>
                  <th scope="col">Part</th>
                  <th scope="col">IEEE 738</th>
                  <th scope="col">Here</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map(([name, standard, here]) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    <td>{standard}</td>
                    <td>{here}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="prose" aria-labelledby="dynamic">
          <h2 id="dynamic">Static and dynamic line rating</h2>
          <p>
            A <strong>static</strong> rating takes poor weather and keeps it for a whole season: a hot day with hardly any wind. Most of the time the real weather cools better, and the line could carry more. <strong>Dynamic line rating</strong> follows the weather, from forecasts or from sensors on the line. The table of the calculator shows what is at stake: wind does most, and it often blows when wind farms need the line.
          </p>
          <p>Wind also changes from span to span, and some are sheltered by trees or hills. The span with the poorest cooling sets the rating of the whole line.</p>
        </section>
        <section className="prose" aria-labelledby="values">
          <h2 id="values">Which values to enter</h2>
          <ul>
            <li>
              <strong>Highest temperature.</strong> It follows from the clearance under the line, as a hot conductor <Link href="/engineer/sag-tension">hangs lower</Link>, and from the aluminium, which loses strength when it is hot for long.
            </li>
            <li>
              <strong>Resistance.</strong> The AC resistance of the datasheet at 25 and 75 °C. Datasheets with a DC resistance at 20 °C only: aluminium gains about 0.4 % per degree, and AC adds a few percent in thick conductors.
            </li>
            <li>
              <strong>Emissivity and the share of the sun.</strong> About 0.2 to 0.3 for a new, shiny conductor, and rising to 0.8 or 0.9 in years outdoors.
            </li>
            <li>
              <strong>Sun on the conductor.</strong> The radiation at right angles to it, and 0 at night. From a clear sky at sea level, by the formula of the standard for a surface that faces the sun:
            </li>
          </ul>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Radiation from a clear sky">
            <table>
              <thead>
                <tr>
                  <th scope="col">Sun above the horizon</th>
                  {HEIGHTS.map((h) => (
                    <th scope="col" key={h}>
                      {h}°
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">W/m²</th>
                  {HEIGHTS.map((h) => (
                    <td key={h}>{Math.round(clearSky(h))}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <section className="prose" aria-labelledby="limits">
          <h2 id="limits">What is left out</h2>
          <p>
            The weather and the current are steady. After a change, a conductor of this size needs in the order of half an hour to settle, which is why a short overload can be allowed. The whole cross-section has one temperature, while the core of a thick conductor is a few degrees warmer than its surface. Rain and the magnetic losses in a steel core are not included. Breakers, joints and transformers can limit the line before its conductors do.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              How low the line hangs at that temperature: <Link href="/engineer/sag-tension">sag and tension</Link>.
            </li>
            <li>
              Every hour of a real year, in Python: <Link href="/learn/guides/dynamic-line-rating-python">dynamic line rating</Link>.
            </li>
            <li>
              The rating in a power flow: <Link href="/learn/guides/line-rating-ka-mva">from kA to MVA, and s_nom in PyPSA</Link>.
            </li>
            <li>
              Whether the network stays within its ratings after an outage: <Link href="/learn/guides/n-1-python">N-1 analysis</Link>.
            </li>
          </ul>
          <p>
            The <a href={`${REPO_URL}/blob/main/web/src/engine/lineRating.test.ts`}>tests</a> have the numbers of the standard, and calculate the temperature back from every rating. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="line-rating" />
      </div>
    </>
  );
}
