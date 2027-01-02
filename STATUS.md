# Status

Current state of OpenFlux. Updated by whoever (human or agent) finishes a
backlog item; see the protocol in [AGENTS.md](AGENTS.md).

Last updated: 2027-01-02. Version: 0.23.0.

## What works

- **Engine.** AC Newton–Raphson (polar, own sparse LU with reused ordering and
  pivots, faer for dense fill; batches of outages and scenarios) and DC power flow; import of MATPOWER cases, PSS/E RAW files and pandapower JSON, and the IEEE Common Data Format; `openflux.network` JSON;
  result documents; reproducibility record in the JSON API and CLI JSON
  output; optional
  generator reactive-limit enforcement (PV-to-PQ switching, MATPOWER
  `ENFORCE_Q_LIMS = 1`); continuation power flow (maximum loading, critical
  bus, PV curve); CLI
  (`solve`, `screen`, `capacity`, `series`, `cpf`, `check`, `convert`), HTTP server, WebAssembly build.
- **Validation** (2026-12-22, `openflux-validate --baseline validation/baseline.json`):
  score 100.0 % (99/99 scored checks). AC: 26 checks, 19 scored, 19 passed,
  7 unscored because neither PYPOWER nor OpenFlux converges
  (case3_lmbd, case39_epri, case162_ieee_dtc, case179_goc, case240_pserc,
  case300_ieee, case500_goc). DC: 26/26. AC with reactive limits enforced
  (`ac-qlim`): 16/16 scored, 10 unscored (both fail). Maximum loading (`cpf`,
  `cpf-load`): 19/19 each, 7 unscored each (base case fails in both). No
  regressions against the baseline.
  Largest AC errors: Pg 1.6e-9 MW (case2383wp_k), Qf 1.1e-9 MVAr
  (case588_sdet), Va 4.0e-11 deg, Vm 1.2e-13 pu.
- **Rust checks** (2026-12-22): `cargo test --workspace` 148 passed, 0 failed
  (1 ignored); `cargo clippy --workspace --all-targets -- -D warnings` clean;
  `cargo fmt --all --check` clean.
- **Benchmarks** (baseline `benchmarks/baseline-macos-aarch64.json`, macOS
  aarch64, 8 threads, release, before the LU of ADR-011, which halves the time
  of the corpus cases or better on Linux x86_64): PEGASE 1354 AC end to end 9.4 ms, warm
  re-solve after a load change 2.8 ms; Polish 2383wp AC end to end 18.6 ms;
  synthetic 30 000-bus grid 0.83 s end to end, 281 MB peak heap.
- **Web platform.** Four sections: Learn (courses), Energy data (`/explore`: Energy
  overview, Market explorer), Tools (`/engineer`: Grid workbench with the engine in a
  Web Worker and server fallback, Simulation lab with N-1 and N-2, connection capacity, load-scaling sweep,
  maximum loading and experiment export, Forecasting lab with baseline models and rolling
  backtest) and Validation (`/trust`: Validation & benchmarks, Data sources & licences),
  plus a landing page with a live IEEE 14-bus solve and privacy/legal/about
  pages; SQLite response cache, scheduled ingestion, public/private data mode.
  Learn has one open course (*Power flow fundamentals*, 4 chapters, CC BY 4.0)
  with interactive per-unit, three-phase and power-flow figures; lessons open
  their network in the workbench. Private LaTeX courses can be imported and
  read locally (`OPENFLUX_LEARN_PRIVATE_DIR`), never published by default.
  Public API `/api/v1` (open data, case library, power flow; docs at
  `/engineer/api`). Every chart has a data table as text alternative.
  Checks on 2026-12-22: `npm run typecheck` clean; `npm test` 123 passed, 6
  skipped (the LaTeX importer tests, which need tools this machine lacks); `npm run lint` 0 errors, 0 warnings (generated wasm glue
  excluded); `npm run build` succeeded;
  `npm run audit:a11y` 0 violations on 32 pages and states.
- **Deployment and CI.** `compose.yaml` with `docker/web.Dockerfile` and
  `docker/server.Dockerfile`; `.github/workflows/ci.yml` runs Rust checks,
  validation, a benchmark smoke run, the WebAssembly build, web checks,
  dependency audits and the protected-references guard.

## Open issues

- Branch protection and GitHub private vulnerability reporting are not
  confirmed as enabled. Backlog: `branch-protection`.
- Benchmark timings are sensitive to machine load: a `--quick` run on a
  heavily loaded machine (load average about 21) on 2026-12-09 showed 2–3.4×
  slower medians than the baseline. Compare only on an idle machine.
- The imported private course (Power System Calculations) is served only
  where `OPENFLUX_LEARN_PRIVATE_DIR` is set; whether and how to offer it on
  the public deployment (for example behind authentication) is the author's
  decision about rights. See COMPLIANCE.md, "Learning content".
- Below 768 px the workbench inspector stacks under the diagram rather than
  in a bottom sheet. Backlog: `mobile-pass`.
- Known engine limitations: Q limits enforced only on request and without
  PQ-to-PV back-switching, and not along the PV curve; generation is shared only by the separate balancing step;
  no tap/phase-shifter control; no HVDC (two-terminal lines import as fixed loads).

## Log

- 2027-01-02: Line rating calculator (`/engineer/line-rating`), the 23rd: steady state of IEEE 738, checked against the example in the standard and a value of its annex B. Left out: changes in time, the difference between core and surface, and magnetic losses in the steel. The radiation is entered as one value and not from date and place. With a guide that downloads a year of weather from Open-Meteo (`dynamic-line-rating-python`, in `BY_HAND` of `test_guides.py`).
- 2027-01-02: Sag and tension calculator (`/engineer/sag-tension`), the 22nd, with practice problems, live but not released. Checked against figure 9 and example 3 of the Transmission Line Design Manual of the Bureau of Reclamation. One constant modulus: no stress-strain curves and no slack aluminium at high temperature.
- 2027-01-02: Home batteries (`/nl/thuisbatterij`, `/de/heimspeicher`, `/fr/batterie-domestique`), live but not released: five levels of taxes and fees, sold back or used at home (`behindMeter` in `batteryValue.ts`). Power used at home also saves the taxes and fees on it, which the first version of the battery page left out: with 15 ct/kWh a battery of 5 kW and 10 kWh in Belgium gets at most 64 euro a year from the grid and 411 euro at home.
- 2027-01-02: Forecasting lab: names in words, three result columns with the rest behind `?measures=all`, and the method folded. The exported JSON did not change.
- 2027-01-02: Battery value (`/explore/battery`), live but not released: exact schedule per delivery day (`web/src/engine/battery.ts`, checked against a mixed-integer program in SciPy), the schedule of the day before as the figure without foresight, and the same batteries in 15 zones. The ranking is 20 s of work in small parts, done 20 s after the start and kept for 12 hours. Hungary and Poland lead with 153 and 147 €/kW a year for 2 h in 2026; Norway South-West is last with 46.
- 2027-01-02: PV curve calculator (`/engineer/pv-curve`), the 21st, live but not released. It shares its reference values with `openflux cpf`.
- 2027-01-02: After 0.23.0, live but not released: Simulation lab with two rows of controls, validation page in words, API page that opens with a working request (its sample answer had invented prices; now a real one), README with Python first. A visitor waits at most one second per request for a source in trouble, for the whole host and also after a restart: the first visit to `/explore/prices` with a retry due went from 9.2 to 1.3 s.
- 2027-01-02: Release 0.23.0. Clearer navigation, one row of controls in the workbench, shorter home page.
- 2027-01-02: Energy-Charts has answered most requests with 504 or 429 since 29 December. The dashboards now show what is stored, try each dataset by itself (`web/src/platform/cache.ts`) and offer the last period with data. All addresses sent to IndexNow. Waits for the owner: Google Search Console, PyPI publisher, MCP registry and conda-forge (`packaging/README.md`), the Elia licence.
- 2026-12-27: Export of the practice problems to Moodle (`web/src/learn/moodle.ts`). Imported and marked in a temporary Moodle 4.5 (containers, removed again); Moodle shows a backslash before any character but } and # in a hint.
- 2026-12-27: Guide 53, a battery in a 24-hour DC optimal power flow; PyPSA gives the same costs and prices (tested in the PyPSA environment of the workflow, skipped elsewhere).
- 2026-12-27: Three calculators with practice problems: cable voltage drop, symmetrical components and synchronous generator (round rotor only; salient poles and saturation are left out). Each is tested against published examples.
- 2026-12-27: Guide 17 compares ten free load flow programs; the same 118-bus file gives the same voltages in six of them once reactive limits, slack and transformer model agree. Price pages in Dutch, German and French (`web/src/platform/priceLang.ts`): a new language needs its texts in `priceTexts.tsx` and a page under its own address.

