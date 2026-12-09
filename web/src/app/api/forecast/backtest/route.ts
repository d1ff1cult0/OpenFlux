import { MIX_COUNTRIES, zoneByCode } from "@/platform/catalog";
import {
  backtest,
  calendarFeatures,
  derivedProvenance,
  standardModels,
  type ForecastContext,
} from "@/platform/forecast";
import { handle, json } from "@/platform/http";
import { enforce } from "@/platform/licensing";
import { resample } from "@/platform/quality";
import { dayAheadPrice, publicPower } from "@/platform/sources/energyCharts";
import { BRUSSELS, hourlyWeather } from "@/platform/sources/openMeteo";
import { DAY, HOUR, formatDay, parseDay, startOfDayUtc } from "@/platform/time";
import { isWithheld, type Frame, type Provenance } from "@/platform/types";

const MAX_DAYS = 120;
const WEATHER_KEYS = ["temperature_2m", "wind_speed_100m", "shortwave_radiation"];
/** Calendar features (hour of day, day of week) use this local time zone. */
const CALENDAR_TZ = "Europe/Brussels";

function hourly(frame: Frame, key: string): (number | null)[] {
  const s = frame.series.find((x) => x.key === key);
  if (!s) throw new Error(`series ${key} not present in ${frame.provenance[0]?.dataset ?? "frame"}`);
  if (frame.resolutionMinutes === 60) return s.values;
  if (frame.resolutionMinutes > 60) throw new Error(`resolution ${frame.resolutionMinutes} min is coarser than hourly`);
  return resample(frame.timestamps, s.values, frame.resolutionMinutes, 60).values;
}

const r2 = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const r4 = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 1e4) / 1e4);

function intParam(params: URLSearchParams, name: string, def: number, min: number, max: number): number {
  const raw = params.get(name);
  if (raw === null || raw === "") return def;
  const v = Number(raw);
  if (!Number.isInteger(v) || v < min || v > max) throw new Error(`${name} must be an integer between ${min} and ${max}`);
  return v;
}

