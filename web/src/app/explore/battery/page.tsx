import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PageData } from "@/components/PageData";
import { batteryRanking } from "@/platform/batteryRanking";
import { dayOf } from "@/platform/dayPrices";
import { pageMetadata } from "@/site";
import { BatteryView } from "@/views/Battery";

export const metadata: Metadata = pageMetadata("/explore/battery");

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection(); // the period moves with the months
  const today = dayOf(new Date().getTime());
  return (
    <>
      <PageData href="/explore/battery" />
      <BatteryView query={await searchParams} today={today} ranking={batteryRanking(today)}>
        <section className="price-text" aria-labelledby="method">
          <h2 id="method">What these amounts mean</h2>
          <p>
            <strong>An upper limit, for one market.</strong> The best schedule knows every price of the day and trades as much as it likes at that price. Nobody does better on the day-ahead market with the same battery. A real battery
            bids before the prices are known, and earns less here, but it can also earn on the intraday and balancing markets, which are not counted.
          </p>
          <p>
            <strong>Not in the amounts:</strong> taxes, grid fees, the price of the battery and its ageing. “Costs per MWh” takes off an amount for every MWh that the battery delivers, so that it leaves out trades that hardly pay. A battery at
            home pays taxes and grid fees on what it buys, so these amounts are not what a household saves.
          </p>
          <p>
            <strong>How it is calculated.</strong> Every delivery day stands by itself: the battery starts and ends empty. Energy is counted at the grid connection: a battery of 1 MW and 2 hours delivers 2 MWh when it is full, and buys 2 / 0.85 =
            2.35 MWh for that at an efficiency of 85 %. The schedule is the exact optimum, by dynamic programming, and agrees with a mixed-integer program in SciPy, also on days with prices below zero. Days without all of their prices are left
            out, and an amount per year is the average of the other days times 365.
          </p>
          <p>
            The guide <Link href="/learn/guides/day-ahead-prices-python">day-ahead prices in Python</Link> does the same with a linear program of ten lines, and the <Link href="/engineer/forecasting">Forecasting lab</Link> shows how well prices can
            be known in advance.
          </p>
        </section>
      </BatteryView>
    </>
  );
}
