# Compliance notes

This document records how OpenFlux is designed with respect to EU rules that
are likely to be relevant to the project and to people who deploy it. It
describes design choices and their limits. It does not claim that OpenFlux,
or any deployment of it, complies with any law.

## Not legal advice; operator responsibilities

**This is not legal advice.** It was written by software developers, has not
been reviewed by a lawyer, and may be incomplete or out of date. Laws and
their interpretation change.

OpenFlux is software. **The person or organisation that deploys and operates
an OpenFlux instance (the "operator") is responsible for that deployment**:
being the GDPR controller, publishing a legal notice, configuring logging and
retention, choosing the data mode, holding licences for any restricted data
used in private mode, complying with provider terms (e.g. Open-Meteo
commercial use), and any sector-specific obligations. Operators should obtain
their own legal advice.

## Data protection (GDPR, ePrivacy)

Design choices in the web app (`web/`):

- **Data minimisation.** No user accounts, no cookies, no local storage of
  identifiers, no analytics, no tracking pixels, no advertising.
- **No third-party requests from the browser.** Fonts (IBM Plex via
  `@fontsource`), map geometry and the WebAssembly engine are served by the
  deployment itself. Energy and weather data are fetched server-side; upstream
  providers see the server, not the visitor.
- **Imported networks stay in the browser.** Files opened in the Grid
  workbench are parsed and solved locally (WebAssembly in a Web Worker). They
  are sent to a server only if WebAssembly is unavailable and the client
  falls back to the engine server; that request is processed in memory and not
  stored by OpenFlux.
- **No IP logging by the application.** OpenFlux's own log lines (ingestion
  summaries, API errors) contain no IP addresses or request identifiers. A
  reverse proxy, container platform or hosting provider in front of a
  deployment may log IP addresses; that is under the operator's control.
- **Legal basis.** The privacy page states that delivering pages requires
  processing the visitor's IP address and request details, on the basis of
  legitimate interest (GDPR art. 6(1)(f)). Operators who keep access logs
  should define and publish a short retention period.
- **Cookies / ePrivacy.** Because the app stores nothing on the visitor's
  device, there is no consent banner. Under ePrivacy Directive art. 5(3)
  consent is required for storing or accessing information on the user's
  device unless strictly necessary; operators who add cookies, analytics or
  embedded third-party content must reassess this.
- **Controller.** The operator, identified through `OPENFLUX_OPERATOR_NAME`,
  `OPENFLUX_OPERATOR_ADDRESS`, `OPENFLUX_OPERATOR_EMAIL` (and optionally
  `OPENFLUX_OPERATOR_EXTRA`), shown on the privacy and legal pages. The
  OpenFlux project is not the controller of third-party deployments.
- **Supervisory authority.** For deployments established in Belgium: the
  Data Protection Authority (Gegevensbeschermingsautoriteit / Autorité de
  protection des données), https://www.dataprotectionauthority.be. Elsewhere,
  the authority of the operator's establishment.

## Legal notice (e-commerce rules, Digital Services Act)

Information-society services must identify their provider (e-Commerce
Directive 2000/31/EC art. 5, implemented nationally; in Belgium in the Code of
Economic Law). The legal notice page is filled from the `OPENFLUX_OPERATOR_*`
variables and shows a warning when they are missing. OpenFlux hosts no
user-generated content, which suggests that most Digital Services Act
obligations for hosting services and platforms do not apply; operators who
add such features must reassess.

## Data licensing

