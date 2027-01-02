import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { short } from "@/engine/parameters";
import { bundle, HZ, LINE_TYPES } from "@/engine/standardTypes";
import { StandardTypeSource } from "@/components/StandardType";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { LineGeometryTool } from "@/views/LineGeometryTool";

export const metadata = pageMetadata("/engineer/line-parameters");

const OVERHEAD = LINE_TYPES.filter((t) => t.kind === "overhead");
/** The standard lines of each voltage, from the lowest value to the highest. */
const LEVELS = [...new Set(OVERHEAD.map((t) => t.kv))]
  .sort((a, b) => a - b)
  .map((kv) => {
    const types = OVERHEAD.filter((t) => t.kv === kv);
    const range = (value: (t: (typeof types)[number]) => number, digits = 2) => {
      const all = types.map(value);
      const [low, high] = [Math.min(...all), Math.max(...all)].map((x) => short(x, digits));
      return low === high ? low : `${low}–${high}`;
    };
    const wave = (t: (typeof types)[number]) => Math.sqrt(t.x / (2 * Math.PI * HZ * t.c * 1e-9));
    return { kv, wires: bundle(types[0]), r: range((t) => t.r / bundle(t)), x: range((t) => t.x), c: range((t) => t.c), wave: range(wave), natural: range((t) => kv ** 2 / wave(t)) };
  });

