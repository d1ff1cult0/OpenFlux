import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { CopyCode } from "@/components/CopyCode";
import { READ_CSV } from "@/platform/examples";
import { PageHead } from "@/components/Shell";
import { pageMetadata } from "@/site";
import { DATASETS, ENDPOINTS } from "@/platform/apiCatalog";
import { RULES } from "@/platform/openapi";

export const metadata: Metadata = {
  ...pageMetadata("/engineer/api"),
  description: "Open European energy data, the network case library and the OpenFlux power-flow engine over HTTP, with the licence and attribution in every response.",
};

const EXAMPLE = `{
  "api": "openflux/v1",
  "dataset": "day-ahead-price",
  "request": { "zone": "BE", "start": "2026-11-01", "end": "2026-11-07" },
  "licence": {
    "name": "CC BY 4.0",
    "url": "https://creativecommons.org/licenses/by/4.0/",
    "attribution": ["Bundesnetzagentur | SMARD.de, via Energy-Charts.info (CC BY 4.0)"],
    "changes": "Values as published by the source, placed on a regular UTC interval grid ...",
    "notice": "Provided by OpenFlux without warranty. ..."
  },
  "provenance": [{ "source": "Energy-Charts API (Fraunhofer ISE)", "retrieved_at": "...", "status": "historical", "licence_statement": "CC BY 4.0 ..." }],
  "resolution_minutes": 15,
  "timestamps": ["2026-11-01T00:00:00Z", "2026-11-01T00:15:00Z", "..."],
  "series": [{ "key": "BE", "label": "Day-ahead price BE", "unit": "EUR/MWh", "values": [92.1, 88.4, "..."] }],
  "quality": { "expected_points": 672, "present_points": 672, "missing_points": 0, "notes": [] }
}`;

const csvExample = (base: string) => `import pandas as pd

${READ_CSV}

year = read("${base}/api/v1/prices/day-ahead?zone=BE&start=2025-12-01&end=2026-11-30&format=csv")["BE"]
print(year.resample("MS").mean())             # EUR/MWh per month
print((year < 0).sum() / 4, "hours below 0")`;

const powerflowExample = (base: string) => `BASE=${base}
curl -X POST $BASE/api/v1/powerflow \\
  -H 'Content-Type: application/json' \\
  -d "{\\"network\\": $(curl -s $BASE/api/v1/cases/pglib_case14_ieee | jq .network), \\"method\\": \\"ac\\"}"`;

const pythonExample = (base: string) => `import json
from urllib.request import Request, urlopen

BASE = "${base}"

HEADERS = {"Content-Type": "application/json", "User-Agent": "my-script"}


def call(what, **body):
    data = json.dumps(body).encode() if body else None
    with urlopen(Request(f"{BASE}/api/v1/{what}", data, HEADERS)) as r:
        return json.load(r)


def engine(what, **body):
    return call(what, **body)["result"]


network = call("cases/pglib_case118_ieee")["network"]
balanced = engine("balance", network=network)
result = engine("powerflow", network=balanced["network"], method="ac")
print(result["status"], result["summary"]["branch_losses_mw"], "MW of losses")`;

export default async function Page() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return (
    <>
      <PageHead
        title="API"
        lead="The open energy data shown on this site, the network case library and the power-flow engine, over HTTP and JSON. Every data response states its licence, its attribution and what OpenFlux changed."
      />
      <div className="content prose">
        <h2>Rules</h2>
        <ol>
          {RULES.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ol>

        <h2>Endpoints</h2>
        <p>
          Base URL: this website. Machine-readable description: <a href="/api/v1/openapi.json">/api/v1/openapi.json</a> (OpenAPI 3.1). Index: <a href="/api/v1">/api/v1</a>.
        </p>
        {ENDPOINTS.map((e) => (
          <section key={e.method + e.path} className="api-endpoint" aria-labelledby={`ep-${e.method}-${e.path}`}>
            <h3 id={`ep-${e.method}-${e.path}`}>
              <code>
                {e.method} {e.path}
              </code>
            </h3>
            <p>
              {e.summary}
              {e.example && (
                <>
                  {" "}
                  Example: <a href={e.example}>{e.example}</a>
                </>
              )}
            </p>
            {e.params && (
              <ul>
                {e.params.map((p) => (
                  <li key={p.name}>
                    <code>{p.name}</code>
                    {p.required ? " (required)" : ""}: {p.description}
                    {p.values && <> One of {p.values.join(", ")}.</>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}

        <h2>Data and licences</h2>
        <dl className="api-licences">
          {Object.values(DATASETS).map((d) => (
            <div key={d.id}>
              <dt>
                <code>{d.id}</code>
              </dt>
              <dd>
                {d.source}. Licence: {d.licence}. Attribution: <b>{d.attribution}</b>.
              </dd>
            </div>
          ))}
          <div>
            <dt>
              <code>cases</code>
            </dt>
            <dd>IEEE PES PGLib-OPF v23.07 under CC BY 4.0, and OpenFlux test cases under Apache-2.0. Licence and attribution are stated per case in the response.</dd>
          </div>
        </dl>
        <p>
          The full list of sources, including those OpenFlux does not redistribute and why, is on <Link href="/trust/sources">Data sources &amp; licences</Link>. Use the
          attribution from the response itself: it reflects the licence the provider stated for exactly the data you received.
        </p>

        <h2>In Python</h2>
        <p>
          With <code>format=csv</code> the prices, generation, flows and weather come as a table that pandas reads directly. No key and no account are needed. Python&apos;s
          own name for its requests is refused by the network in front of this website, so give another one.{" "}
          <Link href="/learn/guides/day-ahead-prices-python">A guide</Link> goes on from here to what a battery could earn.
        </p>
        <CopyCode label="a year of prices with pandas">{csvExample(`${proto}://${host}`)}</CopyCode>
        <h2>Example</h2>
        <p>
          <code>GET /api/v1/prices/day-ahead?zone=BE&amp;start=2026-11-01&amp;end=2026-11-07</code>
        </p>
        <pre className="mono api-pre">
          {EXAMPLE}
        </pre>
        <p>
          A power flow on a library case, with <code>curl</code> and <code>jq</code>. The request format is <code>openflux.powerflow-request</code> v0; the answer
          wraps an <code>openflux.powerflow-result</code> v0 document whose <code>status</code> says whether it converged.
        </p>
        <CopyCode label="power flow with curl">{powerflowExample(`${proto}://${host}`)}</CopyCode>
        <p>
          The same in Python without extra packages, after balancing the generation of the case. To compute more than a few cases, or without sending your network
          anywhere, <Link href="/engineer/install">run OpenFlux yourself</Link>.
        </p>
        <CopyCode label="balancing and power flow with Python">{pythonExample(`${proto}://${host}`)}</CopyCode>

        <h2>Errors</h2>
        <ul>
          <li>
            <b>400</b>: a parameter is missing or out of range; the message says which.
          </li>
          <li>
            <b>429</b>: rate limit reached; wait for the number of seconds in <code>Retry-After</code>.
          </li>
          <li>
            <b>451</b>: the provider&apos;s licence for this data does not allow public redistribution; the response quotes the licence statement.
          </li>
          <li>
            <b>502, 503</b>: the data source or the engine is not available; retry later.
          </li>
        </ul>

        <h2>Privacy</h2>
        <p>
          The API sets no cookies and needs no key. Rate limiting keeps a salted hash of your IP address in memory for at most ten minutes; it is never written to disk.
          Networks sent to the power-flow and balancing endpoints are solved in memory and not stored. See the <Link href="/privacy">privacy notice</Link>.
        </p>
      </div>
    </>
  );
}
