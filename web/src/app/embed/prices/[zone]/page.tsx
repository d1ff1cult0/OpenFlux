import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { pricesIn } from "@/app/explore/prices/format";
import { Renew } from "@/components/Renew";
import { addDays, clock, dayOf } from "@/platform/dayPrices";
import { isPriceLang, pricePathIn, zoneIn, zoneName, type PriceLang } from "@/platform/priceLang";
import { PRICE_TEXTS } from "@/platform/priceTexts";
import { HOUR } from "@/platform/time";
import { dayPrices } from "@/platform/zonePrices";
import { SITE_URL } from "@/site";

type Props = { params: Promise<{ zone: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The zone, in the language after "?lang=" if there is a page of the zone in that language, and otherwise in English. */
async function asked({ params, searchParams }: Props) {
  const [{ zone: name }, { lang: wanted }] = await Promise.all([params, searchParams]);
  const lang: PriceLang = isPriceLang(wanted) && zoneIn(wanted, name) ? wanted : "en";
  return { zone: zoneIn(lang, name), lang };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { zone, lang } = await asked(props);
  if (!zone) return { title: "Zone not found" };
  // The page of the zone is the one to find.
  return { title: PRICE_TEXTS[lang].short(zoneName(lang, zone)), robots: { index: false }, alternates: { canonical: pricePathIn(lang, zone) } };
}

/** The prices of today and tomorrow for an iframe on another site. It renews itself on a screen that stays on. */
export default async function PriceWidget(props: Props) {
  const { zone, lang } = await asked(props);
  if (!zone) notFound();
  await connection();
  const T = PRICE_TEXTS[lang];
  const { cents, dayName, euro, hour, sentence } = pricesIn(lang);
  const now = new Date().getTime();
  const today = dayOf(now);
  const dates = [today, addDays(today, 1)];
  const loaded = await Promise.all(dates.map((day) => dayPrices(zone, day)));
  const days = loaded.flatMap(({ summary }, i) => (summary ? [{ name: i ? T.tomorrow : T.today, day: dates[i], summary }] : []));
  const { prices, provenance } = loaded[0];
  const current = prices.points.find((p) => p.t <= now && now < p.t + prices.step);
  const low = Math.min(0, ...days.map((d) => d.summary.cheapest.price));
  const span = Math.max(0, ...days.map((d) => d.summary.dearest.price)) - low || 1;
  const percent = (v: number) => (100 * v) / span;
  return (
    <article className="price-widget" lang={lang}>
      <Renew minutes={15} />
      <header>
        <h1>{T.short(zoneName(lang, zone))}</h1>
        {current && (
          <p>
            <strong>{cents(current.v)}</strong> {T.widget.now}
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
                aria-label={T.widget.summary(sentence(dayName(day)), cents(summary.mean), cents(summary.cheapest.price), hour(summary.cheapest.label), cents(summary.dearest.price), hour(summary.dearest.label))}
              >
                {summary.hours.map((h) => (
                  <span key={h.t} title={`${hour(h.label)}: ${T.perKwh(cents(h.price))} (${euro(h.price)} €/MWh)`} data-now={h.t <= now && now < h.t + HOUR ? "" : undefined}>
                    <span
                      data-mark={h === summary.cheapest ? "low" : h === summary.dearest ? "high" : undefined}
                      style={{ bottom: `${percent(Math.min(0, h.price) - low)}%`, height: `max(1px, ${percent(Math.abs(h.price))}%)` }}
                    />
                  </span>
                ))}
              </div>
              <h2>
                {name} <small>{T.widget.average} {cents(summary.mean)}</small>
              </h2>
              <p>
                <span data-mark="low">{hour(summary.cheapest.label)} {cents(summary.cheapest.price)}</span>
                <span data-mark="high">{hour(summary.dearest.label)} {cents(summary.dearest.price)}</span>
              </p>
            </section>
          ))}
        </div>
      ) : (
        <p>{T.widget.missing}</p>
      )}
      <footer>
        <span>
          {T.widget.foot(clock(now))}
          {provenance[0] && ` ${provenance[0].license.attribution}.`}
        </span>
        <a href={`${SITE_URL}${pricePathIn(lang, zone)}`} target="_blank" rel="noopener">
          {T.widget.more}
        </a>
      </footer>
    </article>
  );
}