export default function Page() {
  return (
    <>
      <PageData href="/engineer/line-parameters" />
      <PageHead
        title="Line parameters from the tower geometry"
        lead="Resistance, reactance and capacitance per kilometre of an overhead line, from where its conductors hang. For the positive and the zero sequence, with bundles, earth wires and the ground as return."
      />
      <div className="content per-unit-page line-page">
        <section aria-label="Calculator">
          <LineGeometryTool />
        </section>
        <section className="prose" aria-labelledby="hand">
          <h2 id="hand">By hand: GMD and GMR</h2>
          <p>
            For a transposed line, the geometric mean distance (GMD) of the phases and the geometric mean radius (GMR) of the conductor are enough. With{" "}
            <TeX math="D" /> in metres and <TeX math="f" /> in hertz:
          </p>
          <TeX display math={String.raw`\text{GMD} = \sqrt[3]{D_{ab} D_{bc} D_{ca}}`} />
          <TeX display math={String.raw`X' = 2\pi f \cdot 0.2 \ln\frac{\text{GMD}}{\text{GMR}}\ \text{m}\Omega/\text{km}, \qquad C' = \frac{55.63}{\ln(\text{GMD}/r)}\ \text{nF/km}`} />
          <p>
            A bundle of <TeX math="n" /> conductors, evenly spread on a circle with radius <TeX math="A" />, acts as one conductor with
          </p>
          <TeX display math={String.raw`\text{GMR}_\text{bundle} = \sqrt[n]{n \cdot \text{GMR} \cdot A^{\,n-1}}, \qquad A = \frac{d}{2 \sin(\pi/n)}`} />
          <p>
            with <TeX math="d" /> the distance between neighbours. For <TeX math="C'" />, use the outer radius <TeX math="r" /> instead of the GMR. A solid round conductor has a GMR of 0.7788 times its radius,
            and stranded aluminium about 0.81 times. For a wire with much steel, take it from the datasheet, because it is far lower.
          </p>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Table: typical values by voltage</h2>
          <p>For when only the voltage of a line is known. Each voltage has one or two standard conductors, for one circuit at {HZ} Hz: a guide, not the data of a real line.</p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Typical line parameters by voltage">
            <table>
              <thead>
                <tr>
                  <th scope="col">kV</th>
                  <th scope="col">n</th>
                  <th scope="col">R, Ω/km</th>
                  <th scope="col">X, Ω/km</th>
                  <th scope="col">C, nF/km</th>
                  <th scope="col">Z, Ω</th>
                  <th scope="col">P, MW</th>
                </tr>
              </thead>
              <tbody>
                {LEVELS.map((l) => (
                  <tr key={l.kv}>
                    <th scope="row">{l.kv}</th>
                    <td>{l.wires}</td>
                    <td>{l.r}</td>
                    <td>{l.x}</td>
                    <td>{l.c}</td>
                    <td>{l.wave}</td>
                    <td>{l.natural}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            There are <TeX math="n" /> conductors in each phase. <TeX math={String.raw`Z = \sqrt{X'/(\omega C')}`} /> is the surge impedance, and <TeX math="P = V^2/Z" /> the natural load, at which the line makes as much reactive power as it takes.
          </p>
          <StandardTypeSource />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">What the calculator does</h2>
          <p>
            It keeps every conductor apart and takes the ground as the return path, with the first terms of Carson&apos;s series (the &quot;modified Carson&apos;s equations&quot;). In ohm per
            kilometre, for conductors <TeX math="i" /> and <TeX math="j" />:
          </p>
          <TeX display math={String.raw`z_{ii} = R_i + \frac{\pi^2 f}{10^4} + j\,2\pi f \cdot 2\cdot 10^{-4} \ln\frac{D_e}{\text{GMR}_i}`} />
          <TeX display math={String.raw`z_{ij} = \frac{\pi^2 f}{10^4} + j\,2\pi f \cdot 2\cdot 10^{-4} \ln\frac{D_e}{D_{ij}}`} />
          <p>
            Here <TeX math={String.raw`D_e = 658.87 \sqrt{\rho/f}`} /> is in metres and <TeX math={String.raw`\rho`} /> is the resistivity of the ground in ohm metre. The earth wires are at zero voltage, so they can be eliminated (Kron reduction):
          </p>
          <TeX display math={String.raw`Z_{abc} = Z_{pp} - Z_{pe}\,Z_{ee}^{-1}\,Z_{ep}`} />
          <p>
            Capacitances come from potential coefficients with the image of every conductor below the ground, reduced in the same way and then inverted. With the averages of the diagonal,{" "}
            <TeX math="Z_s" />, and of the other elements, <TeX math="Z_m" />, transposition gives <TeX math="Z_1 = Z_s - Z_m" /> and <TeX math="Z_0 = Z_s + 2 Z_m" />.
          </p>
          <p>
            The short formulas leave the ground and the earth wires out. For the positive sequence that hardly matters. The zero sequence, which earth faults depend on, cannot be had without them.
          </p>
        </section>
        <section className="prose" aria-labelledby="input">
          <h2 id="input">What to fill in</h2>
          <ul>
            <li>
              <strong>Mean height.</strong> A conductor sags between the towers. The usual average is the height at the tower minus two thirds of the sag.
            </li>
            <li>
              <strong>AC resistance</strong> at the temperature you want to study. At 80 °C, aluminium has a quarter more resistance than at 20 °C.
            </li>
            <li>
              <strong>Resistivity of the ground.</strong> 100 Ωm is the usual assumption. Wet clay has less and rock much more; only the zero sequence notices.
            </li>
            <li>
              <strong>One circuit.</strong> The coupling with a second circuit on the same tower is not included. Cables with a screen need other formulas.
            </li>
          </ul>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/line-parameters" />
            </li>
            <li>
              The same calculation in Python: <Link href="/learn/guides/line-parameters-python">Carson&apos;s equations and Kron reduction</Link>.
            </li>
            <li>
              In per unit, for a network file: <Link href="/engineer/per-unit">the per-unit calculator</Link>.
            </li>
            <li>
              How far the conductors hang down and how hard they pull: <Link href="/engineer/sag-tension">sag and tension</Link>.
            </li>
            <li>
              Voltage drop and regulation over the length: <Link href="/engineer/transmission-line">the transmission line calculator</Link>.
            </li>
            <li>
              Where these values go in a power flow: <Link href="/learn/power-flow-fundamentals/network-model">the branch model</Link>.
            </li>
          </ul>
          <p>
            For two lines of the IEEE 13-node test feeder, the calculator gives all published resistances and reactances to the fourth decimal, in ohm per mile, and the susceptances of the first within
            0.01 µS per mile. The <a href={`${REPO_URL}/blob/main/web/src/engine/lineGeometry.test.ts`}>tests</a> have the numbers. The other two examples are made up and not those of a real line.
            Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="line-parameters" />
      </div>
    </>
  );
}
