"use client";

import { Suspense, use, useEffect, useMemo, useState, type ReactNode } from "react";
import { Announce } from "@/components/Announce";
import { Chart, withTable } from "@/components/Chart";
import "@/components/chartsSoon";
import { DataTable, fmt } from "@/components/DataTable";
import { Figure, Placeholder, SourceLine, WithheldNotice } from "@/components/Figure";
import type { Query } from "@/components/RangeControl";
import { PageHead } from "@/components/Shell";
import { UseData } from "@/components/UseData";
import { useApi } from "@/components/useApi";
import { useQueryInAddress } from "@/components/useQuery";
import { download } from "@/engine/client";
import type { Battery } from "@/engine/battery";
import type { BatteryRanking } from "@/platform/batteryRanking";
import { batteryDay, batteryValue, behindMeter, lastMonths, STANDARD_EFFICIENCY, STANDARD_HOURS, totals, wholeDay, type DayValue } from "@/platform/batteryValue";
import { OPEN_PRICE_ZONES } from "@/platform/catalog";
import { addDays, clock, dayOf, pricesOf, type Prices } from "@/platform/dayPrices";
import { READ_CSV } from "@/platform/examples";
import { HOUR, MINUTE, parseDay } from "@/platform/time";
import { isWithheld, type FrameOrWithheld } from "@/platform/types";

const BUYS = "#0d5ea6";
const SELLS = "#d9853b";
const RESTS = "#c3c9cf";
const LIMITS = { power: [0.1, 100_000], hours: [0.25, 12], efficiency: [50, 100], cost: [0, 500], fee: [0, 1000] } as const;
type Field = keyof typeof LIMITS;
const DEFAULTS: Record<Field, string> = { power: "1", hours: "2", efficiency: String(STANDARD_EFFICIENCY), cost: "0", fee: "0" };
const MONTHS = 12;

/** The number in a field, or null when it is outside its limits. Efficiencies are whole per cents and hours are quarters. */
function valueOf(field: Field, text: string): number | null {
  const v = Number(text.replace(",", "."));
  const [low, high] = LIMITS[field];
  if (!text.trim() || !(v >= low && v <= high)) return null;
  return field === "efficiency" ? Math.round(v) : field === "hours" ? Math.round(v * 4) / 4 : v;
}

const money = (v: number) => `€${fmt(Math.abs(v), Math.abs(v) < 100 ? 2 : 0)}`.replace(/^/, v < -0.005 ? "−" : "");
const monthName = (month: string) => new Date(parseDay(`${month}-01`)).toLocaleDateString("en-GB", { timeZone: "UTC", month: "short", year: "numeric" });
const dayName = (day: string) => new Date(parseDay(day)).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** The days of the period, worked out month by month so that the page keeps answering; null while it is busy. */
function useDays(prices: Prices | null, period: { start: string; end: string }, battery: Battery): DayValue[] | null {
  const { hours, efficiency, cost, fee } = battery;
  const { start, end } = period;
  const [found, setFound] = useState<{ key: string; prices: Prices; days: DayValue[] } | null>(null);
  const key = [start, end, hours, efficiency, cost, fee].join();
  useEffect(() => {
    if (!prices) return;
    const days: DayValue[] = [];
    let from = start;
    let timer: ReturnType<typeof setTimeout>;
    const part = () => {
      const to = addDays(from, 29);
      days.push(...batteryValue(prices, { start: from, end: to < end ? to : end }, { hours, efficiency, cost, fee }).days);
      from = addDays(from, 30);
      if (from <= end) timer = setTimeout(part);
      else setFound({ key, prices, days });
    };
    timer = setTimeout(part, 120); // while someone types
    return () => clearTimeout(timer);
  }, [prices, start, end, hours, efficiency, cost, fee, key]);
  return found?.key === key && found.prices === prices ? found.days : null;
}

