import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Fragment } from "react";
import { pricesIn } from "@/app/explore/prices/format";
import { CiteData } from "@/components/CiteData";
import { CopyCode } from "@/components/CopyCode";
import { OutdatedNotice, SourceLine, WithheldNotice } from "@/components/Figure";
import { breadcrumbs } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { StructuredData } from "@/components/StructuredData";
import { OPEN_PRICE_ZONES, type Zone } from "@/platform/catalog";
import { addDays, cheapestWindow, clock, dayOf, nothingNewer, type DaySummary, type MonthSummary } from "@/platform/dayPrices";
import { langsOf, languageAlternates, LOCAL_PRICES, pricePathIn, zoneName, type PriceLang } from "@/platform/priceLang";
import { PRICE_TEXTS } from "@/platform/priceTexts";
import { HOUR } from "@/platform/time";
import type { Provenance } from "@/platform/types";
import { dayPrices, lastDayWithPrices, priceMonths, recentPrices } from "@/platform/zonePrices";
import { pageTitle, SITE_URL, TITLE_LENGTH } from "@/site";

export function zonePricesMetadata(lang: PriceLang, zone: Zone): Metadata {
  const T = PRICE_TEXTS[lang];
  const name = zoneName(lang, zone);
  const full = T.title(name);
  const title = pageTitle(full.length > TITLE_LENGTH ? T.title(`${name.split(" ")[0]} ${zone.code}`) : full);
  const alternates = { canonical: pricePathIn(lang, zone), languages: languageAlternates(zone) };
  if (lang === "en") return { title, description: T.description(name), alternates };
  // The picture in link previews is that of the English page: numbers and a chart.
  return { title, description: T.description(name), alternates, openGraph: { type: "website", siteName: "OpenFlux", locale: T.locale.replace("-", "_"), images: [`/explore/prices/${zone.code.toLowerCase()}/opengraph-image`] } };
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
function Bar({ value, scale, mark, lang }: { value: number; scale: Scale; mark?: "low" | "high"; lang: PriceLang }) {
  const at = (v: number) => (100 * (v - scale.low)) / scale.span;
  return (
    <span className="price-bar" data-mark={mark}>
      <span className="track" aria-hidden="true">
        <span style={{ left: `${at(Math.min(0, value))}%`, width: `${at(Math.max(0, value)) - at(Math.min(0, value))}%` }} />
      </span>
      <span className="n">{pricesIn(lang).euro(value)}</span>
    </span>
  );
}

function Hours({ days, now, lang }: { days: { name: string; summary: DaySummary | null }[]; now: number; lang: PriceLang }) {
  const scale = scaleOf(days.flatMap((d) => d.summary?.hours.map((h) => h.price) ?? []));
  const labels = [...new Set(days.flatMap((d) => d.summary?.hours.map((h) => h.label) ?? []))].sort();
  return (
    <table className="data price-hours">
      <thead>
        <tr>
          <th scope="col">{PRICE_TEXTS[lang].from}</th>
          {days.map((d) => (
            <th scope="col" key={d.name}>{d.name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {labels.map((label) => (
          <tr key={label}>
            <th scope="row">{pricesIn(lang).hour(label)}</th>
            {days.map((d) => {
              const h = d.summary?.hours.find((x) => x.label === label);
              const current = h && h.t <= now && now < h.t + HOUR;
              return (
                <td key={d.name} aria-current={current ? "time" : undefined}>
                  {h && <Bar lang={lang} value={h.price} scale={scale} mark={h === d.summary?.cheapest ? "low" : h === d.summary?.dearest ? "high" : undefined} />}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Months({ months, scale, current, lang }: { months: MonthSummary[]; scale: Scale; current: string; lang: PriceLang }) {
  const T = PRICE_TEXTS[lang];
  const { euro, monthName } = pricesIn(lang);
  return (
    <table className="data price-months">
      <thead>
        <tr>
          <th scope="col">{T.month}</th>
          <th scope="col">{T.average}</th>
          <th scope="col" className="r">{T.lowest}</th>
          <th scope="col" className="r">{T.highest}</th>
          <th scope="col" className="r">{T.negative}</th>
        </tr>
      </thead>
      <tbody>
        {months.map((m) => (
          <tr key={m.month}>
            <th scope="row">{monthName(m.month)}{m.month === current && ` ${T.soFar}`}</th>
            <td><Bar lang={lang} value={m.mean} scale={scale} /></td>
            <td className="r">{euro(m.min)}</td>
            <td className="r">{euro(m.max)}</td>
            <td className="r">{Math.round(m.negativeHours)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const Source = ({ label, provenance }: { label: string; provenance: Provenance[] }) => {
  const licences = [...new Map(provenance.map((p) => [p.license.attribution, p.license])).values()];
  return (
    <span>
      {label}:{" "}
      {licences.map((l, i) => (
        <Fragment key={l.attribution}>
          {i > 0 && "; "}
          {l.url ? <a href={l.url} target="_blank" rel="noreferrer noopener">{l.attribution}</a> : l.attribution}
        </Fragment>
      ))}
    </span>
  );
};

const Reading = ({ name, value, more }: { name: string; value: string; more: string }) => (
  <div className="reading">
    <span className="k">{name}</span>
    <span className="v">
      {value}
      <small>€/MWh</small>
    </span>
    <span className="k">{more}</span>
  </div>
);

/** Everything about the prices of one zone, in one of the languages of priceLang.ts. */
export async function ZonePrices({ lang, zone }: { lang: PriceLang; zone: Zone }) {
  const T = PRICE_TEXTS[lang];
  const { euro, cents, dayName, sentence } = pricesIn(lang);
  const name = zoneName(lang, zone);
  const market = `/explore/markets?zones=${zone.code}`;
  await connection(); // the day changes, and with it the page
  const now = new Date().getTime();
  const today = dayOf(now);
  const tomorrow = addDays(today, 1);
  const [a, b, closed] = await Promise.all([dayPrices(zone, today), dayPrices(zone, tomorrow), priceMonths(zone, today)]);
  const last = a.summary || a.withheld ? null : await lastDayWithPrices(zone, today);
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
  const path = pricePathIn(lang, zone);
  const embed = `/embed/prices/${zone.code.toLowerCase()}${lang === "en" ? "" : `?lang=${lang}`}`;
  /** How a week compares with the one before it, in €/MWh: a share says little of a price that can be zero or less. */
  const comparedWith = (value: number, before: number | null) => {
    if (before === null) return T.perKwh(cents(value));
    const difference = euro(Math.abs(value - before));
    return Number(difference.replace(",", ".")) === 0 ? T.sameWeek : T.otherWeek(difference, value < before);
  };
  const csv = `/api/v1/prices/day-ahead?zone=${zone.code}&start=${today}&end=${tomorrow}&format=csv`;
  const cheapest = windows.length > 0 && (
    <section className="figure" aria-labelledby="cheapest">
      <div className="figure-head">
        <h2 id="cheapest">{T.cheapest}</h2>
        <span className="sub">{T.cheapestSub}</span>
      </div>
      <div className="figure-body table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th scope="col">{T.inARow}</th>
              <th scope="col">{T.when}</th>
              <th scope="col" className="r">€/MWh</th>
              <th scope="col" className="r">{T.ct}</th>
            </tr>
          </thead>
          <tbody>
            {windows.map((w) => (
              <tr key={w.hours}>
                <th scope="row">{w.hours} h</th>
                <td>{dayOf(w.start) === today ? T.today : T.tomorrow} {clock(w.start)}–{clock(w.end)}</td>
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
        data={{ "@graph": [breadcrumbs({ name: "Energy data", path: "/explore" }, { name: "Prices today", path: "/explore/prices" }, { name, path })] }}
      />
      <PageHead title={T.heading(name)} lead={T.lead(sentence(dayName(today)), b.summary ? dayName(tomorrow) : null)} />
      <div className="content prices" lang={lang}>
        {langsOf(zone).length > 1 && (
          <nav className="price-langs" aria-label="Language">
            {langsOf(zone).map((l) => {
              const label = l === "en" ? "English" : LOCAL_PRICES[l].label;
              return l === lang ? <strong key={l}>{label}</strong> : <Link key={l} href={pricePathIn(l, zone)} hrefLang={l} lang={l}>{label}</Link>;
            })}
          </nav>
        )}
        {!nothingNewer(a.summary, b.summary, now) && <OutdatedNotice provenance={a.provenance} end={today} words={T.outdated ? { locale: T.locale, text: T.outdated } : undefined} />}
        {a.withheld && <WithheldNotice w={a.withheld} />}
        {a.summary ? (
          <>
            <div className="readings">
              {current && <Reading name={T.now} value={euro(current.v)} more={`${T.perKwh(cents(current.v))}, ${T.until(clock(current.t + both.step))}`} />}
              <Reading name={T.averageToday} value={euro(a.summary.mean)} more={T.perKwh(cents(a.summary.mean))} />
              {b.summary && <Reading name={T.averageTomorrow} value={euro(b.summary.mean)} more={T.perKwh(cents(b.summary.mean))} />}
              {week !== null && <Reading name={T.averageWeek} value={euro(week)} more={comparedWith(week, weekBefore)} />}
            </div>
            {cheapest}
            <section className="figure" aria-labelledby="hours">
              <div className="figure-head">
                <h2 id="hours">{T.perHour}</h2>
                <span className="sub">{T.perHourSub}</span>
              </div>
              <div className="figure-body">
                <Hours lang={lang} days={[{ name: T.today, summary: a.summary }, ...(b.summary ? [{ name: T.tomorrow, summary: b.summary }] : [])]} now={now} />
                <p className="price-key">
                  <span data-mark="low">{T.keyLow}</span>
                  <span data-mark="high">{T.keyHigh}</span>
                  <span data-mark="now">{T.keyNow}</span>
                </p>
              </div>
              <div className="figure-foot">
                {lang === "en" ? <SourceLine provenance={a.provenance} /> : <Source label={T.source} provenance={a.provenance} />}
                <a href={csv} download>{T.csv(quarters)}</a>
              </div>
            </section>
            {!b.summary && <p className="notice">{T.notYet(zone.code === "CH")}</p>}
          </>
        ) : (
          !a.withheld && (
            <p className="notice" role="status">
              {T.missing(market)}
            </p>
          )
        )}
        {!a.summary && cheapest}
        {last && (
          <section className="figure" aria-labelledby="last">
            <div className="figure-head">
              <h2 id="last">{T.lastDay(dayName(last.day))}</h2>
              <span className="sub">{T.perHourSub}</span>
            </div>
            <div className="figure-body">
              <Hours lang={lang} days={[{ name: sentence(dayName(last.day)), summary: last.prices.summary }]} now={now} />
            </div>
            <div className="figure-foot">{lang === "en" ? <SourceLine provenance={last.prices.provenance} /> : <Source label={T.source} provenance={last.prices.provenance} />}</div>
          </section>
        )}
        {months.length > 0 && (
          <section className="figure" aria-labelledby="months">
            <div className="figure-head">
              <h2 id="months">{T.months}</h2>
              <span className="sub">€/MWh</span>
            </div>
            <div className="figure-body table-wrap">
              <Months lang={lang} months={months.slice(0, MONTHS_SHOWN)} scale={monthScale} current={thisMonth} />
              {months.length > MONTHS_SHOWN && (
                <details className="older-months">
                  <summary>{T.earlier}</summary>
                  <Months lang={lang} months={months.slice(MONTHS_SHOWN)} scale={monthScale} current={thisMonth} />
                </details>
              )}
            </div>
          </section>
        )}
        <section className="price-text" aria-labelledby="about">
          <h2 id="about">{T.aboutTitle}</h2>
          {T.about(zone, quarters, market)}
          {lang === "en" && <CiteData provenance={a.provenance} path={path} />}
        </section>
        <details className="price-embed">
          <summary>{T.embed}</summary>
          <p>{T.embedText(embed)}</p>
          <CopyCode label={T.embed}>{`<iframe src="${SITE_URL}${embed}" title="${T.short(name)}" width="100%" height="320" style="border: 1px solid #dfe4e9; max-width: 640px" loading="lazy"></iframe>`}</CopyCode>
        </details>
        <nav className="price-zones" aria-label={T.otherZones}>
          {OPEN_PRICE_ZONES.filter((z) => z !== zone && (lang === "en" || z.code in LOCAL_PRICES[lang].zones)).map((z) => (
            <Link key={z.code} href={pricePathIn(lang, z)}>{zoneName(lang, z)}</Link>
          ))}
        </nav>
      </div>
    </>
  );
}
