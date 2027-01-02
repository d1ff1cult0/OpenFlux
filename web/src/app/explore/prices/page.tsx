import { Fragment } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { OutdatedNotice, SourceLine } from "@/components/Figure";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { OPEN_PRICE_ZONES, pricePath } from "@/platform/catalog";
import { commonDay } from "@/platform/analytics";
import { fromStore } from "@/platform/cache";
import { addDays, clock, dayOf, nothingNewer } from "@/platform/dayPrices";
import { HOUR } from "@/platform/time";
import { dayPrices, lastDayWithPrices } from "@/platform/zonePrices";
import { pageMetadata } from "@/site";
import { dayName, euro } from "./format";

export const metadata: Metadata = pageMetadata("/explore/prices");

export default async function PricesPage() {
  await connection(); // the day changes, and with it the page
  const now = new Date().getTime();
  const today = dayOf(now);
  const tomorrow = addDays(today, 1);
  const zones = await Promise.all(OPEN_PRICE_ZONES.map(async (zone) => {
      const [a, b] = await Promise.all([dayPrices(zone, today), dayPrices(zone, tomorrow)]);
      return { zone, today: a, tomorrow: b };
    }));
  // When the source is behind, yesterday says more than a table of dashes.
  const known = zones.filter((z) => z.today.summary).length;
  const before = known < zones.length / 2 ? (await Promise.all(zones.map(({ zone }) => lastDayWithPrices(zone, today)))).flatMap((b) => b ?? []) : [];
  const day = before.length > known ? commonDay(before.map((b) => [b])) : null;
  const shown = day ? await Promise.all(zones.map(async (z) => ({ ...z, today: await fromStore(() => dayPrices(z.zone, day)) }))) : zones;
  const when = day ? "" : " today";
  const provenance = shown.flatMap((z) => z.today.provenance);
  const current = ({ prices }: Awaited<ReturnType<typeof dayPrices>>) => prices.points.find((p) => p.t <= now && now < p.t + prices.step);
  const quarters = zones.some((z) => z.today.prices.step < HOUR);
  const ahead = day ? zones.filter((z) => z.today.summary) : [];
  const published = !day && zones.some((z) => z.tomorrow.summary);
  return (
    <>
      <PageData href="/explore/prices" />
      <PageHead title="Electricity prices today and tomorrow" lead={`Wholesale prices in ${OPEN_PRICE_ZONES.length} European price zones on ${dayName(day ?? today)}. Choose yours for every hour and the cheapest hours to come.`} />
      <div className="content prices">
        {day ? (
          <div className="notice" role="status">The prices of today are not here yet, because the source is behind. These are the latest that most zones have, of {dayName(day)}. New prices appear by themselves.
            {ahead.length > 0 && <> Today is already here for {ahead.map(({ zone }, i) => <Fragment key={zone.code}>{i > 0 && (i === ahead.length - 1 ? " and " : ", ")}<Link href={pricePath(zone)}>{zone.name}</Link></Fragment>)}.</>}
          </div>
        ) : (
          <OutdatedNotice provenance={zones.flatMap((z) => (nothingNewer(z.today.summary, z.tomorrow.summary, now) ? [] : z.today.provenance))} end={today} />
        )}
        <section className="figure" aria-labelledby="zones">
          <div className="figure-head">
            <h2 id="zones">{day ? `Price per zone on ${dayName(day)}` : "Price per zone"}</h2>
            <span className="sub">€/MWh, before taxes and grid costs; times in Brussels</span>
          </div>
          <div className="figure-body table-wrap">
            <table className="data zone-prices">
              <thead>
                <tr>
                  <th scope="col">Zone</th>
                  {!day && <th scope="col" className="r">Now</th>}
                  <th scope="col" className="r">Average{when}</th>
                  {published && <th scope="col" className="r">Average tomorrow</th>}
                  <th scope="col" className="r">Cheapest hour{when}</th>
                  <th scope="col" className="r">Dearest hour{when}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(({ zone, today: a, tomorrow: b }) => (
                  <tr key={zone.code}>
                    <td>
                      <Link href={pricePath(zone)}>{zone.name}</Link>
                    </td>
                    {!day && <td className="r"><strong>{current(a) ? euro(current(a)!.v) : "–"}</strong></td>}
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
          {!day && <>“Now” is the price at {clock(now)}{quarters ? ", for a quarter of an hour; the cheapest and dearest hours are averages of four quarters" : ""}. </>}{published ? "The prices of tomorrow are known." : "The prices of a day are usually known at about 13:00 of the day before."} Divide by 10 for cents per kWh.
        </p>
        <p>
          To compare zones over a longer time, use the <Link href="/explore/markets">Market explorer</Link>. For your own programs there is an <Link href="/engineer/api">API without an account</Link>.
        </p>
      </div>
    </>
  );
}