- 2026-12-26: Transformer test calculator with practice problems; AC optimal power flow and unit commitment guides; an overview of all guides beside the notebooks. A web search still finds only the GitHub pages, not openflux.eu: waits for the owner (Google Search Console).
- 2026-12-27: For the next release, 0.23.0 (not made yet): tap tables of pandapower nets, start as in `runpp`, advice for files of other programs, guide on CGMES. Checked with the CGMES configurations SmallGrid and RealGrid against pandapower and the SV profile.
- 2026-12-26: Release 0.22.0: slack bus at its own reactive limit, notice `held_on_wrong_side`, calmer workbench and lab. Waits for the owner: whether reactive limits release generators by default (backlog `qlim-release-by-default`).
- 2026-12-26: Release 0.21.0. Every guide that can run offline is run by the tests; 7 are run by hand (`BY_HAND` in `test_guides.py`).
- 2026-12-26: The site walked as five kinds of first-time visitor, and what stopped them fixed (`web/e2e/first-visit.e2e.ts`).
- 2026-12-26: Methods on `Network`, more `to_pandas`, diagnosis in the MCP server and `openflux-server`.
- 2026-12-26: Three guides (distributed slack, generation on the 33-bus feeder, taps in the Y-bus), 50 in total. Their code and output are tested (`test_guides.py`); the older guides are only checked against their notebooks.
- 2026-12-26: Own supernodal LU for matrices with heavy fill (ADR-012), replacing that of faer; validation 99 of 99. The macOS benchmark baseline is still from before ADR-011.
- 2026-12-26: 0.20.0 published; `packaging/conda-forge` follows it.
- 2026-12-26: Accessibility (keyboard, 400 % zoom, high contrast, announcements) and page weight; details in COMPLIANCE.md. A check by a person with a screen reader is still open.
- 2026-12-26: Release 0.20.0, with `openflux diagnose` (spec, section 6e), extensions of the MCP server (`packaging/`) and a conda-forge recipe that is not submitted. 47 guides.
- 2026-12-26: Python package used as a newcomer: `Table.to_pandas`, tables of a network, `branches_between`, clearer errors.
- 2026-12-26: 3,700 random networks compared with PYPOWER and the equations; 13 defects fixed, and a second way for reactive limits (spec, section 6a). Open question: outages solved the MATPOWER way still move the slack, so one list can mix both ways.
- 2026-12-26: Data pages reviewed and simplified; daily range with negative prices and a crash while loading fixed.
- 2026-12-26: Standard lines, cables and transformers in the workbench. Course and practice checked by independent calculation; errors in chapter 5 and in 10 practice sets fixed.
- 2026-12-26: Three guides that people ask for (RAW to pandapower, line ratings, QV curve); 46 guides. Found that `from_pypowsybl` of pandapower 3.5.6 drops tap ratios, shunts and ratings; not reported there.
- 2026-12-26: Grid workbench on a phone: notes, legend and fitting; `web/e2e/workbench-phone.e2e.ts`.
- 2026-12-26: Twenty pages reviewed at 768 and 1024 px; data-sources page rebuilt as lists.
- 2026-12-26: Home page shortened: studies three to a row, five links per audience.
- 2026-12-26: Guide 19 compares the versions of the IEEE test cases. The 57-bus network of pandapower 3.5.6 has 15 tap ratios at the wrong winding (known upstream as issue 3185).
- 2026-12-26: Fixed seven text pages that were unreadable at 1,920 pixels; `web/e2e/wide.e2e.ts` guards every kind of page.
- 2026-12-26: Release 0.19.0.
- 2026-12-26: Import of the IEEE Common Data Format (`crates/openflux-io/src/cdf.rs`) and a guide with a notebook. Found that `case300.m` of MATPOWER lacks a phase shift; not reported there yet.
- 2026-12-26: Imported pandapower nets are drawn at their coordinates (`Import::places`, `web/src/engine/coordinates.ts`).

- 2026-12-26: Version 0.18.0 with the pandapower import. Guide 17, pandapower to PSS/E or MATPOWER: VeraGrid and ANDES find the same voltages in the RAW files of ten pandapower networks with a base of 100 MVA (ANDES does not with 1 MVA). The MATPOWER writer no longer writes a bus 0.

- 2026-12-26: Files of `pandapower.to_json` open in the browser, every command, `openflux.load` and the MCP server (`crates/openflux-io/src/pandapower.rs`). The 59 networks of pandapower 3.5.6 that `runpp` solves agree within 1e-9 pu, and so do about 640 random variants; example files of versions 2.0 to 2.13 within 2e-8 pu. Files of version 1 are refused with advice.

- 2026-12-26: Guide 38, economic dispatch in Python, with a notebook. Same results as the calculator, whose tests have the values of the textbook.

- 2026-12-26: Guide 35, state estimation in Python, with a notebook. pandapower 3.5.6 gives the same voltages from the same 69 measurements (within 3e-11).

- 2026-12-26: Elia was live for about an hour before the backlog item `elia-licence-check` ("Human verification required") was read. It is now off by default (`OPENFLUX_ELIA`). For the check: ods201, ods001 and ods026 all state "Elia Open Data Licence" with a link to https://opendata.elia.be/pages/licence/, which states CC BY 4.0.

- 2026-12-26: OpenFlux proposed to the list co3org/awesome-decarbonization (pull request 11), and its course to hamid-moghadam/awesome-interactive-learning (30). Still open without comments: marcelscruz/public-apis 2612, public-apis 10937, Awesome-WebAssembly-Applications 181, scientific-computing-in-rust-monthly 132. The message "Failed to update prerender cache" in the log of the server is harmless: its file system is read-only, and the preview pictures come from memory.

- 2026-12-26: Energy-Charts has been down since 23 December. `web/src/platform/sources/publishers.ts` goes on from the last stored hour with Elia (BE, also flows) and SMARD (DE, AT); only quarter-hours in which every series has a value are used, as SMARD has the sun of Germany up to a day later. FR (RTE) is under the Licence Ouverte 2.0, which `licensing.ts` does not pass on: whether to add it is for the maintainer. NL, CH and PL have no substitute.

- 2026-12-26: `web/library/` has four networks from pandapower (`make.py` writes them and compares with pandapower, within 1e-8 pu). They are in the case library with tier `distribution`, but not in the validation corpus, so its numbers do not change.

- 2026-12-26: Places of networks up to 200 buses come from `web/src/engine/stressLayout.ts`; above that the multilevel forces have fewer crossings (300 buses: 61 against 98). `/engineer/networks/<id>/diagram.svg` is a static diagram (`networkDiagram.ts`), and is in the sitemap as an image.

- 2026-12-26: Version 0.17.0: `net.draw` in Python (`python/openflux/_drawing.py`: stress majorization with NumPy, SVG in the colours of the website), `case.draw` for pandapower and PyPSA at their coordinates, and guide 20 about it. Places take 0.02 s for 118 buses and 21 s for 2,853. The engine itself is unchanged.

- 2026-12-26: `/api/data/prices` (internal) returns delivery days (`deliveryRange` in `web/src/platform/time.ts`); the public API keeps UTC days, as documented. Colours of prices are in `web/src/platform/priceColors.ts`.

- 2026-12-25: The workbench opens with the 14-bus network of the home page (it was the 118-bus one, with ten overloads), in the conventional drawing (`web/src/engine/conventional.ts`). OpenFlux proposed to the list marcelscruz/public-apis (pull request 2612).

Economic dispatch calculator (`/engineer/economic-dispatch`, `web/src/engine/economic.ts`): convex quadratic or linear costs, limits, diagonal loss coefficients. `economic.test.ts` has three worked examples from books and 800 random systems in which no shift between two units is cheaper.

Short-circuit calculator (`/engineer/short-circuit`, `web/src/engine/faults.ts`): classical method with symmetrical components, not IEC 60909. `faults.test.ts` compares all voltages, for four faults with and without fault impedance at all buses of two networks (star-delta transformers, reactors, parts without ground), with a nodal solution in phases within 2e-6 pu. The difference falls with the small admittance to ground that the phase model needs, as it should.

Search of the site (`web/src/search/`): `/search.json` lists every public page with its headings (11 kB compressed, fetched when the search opens), and `match.ts` searches in the browser with a table of other names. New pages come in by themselves.

Critical clearing time (`/engineer/transient-stability`, `web/src/engine/swing.ts`): classical model of one machine and an infinite bus, no damping. `swing.test.ts` simulates 150 random machines with another integration method: 2 % before the critical time all come back, 2 % after it none does.

Guide `transient-stability-python`: classical model of the WSCC 9-bus system. Its twelve critical clearing times are the same to 1 ms with SciPy's DOP853 as integrator, and the fault at bus 7 lies in both intervals of a published thesis (0.16 to 0.17 s with line 5-7 opened, 0.23 to 0.24 s without).

Practice problems (`/learn/practice`, `web/src/learn/practice.ts`): fourteen kinds of problems with other numbers per set, rendered on the server. A test solves 300 sets of every kind again with the calculators of the website, which use other formulas or a general solver, from the numbers in the text.

Guide: a day-ahead price forecast in Python (ridge, 275 daily refits, Belgium, MAE 16 % below the best naive forecast; look-ahead tested by replacing later prices). Dashboards: one source line per figure. The API answers 503 instead of 502 when a source is down, because Cloudflare replaces the body of a 502. Checks on 2026-12-25: `npm test` 370 passed, 6 skipped; typecheck and lint clean; browser tests 97 passed.

Version 0.16.0: PTDF and LODF as CSV from the command, CSV in the data API, a guide on day-ahead prices, dashboards that show stored data at once when a source is down, and a website that fits a phone.

Dashboards that survive a source that is down. Energy-Charts answered 503 from 23 to 25 December 2026 at least, and every chart of the public site waited 62 to 96 s for its retries before it showed the data it already had. Stored data is now answered at once (2.5 s at most for an old entry), a host that keeps failing is left alone for five minutes, the ingestion counts a failed renewal as failed, and the pages say how old the data is. New: CSV in the API, a year of prices in one request, dashboards as links. The Simulation lab opens with a finished study; the inspector of the workbench has the results first.

Version 0.15.0: AC sensitivities with a guide on redispatch, and branches out of service per scenario (`{"in_service": False}` in `branch_options`), with which 100,000 random operating points with 32,365 topologies of the 118-bus network take 5 to 6 s. A test of all pairs of outages gives the same as `solve_outages`, also where the network splits.

Two guides that need no new release: line impedance in Python (Carson, Kron reduction, checked on the IEEE 13-node feeder), and a power-flow dataset for machine learning (100,000 samples of 118 buses in about 3 s, 177 topologies, a check of every sample with the Y-bus matrix, two baselines). While writing the second: all ten samples without a solution belong to one topology, and a linear fit is seven times worse on a topology that it has not seen.

