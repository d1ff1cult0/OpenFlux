import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { CiteData } from "@/components/CiteData";
import { CopyCode } from "@/components/CopyCode";
import { OutdatedNotice, SourceLine, WithheldNotice } from "@/components/Figure";
import { breadcrumbs } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { StructuredData } from "@/components/StructuredData";
import { OPEN_PRICE_ZONES, pricePath, zoneOfPath, type Zone } from "@/platform/catalog";
import { addDays, cheapestWindow, clock, dayOf, type DaySummary, type MonthSummary } from "@/platform/dayPrices";
import { HOUR } from "@/platform/time";
import { dayPrices, priceMonths, recentPrices } from "@/platform/zonePrices";
import { pageTitle, SITE_URL, TITLE_LENGTH } from "@/site";
import { cents, dayName, euro, monthName } from "../format";

type Props = { params: Promise<{ zone: string }> };

const titleOf = (zone: Zone) => {
  const title = `Electricity price ${zone.name}: today and tomorrow`;
  return title.length > TITLE_LENGTH ? `Electricity price ${zone.name.split(" ")[0]} ${zone.code}: today and tomorrow` : title;
};
const describe = (zone: Zone) => `Day-ahead electricity prices in ${zone.name} for every hour of today and tomorrow, the cheapest hours to come, and the average of every month of the last two years.`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const zone = zoneOfPath((await params).zone);
  if (!zone) return { title: "Page not found" };
  return { title: pageTitle(titleOf(zone)), description: describe(zone), alternates: { canonical: pricePath(zone) } };
}

/** The scale of the bars: it always contains zero. */
const scaleOf = (values: number[]) => {
  const low = Math.min(0, ...values);
  return { low, span: Math.max(0, ...values) - low || 1 };
};
type Scale = ReturnType<typeof scaleOf>;

/** A year and the month before it: from this month back to the same month last year. */
const MONTHS_SHOWN = 13;

/** A price as a number and a bar from zero. */
function Bar({ value, scale, mark }: { value: number; scale: Scale; mark?: "low" | "high" }) {
  const at = (v: number) => (100 * (v - scale.low)) / scale.span;
  return (
    <span className="price-bar" data-mark={mark}>
      <span className="track" aria-hidden="true">
        <span style={{ left: `${at(Math.min(0, value))}%`, width: `${at(Math.max(0, value)) - at(Math.min(0, value))}%` }} />
      </span>
      <span className="n">{euro(value)}</span>
    </span>
  );
}

