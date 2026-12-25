import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { OutdatedNotice, SourceLine } from "@/components/Figure";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { OPEN_PRICE_ZONES, pricePath } from "@/platform/catalog";
import { addDays, clock, dayOf } from "@/platform/dayPrices";
import { dayPrices } from "@/platform/zonePrices";
import { pageMetadata } from "@/site";
import { dayName, euro } from "./format";

export const metadata: Metadata = pageMetadata("/explore/prices");

export default async function PricesPage() {
  await connection(); // the day changes, and with it the page
  const now = new Date().getTime();
  const today = dayOf(now);
  const tomorrow = addDays(today, 1);
  const zones = await Promise.all(OPEN_PRICE_ZONES.map(async (zone) => ({ zone, today: await dayPrices(zone, today), tomorrow: await dayPrices(zone, tomorrow) })));
  const provenance = zones.flatMap((z) => z.today.provenance);
  const published = zones.some((z) => z.tomorrow.summary);
  return (
    <>
      <PageData href="/explore/prices" />
      <PageHead title="Electricity prices today and tomorrow" lead="Wholesale prices per hour in 15 European price zones. Choose yours for every hour and the cheapest hours to come." />
      <div className="content prices">
        <OutdatedNotice provenance={provenance} end={today} />
        <section className="figure" aria-labelledby="zones">
          <div className="figure-head">
            <h2 id="zones">Average price of the day</h2>
            <span className="sub">€/MWh, before taxes and grid costs</span>
          </div>
          <div className="figure-body table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Zone</th>
                  <th scope="col" className="r">Today</th>
                  <th scope="col" className="r">Tomorrow</th>
                  <th scope="col" className="r">Cheapest hour today</th>
                  <th scope="col" className="r">Dearest hour today</th>
                </tr>
              </thead>
              <tbody>
                {zones.map(({ zone, today: a, tomorrow: b }) => (
                  <tr key={zone.code}>
                    <td>
                      <Link href={pricePath(zone)}>{zone.name}</Link>
                    </td>
                    <td className="r">{a.summary ? euro(a.summary.mean) : "–"}</td>
                    <td className="r">{b.summary ? euro(b.summary.mean) : "–"}</td>
                    <td className="r">{a.summary ? `${a.summary.cheapest.label} (${euro(a.summary.cheapest.price)})` : "–"}</td>
                    <td className="r">{a.summary ? `${a.summary.dearest.label} (${euro(a.summary.dearest.price)})` : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="figure-foot">
            <SourceLine provenance={provenance} />
          </div>
        </section>
        <p>
          Today is {dayName(today)}, and it is {clock(now)} in Brussels. {published ? "The prices of tomorrow are known." : "The prices of tomorrow follow at about 13:00."} Divide by 10 for cents per kWh.
        </p>
        <p>
          To compare zones over a longer time, use the <Link href="/explore/markets">Market explorer</Link>. For your own programs there is an <Link href="/engineer/api">API without an account</Link>.
        </p>
      </div>
    </>
  );
}
