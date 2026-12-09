"use client";

import { DataTable } from "@/components/DataTable";
import { Figure } from "@/components/Figure";
import { PageHead } from "@/components/Shell";
import { useApi } from "@/components/useApi";
import { REGISTRY, type SourceEntry } from "@/platform/registry";

const RED: Record<string, string> = { allowed: "var(--ok)", restricted: "var(--bad)", unknown: "var(--warn)" };
const INT: Record<string, string> = { integrated: "integrated", "integrated-withheld": "integrated, withheld publicly", "not-integrated": "not integrated" };

interface SourcesStatus {
  dataMode: "public" | "private";
  entsoe: { configured: boolean; freeReuseAllowlist: Record<string, string> };
  cache: { entries: number; bytes: number };
  ingestion: { lastRunStartedAt: string | null; lastRunFinishedAt: string | null; ok: number; failed: { dataset: string; error: string }[] };
}

export function SourcesView() {
  const st = useApi<SourcesStatus>("/api/sources");
  const s = st.data;
  return (
    <>
      <PageHead
        title="Data sources & licences"
        lead="Every dataset OpenFlux touches, under which terms, and what this deployment does with it. The software is open source; the data keeps its own licence."
      />
      <div className="content">
        {s && (
          <div className={`notice ${s.dataMode === "public" ? "ok" : "warn"}`}>
            <strong>This deployment runs in {s.dataMode} data mode.</strong>{" "}
            {s.dataMode === "public"
              ? "Only openly licensed data is served; restricted datasets are withheld on the server and never reach your browser."
              : "Restricted datasets are served for the operator's internal use only. Do not expose this deployment publicly."}{" "}
            ENTSO-E connector: {s.entsoe.configured ? "configured" : "not configured"}. Cache: {s.cache.entries} responses. Scheduled ingestion:{" "}
            {s.ingestion.lastRunFinishedAt ? `last completed ${s.ingestion.lastRunFinishedAt.slice(0, 16).replace("T", " ")} UTC, ${s.ingestion.ok} datasets refreshed${s.ingestion.failed.length ? `, ${s.ingestion.failed.length} failed` : ""}` : s.ingestion.lastRunStartedAt ? "running" : "not run yet"}.
          </div>
        )}
        <Figure title="Source registry" sub="licence, redistribution and attribution per dataset" foot={<span>Entries marked &ldquo;verify&rdquo; must be re-checked against the provider&apos;s current terms. This page documents OpenFlux&apos;s policy and is not legal advice.</span>}>
          <DataTable<SourceEntry>
            rows={REGISTRY}
            rowKey={(r) => r.id}
            filterPlaceholder="Filter sources"
            maxHeight={2000}
            columns={[
              { key: "provider", label: "Provider", value: (r) => r.provider, format: (v, r) => <span style={{ whiteSpace: "normal", display: "block", maxWidth: 240 }}>{v}<br /><span style={{ color: "var(--text-3)" }}>{r.access}</span></span> },
              { key: "dataset", label: "Dataset", value: (r) => r.dataset, format: (v, r) => <span style={{ whiteSpace: "normal", display: "block", maxWidth: 260 }}>{v}<br /><span style={{ color: "var(--text-3)" }}>{r.update}</span></span> },
              { key: "licence", label: "Licence", value: (r) => r.licence, format: (v, r) => <span style={{ whiteSpace: "normal", display: "block", maxWidth: 220 }}>{r.licenceUrl ? <a href={r.licenceUrl} target="_blank" rel="noreferrer noopener">{v}</a> : v}{r.verify && <span className="status" style={{ color: "var(--warn)", marginLeft: 6 }}>verify</span>}</span> },
              { key: "red", label: "Public redistribution", value: (r) => r.redistribution, format: (v) => <span className="status" style={{ color: RED[v as string] }}>{v}</span> },
              { key: "attr", label: "Attribution", value: (r) => r.attribution, format: (v) => <span style={{ whiteSpace: "normal", display: "block", maxWidth: 180 }}>{v}</span> },
              { key: "int", label: "In OpenFlux", value: (r) => INT[r.integration], format: (v, r) => <span style={{ whiteSpace: "normal", display: "block", maxWidth: 220 }}>{v}{r.notes && <><br /><span style={{ color: "var(--text-3)" }}>{r.notes}</span></>}</span> },
            ]}
          />
        </Figure>
        <section className="prose">
          <h2>How licences are enforced</h2>
          <ul>
            <li>Every data frame carries provenance: source, licence, retrieval time and data status (live, recent, historical, forecast, derived, model, simulated or synthetic).</li>
            <li>Licences propagate: anything derived from restricted data (statistics, forecasts, exports) inherits the restriction.</li>
            <li>In public mode the server withholds restricted frames before they are serialised; the browser receives only a notice.</li>
            <li>The cache stores upstream responses to respect rate limits. It is not published and is not a dataset.</li>
            <li>CSV exports include the attribution line required by CC BY 4.0.</li>
          </ul>
          <h2>Data status labels</h2>
          <p>
            <b>Recent</b> data has been published by the provider but may still be revised. <b>Derived</b> values are computed by OpenFlux (for example the carbon-intensity estimate).{" "}
            <b>Model</b> outputs come from OpenFlux forecasts or simulations. <b>Synthetic</b> data is generated and never presented as measurement.
          </p>
        </section>
      </div>
    </>
  );
}
