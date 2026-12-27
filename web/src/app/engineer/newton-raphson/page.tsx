import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { StepsTool } from "@/views/StepsTool";

export const metadata = pageMetadata("/engineer/newton-raphson");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/newton-raphson" />
      <PageHead title="Load flow, step by step" lead="Newton-Raphson, fast decoupled, Gauss-Seidel and DC load flow for your own exercise, with every matrix, mismatch and correction. For up to 14 buses." />
      <div className="content per-unit-page">
        <section aria-label="Calculator">
          <StepsTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            <b>Newton-Raphson.</b> The power that the present voltages give is <TeX math={String.raw`S_i = V_i \sum_k Y_{ik}^* V_k^*`} />. The Jacobian <TeX math="J" /> has its derivatives to every
            unknown angle and voltage, and each iteration solves
          </p>
          <TeX display math={String.raw`J \begin{bmatrix} \Delta\delta \\ \Delta V \end{bmatrix} = \begin{bmatrix} P^\text{known} - P \\ Q^\text{known} - Q \end{bmatrix}`} />
          <p>
            and adds the result. A PV bus has no equation for <TeX math="Q" /> and no unknown <TeX math="V" />; the slack bus has neither.
          </p>
          <p>
            <b>Gauss-Seidel.</b> Every bus in turn gets the voltage that fits its own power and the newest voltages of the others:
          </p>
          <TeX display math={String.raw`V_i = \frac{1}{Y_{ii}} \left( \frac{P_i - jQ_i}{V_i^*} - \sum_{k \neq i} Y_{ik} V_k \right)`} />
          <p>
            A PV bus first calculates its <TeX math="Q" /> from the present voltages, and afterwards keeps only the new angle.
          </p>
          <p>
            <b>Fast decoupled.</b> Newton-Raphson with two constant matrices from the Y-bus, which leave out how <TeX math="P" /> depends on voltages and <TeX math="Q" /> on angles:
          </p>
          <TeX display math={String.raw`B' \Delta\delta = \frac{\Delta P}{V}, \qquad B'' \Delta V = \frac{\Delta Q}{V}`} />
          <p>
            It takes more iterations, each with less work, to the same answer. Programs often leave the resistances out of <TeX math="B'" />; the matrices here are those of most books.
          </p>
          <p>
            <b>DC.</b> With every voltage at 1 pu, no resistance and small angles, one linear equation <TeX math={String.raw`P = B\delta`} /> remains, with <TeX math="1/x" /> of each line.
          </p>
          <p>The others start with every unknown angle at 0 and every unknown voltage at 1 pu, and stop when every mismatch is below 0.00000001 pu. Reactive limits of generators are not enforced here.</p>
        </section>
        <section className="prose" aria-labelledby="different">
          <h2 id="different">If your numbers are different</h2>
          <ul>
            <li>
              Your last column of the Jacobian differs by a factor <TeX math="V" />: choose <TeX math="\Delta V/V" /> above. After every iteration the voltages are the same.
            </li>
            <li>Your angles are 57 times as large or small: the Jacobian works in radians.</li>
            <li>
              The first mismatch is already different: compare your matrix with that of the <Link href="/engineer/y-bus">Y-bus calculator</Link>.
            </li>
            <li>
              Values in MW, kV or ohm: the <Link href="/engineer/per-unit">per-unit calculator</Link> converts them.
            </li>
            <li>
              A bus with a generator and a load: enter the difference. The <TeX math="Q" /> of the generator is then the Q in of the answer plus the Q of the load.
            </li>
            <li>
              Your sweeps of Gauss-Seidel differ a little at a PV bus: some books keep the imaginary part of its new voltage and adjust the real part. Here the angle is kept. The answer is the same.
            </li>
            <li>Your book stops after one or two iterations: compare that row of the table, not the answer.</li>
          </ul>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/newton-raphson" />
            </li>
            <li>
              The same with explanation: <Link href="/learn/guides/three-bus-load-flow">a 3-bus load flow problem, solved step by step</Link>, and{" "}
              <Link href="/learn/power-flow-fundamentals/power-flow">the lesson on the power-flow problem</Link>.
            </li>
            <li>
              Program it yourself: <Link href="/learn/guides/newton-raphson-python">Newton-Raphson</Link>, <Link href="/learn/guides/fast-decoupled-python">fast decoupled</Link> and <Link href="/learn/guides/gauss-seidel-python">Gauss-Seidel</Link> in Python, or <Link href="/learn/guides/newton-raphson-matlab">the first and the last in MATLAB</Link>. How far DC is from AC is in <Link href="/learn/guides/dc-power-flow-python">its own guide</Link>.
            </li>
            <li>
              Larger networks, outages and drawings: <Link href="/engineer/grid">the Grid workbench</Link>.
            </li>
          </ul>
          <p>
            The steps are those that the lesson and the 3-bus guide work out, the fast decoupled ones those of a{" "}
            <a href="https://archive.nptel.ac.in/content/storage2/courses/108107028/module2/lecture10/lecture10.pdf">5-bus example in the notes of NPTEL</a>. For the IEEE 14-bus system they find the voltages of PYPOWER, and DC its angles; the{" "}
            <a href={`${REPO_URL}/blob/main/web/src/engine/steps.test.ts`}>tests</a> have the numbers. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="newton-raphson" />
      </div>
    </>
  );
}