Software licence (Apache-2.0) and data licences are separate. The registry
of sources, licences, redistribution status and attribution is
`web/src/platform/registry.ts`, shown on the Data sources & licences page.
Key points as recorded there (entries marked "verify" must be re-checked
against the provider's current terms):

- **Energy-Charts API** states a licence in every response. Day-ahead prices
  are CC BY 4.0 (attribution "Bundesnetzagentur | SMARD.de") only for AT, BE,
  CH, CZ, DE-LU, DK1, DK2, FR, HU, IT-North, NL, NO2, PL, SE4 and SI; other
  zones are marked "private and internal use only". OpenFlux classifies each
  response at runtime.
- **SMARD.de** (Bundesnetzagentur) is the origin of those prices and is asked
  directly while Energy-Charts does not answer. Its page on the use of data
  (https://www.smard.de/en/datennutzung, read on 2026-12-25) puts the data of
  the section "Market data visuals" under CC BY 4.0 with the attribution
  "Bundesnetzagentur | SMARD.de". It adds that the licensing of wholesale
  prices is under examination in the HEDWIG proceedings and that a new concept
  is being developed. The files carry no licence statement of their own, so
  `sources/smard.ts` reads the page once a day, compares the passage with the
  one that was checked, and refuses the data if it differs or could not be
  read for a week. Then a person has to read the new terms before the recorded
  passage is changed. No rule on automated access was found; requests are made
  one at a time, and closed weeks are stored and not requested again.
  The same files, page and check serve for generation and load of Germany and
  Austria.
- **Elia Open Data** (Belgium) can supply generation, load and flows while
  Energy-Charts does not answer. It is off (`OPENFLUX_ELIA=on` turns it on)
  until a person has checked the licence. Its licence page
  (https://opendata.elia.be/pages/licence/, read on 2026-12-26) puts the data
  under CC BY 4.0. `sources/publishers.ts` reads the page once a day and
  refuses the data without that statement.
- **RTE / ODRE** (France) publishes its data under the Licence Ouverte 2.0,
  which is not on the list of licences that OpenFlux passes on, so it is not
  used.
- **ENTSO-E Transparency Platform** day-ahead prices (document type A44,
  article 12.1.d) are not on ENTSO-E's list of data available for free re-use
  (the data belongs to the NEMOs) and are withheld in public mode. The
  free re-use allowlist in `licensing.ts` is empty until each document type
  has been verified.
- **Open-Meteo** data is CC BY 4.0; the free API tier is for non-commercial
  use. Commercial deployments need an Open-Meteo subscription
  (`OPEN_METEO_API_KEY`, `OPEN_METEO_BASE_URL`).
- **PGLib-OPF** cases are CC BY 4.0.
- The distribution networks in `web/library/` are converted from **pandapower** (BSD 3-Clause; the licence is next to them).
- The standard lines, cables and transformers of the Grid workbench and the per-unit calculator (`web/src/engine/standardTypes.json`) are values from **pandapower**, under the same licence; the source is next to the choice.

In the default public data mode the server withholds any frame whose inputs
are not all openly licensed (CC BY 4.0, CC0, public domain). Private mode
(`OPENFLUX_DATA_MODE=private`) is meant for a single licensee's internal use
and must not be exposed publicly.

### Public API (`/api/v1`)

Checked against the providers' terms on 2026-12-09:

- **Energy-Charts API** (OpenAPI description at api.energy-charts.info):
  "Unless stated otherwise, the data provided by the Energy-Charts API is
  licensed under the CC BY 4.0 license. Proper attribution to
  Energy-Charts.info as the source is required." Prices of most zones state
  otherwise ("for private and internal use only ... raw or derived form",
  EPEX SPOT); the API offers only the zones whose responses state CC BY 4.0
  from Bundesnetzagentur | SMARD.de, and re-checks the statement on every
  response (HTTP 451 if it changes). Rate limits are per IP and endpoint
  (2 per minute, burst 2 to 4) and clients are asked to cache: the API never
  passes a request through, it serves the month archive, which fetches each
  month once (`cache.ts`), and limits requests to one zone or country and
  93 days.
- **CC BY 4.0 duties** are met in every data response: `licence.attribution`
  (as the provider asks), `licence.url`, `licence.changes` (what OpenFlux did
  to the values: alignment to a UTC grid, averaging of finer intervals, GW to
  MW) and a notice that the provider does not endorse OpenFlux.
- **Open-Meteo** data is CC BY 4.0 ("You are free to share: copy and
  redistribute the material in any medium or format"); the terms of the free
  API do not address re-serving, and the maintainer decided on 2026-12-09
  that the API may pass the data on. What the terms do require is met:
  credit to Open-Meteo.com with a link (`licence.attribution` and
  `licence.attribution_url: https://open-meteo.com/` in every weather
  response, and on the documentation page), changes indicated, no implied
  endorsement, and non-commercial use of the free tier (the deployment has no
  advertising or subscriptions). Upstream calls stay far below the free-tier
  limits (600 a minute, 5 000 an hour, 10 000 a day): seven fixed locations,
  one fixed 99-day window each, refreshed at most once an hour, so at most
  168 calls a day whatever the API traffic. A commercial deployment needs an
  Open-Meteo subscription (`OPEN_METEO_API_KEY`).
- **ENTSO-E** day-ahead prices (and any other restricted dataset) are never
  served by the API, whatever `OPENFLUX_DATA_MODE` says: the API always
  applies the public rules.
- **Cases**: PGLib-OPF v23.07 cases under CC BY 4.0 with attribution and the
  conversion stated; OpenFlux test cases under Apache-2.0.
- **Power flow**: networks are solved in memory by `openflux-server` and not
  stored. Rate limits protect the shared engine.
- **Personal data**: rate limiting keeps a salted hash of the client IP in
  memory for at most ten minutes (salt random per process, never stored);
  stated in the privacy notice.

### Learning content

- **Open courses** in `content/learn/` are written for OpenFlux and licensed
  CC BY 4.0, separately from the software licence. Their figures are drawn
  for OpenFlux; no third-party figure is included.
- `web/public/data/flexible-connection.json`, the hours behind the interactive
  figure on flexible connections, is derived from the SimBench data set and
  offered under its licence, the Open Database License (ODbL 1.0). The file
  names its source and licence, and so does the guide.
- **Private courses** (ADR-009) are personal study notes derived from
  university lecture slides, recordings and course literature, including
  figures taken from the slides. OpenFlux does not hold the rights to
  republish them, and the software licence does not cover them. They are
  converted by `web/scripts/import-latex-course.mjs` into a directory outside
  the repository, are served only where `OPENFLUX_LEARN_PRIVATE_DIR` is set
  (not on the public deployment), carry the author's original disclaimer
  ("not an official ... publication"), are marked `noindex` (page metadata
  and `X-Robots-Tag` on their figures), and are never committed. Making one
  public needs a rights decision per course, and in practice the removal or
  replacement of the slide figures.

## NIS2 (Directive (EU) 2022/2555)

NIS2 applies to entities that provide services in listed sectors, including
energy (electricity undertakings, DSOs, TSOs, producers, NEMOs, market
participants and others), subject to size thresholds. OpenFlux, as an
open-source software project, does not itself provide such a service and is
not an essential or important entity. An energy-sector organisation that
uses OpenFlux may be in scope; the risk-management and supply-chain
obligations for its use of OpenFlux are that organisation's responsibility.
OpenFlux supports this through `SECURITY.md`, pinned dependencies
(`Cargo.lock`, `web/package-lock.json`) and a narrow server attack surface
(engine proxy allowlist, body-size limits, no accounts). In Belgium the
national authority for NIS2 is the Centre for Cybersecurity Belgium (CCB).

## Cyber Resilience Act (Regulation (EU) 2024/2847)

- The CRA applies to products with digital elements made available on the
  market in the course of a commercial activity. Free and open-source software
  that is developed or supplied outside the course of a commercial activity is
  generally outside its scope. OpenFlux is currently developed in that way;
  this should be reassessed if the project starts monetising (e.g. paid
  support or hosted services tied to the software).
- The CRA introduces "open-source software stewards" (legal persons that
  systematically support FOSS intended for commercial activities) with
  lighter obligations. OpenFlux has no such legal entity today.
- Manufacturers who integrate OpenFlux into a commercial product carry the
  CRA obligations for that product. To help them, OpenFlux provides:
  vulnerability handling through GitHub private security advisories
  ([SECURITY.md](SECURITY.md)); dependency inventories through `Cargo.lock`
  and `web/package-lock.json` from which an SBOM can be generated (for
  example with `cargo cyclonedx` or `npm sbom`); and dependency auditing with
  `cargo audit` and `npm audit` in CI (`.github/workflows/ci.yml`).
- Timing (as understood at the time of writing): reporting obligations for
  actively exploited vulnerabilities apply from 11 September 2026; most other
  obligations from 11 December 2027.

## Accessibility (European Accessibility Act, WCAG 2.1 AA)

The European Accessibility Act (Directive (EU) 2019/882) covers specific
products and services (e.g. e-commerce, banking, e-books, transport ticketing);
a research and education tool is not obviously among them, and microenterprises
providing services are exempt. Public-sector bodies (e.g. universities in some
member states) that deploy OpenFlux may fall under the Web Accessibility
Directive (EU) 2016/2102. Independently of legal scope, OpenFlux targets
**WCAG 2.1 level AA**.

**Status: no known failures. Audited 2026-12-09 and 2026-12-26 (automated and
scripted; no check yet by a person with a screen reader).**

Audit of 2026-12-09:
- **Automated.** `npm run audit:a11y` (web/scripts/a11y-audit.mjs) runs
  axe-core 4.14.1 with the WCAG 2.0/2.1 A and AA rules on all ten pages and
  on interactive states (Grid workbench: each inspector tab and a selected bus
  on IEEE 14; Simulation lab: finished N-1 and load-scaling runs). The first
  run found four serious issues, all fixed: text colour `--text-3` at
  3.4–4.0:1 (now #63676d, at least 4.85:1 on every surface and wash), warning
  colour `--warn` at 3.8–4.4:1 (now #8a5608, at least 5.2:1), links in text
  distinguished by colour only (now underlined), and a brand link whose
  accessible name did not contain its visible text. Result after the fixes:
  0 violations on every page and state.
- **Learn** (2026-12-09). The audit also covers `/learn`, the open course
  and its four chapters (and, through `A11Y_EXTRA`, a private course on a
  local server). Fixed: quiz radio buttons whose only label was typeset maths
  (now named by a spoken form of the choice) and wide equations that scroll
  without being reachable by keyboard (now focusable groups with a label).
  Result: 0 violations. The reader's table of contents marks the section in
  view with `aria-current="location"`; the chapter drawer on phones is a
  modal `<dialog>`; progress and bookmarks are kept in the browser only.
- **Charts** (2026-12-09). Every chart has a text alternative: a folded
  "Data table" under it with the plotted values (caption, column and row
  headers, CSV download), derived from the chart's own data so the two
  cannot drift apart. Charts that draw derived series (quantile bands,
  min-max bands, duration curves) supply their own table of the underlying
  values; the price map, N-1 and load-scaling charts already sit next to an
  equivalent table. The audit checks the pages with all tables open:
  0 violations.
- **Touch targets.** At 390 px on a touch device every control outside
  running text is at least 24 by 24 px (WCAG 2.2 2.5.8); hover-only heading
  anchors are hidden on touch screens. No page scrolls horizontally at 375,
  390, 768, 1024 or 1440 px.
- **Status colours.** Contrast of every status and data-status colour
  measured against every surface and wash colour: all at least 4.5:1 (lowest:
  `--ok` #28703f on the error wash, 5.15:1).
- **Keyboard.** Scripted keyboard-only walkthrough (Tab, Shift+Tab, arrow
  keys, Home/End, Enter, Space; no pointer) of the Grid workbench (choose a
  case, switch inspector tabs, filter and select a bus, edit a load and see the
  re-solve, toggle in-service, select a branch, sort a column, reach Export)
  and the Simulation lab (choose a case, run N-1, export, switch to load
  scaling, run and cancel): all 20 steps pass. Fixed on the way: table rows
  were selectable by mouse only (now a button in the first cell), sort headers
  reacted to Enter only (now buttons), inspector tabs lacked tab-panel
  semantics and arrow-key navigation, in-service checkboxes had no accessible
  name, experiment progress and completion were not announced (now a
  progressbar and a status message), errors were not announced (now
  `role="alert"`), and a layout bug squashed the inspector tabs to 6 px when a
  long table was open.
- Every element of the network diagram is reachable and editable through the
  Buses and Branches tables, which is the keyboard and screen-reader route.

Audit of 2026-12-26, of what axe cannot test. The checks are in
`web/e2e/accessibility.e2e.ts` and run in CI:
- **Zoom and reflow (1.4.10).** Every page scrolled sideways by 10 px at 320 px
  (400 % zoom): the top bar was too wide. Fixed; 23 pages are tested, also with
  the text spacing of 1.4.12.
- **Keyboard (2.1.1, 2.1.4).** The diagram has keys now: arrows, + and -, 0 for
  the whole network, Shift and an arrow to move the chosen bus. The search opened
  with `/`, a single character; it is Ctrl+K (or Cmd+K) only.
- **Focus (2.4.3, 2.4.7).** The outline was cut off on grouped buttons and on
  the second menu bar; it is drawn inside now. Where a button disappears or is
  disabled when pressed (remove a load, use the original set points, convert a
  file, an export menu), the focus went to the start of the page; it now stays
  at that place.
- **Status messages (4.1.3).** The workbench, the calculators, the filters of
  tables and the dashboards now say their new result to a screen reader, once,
  0.7 s after the last change.
- **Contrast of fields (1.4.11).** The edge of inputs was 1.8:1; it is at least
  3.1:1 on every surface.
- **Movement (2.2.2).** The flow in the drawing on the home page went on for
  ever; it stops within five seconds.
- **Forced colours.** Chosen buttons, the current page and the selected row
  looked like the others in a high-contrast theme, and labels in charts were
  dark on dark. Fixed.

Still in place from before: skip link, visible focus, `aria-current` on
navigation, ARIA labels on charts, `prefers-reduced-motion`, text status
labels next to colour.

Open:
- The walkthroughs are scripted and read the accessibility tree; a manual screen-reader check (VoiceOver, NVDA) is still to do.
- No accessibility statement page yet.

## AI Act (Regulation (EU) 2024/1689)

OpenFlux contains no AI system as far as the maintainers can tell: the power
flow is deterministic numerical analysis, and the forecasting lab uses
transparent statistical baselines (seasonal naive, profile mean, ridge linear
regression). The Commission's guidelines on the AI-system definition indicate
that basic data processing and simple prediction methods such as these fall
outside it; this is the maintainers' reading, not a legal opinion. If
machine-learning models are added, this must be reassessed. Note that AI systems intended as safety components in the
management and operation of critical infrastructure, including electricity
supply, are classified as high-risk; OpenFlux is not intended for real-time
grid operation. Coding agents are used in development only; they are not part
of the product.

## Energy-market regulation (REMIT)

OpenFlux uses only data that has already been published by TSOs, platforms
and data providers. It does not process inside information, does not send
orders and does not provide trading or investment advice. Market views are
for research and education. Users trading wholesale energy products remain
subject to REMIT (Regulation (EU) No 1227/2011, as amended) and other market
rules.

## Disclaimer for results

Results are for research and education and are not a substitute for
engineering studies by qualified professionals (also stated on the legal
notice page). The software is provided "as is" under the Apache License 2.0.
