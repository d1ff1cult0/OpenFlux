import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { FaultTool } from "@/views/FaultTool";

export const metadata = pageMetadata("/engineer/short-circuit");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/short-circuit" />
      <PageHead title="Short-circuit calculator" lead="Fault currents, voltages and branch currents of balanced and unbalanced faults, from the sequence networks of your own network." />
      <div className="content per-unit-page">
        <section aria-label="Calculator">
          <FaultTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <ol>
            <li>
              Make a network of the positive, negative and zero sequence. The <TeX math="X_1" /> and <TeX math="X_2" /> of lines and transformers are equal. In the zero sequence a
              grounded neutral with a reactance <TeX math="X_n" /> counts three times, because the current of all three phases goes through it.
            </li>
            <li>
              A transformer passes zero-sequence current only if both windings are a grounded star. A grounded star with a delta winding is a path to ground on the side of the
              star, and an open circuit on the other side. All other connections are open.
            </li>
            <li>
              Invert the admittance matrix of each network. The diagonal element of the faulted bus is the impedance <TeX math="Z_1" />, <TeX math="Z_2" /> or <TeX math="Z_0" />{" "}
              seen from the fault.
            </li>
            <li>Connect the three networks as the kind of fault requires:</li>
          </ol>
          <TeX display math={String.raw`\text{three phases:}\quad I_1 = \frac{V_f}{Z_1 + Z_f}`} />
          <TeX display math={String.raw`\text{one phase to ground:}\quad I_1 = I_2 = I_0 = \frac{V_f}{Z_1 + Z_2 + Z_0 + 3Z_f}`} />
          <TeX display math={String.raw`\text{two phases:}\quad I_1 = -I_2 = \frac{V_f}{Z_1 + Z_2 + Z_f}`} />
          <TeX display math={String.raw`\text{two phases to ground:}\quad I_1 = \frac{V_f}{Z_1 + \dfrac{Z_2 (Z_0 + 3Z_f)}{Z_2 + Z_0 + 3Z_f}}`} />
          <p>
            Behind a star-delta transformer the positive sequence turns by the clock number times 30°, and the negative sequence by the same angle the other way. That is why a
            fault of one phase to ground shows up as current in two phases on the delta side.
          </p>
        </section>
        <section className="prose" aria-labelledby="limits">
          <h2 id="limits">What it leaves out</h2>
          <p>
            This is the classical method of textbooks: no load before the fault, no capacitance of lines, and the reactances you enter, so the subtransient ones give the first
            cycles. It is not a calculation by IEC 60909 or ANSI C37, which have correction factors, a voltage factor <i>c</i>, and peak and breaking currents. Do not choose
            switchgear or protection settings with it; pandapower has{" "}
            <a href="https://pandapower.readthedocs.io/en/latest/shortcircuit.html">a calculation by IEC 60909</a>. In networks without a grounded neutral, the current of a
            fault to ground flows through the capacitance of the lines, which is not here: the real current is small, but not 0.
          </p>
          <p>
            <a href={`${REPO_URL}/blob/main/web/src/engine/faults.test.ts`}>The tests</a> compare every voltage with a network of three wires and neutrals, in which transformers
            are windings between wires and sequences do not occur, for all four faults at every bus. Everything is calculated in your browser.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/short-circuit" />
            </li>
            <li>
              The same in Python, and by IEC 60909 with pandapower: <Link href="/learn/guides/short-circuit-python">a guide with a notebook</Link>.
            </li>
            <li>
              Three phasors to sequences and back: <Link href="/engineer/symmetrical-components">the symmetrical components calculator</Link>. Where they come from: <Link href="/learn/power-flow-fundamentals/three-phase">the lesson on three-phase power</Link>, with a figure that takes any
              unbalance apart.
            </li>
            <li>
              Zero-sequence impedance of an overhead line: <Link href="/engineer/line-parameters">line parameters from its geometry</Link>.
            </li>
            <li>
              Datasheet values in per unit: <Link href="/engineer/per-unit">the per-unit calculator</Link>. A grid with a short-circuit power <TeX math="S_k" /> has{" "}
              <TeX math="X_1 = S_\text{base}/S_k" />.
            </li>
          </ul>
        </section>
        <CalculatorEmbed id="short-circuit" />
      </div>
    </>
  );
}
