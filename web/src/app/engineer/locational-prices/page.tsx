import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { LmpTool } from "@/views/LmpTool";

export const metadata = pageMetadata("/engineer/locational-prices");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/locational-prices" />
      <PageHead title="Locational marginal prices" lead="The cheapest dispatch in a network whose lines have limits, and what one MWh more costs at every bus. Move the demand until a line is full, and watch the prices part." />
      <div className="content per-unit-page">
        <section aria-label="Calculator">
          <LmpTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">Why a full line changes the price</h2>
          <p>
            Without limits, the cheapest units run, and the last one needed sets <Link href="/engineer/economic-dispatch">one price</Link> for all. When a line is full, one MWh more at some bus cannot simply come from the cheapest unit with
            room, because part of it would flow over the full line. The price at a bus, its locational marginal price (LMP), is what that MWh costs when the units are moved so that the line stays at its limit.
          </p>
          <p>
            In the example with three equal lines, two thirds of the output of unit 1 flow over line 1–3 to the load, and one third of that of unit 2. For one MW more at bus 3 without more flow on that line, unit 2 must make 2 MW more and unit 1
            must make 1 MW less: 2 × 40 − 1 × 20 = 60, more than either unit costs.
          </p>
          <h2 id="problem">The problem that is solved</h2>
          <p>This is the linear or DC optimal power flow:</p>
          <TeX
            display
            math={String.raw`\begin{aligned} \min_{P} \quad & \sum_g c_g P_g \\ \text{with} \quad & \sum_g P_g = \sum_i D_i \\ & 0 \le P_g \le P_g^\text{max} \\ & \Bigl|\sum_i \text{PTDF}_{\ell i}\,(P_i - D_i)\Bigr| \le F_\ell \end{aligned}`}
          />
          <p>
            <TeX math={String.raw`\text{PTDF}_{\ell i}`} /> is the share of power from bus <TeX math="i" /> that flows over line <TeX math={String.raw`\ell`} />; the <Link href="/engineer/ptdf-lodf">PTDF calculator</Link> shows them. Every limit has a
            shadow price <TeX math={String.raw`\mu_\ell`} />, which is what 1 MW more of it would save, with the sign of the flow. It is 0 for a line that is not full. With <TeX math={String.raw`\lambda`} /> the shadow price of the balance:
          </p>
          <TeX display math={String.raw`\text{LMP}_i = \lambda - \sum_\ell \mu_\ell \, \text{PTDF}_{\ell i}`} />
        </section>
        <section className="prose" aria-labelledby="rent">
          <h2 id="rent">Congestion rent, and prices in Europe</h2>
          <p>
            Loads at dear buses pay more than units at cheap buses receive. The rest is the congestion rent, <TeX math={String.raw`\sum_\ell |\mu_\ell| F_\ell`} />: it goes to the owner of the grid, or to those who hold rights on the lines.
          </p>
          <p>
            Many markets in the United States have a price for every bus. Europe has one for each bidding zone: press <i>Two zones</i> and raise the demand to see how the prices are equal until the connection is full. Congestion within a zone is
            then solved by <Link href="/learn/guides/redispatch-python">redispatch</Link>. The <Link href="/explore/markets">Market explorer</Link> has the real prices of the zones side by side.
          </p>
        </section>
        <section className="prose" aria-labelledby="limits">
          <h2 id="limits">What it leaves out</h2>
          <p>
            The linear power flow has no losses, no reactive power and no voltages, so neither have these prices. All units can run at any output from 0 to their largest, and a line may be full with no margin for{" "}
            <Link href="/engineer/lab">the outage of another</Link>. <Link href="/learn/guides/dc-opf-python">A guide in Python</Link> solves the same problem for 118 buses, and checks the result with an AC power flow. <Link href="/learn/guides/battery-opf-python">Another</Link> adds a battery and runs for a day.
          </p>
          <p>
            <a href={`${REPO_URL}/blob/main/web/src/engine/lmp.test.ts`}>The tests</a> check the conditions of an optimum in 400 random networks, and the 5-bus system has the prices that pandapower finds. Everything is calculated in your browser.
          </p>
          <p>
            <PracticeFor href="/engineer/locational-prices" />
          </p>
        </section>
        <CalculatorEmbed id="locational-prices" />
      </div>
    </>
  );
}