Website: a calculator for line parameters from the tower geometry (GMD/GMR, Carson's earth return, Kron reduction, positive and zero sequence), checked against the published matrices of the IEEE 13-node test feeder: all 24 resistances and reactances to 1e-4 ohm per mile, susceptances within 0.01 µS per mile.

Python: `flow_sensitivities` in `openflux.matrices` and for pandapower nets: the change of flows, loadings and losses per MW and MVAr at an AC solution (AC PTDF, marginal losses), checked with central differences of OpenFlux and pandapower. The guide "Redispatch in Python" is written and goes in with 0.15.0, which it needs. Two outdated limits in the specification corrected.

Tap changers in the other studies: `runpp(net, run_control=True)`, `screen_timeseries` and `capacity_timeseries` (taps as they are before the outage). The engine side is public: `branch_options` and `branch_choice` of the scenario functions. The time limit of browser test expectations is 15 s, because the engine can need more than 5 s to start on a busy machine with a cold server; 48 starts in a row, also under load, all ended.

Tap changers in `run_timeseries` (`python/openflux/_taps.py`): the path of positions is predicted from the effect of one tap, all states on it are solved in one batch, and the path is made again until every decision used a solved voltage. For 35,136 steps with 4,028 moves that takes 7 rounds and 2.1 states per step. Positions equal those of pandapower's run_timeseries in every case tried, also in steps where its controller gives up. Parameters per position come from pandapower's own conversion, so tap tables and taps on either side are included. Still missing: tap changers in screen_timeseries and capacity_timeseries, ContinuousTapControl, and `run_control=True` for a single power flow.

Voltage set points per scenario: `Scenarios::gen_vm_pu`, `generator_vm_pu` in the three scenario functions of the Python package, and profiles for `gen.vm_pu` and `ext_grid.vm_pu` of pandapower nets. Compared with pandapower on cases 39, 118 and the multi-voltage example, with and without reactive limits. Tap positions over time still need other admittances per step and are not done.

`openflux.pandapower`: `distributed_slack=True` (outer loop around the batch solver, within 1e-4 MW of pandapower on networks up to 1,354 buses) and `run_outages`, all result tables after every outage. The iron losses of a transformer that is out still stay at its bus (about 1e-6 pu); changing that needs a conductance in the branch model and was not worth it.

Released 0.13.0 (Jacobian with voltage-dependent loads corrected). New guide on voltage sensitivities; the workbench keeps the baseline when a generator is added. Validation page rendered on the server, citation on the install page, and an honest comparison with power-grid-model in the time-series guide.

Jacobian with voltage-dependent loads, and a race when a network is chosen early. A review by a subagent in the role of a PhD researcher found that `matrices.jacobian` left out the slopes of ZIP loads (the solver has them); now checked against finite differences of the power flow. New: `voltage_sensitivities`, `loading="current"` in batches, element keys in outage tables, complete records. A CI failure of the browser tests was a real defect: choosing a network while the last one of the tab was loading left the workbench empty and made the lab screen the wrong network; tests with a delayed router now cover both.

- **2026-12-23**: Guide 22, fast decoupled load flow in Python. Measured: 8 to 16 iterations with XB or BX on 14 to 2,383 buses; with both matrices straight from the Y-bus, as in many books, 31 to 68, and no convergence on 57 and 118 buses. RAW files with extended bus names and switching devices of version 34 can be read.

- **2026-12-23**: PSS/E RAW files of versions 29 to 31 can be read. Field layouts from the readers of MATPOWER and PowerFlowData.jl; on four networks in version 30, VeraGridEngine 7.0.5 has the same voltages (1e-15 pu), and the version 29 file of the MATPOWER tests balances at its own voltages (1e-9 pu). In a version 30 file saved by PSS/E with DC links and FACTS devices, 27 of 46 buses balance within 0.5 MVA at the voltages in the file; the large differences are at the DC links, the FACTS devices and a bus joined to one of them by a jumper.

- **2026-12-23**: PSS/E files keep areas, zones, the frequency and the identifiers of loads, machines and circuits when they are read, changed and written again; owners, machine data and names of areas are still lost. Connection capacity with outages can judge them by rating B or C (`outage_rating`); a test compares the answers with the screening. A formula sheet as chapter 8 of the course, and lessons that print without menus.

- **2026-12-23**: Review from the view of a transmission planner, with hand-made RAW files and an independent solver. Voltages of 90 files agreed (2e-9 pu). Fixed: RAW files from 0.11.0 said that ratings are currents (`XFRRAT = NXFRAT = 1`, now 0); generators at buses of type 1 were counted; a blank `WINDV` with `CW = 3`; double quotes; distributed generation of loads. New: ratings B and C and screenings that judge outages by them, solved voltages in exports from the workbench, more limits to edit there. Left: identifiers and areas are lost from RAW to RAW (`psse-identifiers`), and `CZ = 1` with another nominal voltage needs PSS/E to decide (`psse-cz1-voltage`).

- Website: PSS/E RAW downloads for all 34 test networks; the validation page and one guide were wider than a phone, and an e2e test now checks every page of the site map at 390 px.

- PSS/E RAW writer (version 33) in the engine, the command, Python, the converter and the Grid workbench. The 27 solvable corpus cases give the same voltages when VeraGridEngine 7.0.5 and ANDES 2.0.0 read them; the deviations left are explained in `spec/formats.md`. PSS/E itself is untested, so issue 5 stays open for that. New guides: Y-bus in Python, MATPOWER to PSS/E.

- Release 0.10.0 published and deployed. New guides on ZIP loads in a power flow and on the Y-bus in Python. Python: Ctrl-C ends a long study within about a power flow (`openflux_solver::interrupt`); a study of 100 s that ignored it now stops at once. The first version could deadlock with a full result channel; a Rust test covers it. The mean of ZIP shares in pandapower is reported upstream by others (issue 3187).

- **2026-12-23**: Speed of single solves in Python. `openflux.solve` takes 1.0 ms instead of 2.6 ms (118 buses) and 11 ms instead of 29 ms (1,354 buses); `openflux.pandapower.runpp`, which was up to three times slower than pandapower for one power flow, is now as fast (113 against 121 ms on 2,869 buses). Most of the time went to JSON documents and to the search for exact decimals in the network hash; the hash is the same (tested against the old search). Medians of 9 or 11 runs on the project server. Corpus results bit-identical to 0.9.0, Rust 164 passed, validation 99/99, Python 420 passed.

- **2026-12-23**: Reactive power of generators that share a bus. With limits enforced, a bus gave up its voltage when one generator with limits stood next to one without, although the latter had room; an infinite limit is now replaced by a finite one beyond every other at the bus, as in MATPOWER's `pfsoln` (new test, which fails on the old code). No corpus network has such a bus, so its 110 result sets stay bit-identical to 0.9.0 and validation stays 99/99. The import from pandapower divides the reactive power as pandapower does, and `runpp(net).write_to(net)` fills every `res_` table of the net. Rust 163 passed, Python 420 passed.

- **2026-12-23**: Loads that depend on the voltage (constant power, current and impedance) and loading limits per branch, in the engine, the network format, the import and export of pandapower, PSS/E and MATPOWER files, and the Grid workbench. `openflux.pandapower` was compared with pandapower option by option: every option of `runpp` is used or refused with an error, and capability curves, reactive limits of static generators, `max_loading_percent` and the voltage limits of joined buses now count. Results of all corpus cases (power flow with and without reactive limits, continuation, N-1; 110 sets) are bit-identical to release 0.9.0. Rust 162 passed, validation 99/99 without regressions, Python 349 passed, web 340 unit and 82 end-to-end tests passed with a freshly built browser engine.

- 2026-12-23: Guide on the DC power flow in Python with its error on five networks (4 to 24 % of all flow; 1 to 5 % with the losses of every line added) and the overloads it finds (35 of 53, or 45 with losses).

- 2026-12-23: *Copy link* in the load flow, Y-bus and PTDF calculators: the exercise is in the link and never goes to the server.

- 2026-12-23: The step-by-step load flow also has the fast decoupled method (tested against the 5-bus example of the NPTEL notes and PYPOWER) and the DC power flow (tested against PYPOWER).

- 2026-12-23: Guide on load flow in MATLAB or Octave, with the functions in `examples/matlab` (run in Octave 9.4; voltages as OpenFlux for 14 and 118 buses). A test keeps the guide and the files the same.

- 2026-12-23: Calculators tested as a student would use them (table from Excel or MATLAB, decimal commas, kV instead of per unit). Correct input gave no wrong numbers; six kinds of ambiguous input gave a wrong answer without a message, and are now read correctly or refused (`web/src/engine/table.ts`).

- 2026-12-23: Load flow, step by step (`/engineer/newton-raphson`): every mismatch, Jacobian and correction of Newton-Raphson and every sweep of Gauss-Seidel for up to 14 buses, tested against the numbers printed in the lesson and the 3-bus guide and against PYPOWER. The calculators have one page and one item in the navigation.

- 2026-12-23: `www.` and unencrypted visits redirect to the main address. A web search finds the GitHub page, but not openflux.eu yet; the maintainer can speed that up with Google Search Console.

- 2026-12-23: Guide "Backward/forward sweep load flow in Python" with a notebook, on the 33-bus feeder: equal to Newton-Raphson within 4e-9 pu for 8,784 hours, and it converges up to the limit of the continuation power flow (3.622 times the load).

- 2026-12-23: Link previews with a picture of every tool (`web/public/screens/share-*.jpg`, from `scripts/screenshots.mjs`), and the calculators on the page for teachers.

- 2026-12-23: Guide "Gauss-Seidel load flow in Python" with a notebook: sweeps by network size and acceleration factor on 5 to 118 buses, and the error left by stopping on small voltage changes.

- 2026-12-23: PTDF and LODF calculator at `/engineer/ptdf-lodf`, equal to pandapower's `makePTDF` and `makeLODF` on the 5-bus PJM and IEEE 14-bus systems (`web/src/engine/factors.reference.json`); opened from the Solver tab of the workbench.

- 2026-12-23: Transmission line calculator at `/engineer/transmission-line` (short, medium and long models, ABCD constants, phasor diagram, link to a load flow); checked against a published example, a line in 2,000 pieces and the engine.

- 2026-12-23: Python reference at `/engineer/python`, made from the source by `crates/openflux-python/reference.py`; a test fails if it is out of date.

- 2026-12-23: Version 0.9.0: the drop-in for pandapower's `run_contingency`. Rust 149 passed, validation 99/99 without regressions, Python 313 and PyPSA 22 passed, web 267 unit and 72 end-to-end tests passed.

- 2026-12-23: `openflux.pandapower.run_contingency`, a drop-in for pandapower's function, compared with it on 5 networks in the tests and 11 by hand: the same numbers, and the same causes except where outages tie. `benchmarks/run_contingency.py`.

- 2026-12-23: Version 0.8.0: AC N-1 for PyPSA, and the guide "Is 70 % line loading N-1 secure?" on the German grid. Rust 149 passed, validation 99/99 without regressions, Python 307 and PyPSA 22 passed, web 267 unit and 72 end-to-end tests passed.

- 2026-12-23: `openflux.pypsa.screen`: AC N-1 of every PyPSA snapshot as a DataFrame, checked against `n.pf()` with the branch out (22 PyPSA tests). `from_pypsa(distribute_slack=True)`.

- 2026-12-23: Y-bus calculator (`/engineer/y-bus`): the admittance matrix from line data with the terms of every element, checked against the guide and against PYPOWER's solution of the IEEE 14-bus system. Links from the guide, the lesson and the Solver tab.

- 2026-12-23: The assignment maker takes a network of one's own from its link, with or without ratings.

- 2026-12-23: Version 0.7.0 published and verified by a clean install; a link from Python opens on openflux.eu. After it: `/embed/own`,
  a network of one's own in a course page, from its link (Teach page).

- 2026-12-23: Version 0.7.0: networks in links (workbench and Python), building networks, LaTeX tables, the per-unit calculator and
  the 3-bus guide. Rust 149 passed, validation 99/99 without regressions, Python 307 passed and PyPSA 15, web 252 unit and 69
  end-to-end tests passed.

- 2026-12-23: Python `net.link()` and `load(link)`: the same links as the workbench, checked in a browser in both directions, up to
  the 1354-bus case (73,000 characters).

- 2026-12-23: The workbench exports its results as LaTeX tables (`web/src/engine/latex.ts`); compiled with pdflatex for the
  118-bus case and for bus names with every special character.

- 2026-12-23: `solve` in the browser uses the engine server only for library networks. An imported one went there too without
  WebAssembly, against the privacy notice and ARCHITECTURE.md. The workbench has a heading, structured data and text below the
  tool, as nothing that ranks for "online load flow calculator" is one.

- 2026-12-23: Buses can be dragged in the Grid workbench. Their places are in the fragment of the address (`#at=`), also after a
  library case, and in the networks that the tab keeps.

- 2026-12-23: Guide 14, a 3-bus load flow problem with every iteration, which opens in the workbench from a link with the network in it.

- 2026-12-23: Networks can be built in the Grid workbench (`web/src/engine/build.ts`) and shared in a link that holds them
  (`sharedNetwork.ts`, in the fragment of the address). A result is shown only for a network with the same elements (`fits`).

- 2026-12-23: Per-unit calculator at `/engineer/per-unit`: datasheet values of a line or transformer to branch data and a MATPOWER row
  (`web/src/engine/parameters.ts`, tested against pandapower's internal case), and a change of base.

- 2026-12-22: Results of the pandapower and PyPSA modules print a few lines instead of all their tables.

- 2026-12-22: Version 0.6.1: the README's first Python example needed a file that a new user does not have. The three examples of
  the command are now in `openflux-io` (`examples::open`, copies in `crates/openflux-io/cases/`), so `openflux.load("example:ieee118")`
  works; `print(result)` shows the main values. Found by following the README in an empty environment.

- 2026-12-22: The home page has cards for the connection capacity and for wind and solar on one connection, with pictures from
  `npm run screenshots`.

- 2026-12-22: The 16 guides are in four groups (`part` in `course.json`), on the Learn page, on their own page and in the side menu.

- 2026-12-22: Interactive figure `shared-connection` in the guide on flexible connections: choose the wind and solar power at one bus and
  see what is curtailed in the year and in one week. The accessibility audit now covers a guide too, and found that
  wide code blocks could not be scrolled with the keyboard; they can now.

- 2026-12-22: The guide on flexible connections has a section on wind and solar at one connection: next to 30 MW of wind, 60 MW of solar
  still delivers 91 % of its energy, where 16 MW fits in every hour.

- 2026-12-22: Version 0.6.0: the connection capacity in every time step (`capacity_scenarios`, `pandapower.capacity_timeseries`), and
  2 to 9 times faster after outages. Guide on flexible connections: the room for a wind farm at one bus in every hour of a SimBench year, with N-1.
  The firm capacity is 16 MW; a farm of 30 MW loses 1.1 % of its energy, one of 60 MW 12 %.

- 2026-12-22: Version 0.5.0: connection capacity. For every bus the largest generation or load that violates no
  limit the network keeps without it, optionally after every outage too, and what sets the limit: `openflux capacity`,
  `openflux.connection_capacity`, `from_pandapower(net).capacity()`, and an experiment in the Simulation lab with a drawing.
  Checked with 190,095 power flows of PYPOWER (none of 340 answers violates a limit, nor does a smaller power) and with
  pandapower. New guide with a map of a 110 kV network.

- 2026-12-22: Python guides open as notebooks in Google Colab (`content/learn/notebooks.py` makes nine of them from
  the text of the guides; a test checks that they are up to date). All nine were executed with 0.4.0 and pandapower 3.5.6, and give the
  outputs of the guides. The specification has the formula for loading by current.

- 2026-12-22: Guide on PV hosting capacity, after pandapower's tutorial, with 10,000 random build-outs. All 50 build-outs
  compared with `pandapower.runpp` end at the same total and the same limit (`benchmarks/hosting_capacity.py`).

- 2026-12-22: Version 0.4.0: N-1 for every time step, loading by current, corrections to the pandapower import, and a
  course chapter with fourteen exercises whose results a test computes again. Results: 142 Rust tests, 292 Python
  tests, validation 99/99 without regressions, 61 browser tests, no accessibility violations.

- 2026-12-22: N-1 for every time step (`screen_timeseries`), loading by current, and corrections to the pandapower
  import. Course chapters 3 to 5 corrected after a test reading: reactive limits change the 14-bus N-1 result
  from 17 secure outages to 7, checked with a separate limit loop around PYPOWER. Teach page makes a seed text
  of its own. Web: 213 unit and 61 browser tests passed, no accessibility violations.

- **2026-12-22**: Version 0.3.0, after two user tests (an engineer with pandapower nets, a student and an engineer on the website). (1) Enforced reactive limits of pandapower nets were wrong: the external grid got limits of 0 MVAr. Ten networks now agree with `pandapower.runpp(enforce_q_lims=True)` within 1e-7 pu; `case300` has no solution with limits in either. (2) `missing_generation_mw`: an outage is not secure if a separate part cannot supply its load within `p_max`; IEEE 118 goes from 135 to 131 secure branch outages. New and worse overloads are counted apart. (3) `PandapowerCase.screen()` names the elements, and `run_timeseries` solves profiles for pandapower nets (ten SimBench networks, 15 buses to extra-high voltage, agree within 1e-8 pu; a year on 97 buses in 1.4 s). (4) PSS/E: a missing section line is an error, a cut-off file and dropped ratings B and C give notes. (5) Website: workbench and lab share one network per tab (`web/src/engine/current.ts`), addresses follow the changes, Undo, notices for reactive limits and for IEEE cases without their original set points, PV curve of any bus. (6) Guides: Newton-Raphson in NumPy, the load-flow fractal with an interactive map, a new N-1 guide. Results: 140 Rust tests, 270 Python tests, 59 browser tests, no accessibility violations, validation 99/99 without regressions.

- **2026-12-22**: Released 0.2.0 (files checked, wheel tested in a new environment) and added a known-issue note to 0.1.0. On main after it: the warning `near_zero_impedance` (threshold 1e-7 pu from 155 networks with a split bus: all converge at 1e-7, 145 at 1e-8, 44 at 1e-9), a notebook that solves every radial layout of the 33-bus feeder, and notebooks that set themselves up in Google Colab (tested in an empty folder with the published wheel and a stand-in for Colab's module; not in Colab itself).

- **2026-12-22**: Maximum loading failed as singular in 22 of 6,072 lightly loaded radial layouts of the 33-bus network: with large steps, lambda stayed the continuation unknown while the nose was located, where its share of the tangent is zero. A voltage takes over there now. New test: 192 two-bus networks against the closed form, within 1e-8 (the old code fails it). On the 34 networks of the library the results change by less than 1e-13. Found while writing the guide on feeder reconfiguration (all 50,751 radial layouts; 40 checked with PYPOWER). The fix is not in 0.2.0.

- **2026-12-22**: Version 0.2.0. (1) The MATPOWER reader carries out unit conversions after the tables (`matpower_expr.rs`); before, 23 of MATPOWER's 79 cases were read in kW and ohm without a warning. Any other statement that changes the tables is an error. All 79 cases equal an independent reading in Python; 78 converge, `case16am` does not because of its reactance of 1e-8 ohm (issue 2). 12,000 randomly damaged files gave no crash. (2) Outages of generators and named lists in the solver, documents, command, Python, MCP server and lab; `lost_generation` is `share` by default, because the first generator bus often cannot replace the slack generator (bus 69 of IEEE 118). (3) Eight guides under `/learn/guides`, linked from the home page, lab, converter, install and validation pages.

- **2026-12-22**: Release v0.1.0 published on GitHub (programs, wheels, source distribution, checksums); `pip install openflux-engine --find-links …` checked in a new environment. The PyPI job failed with `invalid-publisher`: the owner of the account has to add the trusted publisher, then `gh workflow run publish.yml -f tag=v0.1.0`. Submitted to best-of-ps (pull request 296) and Scientific Computing in Rust Monthly (132); issues 1 to 6 opened for feedback and first contributions. PyPSA times measured again with the released wheel, median of three: 744 hours in 0.73 s against 12.2 s, and 1.16 s against 46.2 s with a distributed slack; all texts now use these.

- **2026-12-22**: Original set points for IEEE 14, 30, 57 and 118 (`engine/originalCases.ts`): with them the PGLib networks give PYPOWER's solutions of the original cases (voltages within 3e-12 pu on 14, 57 and 118; the 30-bus case checked against pandapower's copy). `scripts/indexnow.mjs` sends the public sitemap to search engines after a deployment.

- **2026-12-22**: Outage screening with a chosen overload limit (`overload_percent`, CLI, Python, MCP, lab), the list of violated branches and buses per outage, numbers for parallel branches, and networks that go from the workbench to the lab and back. Rust 124 passed, validation 99/99 without regressions, Python 337 passed, web 181 unit and 44 end-to-end tests passed. Tag v0.1.0 pushed; the draft is being built.

- **2026-12-22**: Page /teach (embed code, studies as links, an assignment with another case for every student; student links checked against the key on 7 networks). Grid workbench: values and flow directions in the diagram, a button to take a branch out of service beside the diagram and above the branch table, totals and largest changes against the baseline, the selection visible on a phone. Tables sort missing values last. Unit tests passed, end-to-end 42 passed, no serious accessibility violations.

- **2026-12-22**: Prepared release 0.1.0 (the maintainer gave the go-ahead): licence texts in the wheels, a tested source distribution, `publish.yml` for PyPI by trusted publishing, install instructions that need no Rust, and a section on the install page about what OpenFlux cannot replace. 245 Python tests passed, `twine check --strict` clean.

- **2026-12-22**: Titles and descriptions in the words people search with, one canonical address per page, schema.org data for the site, course, lessons and networks, and a preview picture for each network (`networks/[id]/opengraph-image.tsx`). Course chapter 4 has the Jacobian elements and a worked Newton-Raphson iteration, recomputed independently. Stored energy data up to six hours past its time is shown at once and renewed behind the answer.

### 2027-01-02: collecting while Energy-Charts hardly answers

Energy-Charts answered a few requests an hour, some after 16 s, and refused the next after about three. The
collector always began with BE, NL and FR, so most zones had no prices of 2 January; SMARD.de did not have
them yet either. Now a round starts with what was asked longest ago, waits 25 s, asks for no days beyond
tomorrow, comes every 6 minutes while there is trouble, and the archive waits meanwhile. Energinet
(Energi Data Service) has the prices of five of our zones, but its terms exclude them from CC BY 4.0: see
`energinet-prices` in `registry.ts`. Practice opens with one subject, the Python reference has its contents
beside the text, and prices of DE-LU and AT from before October 2018 say why they are not there.

### 2026-12-25: prices of today and tomorrow

- `/explore/prices` and `/explore/prices/{zone}` (`src/platform/dayPrices.ts`, `zonePrices.ts`), rendered by the server on every request because the day changes. The two years by month are read with `fromStore`, so a crawler on these pages costs the source nothing.
- `/api/v1/prices/today` (`src/platform/todayApi.ts`), `/embed/prices/{zone}` for other websites, and the guide `home-assistant-electricity-prices`: its YAML ran in Home Assistant 2026.12.3 against the live site.
- `OPENFLUX_OFFLINE=1` for tests and servers without internet; the browser tests run with it, on made-up prices in their own store.

### 2026-12-25: a page for every kind of practice problem

- `/learn/practice/{kind}` (`src/learn/practiceTopics.ts`): method, worked example, four problems and new numbers, in the sitemap and the search. A test keeps the list equal to the kinds of `practice.ts`.
- Calculators are in four groups with pictures of their results.

### 2026-12-25: locational marginal prices

- `/engineer/transformer-short-circuit` (`src/engine/supplyFault.ts`): IEC 60909 for grid, transformer and cable in series; equal to pandapower 3.5.6 `calc_sc` in four cases.
- The workbench without an address, and the diagram of the home page, open the IEEE 14-bus case with the original set points (`originalCases.ts`); `?case=pglib_case14_ieee` keeps those of PGLib, so old links show what they did. The home page starts from `src/engine/ieee14Solution.json`, checked by a unit and an e2e test.
- `/engineer/frequency-control` (`src/engine/frequency.ts`): one frequency, two generators with governor, turbine and limits; two worked examples and a published transfer function in the tests.
- `/engineer/induction-motor` (`src/engine/inductionMotor.ts`): steady state from the equivalent circuit; examples of Calgary and Utah in the tests.
- `/engineer/relay-coordination` (`src/engine/relay.ts`): seven IEC and IEEE curves, six of them equal to the trip times in a GE manual; the multiplier of the second relay for a margin at every current.
- `/engineer/three-phase-power` (`src/engine/threePhase.ts`): kW, A and kVA of a balanced load, and three impedances in star or delta; five published examples and phasors in the tests. All 20 calculators can be embedded (`/embed/calculators/<id>`), and `e2e/touch.e2e.ts` checks every tool on a phone.
- `/engineer/locational-prices` (`src/engine/lmp.ts`): DC optimal power flow of a small network with a simplex method in the browser. Prices and cost of the PJM 5-bus system are those of pandapower's `rundcopp` (17 479.90 per hour); 400 random networks meet the conditions of an optimum. Practice problems have a fifteenth kind. Guide `dc-opf-python`: the same with SciPy; its 118-bus cost, 93,101, is the one in PGLib's BASELINE.md, with x/(r² + x²) and without tap ratios.
- Verification: `npm test` 423 passed, 6 skipped; typecheck and lint clean; browser tests 105 passed.

### 2026-12-25: prices from SMARD.de while Energy-Charts is down

- 2026-12-27: Energy-Charts answers again. The generation and flows of the missing days came in by themselves; SMARD.de stays as the second source.

- Energy-Charts has answered 503 since 23 December. `sources/smard.ts` takes the same prices from SMARD.de when its stored copy is more than an hour old. The number of each series was identified by comparing a week of prices for all 15 zones (at most 2e-5 EUR/MWh apart). Licence and its safeguard: COMPLIANCE.md. If the log says that the terms of SMARD.de have changed, a person has to read them.
- Generation, load and flows have no second source.

### 2026-12-25: found in search

- A web search for the site by name did not return it. Crawlers get a 200, and `robots.txt`, the sitemap and canonical addresses are in order, so nothing seen on the site blocks them. Registering it at Google Search Console and Bing Webmaster Tools is up to the owner.
- Titles leave out the name of the site when it does not fit in 60 characters (`pageTitle` in `web/src/site.ts`); a browser test keeps the titles of tools within that. Calculators, practice problems, the converter and the teaching page describe themselves in JSON-LD (`PageData`). Every test network links to those of a similar size.
- The browser test of a generator with fixed reactive power read its reference before the changes in a link were made. It waits for them now.
- Verification: `npm test` 391 passed, 6 skipped; typecheck and lint clean; browser tests 101 passed. The test of the load-flow fractal sometimes moved a slider before the script of the page was there; it tries again now.

### 2026-12-25: `openflux factors` (issue 3), sources that do not answer

- PTDF and LODF as CSV from the command. Checked by hand on a triangle with a radial line, and equal to `openflux.matrices` on IEEE 118.
- `/api/sources` and the sources page name the hosts that are not answering.
- Verification: `cargo test --workspace` 0 failed; clippy with `-D warnings` and `cargo fmt --all --check` clean; `npm test` 369 passed,
  6 skipped; `npm run typecheck` and `npm run lint` clean.

### 2026-12-25: prices guide, phone layout, Python examples through the CDN

- New guide with a notebook on day-ahead prices in Python (every output comes from a run against the live API). The Python examples on
  the website name a `User-Agent`: Cloudflare answers Python's own with 403.
- Forecasting lab: settings in the address. Phone: workbench controls fold, the current tab is in view (`mobile-pass`).
- Verification: `npm run typecheck` and `npm run lint` clean; `npm test` 369 passed, 6 skipped; `npm run build` succeeded; browser tests
  96 of 97 in one run, the last one (a test that moved a slider before the page was ready) fixed and passed after it; `npm run audit:a11y`
  0 violations, run before the phone changes.

### 2026-12-22 Figures for papers and reports

- Every chart has "Save figure: SVG, PNG", as it is on the screen (selected series and
  range), on white, with a credit line that names the data source. The export menu of the
  workbench saves the diagram the same way; the canvas and the SVG share one drawing
  function (`web/src/components/networkDrawing.ts`).

### 2026-12-22 A course chapter on a year of operation

- Chapter 6 of Power flow fundamentals: load profiles, the load duration curve, losses at
  average load against average losses, hours of overload and expected overload hours, and
  what an hourly series leaves out. All numbers come from the engine on a synthetic year
  and were computed twice, with the command and with the Python package.
- Chapter 5 compares outage distribution factors with the full AC solution.

### 2026-12-22 Matrices for people who write their own method

- `openflux.matrices` (Python) gives PTDF, LODF, Ybus/Yf/Yt and the Jacobian. The factors
  come from `openflux_solver::sensitivity`, one sparse solve per row or column, in
  parallel, and only for the branches asked for.
- Checked against differences of DC power flows, a numerical derivative of the injections
  and PYPOWER's functions on 23 networks of the corpus (largest differences: PTDF 8e-13,
  LODF 3e-12). An outage that cuts buses off has NaN factors, found from the topology.

### 2026-12-22 Website and README

- The website has one light header, one centred column and thin rules everywhere (ADR-010).
  The front page shows four studies with pictures of their results, a start for each kind
  of visitor, measured times against pandapower and PyPSA and a BibTeX entry. The pillar
  pages show a picture of every tool; Learn lists the chapters.
- `npm run screenshots` takes all pictures from a running server.
- The README is less than half as long. The command-line reference is now in
  `crates/openflux-cli/README.md`, the repository map in CONTRIBUTING, the principles in
  ARCHITECTURE and the WebAssembly build without Docker in `web/README.md`.

### 2026-12-22 Networks to embed, and an update of openflux.eu

- Networks of up to 300 buses are interactive on their page, and `/embed/<network>` puts
  the same on other sites. `next.config.ts` allows framing for that path only.
- The update of openflux.eu showed a fault that every update behind a CDN had: Cloudflare
  keeps `.js` files but not `.wasm`, so the old scripts met the new engine. The engine
  files are now asked for by version.

### 2026-12-22 A page for every test network

- `/engineer/networks` lists the 34 networks of the case library; each has a page with
  its data, solved AC power flow, diagram, origin, citation, licence and downloads.
  `build-cases.mjs` solves them with the command when the site is built. The texts come
  from the headers of the case files.
- Seven networks have no solution with the set points in their file. Their pages show the
  balanced one, and name both sums.
- The Docker images failed to build since the example cases went into the command, as
  the build did not copy `validation/cases`. Fixed.

### 2026-12-22 Tools for AI assistants

- `openflux mcp` serves describe, solve, screen, maximum loading and load profile over
  the Model Context Protocol. Every tool takes what-if changes (load factor, branches by
  number or end buses, new loads, generator set points, balancing), starts from the file
  again at every call and writes nothing.
- The revision of 2026-07-28 has no handshake; older clients still use one. Both are
  served and were tried with the official Python SDK 2.4.0.
- `example:ieee14`, `example:epri39` and `example:ieee118` are built into the command.

### 2026-12-22 PyPSA

- `openflux.pypsa.pf(n)` takes the place of `n.pf()`: PyPSA's own methods prepare the
  network (types, T model, controls, sub-networks), OpenFlux solves all snapshots in one
  batch, and the same tables are filled. A distributed slack is an outer loop of a few
  batches. `from_pypsa(n, snapshot)` gives a network for screening and the like.
- SciGRID-DE, 744 hours: 0.66 s against 12.5 s, and 1.15 s against 47.5 s with a
  distributed slack; largest difference in voltage 2.2e-11 pu
  (`crates/openflux-python/benchmarks/pypsa_series.py`).
- Two things in PyPSA 1.4.0 differ on purpose and are covered by tests: an inactive
  generator gets a share of a distributed slack there, and generators of single-bus
  sub-networks are NaN with weights by `p_nom`.
- Choosing another network in the workbench or the lab clears an old link from the address.

### 2026-12-22 Load profiles in Python, and measured load in the lab

- `openflux.solve_profile` takes a CSV file, a `DataFrame` or a mapping of columns;
  `openflux.network_at` gives the network of one step. Tests compare steps with single
  solves.
- The Simulation lab offers the measured load of seven countries, a month at a time,
  from `/api/v1/generation`, so the licence check of the public API applies. The load is
  divided by its peak and put on the loads of a test network; the page says that this
  is not a model of the country. Source and licence are in the exported record.

### 2026-12-22 Load profiles

- `openflux series CASE PROFILE.csv` and the experiment "Load profile" in the
  Simulation lab solve a power flow for every step of a profile. Generators without a
  column share the change in load by the rule of `openflux balance`. Tests compare every
  row with a separate power flow of that step, and the browser with the command.
- 8,760 hours take 0.25 s for 118 buses and 3.1 s for 1,354 buses with the command on
  six cores, and 0.6 s (39 buses) and 5 s (1,354 buses) in the browser.
- The example year is made up from smooth curves and labelled synthetic in the lab, the
  file name and the exported record.
- Outage screening shares its limit checks with this; its JSON output for five studies
  is byte for byte the same as before.

### 2026-12-22 Readable diagrams of large networks

- `forceLayout.ts` joins neighbours step by step, lays out the smallest version and
  refines it back to the full network. Line pairs that cross, before and after:
  1,934 and 794 (1,354 buses), 7,041 and 1,453 (2,383), 107,032 and 40,370 (9,241),
  87,915 and 6,536 (10,000). The 9,241-bus diagram is there after 3.7 s instead of 8 s.
  Up to 200 buses nothing changes: one simulation is better there.
- The "fit" button only reset the zoom and left the diagram in a corner; it now fits,
  and leaves room for the legend. Choosing a bus or branch in a table moves the diagram
  if it is out of view, and large networks draw a ring around the chosen bus.

### 2026-12-22 Course chapter on security and voltage collapse

- Chapter 5 of "Power flow fundamentals" explains the N-1 criterion and the PV curve,
  with links that run the outage screening and the maximum loading of the IEEE 14-bus
  network. The numbers for that network come from the engine. The interactive PV curve
  uses the closed-form solution of a load behind a reactance; a unit test compares its
  nose with results of the engine's continuation power flow.
- Chapter 4 said that OpenFlux cannot switch generators from PV to PQ; corrected.

### 2026-12-22 Bus names

- The workbench, the outage table and the maximum loading show bus names and their
  filters find them; a name that only repeats the bus number is left out. The MATPOWER
  reader takes over `mpc.bus_name`, so names survive a conversion from PSS/E. No corpus
  case has names, so no network hash changes.

### 2026-12-22 Citing, and limitations that were out of date

- `CITATION.cff` (valid according to cffconvert), named after the contributors as in
  NOTICE, and a README section on citing and on repeating a result.
- The README said that reactive limits are never enforced and that the difference with
  pandapower was not understood. Both were settled on 2026-12-09; the README,
  this file, the changelog and the validation page now say what is true.

### 2026-12-22 Large networks in the workbench

- Measured in Chromium on an Intel i5-8400, networks imported from JSON after
  `openflux balance`:

  | | 2,383 buses | 9,241 buses | 10,000 buses |
  |---|---:|---:|---:|
  | Results shown, before | 1.9 s | 8.9 s | 9.1 s |
  | Results shown, now | 0.2 s | 0.8 s | 0.7 s |
  | Page frozen at a stretch, before | 1.6 s | 7.8 s | 7.9 s |
  | Page frozen at a stretch, now | none over 50 ms | 0.1 s | 0.1 s |

  The diagram itself still takes 8 s for 9,241 buses, but in a worker
  (`engine/layout.worker.ts`). A faster layout is the next step there.

### 2026-12-22 Links to an edited network

- "Copy link" in the Grid workbench gives an address such as
  `/engineer/grid?case=pglib_case14_ieee&set=b3s:0&load=1.1`. Before it is offered, the
  edits are replayed on the library case and must give exactly the network on screen;
  otherwise, or above 4,000 characters, the page refers to Export.
- Changes from a link are now also made if the case itself has no solution. Before,
  outages in a link to such a case were dropped.

### 2026-12-22 Speed next to other tools, where visitors see it

- The measured N-1 times next to pandapower and lightsim2grid moved from the README of
  the Python package to the main README and the install page as well. Numbers unchanged.
- The end-to-end job in CI installs only the browser. Installing system packages again
  stalled on a slow mirror and failed a run in which no test had started.

### 2026-12-22 A page that converts files

- `/engineer/convert` turns a PSS/E RAW file into a MATPOWER case in the browser. It
  lists what the import approximates and what the MATPOWER format cannot hold, and
  can open the network in the Grid workbench. A browser test checks that nothing is
  uploaded.
- The hand-over from lessons to the workbench is now shared (`engine/handoff.ts`) and
  carries the import notes. The link is `?from=handoff`; it was `?from=lesson`.

### 2026-12-22 Export to MATPOWER

- New writer in `crates/openflux-io/src/matpower_writer.rs`, available in the
  command, Python, WebAssembly and the Grid workbench. With the PSS/E reader this
  makes OpenFlux a RAW to MATPOWER converter that also runs in the browser.
- Every corpus case is identical after writing and reading. As an outside check
  (by hand), matpowercaseframes read nine written files and PYPOWER solved them to
  the same voltages within 2e-13 pu.
- The accessibility audit now covers the install page and the open export menu.

### 2026-12-22 Balancing in the public API

- `POST /api/v1/balance` passes an `openflux.balance-request` to the engine. It
  shares the per-client and overall limits with `/api/v1/powerflow`, and both
  routes use one helper (`web/src/platform/engineApi.ts`).
- The API page has copy buttons and a Python example without extra packages; both
  examples were run as printed against a local instance.
- `openflux-server` answers `--help` and `--version`. Before, it ignored its
  arguments and started serving.

### 2026-12-22 PSS/E reader hardened with damaged files

- Ran about 280,000 randomly damaged RAW files through import, JSON round trip,
  network check and balancing. No crash in the reader itself, but absurd numbers
  (1e308, 1e-320) could overflow to infinity in a unit conversion and give a
  network that did not survive the JSON round trip. The reader now rejects them
  with the line and field; a repeat of the run found nothing.
- The program that damages the files is not in the repository.

### 2026-12-22 Results as CSV, and a README that shows the product

- `openflux solve --format csv --table buses|branches|generators`, and a CSV button
  on the bus, branch and outage tables of the web app. The bus and branch files
  hold every field of the result document, unrounded.
- The README opens with a screenshot, a link to the public site and the install
  commands.

### 2026-12-22 Install page, and balancing on all of PGLib

- `/engineer/install` shows how to run the engine as a command, from Python, with
  pandapower and with Docker. All commands but the Docker ones were run as printed.
  Both one-line installs from the repository take a little over a minute.
- All 66 networks of PGLib-OPF v23.07 (3 to 78,484 buses; not in the repository):
  32 solve as filed and 51 once balanced. Starting from DC angles rescues one more
  of the other 15, too little for a solver option. Most of them have DC angle
  spreads of 175 to 960 degrees: a proportional dispatch does not fit those grids,
  which need an optimal power flow.

### 2026-12-22 Balancing generation

- Neither OpenFlux nor PYPOWER solves seven PGLib cases of the corpus, among them
  IEEE 300. The cause is their data: the stored set points do
  not cover the load, so the slack bus would have to supply the rest. Better
  starting points (flat, DC angles, scaled-down cases) do not help.
- `openflux balance` shares the difference over all generators within their
  limits (spec/power-flow.md section 6c). All 23 PGLib cases then solve.
  PYPOWER solves the seven balanced networks to the same voltages (within
  4e-14 pu), and their slack buses produce their set points within 1e-4 MW.
- Also in Python, the server, WebAssembly, the Grid workbench and the Simulation
  lab, where it is offered if set points and load differ by more than 10 %. The
  corpus, its references and the validation score are unchanged.
- The Simulation lab no longer reports an experiment as finished if its base case
  failed. The installation of the browser in CI is retried when it stalls.

### 2026-12-22 PSS/E RAW import

- `openflux-io` reads PSS/E RAW files, versions 32 to 35 (`psse.rs`). It is
  connected to the CLI, Python (`load`, `Network.from_psse`, `Network.notes`),
  WebAssembly (`importNetwork`, replaces `matpowerToNetwork`) and Import in the
  Grid workbench and the Simulation lab.
- Everything the network approximates or leaves out comes back as a note for the
  user (spec/formats.md, "PSS/E RAW import").
- Checked against PowerModels.jl: its RAW and MATPOWER files of two networks give
  the same voltages, and three-winding transformers its published solutions
  (`crates/openflux-io/tests/psse.rs`). Files that are not in the repository, for
  lack of a clear licence, hold a solved state that the import reproduces: IEEE 14
  and WSCC 9 within 6e-6 pu. The IEEE 300-bus file keeps its DC line within
  0.11 MVAr. It splits magnetizing admittances over both ends of a transformer,
  where the import puts them at winding 1, so its other voltages differ.
- Not done: a writer, remote voltage regulation, tap control, VSC and
  multi-terminal DC. Switching devices in version 34 are refused, because no
  sample shows their layout.

- **2026-12-22** `difficult-corpus` done: eight hard cases (four synthetic, four
  from PGLib-OPF, one of those rescaled) with a written reason, references from the pinned
  oracle and their own summary; 36/36 scored checks pass, core unchanged at 99/99.
  Existing references and tolerances untouched. Found on the way: long decimals
  in `openflux.network` JSON were read up to one unit in the last place off
  (fixed), the oracle wrote NaN for isolated buses (fixed), and the harness
  compared the voltage of isolated buses, which PYPOWER only echoes (it now
  expects 0 there). For the maintainer: review the additions under `validation/`.

- **2026-12-22** Easier to find and to try. Landing page with four experiments that
  run from a link; preview image, description, sitemap and robots.txt (checked for
  every page of the sitemap by a browser test). `examples/python-tour.ipynb` with
  results, run as a test. `release.yml`: a version tag builds programs and wheels
  into a draft release; tried by hand without a tag. Publishing one is for the
  maintainer.

- **2026-12-22** Outage screening everywhere: `openflux screen`, WebAssembly
  `screenOutages`, documents `openflux.screening-request` and `-result` v0. An outage
  that cuts buses off now reports their load and solves the rest. The Simulation
  lab uses it on several Web Workers and gained N-2, network import, links that
  run an experiment and a jump from an outage to the workbench. Checked: every
  N-1 outage of the 118-bus case against single solves, CLI against API, seven
  browser tests, accessibility audit without violations.

- **2026-12-22** Faster engine and batches. New sparse LU for power networks
  (`lu.rs`, ADR-011): AC end to end 2.0, 2.6 and 2.8 times faster on the 118,
  1,354 and 2,383-bus cases (Linux x86_64, same machine before and after); large
  synthetic meshes stay with faer. New `openflux_solver::batch`, in Python
  `solve_outages` and `solve_scenarios`: every single outage of the 2,383-bus
  case in 1.8 s on six cores. Per outage and thread now faster than pandapower's
  `run_contingency_ls2g` (0.13 against 0.36 ms, 1.99 against 2.15 ms). Validation
  unchanged: 99/99, no regressions. The README examples of the Python package run
  as a test.

### 2026-12-22: exchange with pandapower (`pandapower-interop`)

- `openflux.pandapower`: `runpp`, `from_pandapower`, `to_pandapower`. The import
  uses the bus-branch model pandapower builds for its own solver; the export
  writes exact equivalents (tap moved to the high-voltage side, transformer
  charging as shunts, effective bus kinds).
- Verification: pytest `test_pandapower.py` 54 passed: 12 pandapower networks
  with both transformer models against `pandapower.runpp` (1e-8 pu, 1e-6 deg,
  1e-5 MW), 26 corpus cases exported, solved by pandapower and re-imported
  within the AC tolerances.

### 2026-12-22: Python package, browser tests, deployment guide (`pyo3-bindings`, `e2e-tests`, `operator-deployment-guide`)

- `crates/openflux-python`: package `openflux` (PyO3, stable ABI, Python 3.10
  and later) with load, solve, maximum loading, check and convert; results as
  documents and NumPy arrays. API, CLI and Python share
  `openflux_io::api::run_powerflow`; new `openflux check --format json`.
- `web/e2e`: Playwright tests of the Grid workbench (voltages against the
  oracle references and a closed form), the Simulation lab (every N-1 outage
  against the native CLI) and withheld data in public mode; CI job `e2e`.
- `deploy/`: guide, Caddyfile and compose file for public instances.
- Defects found on the way and fixed: a late answer for the previous case
  replaced the network in the workbench; the API rate limiter kept hashed
  client addresses until 50,000 clients had called, while the privacy page
  promises ten minutes.
- Verification: `cargo test --workspace` 60 passed, 0 failed, 1 ignored;
  validation 100.0 % (99/99), no regressions; pytest 113 passed locally and in
  CI on Linux x86_64 and aarch64, macOS and Windows, each with Python 3.10 and
  3.14; `npm test` 131 passed, 6 skipped; end-to-end 5 passed. The proxy was
  tested with Caddy 2.11.9 without TLS, backup and restore in a separate
  container.
- For the maintainer: decide on publishing the Python package and its PyPI
  name; review `tolerances.cpf` in `validation/corpus.json`.

### 2026-12-22: small items (`env-empty-values`, `scheduled-audit`, `doc-drift-fixes`)

- Environment variables that are set but blank count as unset everywhere:
  `web/src/platform/env.ts` and `setting()` in `openflux-server`. An empty
  `OPENFLUX_BACKFILL_MONTHS` used to switch the archive off; the other web
  variables already fell back. The ingestion interval is at least one minute.
- `.github/workflows/audit.yml` runs `cargo audit` and `npm audit` weekly and
  opens or updates one issue when either fails. Both pass today (one allowed
  `cargo audit` warning: `paste` is unmaintained, without a fixed version).
- README: validation table and features brought up to date.
- Verification: fmt, clippy, typecheck and lint clean; `cargo test
  --workspace` 60 passed, 0 failed, 1 ignored; `npm test` 129 passed, 6
  skipped; validation 100.0 % (99/99), no regressions.

### 2026-12-22: continuation power flow finished (`continuation-power-flow`)

- Performance: the arc-length condition was a dense matrix row, so the sparse
  LU filled in completely (24 s for case793_goc, no result within 40 s for
  case1354_pegase). `cpf.rs` now factors with a one-entry row and recovers
  the arc-length step from two solves: 0.5 s for case793_goc, 1.8 s for
  case1354_pegase, 2.1 s for case2383wp_k (load only).
- Oracle: `generate_references.py --set cpf` finds the nose with
  point-of-collapse Newton on PYPOWER's derivatives (no continuation) and
  checks it against a bisection with `newtonpf`; 26 files in
  `validation/references/cpf/`, both directions. It reproduces the three
  draft values; the draft script and the hard-coded test are gone.
- Harness: `cpf` and `cpf-load` checks compare the maximum loading, the state
  at the nose and the voltage direction there. The baseline only gained
  entries. New `tolerances.cpf` in `corpus.json`, with rationale; reviewing it
  is up to the maintainer.
- `openflux.continuation-request` and `-result` v0, `openflux cpf`
  (JSON, CSV, summary), `POST /v0/continuation`, `solveContinuation`, and the
  Simulation lab experiment "Maximum loading" with PV curve, margin, critical
  bus and first new voltage violation. The web app's engine proxy does not
  forward the new route (public compute stays limited to power flow).
- Also fixed: a race in the Simulation lab when switching cases, stale
  limitations on the validation page, and an accessibility audit that waited
  60 s on every page containing the word "loading" (now 17 s in total).
- Verification: fmt and clippy clean; `cargo test --workspace` 59 passed, 0
  failed, 1 ignored; `openflux-validate --baseline` 100.0 % (99/99; before
  61/61), largest error in the maximum loading 5.7e-11, nose voltage
  3.5e-10 pu; `npm run typecheck`, `lint` and `build` clean; `npm test` 123
  passed, 6 skipped; `npm run audit:a11y` 0 violations on 32 pages and
  states; experiment driven in a browser on 5 cases, desktop and 390 px.

### 2026-12-09: continuation power flow started (`continuation-power-flow`, IN PROGRESS, not finished)

- Handover for the next agent: the engine part is done and tested; the
  reference set, harness integration, result format, API/CLI/WASM and the
  Simulation lab are not. The exact TODO list is in the backlog item's
  `notes`.
- Engine: `crates/openflux-solver/src/cpf.rs` (`solve_cpf`). Closed-form
  two-bus nose matches to 1e-8; maximum loading (loads and generator P times
  1 + lambda) on case14_ieee, case30_ieee and case118_ieee within 1e-6 of the
  oracle values 2.6425598747, 1.7479227679, 1.0430275280.
- Oracle draft `validation/oracle/cpf_nose_draft.py`: bisection with PYPOWER
  newtonpf and a trust-constr maximisation of lambda agree to 1e-9. PYPOWER
  5.1.21's `runcpf` fails with the pinned scipy, so it is not used.
- Verification: `cargo fmt --all --check` clean; clippy clean; `cargo test
  --workspace` 52 passed, 0 failed. Validation unchanged (no harness change).

### 2026-12-09: reproducibility record in CLI output (`cli-reproducibility`)

- `openflux solve --format json` adds `reproducibility` (also on failure),
  built by the now public `openflux_io::api::reproducibility`.
- The new CLI-vs-API test found that the network hash differed between a
  MATPOWER case and its converted JSON: MW and degree values did not survive
  the per-unit round trip (3.5 MW became 3.5000000000000004 MW).
  `json::to_doc` now writes the shortest decimal that reads back exactly;
  `convert` is idempotent and all 26 corpus cases round-trip bit for bit
  (new test `json_roundtrip.rs`). Conversion of case2383wp_k still takes
  about 10 ms.
- Verification: `cargo fmt --all --check` clean; clippy clean; `cargo test
  --workspace` 50 passed (4 new), 0 failed, 1 ignored; `openflux-validate
  --baseline` 100.0 % (61/61), no regressions.

### 2026-12-09: CI web job fixed; `regenerate-of-references` recorded as done

- The web job had failed on every push since the Learn section: two Learn
  tests read `web/public/cases/`, which is generated and gitignored. The job
  now builds the CLI and runs `npm run build:cases` before `npm test`, and
  `content.test.ts` takes case ids from `validation/corpus.json`. Locally,
  from an empty `public/cases/`: `npm test` 125 passed (12 files).
- `regenerate-of-references` was already done in commit f63a69a (headers
  Apache-2.0, references regenerated, values identical); backlog and docs
  updated to say so.

### 2026-12-09: pandapower disagreement explained (`pandapower-disagreement`)

- Cause: pandapower's `from_ppc` conversion, not either solver. Found by
  comparing pandapower's internal Ybus, bus types and injections with
  PYPOWER's. Five differences from the MATPOWER model: tap on the
  high-voltage side instead of the from bus; the first generator at a bus
  controls voltage even when out of service; transformer `BR_B` turned into
  inductive magnetising admittance; no slack when the slack bus has no
  in-service generator; per-generator instead of per-bus reactive limits.
  Table with the affected cases in validation/README.md.
- Oracle: `pandapower_case` rewrites the case into an equivalent one and
  `_from_bus_is_hv` keeps taps on the from bus. All references regenerated;
  ac/dc data identical in all 52 files (checked by script, only
  `cross_check` and runtimes changed).
- Result: max |dVm| pandapower vs PYPOWER on converged AC cases now
  1.1e-9 pu (before up to 0.21 pu on six cases); with reactive limits
  enforced at most 1.3e-10 pu except the four cases where MATPOWER moves the
  slack (pandapower keeps it). `openflux-validate --baseline`: 100.0 %
  (61/61), no regressions.

### 2026-12-09: lint clean (`web-lint-clean`)

- `web/eslint.config.mjs` ignores the generated
  `public/engine/openflux_wasm*.js`. `npm run lint`: 0 errors, 0 warnings
  (before: 0 errors, 2 warnings, both in that file).

### 2026-12-09: reactive-limit enforcement (`q-limit-enforcement`)

- Engine: `AcOptions::enforce_q_limits` (default off) runs MATPOWER's
  `ENFORCE_Q_LIMS = 1` loop: violating generators held at their limit, bus
  switched to PQ, slack moved to the first PV bus of its island when the
  slack is switched, angles shifted back to the original slack; notices
  `reactive_limit_enforced` and `slack_reassigned`; error
  `ReactiveLimitsInfeasible` (status `reactive_limits_infeasible`). Exposed
  as request option `enforce_q_limits` (also in the reproducibility record),
  `openflux solve --enforce-q-limits` and a "Q limits" switch in the Grid
  workbench. spec/power-flow.md section 6a, spec/formats.md.
- Oracle: PYPOWER 5.1.21's own `ENFORCE_Q_LIMS` raises `IndexError`
  (`runpf.py` line 212) at the first violation, so `run_pypower_qlim` runs
  MATPOWER's loop around PYPOWER's unmodified `newtonpf` and `pfsoln`; new
  reference set `validation/references/qlim/` (generated with `--set qlim`,
  main references untouched); pandapower `enforce_q_lims=True` as
  informational cross-check. Harness adds an `ac-qlim` check per case;
  baseline extended with these checks only (no existing entry changed).
- Verification: `cargo fmt --all --check` clean; `cargo clippy --workspace
  --all-targets -- -D warnings` clean; `cargo test --workspace` 46 passed
  (5 new), 0 failed, 1 ignored; `openflux-validate --baseline` score 100.0 %
  (61/61; before 45/45), `ac-qlim` 16/16 scored with largest errors Qg
  2.8e-8 MVAr, Vm 1.3e-10 pu (case57_ieee), AC and DC errors unchanged, no
  regressions. Web: `npm run typecheck` clean; `npm test` 125 passed (12
  files); `npm run lint` 0 errors, 2 warnings (generated wasm glue); `npm run
  build` succeeded; WebAssembly rebuilt; in a headless browser the workbench
  on case14 shows 3 held generators and the moved slack with the switch on,
  and the validation page shows the `AC, Q limits` results.

### 2026-12-09: public API (`public-api`) and chart data tables (`accessibility-audit`, still in progress)

- `/api/v1`: day-ahead prices (15 open zones), generation and cross-border
  flows (7 countries) from the month archive; case library; power flow on
  `openflux-server`; OpenAPI 3.1 document; documentation page
  `/engineer/api`. Only open data (HTTP 451 otherwise, in every data mode);
  licence, attribution and changes in each response; one zone or country and
  93 days per request; rate limits 60/min (data) and 10/min (power flow) per
  client, keyed by a salted in-memory hash of the address. ENTSO-E data
  not offered (licence). Weather added afterwards at the
  maintainer's decision: `/api/v1/weather` for seven capitals, 70 days back
  and 6 ahead, attribution with link to open-meteo.com, at most 168 upstream
  calls a day; reasons in COMPLIANCE.md. Privacy notice updated.
- Terms checked on 2026-12-09: Energy-Charts API description (CC BY 4.0
  unless stated otherwise, attribution to Energy-Charts.info, 2 requests per
  minute per endpoint, cache on the client side); Open-Meteo terms and
  licence page.
- Every chart has a folded data table with CSV download (generic extraction
  in `components/chartTable.ts`; explicit tables for bands and duration
  curves). Remaining for `accessibility-audit`: manual screen-reader check.
- Verification: `npm run typecheck` clean; `npm test` 125 passed (12 files;
  8 API and 6 chart-table tests new); `npm run lint` 0 errors, 2 warnings
  (generated wasm glue); `npm run build` succeeded. Against a running server
  and engine: every endpoint, 400/404/415/429 paths (451 in unit tests), CORS preflight, a
  converged IEEE 14-bus power flow, and the curl example from the docs page.

### 2026-12-09: redesign around Learn, Explore and Engineer (`ia-shell`, `landing-page`, `learn-platform`, `learn-private-import`, `learn-engineer-links`; `mobile-pass` in progress)

- Pillar routes with permanent redirects, new shell and visual identity
  (ADR-008, ADR-010); landing page with a live WASM power flow.
- Learn: `openflux.course/v0` (ADR-009), strict Markdown converter, reader
  (TOC with scrollspy, phone drawer, progress, bookmarks), open course *Power
  flow fundamentals* with three interactive components computed from the
  equations or the engine; authoring guide `content/learn/README.md`.
- Lessons hand their network to the Grid workbench (link back); workbench
  and lab link to the lessons.
- `web/scripts/import-latex-course.mjs`: Power System Calculations imported
  locally (10 chapters, 3705 maths, 73 figures of which 45 TikZ, 17 tables,
  32 worked examples, 81 callouts, 91 self-test questions). Report: 0
  unconverted constructs, 0 maths errors, 1 figure note. All 363 label
  numbers equal the numbers in LaTeX's own `.aux` files; all 503
  cross-references resolve. Output stays outside the repository.
- Mobile and accessibility: no horizontal scrolling at 375, 390, 768, 1024
  and 1440 px; touch targets at least 24 px on touch devices; axe audit
  extended to Learn (quiz radios named, wide equations keyboard-reachable):
  0 violations on 33 pages and states. Scripted end-to-end check of the
  Learn flows (quiz, solution, calculator, progress, bookmarks, handoff to
  the workbench, drawer): 15/15.
- Verification: `npm run typecheck` clean; `npm test` 111 passed (10 files,
  including 6 importer tests on an original fixture course); `npm run lint`
  0 errors, 2 warnings (generated wasm glue); `npm run build` succeeded.
  Rust code unchanged.

### 2026-12-09: accessibility audit, part 1 (`accessibility-audit`, still in progress)

- New `npm run audit:a11y` (axe-core 4.14.1 through Playwright 1.65.2, local
  Chrome as fallback browser). First run: 4 serious issue types on every
  page (contrast of `--text-3` and `--warn`, colour-only links, brand link
  name). After the fixes: 0 violations on 10 pages and 6 interactive states.
- Keyboard: table rows, sort headers and inspector tabs made operable; labels,
  progressbar, status and alert semantics added; inspector tabs no longer
  squashed by long tables. Scripted keyboard-only walkthrough: 20/20 steps pass.
- Open: table alternatives for 13 charts, manual screen-reader check.
  Details in COMPLIANCE.md.
- Verification: `npm run typecheck` clean; `npm test` 81 passed; `npm run lint`
  0 errors, 2 warnings (generated wasm glue); `npm run build` succeeded.

### 2026-12-09: platform unit tests (`vitest-platform`), `branch-protection` blocked

- Added `quality.test.ts` (grid alignment, gaps, duplicates, plausible
  ranges, resampling), `sources/entsoe.test.ts` (XML parser, A03 forward fill
  within a period), `cache.test.ts` (no network: stubbed `fetch`, temporary
  SQLite store; key identity, TTL, permanent entries, stale fallback,
  in-flight sharing, ENTSO-E token never in a stored key) and edge cases in
  `time.test.ts`.
- Fixed `calendarMonths` returning a month for an empty range; removed the
  unused `monthChunks` and `chunkTtl` helpers.
- `branch-protection` marked blocked: main is not protected and private
  vulnerability reporting is off (checked read-only via the GitHub API);
  enabling them needs the maintainer.
- Verification: `npm test` 81 passed (6 files); `npm run typecheck` clean;
  `npm run lint` 0 errors, 2 warnings (generated wasm glue); `npm run build`
  succeeded.

### 2026-12-09: forecasting lab closed (`forecasting-lab`)

- The forecasting lab (baselines, rolling-origin backtest, residual quantiles,
  `/api/forecast/backtest`, `/forecasting`) was already merged; checked it
  against the acceptance criteria and marked it done. Removed the "in
  development" label from README and STATUS.
- Verification: `npm run typecheck` clean; `npm test` 25 passed (2 files);
  `npm run lint` 0 errors, 2 warnings (generated wasm glue); `npm run build`
  succeeded (20 routes).

### 2026-12-09: documentation set (`docs-set`)

- Added README, ARCHITECTURE (with ADR-001..007), ROADMAP, CONTRIBUTING,
  AGENTS, CLAUDE, STATUS, backlog, spec/{power-flow,formats,incremental},
  validation/README, benchmarks/README, COMPLIANCE, SECURITY, GOVERNANCE,
  CODE_OF_CONDUCT, CHANGELOG, GitHub issue/PR templates, CODEOWNERS,
  `.env.example`. Marked `ci-pipeline` done (workflow exists) and added
  `branch-protection` and `scheduled-audit`.
- Verification: `cargo fmt --check` clean; clippy clean; `cargo test` 41
  passed; `openflux-validate --baseline validation/baseline.json` 100.0 %
  (45/45), no regressions; `openflux solve ... pglib_opf_case14_ieee.m`
  converged in 4 iterations; `openflux-server` answered `/health` and
  `/v0/cases`; `npm run typecheck` clean; `npm test` 25 passed; `npm run lint`
  0 errors, 2 warnings.
