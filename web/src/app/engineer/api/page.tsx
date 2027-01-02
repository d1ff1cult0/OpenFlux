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

// The start of the real answer, as it came on 2 January 2027.
const EXAMPLE = `{
  "api": "openflux/v1",
  "dataset": "day-ahead-price",
  "request": { "zone": "BE", "start": "2026-11-01", "end": "2026-11-07" },
  "licence": {
    "name": "CC BY 4.0",
    "url": "https://creativecommons.org/licenses/by/4.0/",
    "attribution": ["Bundesnetzagentur | SMARD.de (CC BY 4.0)"],
    "changes": "Values as published by the source, placed on a regular UTC interval grid ...",
    "notice": "Provided by OpenFlux without warranty. ..."
  },
  "provenance": [{ "source": "SMARD.de (Bundesnetzagentur)", "retrieved_at": "2027-01-01T16:50:14.173Z", "status": "historical", ... }],
  "resolution_minutes": 15,
  "timestamps": ["2026-11-01T00:00:00Z", "2026-11-01T00:15:00Z", "2026-11-01T00:30:00Z", ...],
  "series": [{ "key": "BE", "label": "Day-ahead price BE", "unit": "EUR/MWh", "values": [251.5, 243.85, 242.64, ...] }],
  "quality": { "expected_points": 672, "present_points": 672, "missing_points": 0, "notes": [] }
}`;

const todayExample = (base: string) => `curl "${base}/api/v1/prices/today?zone=BE"`;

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

const CONTENTS = [
  ["start", "Start"],
  ["endpoints", "Endpoints"],
  ["answer", "What an answer looks like"],
  ["power-flow", "Solve a power flow"],
  ["rules", "Limits and licences"],
  ["errors", "Errors"],
  ["privacy", "Privacy"],
];

/** The two that describe the API itself are in the text. */
const LISTED = ENDPOINTS.filter((e) => e.path !== "/api/v1" && e.path !== "/api/v1/openapi.json");
const anchor = (e: (typeof ENDPOINTS)[number]) => e.path.replace("/api/v1/", "").replace(/[^a-z]+/g, "-").replace(/-$/, "");

export default async function Page() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const base = `${proto}://${host}`;
  return (
    <>
      <PageHead title="API" lead="European electricity prices, generation and flows, test networks and a power-flow engine, over HTTP. No key and no account." />
      <div className="content prose with-contents">
        <nav className="page-contents" aria-label="On this page">
          <ul>
            {CONTENTS.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`}>{label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <div>
          <h2 id="start">Start</h2>
          <p>
            The price of electricity in Belgium now, every hour of today and tomorrow, and the cheapest hours to come. You can also <a href="/api/v1/prices/today?zone=BE">open it in the browser</a>.
          </p>
          <CopyCode label="the prices of today with curl">{todayExample(base)}</CopyCode>
          <p>
            A year of prices in pandas. With <code>format=csv</code> the prices, generation, flows and weather come as a table:
          </p>
          <CopyCode label="a year of prices with pandas">{csvExample(base)}</CopyCode>
          <p>
            Give your program a name, as <code>User-Agent</code> does here: Python&apos;s own name for its requests is refused by the network in front of this website.{" "}
            <Link href="/learn/guides/day-ahead-prices-python">A guide</Link> goes on from here to what a battery could earn.
          </p>

          <h2 id="endpoints">Endpoints</h2>
          <p>
            All addresses start with <code>{base}</code>. For programs there is a description in <a href="/api/v1/openapi.json">OpenAPI 3.1</a> and an <a href="/api/v1">index</a>.
          </p>
          {LISTED.map((e) => (
            <section key={e.method + e.path} className="api-endpoint" aria-labelledby={anchor(e)}>
              <h3 id={anchor(e)}>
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

          <h2 id="answer">What an answer looks like</h2>
          <p>
            The start of <code>/api/v1/prices/day-ahead?zone=BE&amp;start=2026-11-01&amp;end=2026-11-07</code>. Every answer with data says under which licence it is, whom to name, and where the
            data came from.
          </p>
          <pre className="mono api-pre">{EXAMPLE}</pre>

          <h2 id="power-flow">Solve a power flow</h2>
          <p>
            A network of the library, with <code>curl</code> and <code>jq</code>. The <code>status</code> in the result says whether it converged.
          </p>
          <CopyCode label="power flow with curl">{powerflowExample(base)}</CopyCode>
          <p>The same in Python without extra packages, after balancing the generation of the case:</p>
          <CopyCode label="balancing and power flow with Python">{pythonExample(base)}</CopyCode>
          <p>
            For more than a few networks, or to keep yours to yourself, the <Link href="/engineer/install">Python package</Link> does this on your own computer, without limits.
          </p>

          <h2 id="rules">Limits and licences</h2>
          <ol>
            {RULES.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ol>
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
            Use the attribution from the response itself: it reflects the licence the provider stated for exactly the data you received. All sources, including those OpenFlux does not
            redistribute and why, are on <Link href="/trust/sources">Data sources &amp; licences</Link>.
          </p>

          <h2 id="errors">Errors</h2>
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
              <b>503</b>: the data source or the engine is not available; retry later.
            </li>
          </ul>

          <h2 id="privacy">Privacy</h2>
          <p>
            The API sets no cookies and needs no key. Rate limiting keeps a salted hash of your IP address in memory for at most ten minutes; it is never written to disk. Networks sent to
            the power-flow and balancing endpoints are solved in memory and not stored. See the <Link href="/privacy">privacy notice</Link>.
          </p>
        </div>
      </div>
    </>
  );
}
