import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { DispatchTool } from "@/views/DispatchTool";

export const metadata = pageMetadata("/engineer/economic-dispatch");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/economic-dispatch" />
      <PageHead title="Economic dispatch calculator" lead="The cheapest way to share a demand over power plants with limits and losses. Move the demand and see which plant follows." />
      <div className="content per-unit-page">
        <section aria-label="Calculator">
          <DispatchTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">Why the marginal costs are equal</h2>
          <p>
            Suppose one plant makes its next MWh for 9 and another one for 8. Then move a MWh from the first to the second: it saves 1. That works until both cost the same, or until one is at a limit. With the cost of a plant{" "}
            <TeX math="C(P) = a + bP + cP^2" /> and <TeX math="\lambda" /> the marginal cost of the system:
          </p>
          <TeX display math={String.raw`b_i + 2 c_i P_i = \lambda \quad\Rightarrow\quad P_i = \frac{\lambda - b_i}{2 c_i}, \qquad \lambda = \frac{P_D + \sum b_i / 2c_i}{\sum 1 / 2c_i}`} />
          <p>
            A plant at its maximum is cheaper than <TeX math="\lambda" />, and one at its minimum is dearer. Fix those at the limit and share the rest again. Be careful with plants on both sides in one round: fix
            only those that the change of <TeX math="\lambda" /> cannot bring back. If the limited outputs together are too small, <TeX math="\lambda" /> goes up, so only the plants at their maximum are sure to stay there.
          </p>
          <p>
            Power that is lost on the way costs too. With losses of <TeX math="\sum B_i P_i^2" />, a plant far from the load gets a penalty factor:
          </p>
          <TeX display math={String.raw`\frac{b_i + 2 c_i P_i}{1 - 2 B_i P_i} = \lambda`} />
        </section>
        <section className="prose" aria-labelledby="market">
          <h2 id="market">From dispatch to electricity price</h2>
          <p>
            An electricity market finds the same dispatch without knowing the costs: plants offer their marginal cost, the cheapest offers are accepted, and the last one sets the price for all. Press <i>Merit order</i>{" "}
            and move the demand to see the price jump from plant to plant. In the <Link href="/explore/markets">Market explorer</Link> are the real prices of Europe, and{" "}
            <Link href="/learn/guides/day-ahead-prices-python">a guide</Link> analyses a year of them.
          </p>
        </section>
        <section className="prose" aria-labelledby="limits">
          <h2 id="limits">What it leaves out</h2>
          <p>
            All plants are on: which ones to start is <Link href="/learn/guides/unit-commitment-python">unit commitment</Link>. The network has no limits either, and a line that is full can make the cheapest dispatch impossible; <Link href="/learn/guides/redispatch-python">redispatch</Link>{" "}
            then moves plants up and down. The cost must have a marginal cost that does not fall with the output.
          </p>
          <p>
            <a href={`${REPO_URL}/blob/main/web/src/engine/economic.test.ts`}>The tests</a> shift output between every pair of plants in 800 random systems, which never makes a dispatch of this page cheaper. Everything is calculated in your browser.
          </p>
          <p>
            <Link href="/learn/guides/economic-dispatch-python">A guide</Link> writes the same calculation in Python, and also finds which plants should run at all.
          </p>
          <p>
            <PracticeFor href="/engineer/economic-dispatch" />
          </p>
        </section>
        <CalculatorEmbed id="economic-dispatch" />
      </div>
    </>
  );
}