function Hours({ days, now }: { days: { name: string; summary: DaySummary | null }[]; now: number }) {
  const scale = scaleOf(days.flatMap((d) => d.summary?.hours.map((h) => h.price) ?? []));
  const labels = [...new Set(days.flatMap((d) => d.summary?.hours.map((h) => h.label) ?? []))].sort();
  return (
    <table className="data price-hours">
      <thead>
        <tr>
          <th scope="col">From</th>
          {days.map((d) => (
            <th scope="col" key={d.name}>{d.name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {labels.map((label) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            {days.map((d) => {
              const h = d.summary?.hours.find((x) => x.label === label);
              const current = h && h.t <= now && now < h.t + HOUR;
              return (
                <td key={d.name} aria-current={current ? "time" : undefined}>
                  {h && <Bar value={h.price} scale={scale} mark={h === d.summary?.cheapest ? "low" : h === d.summary?.dearest ? "high" : undefined} />}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Months({ months, scale, current }: { months: MonthSummary[]; scale: Scale; current: string }) {
  return (
    <table className="data price-months">
      <thead>
        <tr>
          <th scope="col">Month</th>
          <th scope="col">Average</th>
          <th scope="col" className="r">Lowest</th>
          <th scope="col" className="r">Highest</th>
          <th scope="col" className="r">Hours below zero</th>
        </tr>
      </thead>
      <tbody>
        {months.map((m) => (
          <tr key={m.month}>
            <th scope="row">{monthName(m.month)}{m.month === current && " so far"}</th>
            <td><Bar value={m.mean} scale={scale} /></td>
            <td className="r">{euro(m.min)}</td>
            <td className="r">{euro(m.max)}</td>
            <td className="r">{Math.round(m.negativeHours)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** How a week compares with the one before it, in €/MWh: a share says little of a price that can be zero or less. */
function comparedWith(week: number, before: number | null) {
  if (before === null) return `${cents(week)} cents per kWh`;
  const difference = euro(Math.abs(week - before));
  return difference === "0.00" ? "the same as the 7 days before" : `${difference} ${week < before ? "less" : "more"} than the 7 days before`;
}

const Reading = ({ name, value, more }: { name: string; value: number; more: string }) => (
  <div className="reading">
    <span className="k">{name}</span>
    <span className="v">
      {euro(value)}
      <small>€/MWh</small>
    </span>
    <span className="k">{more}</span>
  </div>
);

export default async function ZonePricesPage({ params }: Props) {
  const zone = zoneOfPath((await params).zone);
  if (!zone) notFound();
  await connection(); // the day changes, and with it the page
  const now = new Date().getTime();
  const today = dayOf(now);
  const tomorrow = addDays(today, 1);
  const [a, b, closed] = await Promise.all([dayPrices(zone, today), dayPrices(zone, tomorrow), priceMonths(zone, today)]);
  // After the prices of today, so that the store has them.
  const { week, weekBefore, month } = await recentPrices(zone, today);
  const months = month ? [month, ...closed] : closed;
  const monthScale = scaleOf(months.map((m) => m.mean));
  const thisMonth = today.slice(0, 7);
  const both = { step: a.prices.step, points: a.prices.step === b.prices.step ? [...a.prices.points, ...b.prices.points] : a.prices.points };
  const current = both.points.find((p) => p.t <= now && now < p.t + both.step);
  const windows = [1, 2, 3, 4].flatMap((hours) => {
    const w = cheapestWindow(both, hours, now);
    return w ? [{ hours, ...w }] : [];
  });
  const quarters = both.step < HOUR;
  const path = pricePath(zone);
  const csv = `/api/v1/prices/day-ahead?zone=${zone.code}&start=${today}&end=${tomorrow}&format=csv`;
  const cheapest = windows.length > 0 && (
    <section className="figure" aria-labelledby="cheapest">
      <div className="figure-head">
        <h2 id="cheapest">Cheapest hours to come</h2>
        <span className="sub">to charge a car, run a machine or heat water</span>
      </div>
      <div className="figure-body table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th scope="col">In a row</th>
              <th scope="col">When</th>
              <th scope="col" className="r">€/MWh</th>
              <th scope="col" className="r">c/kWh</th>
            </tr>
          </thead>
          <tbody>
            {windows.map((w) => (
              <tr key={w.hours}>
                <th scope="row">{w.hours} h</th>
                <td>{dayOf(w.start) === today ? "Today" : "Tomorrow"} {clock(w.start)}–{clock(w.end)}</td>
                <td className="r">{euro(w.mean)}</td>
                <td className="r">{cents(w.mean)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
  return (
    <>
      <StructuredData
        data={{ "@graph": [breadcrumbs({ name: "Explore", path: "/explore" }, { name: "Prices today", path: "/explore/prices" }, { name: zone.name, path })] }}
      />
      <PageHead title={`Electricity price in ${zone.name}`} lead={`${dayName(today)}${b.summary ? ` and ${dayName(tomorrow)}` : ""}, hour by hour. These are wholesale prices, before taxes, grid costs and the margin of a supplier.`} />
      <div className="content prices">
        <OutdatedNotice provenance={a.provenance} end={today} />
        {a.withheld && <WithheldNotice w={a.withheld} />}
        {a.summary ? (
          <>
            <div className="readings">
              {current && <Reading name="Now" value={current.v} more={`${cents(current.v)} cents per kWh, until ${clock(current.t + both.step)}`} />}
              <Reading name="Average today" value={a.summary.mean} more={`${cents(a.summary.mean)} cents per kWh`} />
              {b.summary && <Reading name="Average tomorrow" value={b.summary.mean} more={`${cents(b.summary.mean)} cents per kWh`} />}
              {week !== null && <Reading name="Average of the last 7 days" value={week} more={comparedWith(week, weekBefore)} />}
            </div>
            {cheapest}
            <section className="figure" aria-labelledby="hours">
              <div className="figure-head">
                <h2 id="hours">Price per hour</h2>
                <span className="sub">€/MWh, time in Brussels</span>
              </div>
              <div className="figure-body">
                <Hours days={[{ name: "Today", summary: a.summary }, ...(b.summary ? [{ name: "Tomorrow", summary: b.summary }] : [])]} now={now} />
                <p className="price-key">
                  <span data-mark="low">cheapest hour</span>
                  <span data-mark="high">dearest hour</span>
                  <span data-mark="now">now</span>
                </p>
              </div>
              <div className="figure-foot">
                <SourceLine provenance={a.provenance} />
                <a href={csv} download>{quarters ? "Prices per quarter-hour (CSV)" : "Prices (CSV)"}</a>
              </div>
            </section>
            {!b.summary && <p className="notice">The prices of tomorrow are not here yet. {zone.code === "CH" ? "The Swiss auction is held in the morning." : "The auction closes at 12:00, and its results usually follow at about 13:00."}</p>}
          </>
        ) : (
          !a.withheld && (
            <p className="notice" role="status">
              The prices of today are not available at the moment, because the source did not deliver them. They appear here once it does. Earlier prices are in the <Link href={`/explore/markets?zones=${zone.code}`}>Market explorer</Link>.
            </p>
          )
        )}
        {!a.summary && cheapest}
        {months.length > 0 && (
          <section className="figure" aria-labelledby="months">
            <div className="figure-head">
              <h2 id="months">Month by month</h2>
              <span className="sub">€/MWh</span>
            </div>
            <div className="figure-body table-wrap">
              <Months months={months.slice(0, MONTHS_SHOWN)} scale={monthScale} current={thisMonth} />
              {months.length > MONTHS_SHOWN && (
                <details className="older-months">
                  <summary>Earlier months</summary>
                  <Months months={months.slice(MONTHS_SHOWN)} scale={monthScale} current={thisMonth} />
                </details>
              )}
            </div>
          </section>
        )}
        <section className="price-text" aria-labelledby="about">
          <h2 id="about">About these prices</h2>
          <p>
            Every day{zone.code === "CH" ? "" : " before noon"}, producers and buyers of electricity bid for each {quarters ? "quarter-hour" : "hour"} of the next day. The auction gives one price for the whole zone, which is the price you see here.{quarters && " A price per hour is the average of its four quarters."}
          </p>
          <p>
            With a dynamic tariff you pay this price plus a margin, grid costs and taxes, so your own price is higher, but the cheapest hours are usually the same. With a fixed tariff these prices change nothing on your bill today. A price below zero means that producers pay to deliver.
          </p>
          <p>
            To let devices follow the price, there are <Link href="/learn/guides/home-assistant-electricity-prices">sensors for Home Assistant</Link>.
          </p>
          <p>
            Read on: <Link href="/learn/guides/day-ahead-prices-python">a year of prices in Python, and what a battery could earn</Link>, or <Link href="/learn/guides/price-forecast-python">how to forecast them</Link>. Compare zones in the <Link href={`/explore/markets?zones=${zone.code}`}>Market explorer</Link>.
          </p>
          <CiteData provenance={a.provenance} path={path} />
        </section>
        <details className="price-embed">
          <summary>Put these prices on your own website or screen</summary>
          <p>
            Paste this where the prices should appear. They renew themselves, and nobody needs an account. <a href={`/embed/prices/${zone.code.toLowerCase()}`}>See how it looks</a>.
          </p>
          <CopyCode label="these prices for another website">{`<iframe src="${SITE_URL}/embed/prices/${zone.code.toLowerCase()}" title="Electricity price ${zone.name}" width="100%" height="320" style="border: 1px solid #dfe4e9; max-width: 640px" loading="lazy"></iframe>`}</CopyCode>
        </details>
        <nav className="price-zones" aria-label="Other zones">
          {OPEN_PRICE_ZONES.filter((z) => z !== zone).map((z) => (
            <Link key={z.code} href={pricePath(z)}>{z.name}</Link>
          ))}
        </nav>
      </div>
    </>
  );
}
