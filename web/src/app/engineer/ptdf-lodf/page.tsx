import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { FactorsTool } from "@/views/FactorsTool";

export const metadata = pageMetadata("/engineer/ptdf-lodf");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/ptdf-lodf" />
      <PageHead title="PTDF and LODF calculator" lead="How a transfer of power divides over the lines of your network, and where the flow of a line goes when it trips." />
      <div className="content per-unit-page">
        <section aria-label="Calculator">
          <FactorsTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            Both tables come from the linear (DC) power flow, which leaves out resistance, losses and voltage. The flow on line <TeX math="k" /> from bus <TeX math="f" /> to bus{" "}
            <TeX math="t" /> is <TeX math={String.raw`P_k = b_k(\theta_f - \theta_t)`} />, with <TeX math={String.raw`b_k = 1/(x_k \tau_k)`} /> and the tap ratio <TeX math={String.raw`\tau_k`} />, which is 1 for a line.
          </p>
          <ol>
            <li>
              Make the matrix <TeX math="B" /> from all <TeX math="b_k" />, as for the admittance matrix, and leave out the row and column of the slack bus.
            </li>
            <li>
              Invert it to <TeX math="X" />, and put zeros back for the slack bus. One MW that enters at bus <TeX math="i" /> gives the angles in column <TeX math="i" />, so
              <TeX display math={String.raw`\text{PTDF}_{k,i} = b_k\,(X_{f,i} - X_{t,i}).`} />
            </li>
            <li>
              The outage of line <TeX math="o" /> between buses <TeX math="m" /> and <TeX math="n" /> is the same as a transfer from <TeX math="m" /> to <TeX math="n" /> that cancels its flow. With{" "}
              <TeX math={String.raw`T_k = \text{PTDF}_{k,m} - \text{PTDF}_{k,n}`} />,
              <TeX display math={String.raw`\text{LODF}_{k,o} = \frac{T_k}{1 - T_o}.`} />
            </li>
          </ol>
          <p>
            If <TeX math="T_o = 1" />, all power of line <TeX math="o" /> has no other path. Its outage cuts the network in two, and the column is empty.
          </p>
        </section>
        <section className="prose" aria-labelledby="use">
          <h2 id="use">What they are used for</h2>
          <ul>
            <li>
              Markets: how much of a trade between two zones flows through each line, also through countries that have no part in it. Flow-based market coupling in Europe works with such factors.
            </li>
            <li>
              Security: the flow on every line after an outage, <TeX math={String.raw`P_k + \text{LODF}_{k,o}\,P_o`} />, without solving the network again.
            </li>
            <li>
              Planning: which line limits a new wind farm or data centre. See <Link href="/engineer/lab">the capacity of every bus</Link> for your own network.
            </li>
          </ul>
          <p>
            They are estimates. <Link href="/learn/power-flow-fundamentals/security#where-the-flow-goes">The lesson on security</Link> has an outage where they are 45 MW off, because they know nothing of the losses.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/ptdf-lodf" />
            </li>
            <li>
              Larger networks: <Link href="/learn/guides/ptdf-lodf-python">PTDF and LODF matrices in Python</Link>, without a limit on the number of buses.
            </li>
            <li>
              The full AC power flow for every outage: <Link href="/engineer/lab">the Simulation lab</Link>.
            </li>
            <li>
              The matrix with resistance and charging: <Link href="/engineer/y-bus">the Y-bus calculator</Link>.
            </li>
          </ul>
          <p>
            For the 5-bus PJM system and the IEEE 14-bus system both tables are equal to those of pandapower; the <a href={`${REPO_URL}/blob/main/web/src/engine/factors.test.ts`}>tests</a> have the numbers.
            Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="ptdf-lodf" />
      </div>
    </>
  );
}
