import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { dropOf, sizesOf, type Metal, type Supply } from "@/engine/voltageDrop";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { VoltageDropTool } from "@/views/VoltageDropTool";

export const metadata = pageMetadata("/engineer/voltage-drop");

const COLUMNS: [supply: Supply, metal: Metal][] = [["three", "cu"], ["one", "cu"], ["three", "al"], ["one", "al"]];
/** Volt for each ampere and kilometre, warm, with the power factor and reactance that the calculator starts with. */
const perAmpereKm = (supply: Supply, metal: Metal, area: number) =>
  sizesOf(metal).includes(area) ? dropOf({ supply, metal, area, v: 400, amps: 1, pf: 0.85, length: 1000, celsius: 70, x: 0.08 }).volts.toPrecision(3) : "";

export default function Page() {
  return (
    <>
      <PageData href="/engineer/voltage-drop" />
      <PageHead title="Voltage drop calculator" lead="How much voltage a cable loses, the smallest cross-section that stays within a limit, and how long the cable may be. For three phases, one phase and DC, with every step." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <VoltageDropTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>The current meets the resistance and the reactance of the cable. For three phases, as a drop of the voltage between the lines:</p>
          <TeX display math={String.raw`\Delta V = \sqrt{3}\, I\, L\, (R\cos\varphi + X\sin\varphi)`} />
          <p>
            For one phase the current goes there and back through the cable, so there is a 2 instead of <TeX math={String.raw`\sqrt{3}`} />. For DC only <TeX math={String.raw`2\,I\,L\,R`} /> is left.
          </p>
          <p>
            The resistances are the largest that IEC 60228 allows for stranded conductors at 20 °C. A warm conductor has more: at 70 °C it is 20 % for copper. The formula leaves out a small part of the voltage across the current. The last line of the calculation shows how little that is.
          </p>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Table: voltage drop per ampere and kilometre</h2>
          <p>
            Multiply by the current in ampere and the length in kilometre, one way. In V/(A km), which is the same as mV/(A m), at 70 °C, a power factor of 0.85 and 0.08 Ω/km.
          </p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Voltage drop per ampere and kilometre">
            <table>
              <thead>
                <tr>
                  <td />
                  <th scope="colgroup" colSpan={2}>
                    Copper
                  </th>
                  <th scope="colgroup" colSpan={2}>
                    Aluminium
                  </th>
                </tr>
                <tr>
                  <th scope="col">mm²</th>
                  {COLUMNS.map(([supply, metal]) => (
                    <th key={supply + metal} scope="col">
                      {supply === "three" ? "3 phases" : "1 phase"}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sizesOf("cu").map((area) => (
                  <tr key={area}>
                    <th scope="row">{area}</th>
                    {COLUMNS.map(([supply, metal]) => (
                      <td key={supply + metal}>{perAmpereKm(supply, metal, area)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>For example, 63 A through 80 m of 16 mm² copper with three phases: 2.10 × 63 × 0.08 = 10.6 V, which is 2.6 % of 400 V. The table does not say how much current a size may carry.</p>
        </section>
        <section className="prose" aria-labelledby="input">
          <h2 id="input">What to fill in</h2>
          <ul>
            <li>
              <strong>Length:</strong> the distance to the load. The way back is in the formula already.
            </li>
            <li>
              <strong>Temperature:</strong> PVC insulation may be 70 °C in normal use, and XLPE 90 °C. These give the largest drop; a cable with little load stays cooler.
            </li>
            <li>
              <strong>Reactance:</strong> 0.08 Ω/km is usual for a cable of low voltage. It matters for large sizes. For thin cables it changes almost nothing.
            </li>
            <li>
              <strong>Limit:</strong> 3 % to 5 % is common in buildings, but it differs by country and by what is connected. Use the rule that holds for you.
            </li>
            <li>
              <strong>American sizes:</strong> 14 AWG is 2.08 mm², 12 AWG 3.31, 10 AWG 5.26, 8 AWG 8.37, 6 AWG 13.3, 4 AWG 21.2, 2 AWG 33.6 and 1/0 AWG 53.5 mm².
            </li>
          </ul>
          <p>
            A cable that is long enough is chosen by its voltage drop, and a short one by the heat it can lose. This page does the first. The second, and the protection against short circuits, are in the wiring rules of your country. It is for learning and first estimates, not for approval of an installation.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/voltage-drop" />
            </li>
            <li>
              Where the formula comes from: <Link href="/learn/power-flow-fundamentals/three-phase">three-phase power and voltage drop</Link>.
            </li>
            <li>
              Many loads along one cable: <Link href="/learn/guides/backward-forward-sweep">a feeder in Python</Link>, or draw it in the <Link href="/engineer/grid">Grid workbench</Link>.
            </li>
            <li>
              Lower the current first: <Link href="/engineer/power-factor">power factor correction</Link>.
            </li>
          </ul>
          <p>
            It gives the voltage of <a href="https://edshare.gcu.ac.uk/2855/2/Week8/solutions/Ex_1%20Solution.pdf">an exercise of Glasgow Caledonian University</a>. The <a href={`${REPO_URL}/blob/main/web/src/engine/voltageDrop.test.ts`}>tests</a> also calculate both ends of each cable with phasors. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="voltage-drop" />
      </div>
    </>
  );
}