function Ranking({ ranking, zone, onZone }: { ranking: Promise<BatteryRanking>; zone: string; onZone: (zone: string) => void }) {
  const { rows, provenance, start, end } = use(ranking);
  if (!rows.length) return <Placeholder>There is not a year of prices in store yet.</Placeholder>;
  const hourly = rows.filter((r) => r.minutes === 60).map((r) => r.name);
  return (
    <>
      <DataTable
        caption="Most that a battery could have earned per price zone, in euros per kW and year"
        rows={rows}
        rowKey={(r) => r.zone}
        initialSort={{ key: "h2", dir: "desc" }}
        onRowClick={(r) => onZone(r.zone)}
        selectedKey={zone}
        columns={[
          { key: "zone", label: "Zone", value: (r) => r.name },
          ...STANDARD_HOURS.map((h, i) => ({ key: `h${h}`, label: `${h} h`, align: "r" as const, title: `A battery that is full for ${h} h at full power, €/kW per year`, value: (r: (typeof rows)[number]) => r.values[i].perYear / 1000, format: (v: number | string | null) => fmt(v as number, 0) })),
          { key: "repeated", label: "2 h, schedule of the day before", align: "r", title: "The same battery with the best schedule of the day before, €/kW per year", value: (r) => r.values[1].repeated / 1000, format: (v) => fmt(v as number, 0) },
          { key: "cycles", label: "Cycles (2 h)", align: "r", title: "Full cycles per year of the battery of 2 h", value: (r) => r.values[1].cycles, format: (v) => fmt(v as number, 0) },
        ]}
      />
      <div className="figure-note">
        {monthName(start.slice(0, 7))} to {monthName(end.slice(0, 7))}, efficiency {STANDARD_EFFICIENCY} %, no costs. Choose a zone to see it in the charts.
        {hourly.length > 0 && ` ${hourly.join(" and ")} ${hourly.length > 1 ? "trade" : "trades"} per hour and the others per quarter of an hour, which gives a battery more differences to use.`}
      </div>
      <div className="figure-foot inset"><SourceLine provenance={provenance} /></div>
    </>
  );
}

