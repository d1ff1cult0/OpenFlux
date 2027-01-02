import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { breadcrumbs } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { StructuredData } from "@/components/StructuredData";
import { batteryRanking } from "@/platform/batteryRanking";
import { lastMonths, type Totals } from "@/platform/batteryValue";
import { zoneByCode } from "@/platform/catalog";
import { dayOf } from "@/platform/dayPrices";
import { HOME_BATTERY_TEXTS } from "@/platform/homeBatteryTexts";
import { HOME_BATTERY, LOCAL_PRICES, pricePathIn, type Local } from "@/platform/priceLang";
import { PRICE_TEXTS } from "@/platform/priceTexts";
import { parseDay } from "@/platform/time";
import { pageTitle } from "@/site";

/** In kW; it is full for two hours, so it holds twice as many kWh. */
const POWER = 5;
/** What the sentence above a table is about, in EUR/MWh. */
const TYPICAL_FEE = 150;

export function homeBatteryMetadata(lang: Local): Metadata {
  const T = HOME_BATTERY_TEXTS[lang];
  return {
    title: pageTitle(T.title),
    description: T.description,
    alternates: { canonical: HOME_BATTERY[lang], languages: HOME_BATTERY },
    openGraph: { type: "website", siteName: "OpenFlux", locale: PRICE_TEXTS[lang].locale.replace("-", "_"), images: [{ url: "/screens/share-battery.jpg", width: 1200, height: 630, alt: T.title }] },
  };
}

async function Zones({ lang, today }: { lang: Local; today: string }) {
  const T = HOME_BATTERY_TEXTS[lang];
  const { rows, provenance } = await batteryRanking(today);
  const { locale } = PRICE_TEXTS[lang];
  const euro = (perMw: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format((perMw * POWER) / 1000);
  const tool = (zone: string, fee: number, use: boolean) => `/explore/battery?${new URLSearchParams({ ...(zone !== "BE" && { zone }), power: String(POWER), ...(fee && { fee: String(fee) }), unit: "kW", ...(use && { to: "use" }) })}`;
  const cells = (t: Totals, zone: string, fee: number, use: boolean) => (
    <>
      <td className="r"><a href={tool(zone, fee, use)}>{euro(t.perYear)}</a></td>
      <td className="r">{euro(t.repeated)}</td>
    </>
  );
  if (!rows.some((r) => r.zone in LOCAL_PRICES[lang].zones)) return <p className="notice" role="status">{T.none}</p>;
  const sources = [...new Set(provenance.map((p) => p.license.attribution))];
  return (
    <>
      {Object.entries(LOCAL_PRICES[lang].zones).map(([code, name]) => {
        const home = rows.find((r) => r.zone === code)?.home;
        const typical = home?.find((h) => h.fee === TYPICAL_FEE);
        if (!home || !typical) return null;
        return (
          <section key={code} className="figure" aria-labelledby={`zone-${code}`}>
            <div className="figure-head">
              <h2 id={`zone-${code}`}>{name}</h2>
              <span className="sub">{T.per}</span>
            </div>
            <div className="figure-body">
              <p>{T.sentence(String(TYPICAL_FEE / 10), euro(typical.grid.perYear), euro(typical.use.perYear))}</p>
              <div className="table-wrap">
                <table className="data home-battery">
                  <thead>
                    <tr>
                      <th scope="col" rowSpan={2}>{T.fee}</th>
                      <th scope="colgroup" colSpan={2}>{T.grid}</th>
                      <th scope="colgroup" colSpan={2}>{T.use}</th>
                    </tr>
                    <tr>
                      {[0, 1].flatMap((i) => [<th key={`b${i}`} scope="col" className="r">{T.best}</th>, <th key={`r${i}`} scope="col" className="r">{T.repeated}</th>])}
                    </tr>
                  </thead>
                  <tbody>
                    {home.map((h) => (
                      <tr key={h.fee}>
                        <th scope="row">{h.fee / 10} ct/kWh</th>
                        {cells(h.grid, code, h.fee, false)}
                        {cells(h.use, code, h.fee, true)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        );
      })}
      <p>{T.hourly} {T.source}: {sources.join("; ")}.</p>
    </>
  );
}

/** What a battery at home could earn with a dynamic tariff, in one of the languages of the price pages. */
export async function HomeBattery({ lang }: { lang: Local }) {
  const T = HOME_BATTERY_TEXTS[lang];
  await connection(); // the period moves with the months
  const today = dayOf(new Date().getTime());
  const { start, end } = lastMonths(today, 12);
  const month = (day: string) => new Intl.DateTimeFormat(PRICE_TEXTS[lang].locale, { timeZone: "UTC", month: "long", year: "numeric" }).format(parseDay(day));
  const wholeYear = start.slice(0, 4) === end.slice(0, 4);
  const first = zoneByCode(Object.keys(LOCAL_PRICES[lang].zones)[0])!;
  return (
    <>
      <StructuredData data={{ "@graph": [breadcrumbs({ name: "Energy data", path: "/explore" }, { name: "Battery value", path: "/explore/battery" }, { name: T.title, path: HOME_BATTERY[lang] })] }} />
      <PageHead title={T.title} lead={T.lead(wholeYear ? start.slice(0, 4) : `${month(start)} – ${month(end)}`)} />
      <div className="content prices" lang={lang}>
        <nav className="price-langs" aria-label="Language">
          <Link href="/explore/battery">English</Link>
          {(Object.keys(HOME_BATTERY) as Local[]).map((l) => (l === lang ? <strong key={l}>{LOCAL_PRICES[l].label}</strong> : <Link key={l} href={HOME_BATTERY[l]} hrefLang={l} lang={l}>{LOCAL_PRICES[l].label}</Link>))}
        </nav>
        <Suspense fallback={<p role="status">{T.working}</p>}>
          <Zones lang={lang} today={today} />
        </Suspense>
        <section className="price-text">
          {T.about(
            (text) => <Link href="/explore/battery?power=5&unit=kW">{text}</Link>,
            (text) => <Link href={pricePathIn(lang, first)}>{text}</Link>,
          )}
        </section>
      </div>
    </>
  );
}
