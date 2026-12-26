"use client";

import { PageHead } from "@/components/Shell";
import { useApi } from "@/components/useApi";
import { REGISTRY, type Integration, type Redistribution, type SourceEntry } from "@/platform/registry";

const GROUPS: { integration: Integration; title: string; lead: string }[] = [
  { integration: "integrated", title: "Used on this site", lead: "Openly licensed, so you may use the data elsewhere if you give the attribution. Some notes add conditions." },
  { integration: "integrated-withheld", title: "Only on a private server", lead: "OpenFlux can read these, but their terms do not allow showing them to everybody. A public server withholds them." },
  { integration: "not-integrated", title: "Not used", lead: "Considered, with the reason why they are not here." },
];

const REDISTRIBUTION: Record<Redistribution, string> = {
  allowed: "Allowed, with attribution",
  restricted: "Not allowed",
  unknown: "Unclear, so treated as not allowed",
};

function Source({ entry: r }: { entry: SourceEntry }) {
  return (
    <li id={r.id}>
      <div>
        <h3>{r.dataset}</h3>
        <p>{r.provider}</p>
      </div>
      <dl>
        <div>
          <dt>Licence</dt>
          <dd>
            {r.licenceUrl ? (
              <a href={r.licenceUrl} target="_blank" rel="noreferrer noopener">
                {r.licence}
              </a>
            ) : (
              r.licence
            )}
            {r.verify && " (check the current terms before relying on this)"}
          </dd>
        </div>
        {r.integration !== "integrated" && (
          <div>
            <dt>Sharing</dt>
            <dd>{REDISTRIBUTION[r.redistribution]}</dd>
          </div>
        )}
        <div>
          <dt>Attribution</dt>
          <dd>{r.attribution}</dd>
        </div>
        <div>
          <dt>Access</dt>
          <dd>{r.access}</dd>
        </div>
        <div>
          <dt>Updates</dt>
          <dd>{r.update}</dd>
        </div>
        {r.notes && (
          <div>
            <dt>Notes</dt>
            <dd>{r.notes}</dd>
          </div>
        )}
      </dl>
    </li>
  );
}

interface SourcesStatus {
  dataMode: "public" | "private";
  entsoe: { configured: boolean; freeReuseAllowlist: Record<string, string> };
  notAnswering: { host: string; since: string }[];
  cache: { entries: number; bytes: number; permanent: number };
  ingestion: {
    lastRunStartedAt: string | null;
    lastRunFinishedAt: string | null;
    ok: number;
    failed: { dataset: string; error: string }[];
    backfill: { months: number; running: boolean; total: number; done: number; downloaded: number; failed: unknown[]; lastFinishedAt: string | null };
  };
}

export function SourcesView() {
  const st = useApi<SourcesStatus>("/api/sources");
  const s = st.data;
  return (
    <>
      <PageHead
        title="Data sources & licences"
        lead="Where every number comes from, what you may do with it, and whom to credit. The software is open source; the data keeps its own licence."
      />
      <div className="content">
        {s?.dataMode === "private" && (
          <div className="notice warn">
            <strong>This server runs in private data mode.</strong> Restricted data is served for the operator&apos;s own use. Do not expose it to the public.
          </div>
        )}
        {s?.notAnswering.map((o) => (
          <div key={o.host} className="notice warn">
            <strong>{o.host} is not answering</strong>, for the first time at {o.since.slice(0, 16).replace("T", " ")} UTC as far as this server knows. Pages show the data that was stored before, with its age, and it is asked again every few minutes.
          </div>
        ))}
        {GROUPS.map((g) => (
          <section key={g.integration} className="sources" aria-labelledby={g.integration}>
            <h2 id={g.integration}>{g.title}</h2>
            <p>{g.lead}</p>
            <ul>
              {REGISTRY.filter((r) => r.integration === g.integration).map((r) => (
                <Source key={r.id} entry={r} />
              ))}
            </ul>
          </section>
        ))}
        <section className="prose">
          <h2>How licences are enforced</h2>
          <ul>
            <li>Every data frame carries provenance: source, licence, retrieval time and data status (live, recent, historical, forecast, derived, model, simulated or synthetic).</li>
            <li>Licences propagate: anything derived from restricted data (statistics, forecasts, exports) inherits the restriction.</li>
            <li>In public mode the server withholds restricted frames before they are serialised; the browser receives only a notice.</li>
            <li>Openly licensed data is archived locally per calendar month: closed months are kept permanently, months that ended in the last 60 days are re-checked daily for revisions, and the current month is refreshed every 15 minutes. Restricted data is never downloaded in public mode, so it never enters the archive.</li>
            <li>CSV exports include the attribution line required by CC BY 4.0.</li>
          </ul>
          <h2>Data status labels</h2>
          <p>
            <b>Recent</b> data has been published by the provider but may still be revised. <b>Derived</b> values are computed by OpenFlux (for example the carbon-intensity estimate).{" "}
            <b>Model</b> outputs come from OpenFlux forecasts or simulations. <b>Synthetic</b> data is generated and never presented as measurement.
          </p>
          <p>This page documents the policy of OpenFlux and is not legal advice.</p>
          {s && <ServerStatus status={s} />}
        </section>
      </div>
    </>
  );
}

/** What this server stores and when it last fetched data; for whoever runs it. */
function ServerStatus({ status: s }: { status: SourcesStatus }) {
  const { ingestion: g } = s;
  const b = g.backfill;
  const time = (t: string) => `${t.slice(0, 16).replace("T", " ")} UTC`;
  return (
    <details>
      <summary>Status of this server</summary>
      <ul>
        <li>
          {s.dataMode === "public"
            ? "Public data mode: only openly licensed data is served."
            : "Private data mode: restricted data is served too."}
        </li>
        <li>ENTSO-E connector: {s.entsoe.configured ? "configured" : "not configured"}.</li>
        <li>
          Archive: {s.cache.entries} stored responses ({(s.cache.bytes / 1048576).toFixed(0)} MB), {s.cache.permanent} of them closed periods that are kept.
        </li>
        <li>
          Last update:{" "}
          {g.lastRunFinishedAt
            ? `${time(g.lastRunFinishedAt)}, ${g.ok} datasets refreshed${g.failed.length ? `, ${g.failed.length} failed` : ""}`
            : g.lastRunStartedAt
              ? "running"
              : "not run yet"}
          .
        </li>
        {b.months > 0 && (
          <li>
            Archive of the last {b.months} months:{" "}
            {b.running
              ? `${b.done} of ${b.total} files checked, ${b.downloaded} downloaded`
              : b.lastFinishedAt
                ? `complete, ${b.total - b.failed.length} of ${b.total} files stored`
                : "scheduled"}
            .
          </li>
        )}
      </ul>
    </details>
  );
}
