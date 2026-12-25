"use client";

import { Fragment, useState, type ReactNode } from "react";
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

/** Data of a period that includes today is renewed every 15 minutes; older than this means that the source does not answer. */
const OUTDATED_MS = 3 * 3_600_000;

/** Says so when the figures of a current period rest on data that could not be renewed. */
export function OutdatedNotice({ provenance: all, end }: { provenance: Provenance[]; end: string }) {
  const [now] = useState(() => Date.now());
  const age = (p: Provenance) => Date.parse(p.latestRetrievedAt ?? p.retrievedAt);
  // Of a dataset from two sources, the one that answered last has the current period.
  const provenance = all.filter((p) => !all.some((q) => q.dataset === p.dataset && age(q) > age(p)));
  const oldest = provenance.reduce<Provenance | null>((a, p) => (a && age(a) <= age(p) ? a : p), null);
  if (!oldest || Date.parse(`${end}T23:59:59Z`) < now || now - age(oldest) < OUTDATED_MS) return null;
  const at = new Date(age(oldest)).toLocaleString("en-GB", { timeZone: "Europe/Brussels", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="notice" role="status">
      {oldest.source} is not answering at the moment. These are the data of {at} (Brussels), the last that OpenFlux received. New data appear here by themselves once the source is back.
    </div>
  );
}

export function QualityLine({ frame }: { frame: Frame }) {
  const q = frame.quality;
  if (q.expectedPoints === 0) return null;
  const pct = (100 * q.presentPoints) / q.expectedPoints;
  return (
    <span title={q.notes.join("\n") || "complete"} style={{ color: pct < 99 ? "var(--warn)" : undefined }}>
      completeness {pct.toFixed(pct === 100 ? 0 : 1)}%{q.gaps.length ? `, ${q.gaps.length} gap(s)` : ""}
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

export function Placeholder({ children }: { children: ReactNode }) {
  return <div className="placeholder">{children}</div>;
}
