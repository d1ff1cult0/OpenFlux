import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { YbusTool } from "@/views/YbusTool";

export const metadata = pageMetadata("/engineer/y-bus");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/y-bus" />
      <PageHead title="Y-bus calculator" lead="The bus admittance matrix of your network from its line data. Select an element to see what it is made of." />
      <div className="content per-unit-page">
        <section aria-label="Calculator">
          <YbusTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How to make the matrix by hand</h2>
          <ol>
            <li>
              Turn the impedance of every line into an admittance: <TeX math={String.raw`y = \dfrac{1}{r + jx} = \dfrac{r - jx}{r^2 + x^2}`} />.
            </li>
            <li>
              Diagonal element <TeX math="Y_{ii}" />: add the admittances of all lines at bus <TeX math="i" />, half of the charging <TeX math="jb/2" /> of each of them, and
              the shunts at the bus.
            </li>
            <li>
              Other elements <TeX math="Y_{ik}" />: minus the admittance of the line between bus <TeX math="i" /> and bus <TeX math="k" />, or 0 without a line.
            </li>
          </ol>
          <p>
            Without charging and shunts every row adds up to zero, which is a quick check. For a transformer with ratio <TeX math="t" /> at its first bus, which has an angle if it
            shifts the phase:
          </p>
          <TeX display math={String.raw`Y_{ff} = \frac{y + jb/2}{|t|^2}, \qquad Y_{tt} = y + j\frac{b}{2}, \qquad Y_{ft} = -\frac{y}{t^*}, \qquad Y_{tf} = -\frac{y}{t}`} />
          <p>
            The page does not convert units: with values in per unit the matrix is in per unit, and with values in ohm and siemens it is in siemens. The{" "}
            <Link href="/engineer/per-unit">per-unit calculator</Link> converts datasheet values.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/y-bus" />
            </li>
            <li>
              Solve a load flow with it: <Link href="/learn/guides/three-bus-load-flow">a 3-bus problem, step by step</Link>, starts with the matrix that is on this page when it
              opens.
            </li>
            <li>
              Where the elements come from: <Link href="/learn/power-flow-fundamentals/network-model">the lesson on the network model</Link>.
            </li>
            <li>
              Make it in Python: <Link href="/learn/guides/y-bus-python">with a loop, as a sparse matrix, and with Kron reduction</Link>.
            </li>
            <li>
              For larger networks: <a href={`${REPO_URL}/blob/main/crates/openflux-python/README.md#matrices-and-sensitivity-factors`}>openflux.matrices.admittance</a> in Python
              gives a sparse matrix.
            </li>
          </ul>
          <p>
            With the matrix of the IEEE 14-bus system, the voltages that PYPOWER finds give back the generation and load of every bus; the{" "}
            <a href={`${REPO_URL}/blob/main/web/src/engine/ybus.test.ts`}>tests</a> have the numbers. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="y-bus" />
      </div>
    </>
  );
}