export function BatteryView({ query, today, ranking, children }: { query: Query; today: string; ranking: Promise<BatteryRanking>; children: ReactNode }) {
  const asked = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : "");
  const [zone, setZone] = useState(() => OPEN_PRICE_ZONES.find((z) => z.code === asked("zone").toUpperCase() || z.code.toLowerCase() === asked("zone").toLowerCase())?.code ?? "BE");
  const [unit, setUnit] = useState<"MW" | "kW">(asked("unit") === "kW" ? "kW" : "MW");
  const [form, setForm] = useState<Record<Field, string>>(() => Object.fromEntries((Object.keys(DEFAULTS) as Field[]).map((f) => [f, valueOf(f, asked(f)) === null ? DEFAULTS[f] : asked(f)])) as Record<Field, string>);
  const [ownUse, setOwnUse] = useState(asked("to") === "use");
  const [chosenDay, setDay] = useState<string | null>(/^\d{4}-\d{2}-\d{2}$/.test(asked("day")) ? asked("day") : null);
  const values = Object.fromEntries((Object.keys(DEFAULTS) as Field[]).map((f) => [f, valueOf(f, form[f])])) as Record<Field, number | null>;
  const wrong = (Object.keys(DEFAULTS) as Field[]).filter((f) => values[f] === null);
  const { hours, efficiency, cost: wear, fee, power } = { hours: values.hours ?? 2, efficiency: values.efficiency ?? STANDARD_EFFICIENCY, cost: values.cost ?? 0, fee: values.fee ?? 0, power: values.power ?? 1 };
  const battery = useMemo(() => behindMeter({ hours, efficiency }, { wear, fee, ownUse }), [hours, efficiency, wear, fee, ownUse]);
  /** From € per MW to € for this battery. */
  const size = unit === "MW" ? power : power / 1000;
  const amount = (v: number) => v.toLocaleString("en-GB", { maximumFractionDigits: 2 });
  const energy = `${amount(power * hours)} ${unit}h`;
  const name = OPEN_PRICE_ZONES.find((z) => z.code === zone)!.name;
  const period = useMemo(() => lastMonths(today, MONTHS), [today]);
  useQueryInAddress({ zone: zone === "BE" ? null : zone, ...Object.fromEntries((Object.keys(DEFAULTS) as Field[]).map((f) => [f, form[f] === DEFAULTS[f] || values[f] === null ? null : form[f]])), unit: unit === "MW" ? null : unit, to: ownUse ? "use" : null, day: chosenDay });

  // One day more at the start, whose schedule the first day repeats, and everything after the last whole month for the chart of one day.
  const data = useApi<{ frames: Record<string, FrameOrWithheld>; errors: Record<string, string> }>(`/api/data/prices?zones=${zone}&start=${addDays(period.start, -1)}&end=${addDays(today, 1)}`);
  const frame = data.data?.frames[zone];
  const shown = frame && !isWithheld(frame) ? frame : null;
  const prices = useMemo(() => (shown ? pricesOf(shown) : null), [shown]);
  const days = useDays(prices, period, battery);
  const sum = days && totals({ days, incomplete: 0 }, hours);
  const expected = Math.round((parseDay(period.end) - parseDay(period.start)) / (24 * HOUR)) + 1;
  const best = days?.length ? days.reduce((a, b) => (b.earned > a.earned ? b : a)).day : null;
  const last = prices?.points.length ? dayOf(prices.points[prices.points.length - 1].t) : null;
  const latest = (last && prices && Array.from({ length: 14 }, (_, n) => addDays(last, -n)).find((d) => wholeDay(prices, d))) || null;
  const day = chosenDay ?? latest;
  const one = useMemo(() => (prices && day ? batteryDay(prices, day, battery) : null), [prices, day, battery]);

  const monthly = useMemo(() => {
    if (!days) return null;
    const months = [...new Set(days.map((d) => d.day.slice(0, 7)))];
    const of = (month: string, key: "earned" | "repeated") => days.filter((d) => d.day.startsWith(month)).reduce((a, d) => a + d[key] * size, 0);
    const bars = (name: string, color: string, key: "earned" | "repeated") => ({ name, type: "bar", color, barMaxWidth: 26, data: months.map((m) => of(m, key)) });
    return withTable(
      {
        grid: { left: 62, right: 12, top: 46, bottom: 28 },
        legend: { top: 0, left: 0 },
        tooltip: { trigger: "axis", valueFormatter: (v: number) => money(v) },
        xAxis: { type: "category", data: months.map(monthName) },
        yAxis: { type: "value", name: "€", nameLocation: "end", nameGap: 8, nameTextStyle: { align: "left" } },
        series: [bars("best schedule", BUYS, "earned"), bars("schedule of the day before", "#9dbbd6", "repeated")],
      },
      { columns: ["Month", "Best schedule (€)", "Schedule of the day before (€)"], rows: months.map((m) => [monthName(m), of(m, "earned"), of(m, "repeated")]) },
    );
  }, [days, size]);

  const daily = useMemo(() => {
    if (!one || !prices) return null;
    const { points, schedule } = one;
    const does = schedule.power.map((p) => (p < 0 ? "buys" : p > 0 ? "sells" : "rests"));
    const times = points.map((p) => clock(p.t));
    const bars = (what: string, color: string) => ({ name: what, type: "bar", stack: "price", barCategoryGap: "6%", color, data: points.map((p, i) => (does[i] === what ? p.v : null)) });
    const scaled = (mwh: number) => mwh * power;
    return withTable(
      {
        animation: false,
        grid: [{ left: 62, right: 12, top: 46, height: 200 }, { left: 62, right: 12, top: 290, height: 70 }],
        legend: { top: 0, left: 0, data: ["buys", "sells", "rests"] },
        tooltip: {
          trigger: "axis",
          formatter: (ps: { dataIndex: number }[]) => {
            const i = ps[0].dataIndex;
            const p = schedule.power[i];
            return `${times[i]}–${clock(points[i].t + prices.step)}<br/><b>${fmt(points[i].v, 2)} €/MWh</b><br/>${p ? `${does[i]} at ${fmt(Math.abs(p) * power, 2)} ${unit}` : "rests"}<br/>${fmt(scaled(schedule.stored[i]), 2)} ${unit}h left`;
          },
        },
        axisPointer: { link: [{ xAxisIndex: "all" }] },
        xAxis: [
          { type: "category", data: times, axisLabel: { show: false }, axisTick: { show: false } },
          { type: "category", data: times, gridIndex: 1, axisLabel: { interval: (_: number, v: string) => v.endsWith(":00") && Number(v.slice(0, 2)) % 3 === 0 } },
        ],
        yAxis: [
          { type: "value", name: "price, €/MWh", nameLocation: "end", nameGap: 8, nameTextStyle: { align: "left" } },
          { type: "value", gridIndex: 1, min: 0, max: scaled(hours), interval: scaled(hours) / 2, name: `in the battery, ${unit}h`, nameLocation: "end", nameGap: 8, nameTextStyle: { align: "left" } },
        ],
        series: [
          bars("buys", BUYS),
          bars("sells", SELLS),
          bars("rests", RESTS),
          { name: "in the battery", type: "line", xAxisIndex: 1, yAxisIndex: 1, color: "#2d7a4a", symbol: "none", lineStyle: { width: 1.5 }, areaStyle: { opacity: 0.16 }, data: schedule.stored.map(scaled) },
        ],
      },
      {
        columns: ["From", "Price (€/MWh)", "Battery", `Power (${unit}, above zero it sells)`, `In the battery at the end (${unit}h)`],
        rows: points.map((p, i) => [times[i], p.v, does[i], schedule.power[i] * power, scaled(schedule.stored[i])]),
      },
    );
  }, [one, prices, power, unit, hours]);

  const field = (f: Field, label: string, after: ReactNode, step: string) => (
    <span className="field-with-unit">
      <label htmlFor={`battery-${f}`}>{label}</label>
      <input id={`battery-${f}`} type="number" inputMode="decimal" min={LIMITS[f][0]} max={LIMITS[f][1]} step={step} value={form[f]} aria-invalid={values[f] === null || undefined} onChange={(e) => setForm({ ...form, [f]: e.target.value })} />
      {after}
    </span>
  );
  const names: Record<Field, string> = { power: "power", hours: "hours", efficiency: "efficiency", cost: "wear", fee: "taxes and fees" };
  const error = data.error ?? data.data?.errors[zone];
  const busy = data.loading || (!!prices && !days);
  const save = () => {
    const attribution = shown!.provenance[0]?.license.attribution;
    const rows = days!.map((d) => [d.day, d.earned * size, d.repeated * size, d.delivered * size, d.bought * size].map((v) => (typeof v === "number" ? v.toFixed(3) : v)).join(","));
    download(`openflux-battery-${zone}-${period.start}-${period.end}.csv`, `# Battery of ${power} ${unit} and ${energy}, efficiency ${efficiency} %, wear ${wear} EUR per MWh delivered, taxes and fees ${fee} EUR per MWh bought${ownUse ? " and saved on own use" : ""}, zone ${zone}. Calculated by OpenFlux (openflux.eu) with known prices: an upper limit.\n# Prices: ${attribution}.\nday,earned_eur,earned_with_schedule_of_day_before_eur,delivered_mwh,bought_mwh\n${rows.join("\n")}\n`, "text/csv");
  };
  return (
    <>
      <PageHead title="What a battery can earn" lead={`The most that a battery could have earned with the day-ahead prices of the last twelve months in ${OPEN_PRICE_ZONES.length} European price zones, and when it would have charged on any day.`} />
      <div className="toolbar battery-toolbar">
        <span className="field-with-unit">
          <label htmlFor="battery-zone">Price zone</label>
          <select id="battery-zone" value={zone} onChange={(e) => setZone(e.target.value)}>
            {OPEN_PRICE_ZONES.map((z) => <option key={z.code} value={z.code}>{z.name}</option>)}
          </select>
        </span>
        {field("power", "Power", (
          <select aria-label="Unit of power" value={unit} onChange={(e) => setUnit(e.target.value as "MW" | "kW")}>
            <option>MW</option>
            <option>kW</option>
          </select>
        ), "any")}
        {field("hours", "Full for", <span>h</span>, "0.25")}
        {field("efficiency", "Efficiency", <span>%</span>, "1")}
        {field("cost", "Wear", <span>€ per MWh delivered</span>, "any")}
        {field("fee", "Taxes and fees", <span>€ per MWh bought</span>, "any")}
        <span className="field-with-unit">
          <label htmlFor="battery-to">Delivers</label>
          <select id="battery-to" value={ownUse ? "use" : "grid"} onChange={(e) => setOwnUse(e.target.value === "use")}>
            <option value="grid">to the grid</option>
            <option value="use">to your own use</option>
          </select>
        </span>
      </div>
      <div className="content battery">
        <Announce>{sum && !busy ? `At most ${money(sum.perYear * size)} a year in ${name}.` : ""}</Announce>
        {wrong.map((f) => <div key={f} className="notice bad" role="alert">The value for {names[f]} must be between {fmt(LIMITS[f][0], LIMITS[f][0] % 1 ? 2 : 0)} and {fmt(LIMITS[f][1], 0)}. The results are still those of {f === "power" ? `1 ${unit}` : `${DEFAULTS[f]}`}.</div>)}
        {frame && isWithheld(frame) && <WithheldNotice w={frame} />}
        {error && <div className="notice bad" role="alert">The prices of {name} could not be loaded: {error}</div>}
        {!error && (
          <div className="readings" aria-busy={busy}>
            <div className="reading">
              <span className="k">At most, in a year</span>
              <span className="v">{sum ? money(sum.perYear * size) : "…"}</span>
              <span className="k">battery of {amount(power)} {unit} and {energy} in {name}</span>
            </div>
            <div className="reading">
              <span className="k">That is</span>
              <span className="v">{sum ? `€${fmt(sum.perYear / 1000, 0)}` : "…"}<small>per kW</small></span>
              <span className="k">{sum ? `€${fmt(sum.perYear / 1000 / hours, 0)} per kWh of storage` : " "}</span>
            </div>
            <div className="reading">
              <span className="k">With the schedule of the day before</span>
              <span className="v">{sum ? money(sum.repeated * size) : "…"}</span>
              <span className="k">{sum && sum.perYear > 0 ? (sum.repeated < 0 ? "a loss, without knowing any price" : `${fmt((100 * sum.repeated) / sum.perYear, 0)} % of it, without knowing any price`) : " "}</span>
            </div>
            <div className="reading">
              <span className="k">Full cycles</span>
              <span className="v">{sum ? fmt(sum.cycles, 0) : "…"}<small>a year</small></span>
              <span className="k">{sum ? `${fmt(sum.cycles / 365, 1)} a day` : " "}</span>
            </div>
          </div>
        )}
        <Figure
          title="Earned per month"
          sub={`${name}, ${monthName(period.start.slice(0, 7))} to ${monthName(period.end.slice(0, 7))}`}
          loading={busy}
          actions={<button disabled={!days?.length} onClick={save}>Every day as CSV</button>}
          foot={shown ? <><SourceLine provenance={shown.provenance} />{days && days.length < expected && <span>{expected - days.length} of {expected} days are left out, because not all of their prices are there</span>}</> : undefined}
        >
          {monthly && days?.length ? <Chart option={monthly} height={280} ariaLabel={`Most that the battery could have earned per month in ${name}`} credit={shown?.provenance} /> : <Placeholder height={busy ? 280 : undefined}>{busy ? "Calculating…" : "No prices for this period"}</Placeholder>}
        </Figure>
        <Figure
          title="The best schedule of one day"
          sub={day ? <>{dayName(day)}{one ? `: ${money(one.schedule.earned * size)}` : ""}</> : undefined}
          loading={data.loading}
          actions={day && (
            <>
              <button aria-label="Day before" disabled={day <= period.start} onClick={() => setDay(addDays(day, -1))}>‹</button>
              <input type="date" aria-label="Day" value={day} min={period.start} max={last ?? undefined} onChange={(e) => e.target.value && setDay(e.target.value)} />
              <button aria-label="Day after" disabled={!last || day >= last} onClick={() => setDay(addDays(day, 1))}>›</button>
              {best && <button aria-pressed={day === best} onClick={() => setDay(best)}>Best day</button>}
            </>
          )}
        >
          {daily ? <Chart option={daily} height={390} ariaLabel={`Price of every ${prices!.step === HOUR ? "hour" : `${prices!.step / MINUTE} minutes`} of ${day} with what the battery does, and the energy in the battery`} credit={shown?.provenance} /> : <Placeholder height={data.loading ? 390 : undefined}>{data.loading ? "Loading prices…" : "Not all prices of this day are there. Choose another day."}</Placeholder>}
        </Figure>
        <Figure title="The same batteries in every zone" sub="€ per kW and year, at most">
          <Suspense fallback={<Placeholder height={420}>Calculating a year for every zone…</Placeholder>}>
            <Ranking ranking={ranking} zone={zone} onZone={setZone} />
          </Suspense>
        </Figure>
        {children}
        <UseData
          provenance={shown?.provenance ?? []}
          path="/explore/battery"
          links={[{ label: `Prices of ${name}`, path: `/api/v1/prices/day-ahead?zone=${zone}&start=${period.start}&end=${period.end}` }]}
          python={(url) => `import pandas as pd

${READ_CSV}

price = read("${url(`/api/v1/prices/day-ahead?zone=${zone}&start=${period.start}&end=${period.end}`)}")["${zone}"]  # EUR/MWh
spread = price.groupby(price.index.date).agg(lambda day: day.max() - day.min())
print(spread.describe())`}
        />
      </div>
    </>
  );
}
