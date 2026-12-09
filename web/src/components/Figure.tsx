"use client";

import type { ReactNode } from "react";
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

/** One-line source attribution with licence, status and retrieval time. */
export function SourceLine({ provenance, extra }: { provenance: Provenance[]; extra?: ReactNode }) {
  const seen = new Set<string>();
  const unique = provenance.filter((p) => {
    const k = `${p.source}|${p.license.attribution}|${p.status}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return (
    <>
      {unique.map((p, i) => (
        <span key={i} style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
          <StatusTag status={p.status} />
          <span>
            Source: {p.license.attribution}
            {p.license.url && (
              <>
                {" "}
                <a href={p.license.url} target="_blank" rel="noreferrer noopener">
                  licence
                </a>
              </>
            )}
          </span>
          <span title={p.retrievedAt}>retrieved {new Date(p.retrievedAt).toISOString().slice(0, 16).replace("T", " ")} UTC</span>
        </span>
      ))}
      {extra}
    </>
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
