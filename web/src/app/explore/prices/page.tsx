import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { OutdatedNotice, SourceLine } from "@/components/Figure";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { OPEN_PRICE_ZONES, pricePath } from "@/platform/catalog";
import { addDays, clock, dayOf } from "@/platform/dayPrices";
import { HOUR } from "@/platform/time";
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
  const current = ({ prices }: Awaited<ReturnType<typeof dayPrices>>) => prices.points.find((p) => p.t <= now && now < p.t + prices.step);
  const quarters = zones.some((z) => z.today.prices.step < HOUR);
  const published = zones.some((z) => z.tomorrow.summary);
  return (
    <>
      <PageData href="/explore/prices" />
      <PageHead title="Electricity prices today and tomorrow" lead={`Wholesale prices in ${OPEN_PRICE_ZONES.length} European price zones on ${dayName(today)}. Choose yours for every hour and the cheapest hours to come.`} />
      <div className="content prices">
        <OutdatedNotice provenance={provenance} end={today} />
        <section className="figure" aria-labelledby="zones">
          <div className="figure-head">
            <h2 id="zones">Price per zone</h2>
            <span className="sub">€/MWh, before taxes and grid costs; times in Brussels</span>
          </div>
          <div className="figure-body table-wrap">
            <table className="data zone-prices">
              <thead>
                <tr>
                  <th scope="col">Zone</th>
                  <th scope="col" className="r">Now</th>
                  <th scope="col" className="r">Average today</th>
                  {published && <th scope="col" className="r">Average tomorrow</th>}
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
                    <td className="r"><strong>{current(a) ? euro(current(a)!.v) : "–"}</strong></td>
                    <td className="r">{a.summary ? euro(a.summary.mean) : "–"}</td>
                    {published && <td className="r">{b.summary ? euro(b.summary.mean) : "–"}</td>}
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
          “Now” is the price at {clock(now)}{quarters ? ", for a quarter of an hour; the cheapest and dearest hours are averages of four quarters" : ""}. {published ? "The prices of tomorrow are known." : "The prices of tomorrow follow at about 13:00."} Divide by 10 for cents per kWh.
        </p>
        <p>
          To compare zones over a longer time, use the <Link href="/explore/markets">Market explorer</Link>. For your own programs there is an <Link href="/engineer/api">API without an account</Link>.
        </p>
      </div>
    </>
  );
}
