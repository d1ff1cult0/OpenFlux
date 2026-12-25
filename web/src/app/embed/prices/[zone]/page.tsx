import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cents, dayName, euro } from "@/app/explore/prices/format";
import { Renew } from "@/components/Renew";
import { pricePath, zoneOfPath } from "@/platform/catalog";
import { addDays, clock, dayOf } from "@/platform/dayPrices";
import { HOUR } from "@/platform/time";
import { dayPrices } from "@/platform/zonePrices";
import { SITE_URL } from "@/site";

type Props = { params: Promise<{ zone: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const zone = zoneOfPath((await params).zone);
  if (!zone) return { title: "Zone not found" };
  // The page of the zone is the one to find.
  return { title: `Electricity price ${zone.name}`, robots: { index: false }, alternates: { canonical: pricePath(zone) } };
}

/** The prices of today and tomorrow for an iframe on another site. It renews itself on a screen that stays on. */
export default async function PriceWidget({ params }: Props) {
  const zone = zoneOfPath((await params).zone);
  if (!zone) notFound();
  await connection();
  const now = new Date().getTime();
  const today = dayOf(now);
  const dates = [today, addDays(today, 1)];
  const loaded = await Promise.all(dates.map((day) => dayPrices(zone, day)));
  const days = loaded.flatMap(({ summary }, i) => (summary ? [{ name: i ? "Tomorrow" : "Today", day: dates[i], summary }] : []));
  const { prices, provenance } = loaded[0];
  const current = prices.points.find((p) => p.t <= now && now < p.t + prices.step);
  const low = Math.min(0, ...days.map((d) => d.summary.cheapest.price));
  const span = Math.max(0, ...days.map((d) => d.summary.dearest.price)) - low || 1;
  const percent = (v: number) => (100 * v) / span;
  return (
    <article className="price-widget">
      <Renew minutes={15} />
      <header>
        <h1>Electricity price {zone.name}</h1>
        {current && (
          <p>
            <strong>{cents(current.v)}</strong> cents per kWh now
          </p>
        )}
      </header>
      {days.length ? (
        <div className="days">
          {days.map(({ name, day, summary }) => (
            <section key={day}>
              <div
                className="columns"
                role="img"
                aria-label={`${dayName(day)}: ${cents(summary.mean)} cents per kWh on average, lowest ${cents(summary.cheapest.price)} from ${summary.cheapest.label}, highest ${cents(summary.dearest.price)} from ${summary.dearest.label}`}
              >
                {summary.hours.map((h) => (
                  <span key={h.t} title={`${h.label}: ${cents(h.price)} cents per kWh (${euro(h.price)} €/MWh)`} data-now={h.t <= now && now < h.t + HOUR ? "" : undefined}>
                    <span
                      data-mark={h === summary.cheapest ? "low" : h === summary.dearest ? "high" : undefined}
                      style={{ bottom: `${percent(Math.min(0, h.price) - low)}%`, height: `max(1px, ${percent(Math.abs(h.price))}%)` }}
                    />
                  </span>
                ))}
              </div>
              <h2>
                {name} <small>average {cents(summary.mean)}</small>
              </h2>
              <p>
                <span data-mark="low">{summary.cheapest.label} {cents(summary.cheapest.price)}</span>
                <span data-mark="high">{summary.dearest.label} {cents(summary.dearest.price)}</span>
              </p>
            </section>
          ))}
        </div>
      ) : (
        <p>The prices are not available at the moment.</p>
      )}
      <footer>
        <span>
          Wholesale price at {clock(now)}, before taxes and grid costs.
          {provenance[0] && ` ${provenance[0].license.attribution}.`}
        </span>
        <a href={`${SITE_URL}${pricePath(zone)}`} target="_blank" rel="noopener">
          Every hour on OpenFlux
        </a>
      </footer>
    </article>
  );
}
