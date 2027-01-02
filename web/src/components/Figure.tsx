"use client";

import { Fragment, useState, type ReactNode } from "react";
import { noDataSince } from "@/platform/quality";
import type { Frame, Provenance, Withheld } from "@/platform/types";

const STATUS_LABEL: Record<string, string> = {
  live: "Live",
  delayed: "Recent",
  historical: "Historical",
  forecast: "Third-party forecast",
  derived: "Derived",
  model: "Model output",
  simulated: "Simulated",
  synthetic: "Synthetic",
};

export function StatusTag({ status }: { status: string }) {
  return (
    <span className="status" style={{ color: `var(--st-${status === "forecast" ? "model" : status})` }}>
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

/** The attribution in one line, with the licence behind it; each input, its status and when it was retrieved are folded. */
export function SourceLine({ provenance }: { provenance: Provenance[] }) {
  const distinct = (key: (p: Provenance) => string) => provenance.filter((p, i) => provenance.findIndex((x) => key(x) === key(p)) === i);
  const inputs = distinct((p) => `${p.dataset}|${p.license.attribution}|${p.status}`);
  // The attribution of a model output names its inputs already.
  const named = provenance[0]?.status === "model" ? provenance.slice(0, 1) : distinct((p) => p.license.attribution);
  if (!inputs.length) return null;
  return (
    <>
      <StatusTag status={inputs[0].status} />
      <span>
        Source:{" "}
        {named.map((p, i) => (
          <Fragment key={i}>
            {i > 0 && "; "}
            {p.license.url ? (
              <a href={p.license.url} title="Licence" target="_blank" rel="noreferrer noopener">
                {p.license.attribution}
              </a>
            ) : (
              p.license.attribution
            )}
          </Fragment>
        ))}
      </span>
      <details className="source-details">
        <summary>Details</summary>
        <ul>
          {inputs.map((p, i) => (
            <li key={i}>
              <StatusTag status={p.status} /> {p.dataset} ({p.source}), retrieved {new Date(p.retrievedAt).toISOString().slice(0, 16).replace("T", " ")} UTC
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

const moment = (ms: number, locale = "en-GB") => new Date(ms).toLocaleString(locale, { timeZone: "Europe/Brussels", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/** Data of a period that includes today is renewed every 15 minutes; older than this means that the source does not answer. */
const OUTDATED_MS = 3 * 3_600_000;

/** Says so when the figures of a current period rest on data that could not be renewed. */
export function OutdatedNotice({ provenance: all, end, frame, instead, words }: { provenance: Provenance[]; end: string; frame?: Frame | null; /** The period shown in place of the one that the data do not reach. */ instead?: string; /** In another language, with {source} and {time}. */ words?: { locale: string; text: string } }) {
  const [now] = useState(() => Date.now());
  const age = (p: Provenance) => Date.parse(p.latestRetrievedAt ?? p.retrievedAt);
  // Of a dataset from two sources, the one that answered last has the current period.
  const provenance = all.filter((p) => !all.some((q) => q.dataset === p.dataset && age(q) > age(p)));
  const oldest = provenance.reduce<Provenance | null>((a, p) => (a && age(a) <= age(p) ? a : p), null);
  const until = frame && noDataSince(frame, now);
  if (!oldest || Date.parse(`${end}T23:59:59Z`) < now || now - age(oldest) < OUTDATED_MS) {
    // The source answers, but it has nothing newer.
    return until ? <div className="notice" role="status">There are no data after {moment(until.start)} (Brussels) yet. {instead ? `So you see ${instead}.` : "That time stays empty: nothing is estimated."}</div> : null;
  }
  if (words) return <div className="notice" role="status">{words.text.replace("{source}", oldest.source).replace("{time}", moment(age(oldest), words.locale))}</div>;
  return (
    <div className="notice" role="status">
      {oldest.source} is not answering at the moment. OpenFlux last received data from it on {moment(age(oldest))}
      {until ? `, and they end on ${moment(until.start)}. ${instead ? `So you see ${instead}.` : "The time after that stays empty: nothing is estimated."}` : "."} New data appear here by themselves once the source is back. Times are in Brussels.
    </div>
  );
}

export function QualityLine({ frame }: { frame: Frame }) {
  const q = frame.quality;
  if (q.expectedPoints === 0) return null;
  const pct = (100 * q.presentPoints) / q.expectedPoints;
  return (
    <span title={q.notes.join("\n") || undefined} style={{ color: pct < 99 ? "var(--warn)" : undefined }}>
      {q.missingPoints ? `${Math.min(99.9, pct).toFixed(1)}% of the values are there` : "complete"}
    </span>
  );
}

export function WithheldNotice({ w }: { w: Withheld }) {
  return (
    <div className="notice bad" role="status">
      <strong>{w.dataset}: withheld.</strong> {w.reason} Licence: {w.license.text}
    </div>
  );
}

export function Figure({
  title,
  sub,
  actions,
  children,
  foot,
  loading,
  id,
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  foot?: ReactNode;
  loading?: boolean;
  id?: string;
}) {
  return (
    <section className="figure" aria-labelledby={id}>
      <div className="figure-head">
        <h2 id={id}>{title}</h2>
        {sub && <span className="sub">{sub}</span>}
        {actions && <div className="actions">{actions}</div>}
      </div>
      {loading ? <div className="loading-bar" role="progressbar" aria-label="Loading" /> : <div style={{ height: 2 }} />}
      <div className="figure-body">{children}</div>
      {foot && <div className="figure-foot">{foot}</div>}
    </section>
  );
}

/** What stands where a chart will be: as high as that chart (`height`) and the line under it, so that nothing moves when it comes. */
export function Placeholder({ children, height }: { children: ReactNode; height?: number }) {
  return <div className="placeholder" style={height ? { minHeight: height + 34 } : undefined}>{children}</div>;
}