/**
 * GET /api/forecast/backtest?target=price|load&zone=BE&start=YYYY-MM-DD&end=YYYY-MM-DD&train_days=28&weather=1&shown_days=14
 *
 * Rolling-origin backtest of the baseline forecasters (see platform/forecast.ts):
 * one forecast per day, issued at 00:00 UTC for the next 24 hours, evaluated
 * over [start, end] (inclusive days, at most 120). Returns metrics for every
 * model, the forecasts of the last `shown_days` issue days with actuals,
 * provenance of inputs and of the derived model output, and the assumptions.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const params = new URL(req.url).searchParams;
    const target = params.get("target") ?? "price";
    if (target !== "price" && target !== "load") throw new Error("target must be price or load");
    const zoneCode = params.get("zone") ?? "BE";
    const zone = zoneByCode(zoneCode);
    if (!zone) throw new Error(`unknown or unsupported bidding zone ${zoneCode}`);
    const country = zone.country;
    if (target === "load" && (!country || !MIX_COUNTRIES.some((c) => c.code === country)))
      throw new Error(`no load data for zone ${zoneCode}`);

    const yesterday = startOfDayUtc(Date.now()) - DAY;
    const evalEnd = (params.get("end") ? parseDay(params.get("end")!) : yesterday) + DAY; // exclusive
    const evalStart = params.get("start") ? parseDay(params.get("start")!) : evalEnd - 60 * DAY;
    if (!(evalStart < evalEnd)) throw new Error("start must be before end");
    const evalDays = Math.round((evalEnd - evalStart) / DAY);
    if (evalDays > MAX_DAYS) throw new Error(`evaluation period longer than ${MAX_DAYS} days`);
    const trainDays = intParam(params, "train_days", 28, 7, 56);
    const shownDays = intParam(params, "shown_days", 14, 1, 31);
    const weatherRequested = params.get("weather") === "1";
    const useWeather = weatherRequested && zone.code === "BE";

    // Training window plus one week for the t−168 lag before the first issue.
    const historyDays = trainDays + 7;
    const range = { start: evalStart - historyDays * DAY, end: evalEnd };
    const warnings: string[] = [];

    const [targetFrame, weatherFrame] = await Promise.all([
      target === "price" ? dayAheadPrice(zone.code, range) : publicPower(country!, range),
      useWeather
        ? hourlyWeather(BRUSSELS, range).catch((e: Error) => {
            warnings.push(`Weather data unavailable (${e.message}); the weather model was not run.`);
            return null;
          })
        : Promise.resolve(null),
    ]);

    // Licence policy on every input: if any input is withheld, nothing derived from it is served.
    const datasetName = target === "price" ? `Day-ahead price ${zone.code}` : `Load ${country!.toUpperCase()}`;
    const checked = enforce(targetFrame, datasetName);
    if (isWithheld(checked)) return json({ withheld: checked });
    if (weatherFrame) {
      const w = enforce(weatherFrame, "Weather Brussels");
      if (isWithheld(w)) return json({ withheld: w });
    }

    const t0 = performance.now();
    const y = hourly(targetFrame, target === "price" ? zone.code : "Load");
    const n = y.length;
    const timestamps = Array.from({ length: n }, (_, i) => range.start + i * HOUR);
    const exog: Record<string, (number | null)[]> = {};
    let weatherCoverage: number | null = null;
    if (weatherFrame) {
      for (const k of WEATHER_KEYS) exog[k] = hourly(weatherFrame, k).slice(0, n);
      // Share of hours with complete weather from the first training window onwards.
      const from = (historyDays - trainDays) * 24;
      let ok = 0;
      for (let i = from; i < n; i++) if (WEATHER_KEYS.every((k) => exog[k][i] !== null)) ok++;
      weatherCoverage = n - from > 0 ? ok / (n - from) : 0;
      if (weatherCoverage < 0.999) {
        const first = exog[WEATHER_KEYS[0]].findIndex((v) => v !== null);
        warnings.push(
          `Weather covers ${(100 * weatherCoverage).toFixed(0)}% of the training and evaluation hours` +
            (first >= 0 ? ` (available from ${formatDay(timestamps[first])}; the weather source keeps a limited number of past days)` : "") +
            ". The weather model trains only on hours with complete weather and abstains on days with less than one week of such rows, so it may be scored on fewer hours.",
        );
      }
    }
    if (weatherRequested && !useWeather) warnings.push(`Weather inputs are available for BE (Brussels) only; ignored for ${zone.code}.`);

    const ctx: ForecastContext = { timestamps, y, exog, calendar: calendarFeatures(timestamps, CALENDAR_TZ) };
    const models = standardModels(weatherFrame ? WEATHER_KEYS : []);
    const result = backtest(ctx, models, {
      firstIssue: historyDays * 24,
      issues: evalDays,
      horizon: 24,
      trainHours: trainDays * 24,
    });
    const computeMs = Math.round(performance.now() - t0);

    // Actuals and forecasts for the last `shownDays` issue days.
    const shownIssues = result.issueTimes.slice(-shownDays);
    const shownStart = shownIssues[0] ?? evalEnd;
    const i0 = Math.round((shownStart - range.start) / HOUR);
    const actual = {
      start: shownStart,
      stepMinutes: 60,
      values: y.slice(i0, i0 + shownIssues.length * 24).map(r2),
    };

    const unit = target === "price" ? "EUR/MWh" : "MW";
    const inputs: Provenance[] = [...targetFrame.provenance, ...(weatherFrame?.provenance ?? [])];
    const generatedAt = Date.now();
    const model = derivedProvenance([targetFrame, ...(weatherFrame ? [weatherFrame] : [])], {
      dataset: `Backtest of baseline forecasts, ${target === "price" ? "day-ahead price" : "load"} ${zone.code}, ${formatDay(evalStart)} to ${formatDay(evalEnd - DAY)}`,
      endpoint: `/api/forecast/backtest?${params.toString()}`,
      generatedAt,
      note: weatherFrame
        ? "Weather inputs are model analyses/short-range forecasts used as perfect-foresight stand-ins: results of the weather model are optimistic."
        : undefined,
    });

    const assumptions = [
      "These are baseline models for benchmarking forecasting methods. They are not trading advice and are not tuned for any market.",
      "One forecast per day, issued at 00:00 UTC for the next 24 hourly steps. Target values from the issue time onwards are hidden from the models. This is a 1–24 h ahead benchmark, not the day-ahead auction timetable (gate closure 12:00 CET on the previous day).",
      "Lagged target features use lags of at least 24 h (t−24, t−48, t−168), so no forecast hour uses a value at or after the issue time.",
      `Models are refitted every day on a rolling ${trainDays}-day training window.`,
      "Quantiles are the point forecast plus empirical quantiles of the model's residuals over the training window: a simple calibration method that assumes the same error distribution for every hour and horizon. Ridge residuals are in-sample (slightly understate uncertainty); profile-mean residuals are leave-one-out.",
      `Hour-of-day and day-of-week features use ${CALENDAR_TZ} local time. No public-holiday calendar is used.`,
      target === "price"
        ? "Day-ahead prices at 15-minute resolution are averaged to hourly values; an hour with any missing quarter-hour is treated as missing."
        : "Load is the Energy-Charts public 'Load' series, averaged to hourly values; an hour with any missing quarter-hour is treated as missing.",
      "Missing values are never imputed. Each model is scored on the hours where both its forecast and the actual exist; skill scores compare a model with naive-24h on the hours both forecast.",
      ...(weatherFrame
        ? [
            "Weather inputs (temperature at 2 m, wind speed at 100 m, shortwave radiation) are Open-Meteo model analyses and short-range forecasts for a single point (Brussels), used as if they had been known at issue time (perfect foresight). Real weather forecasts have errors, so the weather model's scores are optimistic.",
          ]
        : []),
    ];

    return json(
      {
        target,
        zone: zone.code,
        country,
        unit,
        period: { start: formatDay(evalStart), end: formatDay(evalEnd - DAY), days: evalDays },
        trainDays,
        horizon: result.horizon,
        issueHourUtc: 0,
        calendarTimeZone: CALENDAR_TZ,
        weather: {
          requested: weatherRequested,
          used: !!weatherFrame,
          location: weatherFrame ? BRUSSELS : null,
          coverage: r4(weatherCoverage),
        },
        quantiles: result.quantiles,
        models: result.models.map((m) => ({
          name: m.name,
          label: m.label,
          description: m.description,
          exogKeys: m.exogKeys,
          metrics: {
            ...m.metrics,
            mae: r4(m.metrics.mae),
            rmse: r4(m.metrics.rmse),
            bias: r4(m.metrics.bias),
            pinball: r4(m.metrics.pinball),
            coverage50: r4(m.metrics.coverage50),
            coverage80: r4(m.metrics.coverage80),
            coverage90: r4(m.metrics.coverage90),
            quantileHit: m.metrics.quantileHit.map(r4),
            skillMae: r4(m.metrics.skillMae),
            skillPinball: r4(m.metrics.skillPinball),
            maeByHorizon: m.metrics.maeByHorizon.map(r4),
          },
        })),
        actual,
        forecasts: result.models.map((m) => ({
          model: m.name,
          days: m.forecasts.slice(-shownDays).map((f) => ({
            issueTime: f.issueTime,
            point: f.point.map(r2),
            quantiles: f.quantiles.map((row) => row.map(r2)),
          })),
        })),
        provenance: { inputs, model },
        quality: { target: targetFrame.quality, weather: weatherFrame?.quality ?? null },
        assumptions,
        warnings,
        generatedAt: new Date(generatedAt).toISOString(),
        computeMs,
      },
      { maxAge: 300 },
    );
  });
}
