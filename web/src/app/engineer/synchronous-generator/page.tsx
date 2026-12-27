import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { GeneratorTool } from "@/views/GeneratorTool";

export const metadata = pageMetadata("/engineer/synchronous-generator");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/synchronous-generator" />
      <PageHead title="Synchronous generator calculator" lead="The excitation and the load angle at a working point, and the capability curve: how much reactive power the machine can give or take." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <GeneratorTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            The machine is a voltage <TeX math="E" /> behind its synchronous reactance <TeX math="X_s" />. The field current sets how large <TeX math="E" /> is, the turbine how far it leads the terminal voltage <TeX math="V" />:
          </p>
          <TeX display math={String.raw`P = \frac{E V}{X_s} \sin\delta \qquad Q = \frac{E V}{X_s} \cos\delta - \frac{V^2}{X_s}`} />
          <p>More excitation gives more reactive power at the same active power. With too little, the machine takes reactive power and the load angle grows.</p>
        </section>
        <section className="prose" aria-labelledby="limits">
          <h2 id="limits">The four limits</h2>
          <ul>
            <li>
              <strong>Turbine:</strong> the most active power.
            </li>
            <li>
              <strong>Stator current:</strong> it heats the winding. In the diagram it is a circle around the origin.
            </li>
            <li>
              <strong>Field current:</strong> it limits <TeX math="E" />, so how much reactive power can be supplied. A circle around the point <TeX math="-V^2/X_s" />.
            </li>
            <li>
              <strong>Load angle:</strong> at 90° the machine loses step, so some distance is kept. This limits how much reactive power can be taken. The 70° at the start is only an example.
            </li>
          </ul>
          <p>
            A power flow program needs the result as two numbers per generator, the lowest and the highest Q (<code>QMIN</code> and <code>QMAX</code> in a MATPOWER file). They hold for one active power: at half load the machine can supply more.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/synchronous-generator" />
            </li>
            <li>
              What happens in a network when a generator reaches such a limit: <Link href="/learn/guides/reactive-limits-python">generator reactive limits in Python</Link>.
            </li>
            <li>
              Whether the machine keeps step after a fault: <Link href="/engineer/transient-stability">the transient stability calculator</Link>.
            </li>
          </ul>
        </section>
        <section className="prose" aria-labelledby="not">
          <h2 id="not">What it leaves out</h2>
          <p>
            The poles are taken as round: a machine with salient poles, as in most hydro plants, has two reactances. The resistance, saturation and the heating at the ends of the stator are not included. The last one often sets the lower limit of a large machine. For a real machine, use the curve of the manufacturer.
          </p>
          <p>
            It gives the answers of <a href="https://my.ece.utah.edu/~ece3600/Notes_3p_Sync_Ex.pdf">three worked examples</a> of the University of Utah (ECE 3600), which are among the <a href={`${REPO_URL}/blob/main/web/src/engine/generator.test.ts`}>tests</a>. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="synchronous-generator" />
      </div>
    </>
  );
}
