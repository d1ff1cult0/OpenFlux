# Changelog

All notable changes to this project are documented in this file. The format
is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Numerical-behaviour changes must state before/after validation numbers
(score, maximum errors) and, where relevant, benchmark numbers.

## [Unreleased]

### Added

- What a home battery earns with a dynamic tariff, in [Dutch](https://openflux.eu/nl/thuisbatterij), [German](https://openflux.eu/de/heimspeicher) and [French](https://openflux.eu/fr/batterie-domestique): with five levels of taxes and grid fees, sold back to the grid or used at home.
- [What a battery can earn](https://openflux.eu/explore/battery): the most that a battery of any size could have earned with a year of day-ahead prices in 15 European zones, per month and per day, next to what it earns with the schedule of the day before, with wear and with the taxes and fees on what it buys. The optimum is exact and agrees with a mixed-integer program.
- Line rating calculator: the current that an overhead line may carry by air temperature, wind and sun with the heat balance of IEEE 738, the temperature at a current, and every step. It gives the 1025 A of the example in the standard.
- Sag and tension calculator for overhead lines: sag, tension and length by temperature, with ice, wind, creep and supports at different heights, and every step; with practice problems. It reproduces a published example of the United States Bureau of Reclamation: sag within 1 cm, tension within 0.1 %.
- Guide: [dynamic line rating in Python](https://openflux.eu/learn/guides/dynamic-line-rating-python), a line in every hour of a year of weather.
- Guide: [sag and tension in Python](https://openflux.eu/learn/guides/sag-tension-python), with the temperature that a clearance allows.
- Load-flow fractal: double-click to zoom in, zoom out, a link to the spot that you found, and the map as a picture.
- PV curve calculator: how the voltage falls when a load grows, the largest load a line can carry and the margin, with resistance, power factor and capacitors, and every step. It agrees with the continuation power flow.

### Changed

- Charts and the price map no longer hold the page: the wheel or a finger over them scrolls on. A chart with a long time axis zooms with its slider, with Ctrl and the wheel, or with a pinch on a trackpad.
- Price pages: an address with a country or a code in capitals, such as `/explore/prices/germany`, leads to the page of its zone.
- Simulation lab: the notes below no longer jump down when the first result comes.
- Forecasting lab: forecasts have names that say what they do, the table answers the question in three columns with all measures one click away, and the method is folded. The exported file is unchanged.
- Data sources: one refused request (HTTP 429) is enough to leave a source alone, for as long as it asks. A page with the prices of ten zones used to send up to twenty.
- Calculators: overhead lines have a group of their own, and links at the top lead to every subject.
- Price pages: no more warning about a silent source when the prices of today and tomorrow are there, and the overview of all zones names those that already have today.
- Energy overview: when the source of the generation is behind, the page opens with its last week that has data, and says so, and not with an empty chart. The period that was asked for is one click away.
- Data pages: a visitor waits at most one second, and no longer 8, for a source that failed at its last try or kept the last visitor waiting, also just after a restart of the server.
- Simulation lab: the network and the experiment are on one row and the settings on the next, and results start higher. Notes and further reading, now chosen for each experiment, are below the results.
- Validation: quantities and networks have names in words, every network links to its page, and two columns that only mattered to developers are gone.
- Forecasting lab: the sources are given in full once and not under every figure.
- API page: it opens with a request that works, and has a list of contents. The sample answer now shows real prices; it used to show made-up ones.
- Teach: a list of what is on the page.
- Practice: the page starts with the problems of one subject, and no longer with all 23 in a row. A link to a set still has all of them.
- Title, description and preview of a page are always in the head of its HTML. When the server was busy they could come at the end, where some search engines and link previews do not look.
- Python reference: the list of functions and classes stays beside the text on a wide screen.
- Data collection: while a source answers only now and then, it is asked first for what it was asked for longest ago, for no more days than exist, and with more patience. Before, the zones at the end of the list could stay without the prices of today.
- Prices of DE-LU and AT from before October 2018: the answer says that the zones did not exist yet, and no longer that the source is down.

## [0.23.0] - 2027-01-02

### Added

- Line parameters: a table with typical R, X, C, surge impedance and natural load of overhead lines from 0.4 to 380 kV.
- The calculators print as a calculation, on paper or as a PDF: the values, the answer and the steps, with the address they come from.
- Calculator for overcurrent relays: trip times of seven IEC and IEEE curves, and the time multiplier with which one relay waits for another at every current. With a table of trip times and practice problems.
- Calculator for an induction motor: current, torque, power and efficiency from the equivalent circuit, the torque-speed curve, and the start in star and delta, checked against published examples of two universities. With a table of speeds and practice problems.
- The Grid workbench and the home page start with the IEEE 14-bus system as in textbooks (losses 13.39 MW), instead of the set points of the Power Grid Library.
- Python: a wrong name says what to write instead, such as `load("ieee14")`, `buses["vm"]`, `net.lines` or `result.losses_mw`.
- A file of another program (PSS/E .sav, PowerWorld, CIM, UCTE, PyPSA, Excel) says how to get one that opens, in the browser, the command line and Python.
- pandapower nets with tap tables (`trafo_characteristic_table`) and step tables of shunts open: the values of the present position count, as in `runpp`. This opens CIM models such as RealGrid of ENTSO-E (6,258 buses) after a conversion with pandapower.
- Guide with a notebook: open a CIM (CGMES) model in Python, compare it with the voltages of the sender, and save it as PSS/E or MATPOWER.
- Pages of large test networks open without the wait of over a second for their layout.
- Guide: load frequency control in Python, with droop, inertia, the limits of stability and secondary control of two areas.
- Calculator for frequency control: the first drop, the lowest point and where the frequency settles after a change of the load, for two generators with droop, limits and inertia. Checked against published examples. With tables and practice problems.
- The 20 calculators can be put on another website or a course page, with your own numbers in them; the code is at the bottom of each.
- Practice problems: a set prints with all its solutions, as an answer key to the worksheet.
- Teach: the practice problems as a question bank for Moodle (Moodle XML), with a hint for common mistakes and the worked solution. Tested in Moodle 4.5: 2,575 answers to 500 questions are marked as on the website.
- Guide with a notebook: overcurrent relay coordination in Python as a linear program. A feeder by hand and with SciPy, relays in a loop, and the 3-bus case of the literature, in which no coordination rule is active when the pick-up currents are fixed.
- Guide with a notebook: battery storage in optimal power flow, in Python. Where in a network a battery saves most, what its owner earns, and when a stronger line is better. Checked against PyPSA.
- Guide with a notebook: which free load flow program for which job, with ten programs, the same 118-bus network in six of them, and the three settings behind different voltages.
- Guide with a notebook: unit commitment in Python with SciPy. The 10-unit test case solved in a second with a proof of the optimum (563,938 dollars), what each rule costs, why the price does not pay for the starts, and 100 units.
- Guide with a notebook: AC optimal power flow in Python with CasADi and IPOPT. The published costs of five PGLib networks up to 118 buses, a check with OpenFlux's power flow, prices per bus, and a lower bound from the second-order cone relaxation.
- Calculator for the open-circuit and short-circuit test of a transformer, with one or three phases: equivalent circuit, voltage regulation, efficiency and every step, checked against published examples of two universities. With practice problems.
- Calculator for a synchronous generator: excitation, load angle and pull-out power, and the capability curve with the reactive limits for a power flow. With practice problems.
- Calculator for symmetrical components: from three phasors to zero, positive and negative sequence and back, with a phasor diagram of each set and every step. With practice problems.
- Calculator for the short-circuit current at a distribution transformer and at the end of a cable, by IEC 60909: largest, peak and smallest, with every step. The same as pandapower in four cases.
- Calculator for three-phase power: from kW to ampere and back, kvar and kVA, and a load of three impedances in star or delta, checked against five published examples. With a table from kW to ampere at 400 V.
- Calculator for the voltage drop in a cable: volt and percent, the smallest cross-section within a limit and the greatest length, for copper and aluminium, with three phases, one phase and DC. With practice problems. With a table of the drop per ampere and kilometre.
- Calculator for power factor correction: the capacitors in kvar and in µF for star and delta, the power triangle, and what they save in current and losses. With a table of kvar for each kW.
- The prices of today and tomorrow in Dutch (Belgium, Netherlands), German (Germany, Austria, Switzerland) and French (France, Belgium, Switzerland), also in the frame for other websites with `?lang=nl`.
- Market explorer: the prices of tomorrow, as soon as they are out (about 13 h in Brussels), a period of two days, and a line at the present moment.
- Tables that are wider than the screen have a shadow at the side where there are more columns.

### Fixed

- Dashboards while a source is down: a missing month no longer empties a whole figure, each dataset is tried by itself, and the page offers the last period with data. All zones on the price map are of the same day. The list of prices shows the latest day that most zones have when today is missing.
- Nobody waits longer than 8 seconds for a source that does not answer.
- Security: tiny_http 0.12.4 in `openflux-server`, which fixes request smuggling (RUSTSEC-2026-0730) and header injection (RUSTSEC-2026-0729).
- With the keyboard on a slow connection: a button that had the focus before the page was ready keeps your place on the page after it is pressed.
- Learn: the text no longer moves when its font arrives on a slow connection.
- Search on the website: finds a page by the words of practice ("kW to amps", "cable size", "fault level") and by common words in Dutch, German and French.
- Python: the summary of `screen_timeseries` keeps elements with equal loadings, such as parallel lines, in the order of the network, on every computer.
- Energy overview: the citation names the sources of the prices and the flows too, and the map the source of every zone.
- On a phone, tapping a field no longer zooms the page in, and the small text buttons are easier to hit.
- Forecasting lab: the page was built twice in the browser of everyone outside UTC. The browser tests now run in another time zone than the server.
- Data pages: for a minute after a restart every visitor waited 2.5 seconds for a source that did not answer. Now only the first one does.
- The 3-bus load flow guide installed NumPy only after its first use, so its notebook stopped in an empty environment. The tour and three other notebooks installed packages only in Google Colab; now they do so anywhere. All notebooks were run as a reader does (`content/learn/run_notebooks.py`).

### Changed

- The navigation names what is inside: Tools, Learn, Energy data and Validation, with a direct link to the Python package. Before, it said Engineer, Explore and Trust. All addresses are the same.
- Grid workbench: one row of controls instead of two. AC or DC and the reactive limits are next to the results, and what the diagram shows is chosen at its legend. On a phone the diagram starts higher.
- The home page is a sixth shorter, and the page on Python and the command line has its contents beside the text.
- A net of pandapower starts from the mean of its voltage set points, as in `runpp`, and no longer from 1 pu. Solutions are the same; the 6,258-bus RealGrid model now converges (at most 7e-13 pu from pandapower). The validation score is unchanged, for it does not use pandapower files.
- Practice problems by subject: a set of only machines, faults or load flow, to work on, to print or as a question bank for Moodle, and the kinds listed by subject.
- Charts are drawn when they are about to come into view. On a slow phone the energy overview is busy for less than half as long while it loads, and the market explorer a third less.
- The price chart of the energy overview follows the chosen period.
- The calculators for per-unit values, transmission lines, line parameters, transformer tests and power factor have a link with your values in it, as the others already had.
- Simulation lab on a phone: the settings are one line of words behind a button, so that the results start higher.

## [0.22.0] - 2026-12-26

### Added

- Reactive limits: if no other solution exists, the slack bus is held at its own limit too. It keeps its angle and the balance of active power, and its voltage moves (notice `slack_at_reactive_limit`). For the IEEE 14-bus example, solutions now reach 1.095 times the load (was 1.088) and 21.0 Mvar more at bus 14 (was 19.9). Validation before and after: 99 of 99 scored checks, the same largest errors.
- Reactive limits: the notice `held_on_wrong_side` names generators that are held at a limit although they have room to bring the voltage of their bus back to its set point. OpenFlux follows MATPOWER, which never releases a generator, so the numbers can then be far from a solution in which every limit is explained. No numbers change.
- Guide with a notebook: generator reactive limits and PV to PQ switching in Python, with the step back to PV, a test that finds generators held on the wrong side of their set point, and a comparison of OpenFlux, pandapower and PYPOWER.

### Changed

- Grid workbench: when another network is opened, the results keep their place until the new ones are there. On a phone, Details shows the tabs, and a link leads back to the diagram.
- Simulation lab: a plain link shows a finished N-1 study of the network that is open, if that is quick. Before a run, one sentence says what the experiment does, instead of empty panels. The page no longer jumps while results come.
- Studies with reactive limits enforced are about twice as fast: N-1 of the 1,354-bus case takes 3.0 s instead of 6.7 s (6 threads), and 500 hours 6.9 s instead of 14.4 s (1 thread). Results are the same; values change by less than 1e-10 pu.
- A power flow that fails only because reactive limits are enforced says so, in the error, the hints and `error.details.converges_without_reactive_limits`, and no longer suggests balancing the generation. Rust: new error `PowerFlowError::NoneWithinReactiveLimits`.

### Fixed

- Simulation lab: a cancelled study, or a load sweep that ends early, gives the number of runs that were done.
- Phones: axis labels no longer overlap, the short-circuit formulas fit, and units stay with their number.
- Grid workbench on a phone: the reason why a file does not open comes into view.

## [0.21.0] - 2026-12-26

### Added

- Guide with a notebook: slack bus and distributed slack in Python, with participation factors, compared with pandapower.
- Guide with a notebook: the best place and size for one generator on the 33-bus feeder by trying all of them, and why published results fall into two groups.
- Guide with a notebook: transformer tap ratio and phase shift in the Y-bus, seven common mistakes measured on 300 buses, and two tests that find them.
- Python: `net.solve()`, `net.diagnose()`, `net.screen()`, `net.connection_capacity()` and `net.maximum_loading()` do the same as the functions.
- Python: `to_pandas()` for the results of `solve_scenarios`, `solve_outages`, `screen_scenarios` and `capacity_scenarios`.
- Python: a snapshot converted with `from_pypsa` has `solve`, `screen` and `capacity`; the last two answer with the names of PyPSA.
- `openflux mcp`: the tool `diagnose_power_flow` looks for the reason why a power flow has no solution, and says what is shown and what is suspected. `openflux-server` has it as `POST /v0/diagnosis`.
- Search finds pages by the words of first-time visitors, such as install, homework or solar park, and shows the nearest pages when none has every word.
- Simulation lab: connection capacity can be calculated again at 25 % of the load with one click, and the lab says when branches have no rating.
- Import: pandapower Excel and pickle files and `.mat` files get an explanation of how to make a file that opens.
- Load flow, step by step: a link to the voltages, flows and losses, and a hint for a row that says "load" or "generator".

### Fixed

- `net.draw`: numbers and values no longer cover each other on the IEEE 14, 30 and 118-bus networks. Parallel circuits with the same loading have one number.
- Python: warnings about a file or missing ratings point at the line that called the package, and the type stub is complete again.
- Links to the Simulation lab opened the page scrolled down, on a phone sometimes at the footer.
- Grid workbench: "Add generator" and "Add load" suit the size of the network; 50 MW on a feeder of 4 MW had no solution. On a feeder of medium voltage a new generator has a fixed reactive power, so that its effect on the voltage shows.
- Guides: the `pip install` lines of the Gauss-Seidel, redispatch, voltage sensitivity and transformer tap guides missed a package.
- Guides: the PV curve and QV curve guides give the results with reactive limits of version 0.20.0 (1.08 times the load, was 1.04; 19.5 Mvar, was 10.5), and say how far a solution exists.

### Changed

- Large meshed networks are solved about three times as fast and in a third of the memory: a synthetic network of 30,000 buses takes 0.64 s instead of 1.87 s, and 105 MB instead of 292 MB (Linux, i5-8400). Matrices that fill in heavily now have their own supernodal LU (ADR-012) instead of that of faer. Ordinary transmission networks change little, and results agree within 2e-14. Validation before and after: 99 of 99 scored checks.
- The engine that the browser downloads is 7 % smaller.
- Grid workbench and lesson networks: the load goes down to 10 % (was 50 %).
- Run it yourself: Python comes first.
- Tests: the Python code of every guide that can run offline is run, and its output compared with what the guide prints.

## [0.20.0] - 2026-12-26

### Added

- `openflux diagnose`, `openflux.diagnose(net)` and the Grid workbench say why an AC power flow has no solution. What is calculated and what is only suspected are kept apart.
- Guide with a notebook: power flow does not converge, eight causes and how to find them.
- Releases contain the MCP server as an extension for Claude Desktop (`.mcpb`) for Linux, macOS and Windows, and `server.json` for the MCP registry.
- Python: tables of results and networks have `to_pandas()` and print as tables. `net.buses`, `net.branches`, `net.generators`, `net.loads` and `net.shunts` are new.
- Python: `net.branches_between(bus, other)` finds branches by their buses, and `ContinuationResult.to_pandas()` is the PV curve.
- Python: `print()` of a screening and of a maximum loading shows the main results, and `solve_profile` takes a named Series.
- `to_pandapower` keeps the ids of loads, machines and circuits, and the areas and zones, of a PSS/E file.
- Grid workbench: fill in a branch from 25 standard lines, cables and transformers (values from pandapower, 50 Hz) with a length and a number of parallel circuits. The calculation is shown, and the per-unit calculator has the same list.
- Guide with a notebook: from a PSS/E RAW file to a pandapower net, with a check of the voltages, and why the routes through MATPOWER and PowSyBl change them in pandapower 3.5.6.
- Guide with a notebook: line ratings from kA to MVA and `s_nom` in PyPSA, loading in MVA or in current, and what a wrong factor hides in an N-1 study.
- Guide with a notebook: QV curve and reactive margin in Python.
- Guide on drawing: a single-line diagram from a PSS/E RAW file.
- Guide with a notebook: how the IEEE test cases of the original files, MATPOWER, PGLib-OPF and pandapower differ, and what to write in a paper.
- Grid workbench by keyboard: arrow keys, + and - and 0 move and zoom the diagram, and Shift with an arrow moves the chosen bus. Screen readers hear the result of a calculation.

### Fixed

- The archives of a release contain the licence of the PGLib networks that the programs include.
- A power flow no longer accepts a voltage of zero as a solution. This happened at buses without load in networks with large phase shifts.
- Outages that split off a part of the network with its own slack bus start at the angle of that bus.
- `to_pandapower`: shunts had the rated voltage of another bus, which gave voltages up to 0.07 pu wrong in networks with several voltage levels.
- `from_pandapower`: closed switches may join both ends of a line or transformer.
- Networks: `null` voltage limits, which the Grid workbench writes, mean no limit everywhere. A branch out of service from a bus to itself is a warning.
- Market explorer: the daily price range was drawn from zero upwards when the lowest price was below zero. The chart by day and hour has the same height for a week and a year.
- Data pages: using a control again while data were loading could break the page.
- Course: chapter 5 drew a wrong conclusion from a screening with reactive limits. Most outages of the 14-bus network that it called unsolvable have a solution. The lowest voltage at 160 % load is 0.923 pu (was given as 0.924).
- Practice: the printed answer was judged wrong in 10 of 9,999 sets, because small resistances had too few digits.
- Lessons: number fields in figures accept negative numbers and can be cleared.
- Grid workbench: leaving a number field without typing no longer rounds its value, and a changed line charging fits in the short link of a library case.
- Guide on drawing: the versions of pandapower and PyPSA in its first line could not be installed together.
- Grid workbench on a phone: the line about the selected bus no longer covers the diagram, labels at the right edge are complete, and the legend is smaller, with instructions for fingers.
- Website: on touch screens the Copy button covered the last line of code.
- Website: on screens wider than about 1,300 pixels the text of the pages Run it yourself, Python, API, Convert files, About, Privacy and Legal notice was too narrow, and at 1,920 pixels it had no width at all. The price pages were squeezed in the same way.
- Website: no sideways scrolling at 400 % zoom, and long error messages wrap.
- Website: the keyboard focus stays in place when a pressed button disappears or is disabled, and its outline is no longer cut off.
- Website: chosen buttons, the current page and selected rows are visible in high-contrast mode, and the edges of fields have enough contrast.

### Changed

- The instructions for AI assistants cover Claude Desktop, Claude Code, VS Code and Codex, and use the full path of the program.
- Python: errors for networks of pandapower and PyPSA say which function to use.
- Reactive limits: if holding generators at their limits, as MATPOWER does, finds no solution, a second way lets go of those whose limit no longer binds. Its solutions keep all limits and carry the notice `reactive_limits_released`. In the outages of the IEEE 14-bus network, 17 of 20 now have a solution (was 11). Results that were found before are the same. Validation before and after: 99 of 99 scored checks, the same largest errors.
- MATPOWER and pandapower files that are cut off or lack values are refused. CDF files that are cut off give a note. Files with a byte-order mark are read.
- Command line: tolerances must be positive and finite, and mistakes in the arguments exit with 1.
- Prices today: the price now for every zone, the cheapest hours first, the last 7 days against the 7 before, and the month so far.
- Energy overview: time without data is marked in the charts and explained, and totals say which days they cover.
- Forecasting lab: the result in one sentence, and which hours could not be scored.
- Data pages say what to cite, and what could not be loaded.
- Course: power factor, line losses and the voltage drop over a line are explained in chapter 2, and chapters 1 to 5 end with their practice problems.
- Practice: Check answers every input, and points out rounding, units and radians.
- Teach: a hint for Moodle, and the number of students above the answers.
- Data sources: three lists (used, only on a private server, not used) instead of a table with six narrow columns; the status of the server folds open.
- Simulation lab: the choice of experiment has even rows on tablets and phones.
- Home page: shorter, with all six studies on one screen, five links for each kind of user, and a Python example that does not wrap on a phone.
- Guides and lessons: on wide screens the list of chapters lines up with the rest of the page.
- Simulation lab: the table of outages fits its panel. The order of severity is the first column; the highest voltage is in the details of an outage and in the CSV file.
- Convert files: the tool has the full width, a table says which formats it reads and writes, and the details of each format fold open.
- Website: pages load less: the home page 550 kB instead of 1,171, the lesson on power flow 497 instead of 1,213, and the Grid workbench 944 instead of 1,227. The energy overview and the Forecasting lab move less while they load.
- Website: search opens with Ctrl+K or Cmd+K, no longer with /. The flows in the drawing on the home page stop within five seconds.

## [0.19.0] - 2026-12-26

### Added

- Files in the IEEE Common Data Format, such as `ieee14cdf.txt` of the University of Washington, open everywhere a network file does: on the website, in every command, in `openflux.load` and in the MCP server. The 300-bus case has its published solution within 0.0004 pu and 0.05 degrees at every bus.
- Guide with a notebook: read the IEEE test cases in Common Data Format. It also finds a phase shift that is missing in the 300-bus case of MATPOWER.
- A pandapower net with coordinates is drawn at its place on the map, in the Grid workbench and by `openflux.load("net.json").draw()`. "arrange" in the workbench gives the calculated layout instead.

### Changed

- Market explorer: the mean price stands first in the table of statistics, so that a phone shows it.

## [0.18.0] - 2026-12-26

### Added

- Nets saved with `pandapower.to_json` open everywhere a network file does: in the Grid workbench, the simulation lab and the converter of the website, in every command, in `openflux.load` and in the MCP server. pandapower is not needed for that. Voltages equal those of `pandapower.runpp`.
- Website: four more test networks, converted from pandapower: the 33-bus feeder of Baran and Wu with its tie lines, the CIGRE medium-voltage and high-voltage benchmarks, and the Oberrhein network.
- Website: a diagram with numbered buses, loads, generators and transformers for every test network of up to 200 buses, as an SVG for a report or slide.
- Guide with a notebook: convert a pandapower net to PSS/E or MATPOWER.
- Guide with a notebook: economic dispatch in Python, with generation limits, losses and the choice of plants.
- Guide with a notebook: state estimation in Python by weighted least squares, with the chi-square test and the largest normalized residual, equal to pandapower.
- Website: drawings of six well-known networks above the list of test networks.
- Website and API: while Energy-Charts does not answer, generation and load of Germany and Austria come from SMARD.de. A connector for Belgium (Elia) is ready and off until its licence is checked. The stored hours stay, and the answer names both sources.

### Fixed

- MATPOWER export: a bus with number 0, as every net of pandapower has, gets the lowest free number, with a note. The file had bus 0, which neither MATPOWER nor OpenFlux reads.
- Home page: lines no longer run through the numbers and voltages of the buses.
- Energy overview: the energy balance adds up only the hours that have both generation and flows. When one of them ended earlier, the rest was in the statistical difference.
- Energy overview: with more than six borders, the smallest are one line, so that no colour is used twice.

### Changed

- Website: the list of guides is compact, and has a field to find one by the words in its title and summary.
- Grid workbench: bus numbers show for networks of up to about 120 buses without zooming in.
- Website: networks of up to 200 buses are drawn by stress majorization, as in the Python package. The IEEE 30-bus system has 4 crossing lines instead of 13.

## [0.17.0] - 2026-12-26

### Added

- Python: `net.draw(result)` draws a network with the loading of its lines and the voltage of its buses, in a notebook or as an SVG file. It needs no coordinates. `from_pandapower(net).draw()` and `from_pypsa(n).draw()` use the coordinates of the network if there are any.
- Guide with a notebook: draw a power network in Python, with or without coordinates.

- Website: the electricity price of today and tomorrow for each of 15 zones, such as `/explore/prices/be`: every hour, the cheapest hours to come, and two years month by month. A shared link shows the prices of the day as a picture.
- Guide: day-ahead prices as sensors in Home Assistant, and an automation for the cheapest hours.
- API: `/api/v1/prices/today` has the price of this moment, every hour of today and tomorrow, and the cheapest hours in a row to come, in one answer.
- The prices of a zone for another website or a screen on the wall: `/embed/prices/be`, with the code to paste on the page of the zone.
- Practice problems have a sixteenth kind: reactance and capacitance of a line from its geometry, at `/learn/practice/line-geometry`.
- Website: every calculator leads to its practice problems.
- `OPENFLUX_OFFLINE=1`: a server that sends no request to any data source and shows what it has stored.
- Website: a page for every kind of practice problem, with the method, a worked example and four problems, such as `/learn/practice/y-bus`.
- Guide with a notebook: DC optimal power flow and locational marginal prices in Python. It reproduces the DC cost that PGLib-OPF publishes for its 118-bus case.
- Website: locational marginal prices at `/engineer/locational-prices`: DC optimal power flow of a small network, the price at every bus, the units that make its next MWh, and the congestion rent. Practice problems have a fifteenth kind about it.
- Website: a search over all tools, guides, lessons and test networks, with the `/` key or the button at the top. It knows other names, such as load flow and power flow, and runs in the browser.
- Guide with a notebook: transient stability in Python, with the swing equation of the WSCC 9-bus system and the critical clearing time of a fault on every line.
- Website: critical clearing time calculator at `/engineer/transient-stability`: equal-area criterion, swing curve, the steps, and the point-by-point table by hand. Practice problems have a fourteenth kind about it.
- Guide with a notebook: a day-ahead price forecast in Python, tested without look-ahead against the naive forecasts.
- Website: links to the parts of the list of guides.
- Guide with a notebook: short circuits in Python with symmetrical components, and IEC 60909 by hand with the result of pandapower.
- Website: economic dispatch calculator at `/engineer/economic-dispatch`, by equal incremental cost, with limits, losses, merit order and the steps.
- Website: short-circuit calculator at `/engineer/short-circuit`. Three-phase, single line-to-ground, line-to-line and double line-to-ground faults, with the vector groups of transformers, grounding of neutrals, a fault impedance, voltages and currents in the whole network, and the steps. Checked against a network of three phases that does not use sequences.
- Website: practice problems at `/learn/practice`. Thirteen kinds, 9,999 sets of numbers with the number in the address, answers checked with a hint for common mistakes, and worked solutions.

### Changed

- The file converter has two example networks, and shows the converted file before you download it.
- Market explorer: periods run from midnight to midnight in Brussels, as the market's delivery days do. They ran from midnight UTC, so the first day missed one or two hours and a last day of one or two hours was added; daily means were of UTC days.
- Price map and heatmap: blue only for negative prices, a low price no longer looks like missing data, and one hour of scarcity no longer takes the contrast from all others. Zones have their names.
- The Grid workbench opens with the IEEE 14-bus system instead of the 118-bus system, and the 14-bus system has its usual drawing without crossing lines everywhere. The Simulation lab still opens with 118 buses.
- Lessons, practice problems and calculators on a phone: a formula of several steps goes on at the next line, instead of beyond the edge of the screen.
- Website: the calculators are in four groups, with pictures of their results.
- Prices: while Energy-Charts does not answer, day-ahead prices come from SMARD.de, where Energy-Charts has them from. Source and licence of the answer say so, and the terms of SMARD.de are checked every day.
- Website: the guides are in the menu under Learn, and lists of tools are compact on a phone.
- Website: titles of tools that fit in a search result, facts about the calculators, practice problems and teaching page for search engines, and links from every test network to those of a similar size.
- Grid workbench and Simulation lab: what to know about a network is one line with a button each; the explanation opens on a click, and by itself when there is no solution.
- Dashboards: the source under a figure is one line with a link to the licence; its inputs and when they were retrieved are under "Details".

### Fixed

- Dashboards and prices: while a source is down, stored data is always shown at once. Every five minutes one visitor waited up to five seconds to find out whether it was back.
- Energy overview: the daily mean on the map is that of the delivery day, from midnight to midnight in Brussels. It was cut at midnight UTC, so that one or two hours were of the wrong day or missing.
- Energy overview: generation and flows say so themselves when their source does not answer.
- API: when a data source does not answer, the status is 503 instead of 502, so that the message of the API arrives; the network in front of the website replaced it.

## [0.16.0] - 2026-12-25

### Added

- Guide with a notebook: day-ahead electricity prices in Python without an API key, with the most a battery could have earned.
- `openflux factors --ptdf` and `--lodf` write the distribution factors of a case as CSV ([#3](https://github.com/d1ff1cult0/OpenFlux/issues/3)).
- Website: the page on data sources names the sources that are not answering.
- The settings of the Forecasting lab are in its address too, and it shows the model with the smallest error until another one is chosen.
- API: `format=csv` for prices, generation, flows and weather, with source, licence and units in lines that start with `#`, so that pandas reads it with `comment="#"` (and a `User-Agent` of your own: the network in front of the website refuses that of Python itself). One request for prices can cover 366 days.
- Website: the Energy overview and the Market explorer keep their country, zones and period in the address, and have the data on the page as CSV files and as Python code.

### Changed

- On a phone the Grid workbench starts with the diagram and the result; most controls wait behind a button. The tab of the page you are on is in view, and the list of networks shows whole names.
- The homepage is shorter, above all on a phone, where the studies have small pictures next to their text.
- Simulation lab: a first visit starts with a finished study (N-1 on the IEEE 118-bus network) instead of an empty page.
- Grid workbench: the results of the network come before the remarks on it, under its name; its source is folded.

### Fixed

- Website: when Energy-Charts did not answer, every chart waited 60 to 90 seconds for its retries and only then showed the stored data. Stored data is now shown at once, or after 2.5 s if it is old, with a notice that gives its age. The map shows the latest day that has prices.
- Website: the scheduled refresh of the data counted a failed renewal as a success.
- Website: the zones of the price map were below the map instead of next to it.

## [0.15.0] - 2026-12-23

### Added

- Python: `openflux.matrices.flow_sensitivities` gives the change of every flow, every loading and the losses per MW and per MVAr at a bus, at an AC solution: the AC counterpart of the PTDF, and marginal loss factors. `case.flow_sensitivities()` has them as tables with the lines, transformers and buses of a pandapower net.
- Python: `{"in_service": False}` in `branch_options` takes a branch out of service in some scenarios, so `solve_scenarios`, `screen_scenarios` and `capacity_scenarios` can have other outages in every scenario: 100,000 random operating points of the IEEE 118-bus network, each with its own random outages, in 5 s.
- Guide: [redispatch in Python](https://openflux.eu/learn/guides/redispatch-python), which plants relieve an overloaded line, and by how much.
- Website: [line parameters from the tower geometry](https://openflux.eu/engineer/line-parameters), a calculator for the resistance, reactance and capacitance of an overhead line in the positive and zero sequence, with bundles, earth wires and the ground as return.
- Guide: [line impedance in Python](https://openflux.eu/learn/guides/line-parameters-python), Carson's equations and Kron reduction, checked on the IEEE 13-node feeder.
- Guide: [a power-flow dataset for machine learning](https://openflux.eu/learn/guides/power-flow-dataset), 200,000 samples and 32,000 topologies in seconds, with a check of every sample and two baselines.

## [0.14.0] - 2026-12-23

### Added

- Python, `openflux.pandapower`: `runpp(net, run_control=True)` runs the `DiscreteTapControl` of the net. The positions are in `tap_pos` of the result, and `write_to(net)` puts them in the net.
- Python, `openflux.pandapower`: `screen_timeseries` and `capacity_timeseries` run the `DiscreteTapControl` of a net as well, and take profiles of `("trafo", "tap_pos")`. After an outage the taps stay where they are, as they do before a tap changer reacts.
- Python: `branch_options` and `branch_choice` in `solve_scenarios`, `screen_scenarios` and `capacity_scenarios`, for branches with another tap ratio, phase shift or impedance in some of the scenarios.
- Python, `openflux.pandapower`: `distributed_slack=True` in `runpp`, `case.solve` and `run_timeseries`. External grids and generators share the losses in the ratio of their `slack_weight`, as in pandapower. It raised an error before, and still does for outages and connection capacity.
- Python, `openflux.pandapower`: `run_outages` gives the result tables of `runpp` after every outage, with a row per outage such as `("line", 7)` and a column per element.
- Python, `openflux.pandapower`: `run_timeseries` runs the `DiscreteTapControl` of a net, for transformers with two and three windings and with the tap positions of pandapower itself. A year of quarter-hours with two tap changers on a 20 kV network of 96 buses takes 4.6 s, where pandapower needs about 18 minutes. `("trafo", "tap_pos")` can also have a profile, and be logged. A tap position that pandapower ignores, because `tap_changer_type` is empty, gives a warning.
- Rust: `Scenarios::branches`, branches with other parameters in some scenarios.
- Python, `openflux.pandapower`: the voltage set points `("gen", "vm_pu")` and `("ext_grid", "vm_pu")` can have a profile, in `run_timeseries`, `screen_timeseries` and `capacity_timeseries`, also from a `ConstControl`. It was refused before.
- Python: `generator_vm_pu` in `solve_scenarios`, `screen_scenarios` and `capacity_scenarios`; `gen_vm_pu` in `Scenarios` of the Rust crate.
- Python, `openflux.pandapower`: a note on asymmetric loads, which count with the sum of their phases as in `runpp`.
- Guide: [on-load tap changer over a year](https://openflux.eu/learn/guides/tap-changer-python), the width of the voltage band against the number of tap operations.
- Guide: [voltage sensitivity in Python](https://openflux.eu/learn/guides/voltage-sensitivity-python), dV/dP and dV/dQ from the Jacobian, next to the estimate from R and X, and the reactive power that cancels a voltage rise.

### Changed

- Simulation lab: it says that the calculation engine is loading, and Cancel works from then on. On a slow connection the page looked idle for seconds and accepted a second click.
- Grid workbench: adding or removing a generator keeps the comparison with the network before it (ΔV and the list of changes).

## [0.13.0] - 2026-12-23

### Added

- [Formula sheet](https://openflux.eu/learn/power-flow-fundamentals/formulas) in the course: per unit, the pi model, Y-bus, Newton-Raphson with its Jacobian, Gauss-Seidel, fast decoupled, DC power flow, PTDF and LODF, PV curves and yearly losses. Lessons and guides print without menus.
- Grid workbench: a generator can run at a fixed reactive power, as wind and solar plants often do, instead of holding the voltage of its bus.
- Python: `openflux.matrices.voltage_sensitivities` gives dV/dP, dV/dQ and those of the angles; `case.voltage_sensitivities()` has them as tables with the buses of a pandapower net, and `case.positions` the place of each of these buses in results and matrices.
- Python: `loading="current"` in `solve_scenarios` and `solve_outages`, for loadings as in the result tables of pandapower.
- Python: outages and limiting elements of a pandapower net also as `("line", 7)`, to join with the tables of the net: `outage_elements` and `max_loading_element` in `case.screen`, `outages`, `elements` and `loading_at` in `screen_timeseries`. Records of studies over time have all options, also those left at their default.
- Guide: fast decoupled load flow in Python, with both schemes (XB and BX), its number of iterations and when it fails.
- Areas, zones, the frequency and the identifiers of loads, generators and circuits stay as they are when a PSS/E file is read, changed and written again (`area`, `zone`, `frequency_hz` and `id` in the network format; MATPOWER files keep areas and zones). Parallel circuits are named by their identifier on the website.
- PSS/E files of versions 29, 30 and 31 can be read, also if the version is only in the comment of the first line, and so can files that give buses by name and voltage ("extended bus names") and files of version 34 with switching devices. A section that ends with "end of area transaction cards" is no longer refused.
- Connection capacity with outages can judge them by rating B or C, as the screening does: `outage_rating` in Python and the JSON request, `--outage-rating` on the command line, and the choice "Rating" on the website.

### Changed

- Website: the validation page has its tables without JavaScript, and the install page says how to cite OpenFlux.
- Guide [A year of quarter-hours on a pandapower net](https://openflux.eu/learn/guides/pandapower-time-series): a comparison with power-grid-model, which is faster on several threads.

### Fixed

- Python: `openflux.matrices.jacobian` left out loads that depend on the voltage (`const_z_p_percent` and the like), so sensitivities from its inverse were wrong for such networks: 15 % too high in a two-bus example with a load of constant impedance. Power flow results were not affected.
- Website: on a slow connection, a network that was chosen while the last one of the tab was still on its way was ignored. The Grid workbench stayed empty, and the Simulation lab ran the experiment on the last network.

## [0.12.0] - 2026-12-23

### Added

- Website: every [test network](https://openflux.eu/engineer/networks) can be downloaded as a PSS/E RAW file.
- Ratings B and C of branches are kept, from and to MATPOWER and PSS/E files (`rate_b_mva`, `rate_c_mva`). A screening can judge outages by one of them while the base case has rating A: `openflux.screen(net, outage_rating="b")`, `openflux screen --outage-rating b`, and in the Simulation lab.
- Website: the reactive limits and highest output of a generator and the angle of a phase shifter can be changed in the Grid workbench, and the table of outages has the highest voltage.
- PSS/E import: distributed generation of loads (version 34 and later) becomes a negative load, and names can have double quotes.

### Changed

- PSS/E import: a generator in service at a bus of type 1 is out of service, as in PSS/E, with a note. Before, it was counted, without a note.
- PSS/E import: new notes on ratings that are currents, on generators whose two reactive limits are equal, and on transformers with impedances in system units (`CZ = 1`) whose nominal voltage is not that of the bus.
- Website: parallel branches are numbered among themselves (15–21 #2) instead of by their place in the network. MATPOWER and PSS/E files from the workbench hold the solved voltages.

### Fixed

- PSS/E export: the file said that ratings are currents (`XFRRAT` and `NXFRAT` of 1), while they are MVA. Files written by 0.11.0 have this mistake; set the fourth and fifth number of the first line to 0, or write them again.
- PSS/E import: a blank `WINDV` with `CW = 3` is the nominal voltage of the winding, not the base voltage of the bus.
- Website: the validation page was wider than a phone. A test now opens every page at that width.

## [0.11.0] - 2026-12-23

### Added

- Guide: [ZIP loads in a power flow](https://openflux.eu/learn/guides/zip-load-model), with two lines for your own Newton-Raphson, voltage reduction and the loading limit on the 33-bus feeder.
- Guide: [the Y-bus matrix in Python](https://openflux.eu/learn/guides/y-bus-python), as a loop and as a sparse matrix, with line outages and Kron reduction.
- PSS/E RAW files can be written, in version 33: `openflux convert grid.m -o grid.raw`, `Network.save("grid.raw")` and `Network.to_psse()` in Python, and in the converter and the Grid workbench on the website. VeraGrid and ANDES read the files and find the same voltages; PSS/E itself was not available. With a [guide](https://openflux.eu/learn/guides/matpower-to-psse).

### Fixed

- Python: Ctrl-C, or stopping the kernel of a notebook, ends a long study within about a power flow. It had to finish first, which could take minutes.

## [0.10.0] - 2026-12-23

### Added

- Loads that depend on the voltage: each can be constant power, constant current and constant impedance in any proportion (`const_z_p_percent`, `const_i_p_percent`, `const_z_q_percent`, `const_i_q_percent` in the network format). All AC methods use them, including outages, scenarios, connection capacity and maximum loading. Results for constant-power loads are the same to the last bit (validation 99 / 99, as before).
- Python, `openflux.pandapower`: every function takes the options of `pandapower.runpp`. New are `voltage_depend_loads`, `consider_line_temperature`, `neglect_open_switch_branches`, `switch_rx_ratio`, `trafo3w_losses` and `enforce_p_lims`, and reactive limits from capability curves.
- Python, `openflux.pandapower`: `runpp(net).write_to(net)` fills all `res_` tables of the net as `pandapower.runpp` does, so that plots, exports and scripts for pandapower work with the results.
- Branches can have a loading limit other than 100 % of their rating, `max_loading_percent` in the network format. Screening, connection capacity and profiles use it, and the import from pandapower keeps it.
- Website: a load in the Grid workbench can be constant power, constant current, constant impedance or a mix. *Load flow, step by step* reads constant impedances as shunts, and says when it has to take a constant current as constant power.
- Website: [Load flow, step by step](https://openflux.eu/engineer/newton-raphson): Newton-Raphson, fast decoupled, Gauss-Seidel and DC load flow for your own exercise of up to 14 buses, with every matrix, mismatch and correction, and iterations to copy as LaTeX. The Grid workbench opens its network in it.
- Guide: [DC power flow in Python](https://openflux.eu/learn/guides/dc-power-flow-python), with its error against AC on five networks and what causes it.
- Guide: [load flow in MATLAB or Octave](https://openflux.eu/learn/guides/newton-raphson-matlab), with the files in `examples/matlab`.
- Website: *Copy link* in the load flow, Y-bus and PTDF calculators puts your exercise in a link.
- Website: one [page for all calculators](https://openflux.eu/engineer/calculators).
- Website: the calculators read tables from Excel with decimal commas, matrices from MATLAB on one line, line data as admittances, and charging given per end (½B).
- Website: a [reference](https://openflux.eu/engineer/python) of every function and class of the Python package, made from its source.
- Website: a [transmission line calculator](https://openflux.eu/engineer/transmission-line) with the short, medium and long line models side by side: voltage and current at the sending end, regulation, efficiency, ABCD constants and a phasor diagram.
- Website: a [PTDF and LODF calculator](https://openflux.eu/engineer/ptdf-lodf) from line data, with a transfer between two buses and an outage, and tables to copy into Python, MATLAB, LaTeX or a spreadsheet. The Grid workbench opens its network in it.
- Guide [Gauss-Seidel load flow in Python](https://openflux.eu/learn/guides/gauss-seidel-python): iterations by network size and acceleration factor, and a stopping rule that misleads.
- Guide [Backward/forward sweep load flow in Python](https://openflux.eu/learn/guides/backward-forward-sweep) on the 33-bus feeder of Baran and Wu, with a matrix form for many hours at once.
- Website: links to a tool show a picture of that tool in chats and on forums.

### Changed

- `openflux.solve` in Python takes 1.0 ms instead of 2.6 ms on 118 buses and 11 ms instead of 29 ms on 1,354. The tables arrive as arrays, `result.document` is made when it is read, and the network hash, which is the same as before, is computed faster everywhere.
- `openflux.pandapower.runpp` takes 24 ms on 118 buses, 62 ms on 1,354 and 113 ms on 2,869, where it took 41, 169 and 350 ms. With `write_to` it is as fast as `pandapower.runpp` without numba (41, 76 and 121 ms).
- Python: `index` in `result.branches` and `result.generators` counts from 0, like the outages of `screen` and `solve_outages`. It counted from 1. `result.document` still does, as on the command line.
- Python, `openflux.pandapower`: `distributed_slack=True`, `tdpf=True`, `run_control=True` and `trafo_loading="power"` raise a `ValueError`, also if they are stored in the net. They were ignored with a note, and `run_contingency` did not show it.
- Constant-current loads of PSS/E files stay constant current. They were constant power at the voltage in the file.

### Fixed

- Enforcing reactive limits at a bus with several generators, of which one has limits and another has none: OpenFlux gave up the voltage of the bus although the generator without limits had room. An infinite limit now counts as a finite one beyond every other at the bus, as in MATPOWER, for the division of the reactive power. No network of the validation corpus has such a bus: its results are bit-identical to 0.9.0 and the score stays 99/99.
- Python, `openflux.pandapower`: loads that depend on the voltage were solved as constant power, with only a note. In one example that gives a line 126 % loading instead of 99 %.
- Python, `openflux.pandapower`: with `enforce_q_lims=True`, reactive capability curves of generators and the reactive limits of static generators had no effect.
- Python, `openflux.pandapower`: `screen` and `capacity` ignored `max_loading_percent`, and used only one of the voltage limits of buses that a closed switch joins. They now use the tightest.
- Python, `openflux.pandapower`: external grids at one bus divide their active power as in pandapower. The first got all of it.
- Python, `openflux.pandapower`: generators and external grids at one bus divide their reactive power as in pandapower.
- Python, `openflux.pypsa`: `pf` and `screen` warn when a snapshot has no solution.
- Python: a power flow without a solution mentions `openflux.balance` if the generation is far from the load, and other messages say what is expected.
- Website: the calculators refuse what can be read in two ways, such as an empty cell in the middle of a row, instead of giving a wrong answer. A decimal comma in a number field is a decimal point in every browser language; in English, Chrome made 12 of 0,12.
- Website: `http://` and `www.` redirect to the one address of every page.

## [0.9.0] - 2026-12-23

### Added

- Python: `openflux.pandapower.run_contingency` takes the place of `pandapower.contingency.run_contingency`: the same outages, the same
  result dictionary and the same columns in the net.

## [0.8.0] - 2026-12-23

### Added

- Python: `openflux.pypsa.screen(n)` screens the outage of every line and transformer in all snapshots of a PyPSA network with AC power
  flows. The result is a DataFrame with the names of PyPSA. `from_pypsa` can share the losses among the generators with
  `distribute_slack=True`, as `pf` can.
- Guide: is 70 % line loading N-1 secure? AC outages for every PyPSA snapshot, on the German grid.
- Website: a Y-bus calculator. It makes the bus admittance matrix from line data, shows the terms of every element, and gives the matrix
  as Python, MATLAB, LaTeX or CSV. The Solver tab of the Grid workbench opens it with the network on the screen.
- Website: the Teach page makes assignments with a different case for every student on a network of your own too. Without line ratings the
  questions about loadings are left out.
- Website: a network of your own can be embedded in a course page. Paste its link on the Teach page to get the code; the network is in
  the address after "#", which the server does not get.

## [0.7.0] - 2026-12-23

### Added

- Guide: a 3-bus load flow problem solved step by step, with every Newton-Raphson and Gauss-Seidel iteration.
- Python: `net.link()` makes a link that opens the network in the Grid workbench, and `load` reads a network from such a link. The
  network is in the link itself.
- Grid workbench: build a network of your own, from "New" or any other network. Buses, lines, transformers, loads, generators and
  shunts can be added and removed, and every change is solved at once.
- Grid workbench: the results as LaTeX tables, for a report.
- Grid workbench: drag a bus to move it in the diagram, for example to match a figure in a book. The link, the address and the
  exported figure keep the places.
- Grid workbench: "Copy link" also works for networks that are not in the library, if they are small. The network is in the part of
  the link after "#", which is not sent to the server.
- Website: a per-unit calculator for lines and transformers, from datasheet values to a MATPOWER row, and for a change of base.
- Results of `openflux.pandapower.runpp` print their main values with the numbers of the net's own buses and lines. In a
  notebook they, and networks from pandapower and PyPSA, show one line instead of all their tables.
- A printed power-flow result names the power of shunts, where there is any.

### Fixed

- Without WebAssembly in the browser, an imported network was solved by the server, against what the privacy notice says. Now only
  networks from the library are, and a network of your own gets a message instead.

## [0.6.1] - 2026-12-22

The solvers and their results are those of 0.6.0.

### Added

- Guide on flexible connections: wind and solar that share one connection, with an interactive figure of
  the year.
- Built-in networks in Python too, for a first try without a file: `openflux.load("example:ieee118")`, `example:ieee14` and
  `example:epri39`.
- `print(result)` shows the load, losses, lowest and highest voltage and highest loading of a power flow.

### Changed

- The guides are grouped by what they are for: outages and limits, how much fits on the grid, files and programs, and how
  power flow works.
- The home page opens two more studies: the connection capacity, and wind and solar on one connection.

### Fixed

- Wide code blocks in the lessons and guides can be scrolled with the keyboard.

## [0.6.0] - 2026-12-22

Validation is unchanged: 99 of 99 scored checks, with the same largest errors as 0.5.0.

### Added

- The connection capacity in many scenarios, in parallel: `openflux.capacity_scenarios`, and
  `openflux.pandapower.capacity_timeseries` for every time step of a pandapower net with profiles.
- Guide: the energy that a wind farm with a flexible connection loses, from an N-1 study of every hour of a year.

### Changed

- Connection capacity after outages is 2 to 9 times faster: the outages share their lowest answer, and their prepared
  solvers are used again.

## [0.5.0] - 2026-12-22

Validation is unchanged: 99 of 99 scored checks, with the same largest errors as 0.4.0.

### Added

- Connection capacity: the largest generation or load at every bus that violates no limit the network
  keeps without it, optionally after every outage too (N-1), and what sets that limit. `openflux capacity`,
  `openflux.connection_capacity`, `openflux.pandapower.from_pandapower(net).capacity()` and the WebAssembly
  function `connectionCapacity`. In the Simulation lab it is the experiment "Connection capacity", with a drawing of
  the network, a table, and a link that opens the network with the addition in the workbench. Compared with 190,095 PYPOWER power flows
  ([spec](spec/power-flow.md#6d-connection-capacity)).
- `openflux mcp`: AI assistants can ask for the connection capacity (`connection_capacity`).
- Twelve guides open as a notebook in Google Colab; ten of them are made from the text of the guide
  (`content/learn/notebooks.py`).
- Guide: a map of the connection capacity of a 110 kV network, with N-1 and the planning cases of SimBench.
- Guide: PV hosting capacity of a pandapower net with 10,000 random build-outs, and the largest plant at every bus.

## [0.4.0] - 2026-12-22

Validation is unchanged: 99 of 99 scored checks, with the same largest errors as 0.3.0.

### Added

- Python: `openflux.pandapower.screen_timeseries(net, profiles)` takes out every line and transformer in
  every time step, and says in how many the network is not N-1 secure and which outage is to blame.
  All 8,784 hours of a year on a 110 kV SimBench network with 101 outages, 887,000 AC power flows, take
  27 s on six cores. `openflux.screen_scenarios` does the same for any network. With a guide.
- Screening can measure loading by current instead of apparent power: `loading="current"` in Python and in
  a screening request, `--loading current` on the command line.
- `dcline` of pandapower nets, as two generators like in `pandapower.runpp`.
- `reproducibility` of `run_timeseries` and `screen_timeseries`: versions, options, and hashes of the network
  and the profiles.
- Notebook: a year of quarter-hours on a SimBench network.
- Course: the transformer model with its derivation and a figure, distribution factors worked out by hand,
  outages of generators, and what enforced reactive limits do to the N-1 result and the largest load.
- Course chapter with fourteen exercises and worked solutions; a test computes the results again. The Teach
  page lists learning outcomes and hours per chapter.
- Grid workbench: the load can be typed as a percentage.
- It says which bus took over as slack bus when the generators at the slack bus reach a reactive limit.

### Changed

- Teach page: an assignment without a seed text gets a new one, so that two courses no longer have the same
  variants. The question says how loading is measured.
- `from_pandapower(net).screen()` compares currents with `max_i_ka`, as pandapower does. It compared the power in
  MVA before, which at 0.95 pu called a line at 103 % secure. Pass `loading="power"` for the old percentages.
- It takes out a three-winding transformer as a whole. Before, each of its three windings was an outage,
  and so was the internal branch of an extended ward.

### Fixed

- `dcline` elements were left out of pandapower nets without a warning.
- `run_timeseries` and `from_pandapower(net).solve()` ignored `enforce_q_lims` stored in the net.
- `run_timeseries` with profiles ignored tap and other controllers of the net. They are an error now, as they were
  without profiles, or a warning with `ignore_unsupported=True`.
- `ConstControl` controllers for the same element count in the order of their `level` and `order`, and one profile can
  be for many elements.
- `run_timeseries` with profiles of different lengths used the steps of the first. That is an error now.
- The power of a generator that is out of service is 0 in `res_gen`, as in pandapower, and not NaN.
- Course: the N-1 table and the voltage-collapse margin of the 14-bus network did not say that they hold only if the
  generators can supply any amount of reactive power, and the data of two worked examples were missing.
- Embedded networks fit their frame on a phone.
- Clearer errors for text instead of numbers in a profile or its columns, a time step that occurs twice, and
  names that `log_variables` does not know.

## [0.3.0] - 2026-12-22

Validation is unchanged: 99 of 99 scored checks, with the same largest errors as 0.2.0.

### Added

- Python: `openflux.pandapower.run_timeseries(net, profiles)` solves a power flow for every time step,
  with profiles as SimBench gives them or from the `ConstControl` controllers of the net, and returns the
  tables of pandapower's `OutputWriter`. A year of quarter-hours on a 97-bus network takes 1.4 s. Voltages
  agree with pandapower within 1e-8 pu on ten SimBench networks. With a guide.
- Python: `from_pandapower(net).screen()` is an N-1 table with the names of the elements, such as
  `line 7 (North)`, and the lines that each outage overloads. Results for pandapower nets also
  have `res_trafo3w`, `res_ext_grid` and `res_gen`, and options stored with
  `set_user_pf_options` are used.
- Several elements of a pandapower net can fail together: `case.screen([[("line", 7), ("gen", 1)]])`.
- Screening lists the branches with a new or worse overload (`affected_branches`).
- Website: the Grid workbench and the Simulation lab work on the same network. Imports and edits stay
  when changing between them, with the Back button and on reload, and the lab can link to a library case
  with changes. The workbench has Undo (Ctrl+Z), shows the highest voltage, names the buses of the lowest
  and highest, and says when generators are beyond their limits.
- Simulation lab: outages with enforced reactive limits (`Q limits`), the IEEE cases with their original
  set points, the PV curve of any bus, and a CSV file with all results of every outage.
- A warning (`no_branch_ratings`) when a study of loadings gets a network without ratings.
- A warning (`near_zero_impedance`) that names branches with an impedance below 1e-7 pu, where
  rounding can keep a power flow above its tolerance.
- Guide: feeder reconfiguration, with all 50,751 radial layouts of the 33-bus network of Baran
  and Wu solved in under a second, also as a notebook.
- Guide: a Newton-Raphson power flow in less than 60 lines of NumPy, checked against the engine.
- Guide with an interactive map of where Newton-Raphson ends for every starting voltage of a two-bus
  network: the load-flow fractal.
- The notebooks open in Google Colab and set themselves up there.
- Code in lessons and guides has a copy button.
- Every lesson and guide has its own preview picture when a link to it is shared, and the site has a
  plain-text overview for AI assistants (`/llms.txt`).

### Changed

- An outage is no longer secure if the generators that remain cannot supply the load within their
  limits. `missing_generation_mw` says how much is missing. Before, the slack bus covered it without a
  word, also in a part that an outage separates: in the IEEE 118-bus case, 131 of 186 branch outages
  are secure, not 135.
- Screening counts overloads that the base case already has and that grow by more than 5
  percentage points as `worse_overloads`, no longer as `new_overloads`. They still make an outage
  insecure.
- Python: `solve_outages` solves the rest of the network where an outage cuts a part off, as `screen`
  does, instead of the status `invalid_network`. `lost_load_mw` has the load cut off, and voltages of
  buses without supply are NaN.

### Fixed

- **Wrong results** for pandapower nets with enforced reactive limits: an external grid without
  limits was imported with the limits 0 and 0, and so became a PQ bus. Voltages were off by up to
  0.10 pu (`case39`), and some nets gave `reactive_limits_infeasible`. As in pandapower, the limits
  of the reference are now never enforced. Results with `enforce_q_limits` agree with
  `pandapower.runpp(enforce_q_lims=True)` within 1e-7 pu on ten networks. Without this
  option results were right.
- PSS/E files: a missing line between two sections is an error, no longer branches read as
  generators, and a file that is cut off gets a note.
- PSS/E and MATPOWER files: a note says when ratings B and C are dropped.
- Website: an address of an imported network opened the 118-bus case in another browser, with the
  outages of the address. It now says that only the tab with the import has the network.
- pandapower nets with areas without supply are solved, with NaN there, instead of refused.
- Errors name the value that is not a number, the pandapower element with a missing bus, and
  `.network` if a converted case is passed in its place.
- Maximum loading could end with "matrix is numerically singular" when the first steps already
  reached the largest load, as in lightly loaded radial networks. Close to the maximum the
  curve is now followed by a voltage instead of the load factor.

## [0.2.0] - 2026-12-22

### Fixed

- MATPOWER cases that convert units in statements after their tables were read without the
  conversion, so loads in kW counted as MW and impedances in ohm as per unit. This concerns
  23 of the 79 cases that MATPOWER ships, all distribution networks such as `case33bw` and
  `case69`. The statements are now carried out, and one that cannot be is an error instead of
  being skipped. All 79 cases now give the loads and impedances of an independent reading.

### Added

- Outage screening with another overload limit than 100 % of rating A, such as a
  short-time rating: `overload_percent` in the request document, in `openflux.screen` and
  in the tool for AI assistants, `--overload-percent` of `openflux screen`, and "Overload
  above" in the Simulation lab.
- The Simulation lab lists the branches and buses that an outage violates, with their
  values before it and their limits, and tells parallel branches apart by number.
- The IEEE 14, 30, 57 and 118-bus networks with the original set points of the published
  cases, in one click in the Grid workbench and as a link on the page of the network. The
  solutions equal those of the cases PYPOWER ships.
- Outage screening of generators: `openflux screen --outages generators` (or `all`, or
  `--list FILE.json` with named sets of branches and generators), `openflux.screen(net,
  "generators")` and the `outages` of a screening request. The other generators take over
  what a lost one produced, up to their limits; `lost_generation` can leave it to the slack
  bus.
- Eight guides on the site: PV curves, N-1 in Python, PTDF and LODF, MATPOWER cases without
  MATLAB, PSS/E RAW files, PyPSA snapshots, differences between pandapower and MATPOWER, and
  the IEEE 14-bus solution.
- "Screen outages" in the Grid workbench takes the network as shown, also an imported or
  changed one, to the Simulation lab; outages of an imported network open in the workbench.

## [0.1.0] - 2026-12-22

The first release.

### Added

- Page "Teach": an assignment with another load level and outage for every student and an
  answer key, computed in the browser and repeatable from a seed text; the code of a live
  network for a course page; studies as links.
- Grid workbench: flows, loadings, directions and voltages in the diagram, "Take out of
  service" beside it and above the table of branches, and a comparison with the baseline
  after every change.
- Course chapter 4: the elements of the Jacobian, one Newton-Raphson iteration worked by
  hand, and its convergence compared with the engine.
- Every test network has its own preview picture when a link to it is shared, and pages
  describe themselves to search engines (schema.org) under one address each.
- Load profiles: `openflux series`, `openflux.solve_profile` in Python (also from a
  pandas `DataFrame`) and the experiment "Load profile" in the Simulation lab solve an
  AC power flow for every step of a CSV file with loads and generation, for the whole
  network or per bus. They report the steps outside the limits and the worst step of
  every branch and bus, and open any step in the Grid workbench.
- The measured load of seven European countries as a load profile in the Simulation lab,
  a month at a time, with its source and licence on the page and in the exported record.
- `openflux mcp`: power flow with what-if changes, outage screening, maximum loading and
  load profiles as tools for AI assistants (Model Context Protocol, revisions 2024-11-05
  to 2026-07-28, over standard input and output).
- Notebook `examples/linear-factors.ipynb`: outage and transfer factors against full AC
  power flows, and what a linear screening misses.
- Every chart can be saved as SVG or PNG, and the diagram of the Grid workbench too, with
  the source of its data in the figure.
- Course chapter 6, "A year of operation": load duration curves, losses over a year and
  hours of overload; chapter 5 explains outage distribution factors.
- `openflux.matrices` in Python: power transfer and line outage distribution factors
  (PTDF, LODF), the admittance matrices and the Jacobian of the power flow.
- Built-in cases for every command: `example:ieee14`, `example:epri39`, `example:ieee118`.
- A page for every network of the case library (`/engineer/networks`): bus and branch
  data, the solved AC power flow, a diagram, what to cite, and downloads as MATPOWER,
  JSON and CSV.
- A calmer design for the website, with one header and one column width, and a new front
  page: studies to run with pictures of their results, starting points for students,
  researchers, engineers and teachers, measured times against pandapower and PyPSA, a
  Python example and how to cite.
- Networks of up to 300 buses can be played with on their page (take lines out, scale the
  load) and put on other sites with an `<iframe>` of `/embed/<network>`. These are the only
  pages that other sites may frame.
- `openflux.pypsa`: `pf(n)` solves the AC power flow of all snapshots of a PyPSA network
  and fills the same tables as `n.pf()`, also with a distributed slack. A month of hours
  on the German example network (585 buses) takes 0.7 s instead of 12 s, or 1.2 s
  instead of 46 s with a distributed slack; voltages agree within 1e-10 pu.
  `from_pypsa` gives one snapshot for outage screening and the other studies.
- Large networks in the Grid workbench: the diagram is arranged in a Web Worker and the
  tables list 500 rows. Results of a 9,241-bus network show after 0.8 s instead of 9 s,
  and the page no longer freezes meanwhile.
- Diagrams of networks above 200 buses are laid out from coarse to fine: far fewer
  crossing lines, and 9,241 buses in under 4 s instead of 8 s. The diagram moves to a
  bus or branch chosen in a table.
- Chapter 5 of the course: the N-1 criterion, outage screening, PV curves and voltage
  collapse, with an interactive PV curve.
- Bus names in the Grid workbench, the outage table and the maximum loading: shown,
  found by the filters and part of the CSV files. MATPOWER cases keep `mpc.bus_name`.
- `CITATION.cff`, for citing OpenFlux.
- "Copy link" in the Grid workbench: a link that opens a library case with every edit,
  the load scale and the solver settings, compared against the intact case.
- Page "Convert files" (`/engineer/convert`): PSS/E RAW to MATPOWER in the browser,
  without an upload; it lists what is approximated or left out.
- Export to MATPOWER: `openflux convert grid.raw -o grid.m`, `Network.save` and
  `Network.to_matpower` in Python, and an export menu in the Grid workbench, with
  the source and licence of the data in the file.
- Page "Run it yourself" (`/engineer/install`): the command, the Python package,
  pandapower and Docker, with examples to copy. The README has the same commands.
- The PSS/E reader rejects numbers of 1e100 and above, system bases below 1e-6 MVA
  and winding ratios below 1e-6, which could overflow to infinity in a conversion.
- Public API: `POST /api/v1/balance`, under the same limits as the power flow, and a
  Python example on the API page.
- `openflux-server --help` and `--version`; an unknown argument is an error instead
  of starting the server.
- Results as CSV: `openflux solve --format csv --table buses|branches|generators`,
  and a CSV button on the bus, branch and outage tables of the web app.
- `openflux solve` prints at most three notices of each kind in its summary.
- Balancing generation: `openflux balance`, `openflux.balance` in Python,
  `POST /v0/balance`, WebAssembly `balanceGeneration` and a button in the Grid
  workbench and the Simulation lab. The difference between generation and load
  goes to all generators instead of the slack bus (spec/power-flow.md section 6c).
  Seven PGLib cases that neither OpenFlux nor PYPOWER solves as filed, among them
  the IEEE 300-bus system, solve after it. A failed solve of such a case now says so.
- PSS/E RAW import, versions 32 to 35: `openflux convert grid.raw` and every other
  command, `openflux.load` and `Network.from_psse` in Python, and Import in the
  web app. Three-winding transformers become a star, two-terminal DC lines fixed
  loads. Whatever is approximated or left out is listed as a note
  (spec/formats.md, "PSS/E RAW import"). Names in Latin-1 are read in both formats.
- Continuation power flow: maximum loading, critical bus and PV curve when
  loads, or loads and generation, grow together (spec/power-flow.md section
  6b). `openflux_solver::solve_cpf`, `openflux cpf` (JSON, CSV or summary),
  `POST /v0/continuation`, WebAssembly `solveContinuation`, and the "Maximum
  loading" experiment in the Simulation lab; documents
  `openflux.continuation-request` and `openflux.continuation-result` v0.
- Python package `openflux` (`crates/openflux-python`, PyO3): load, solve,
  maximum loading, check and convert, with results as JSON documents and NumPy
  arrays. The corpus runs from Python with documents identical to the CLI's.
  Wheels for Linux, macOS and Windows (Python 3.10 and later) are built and
  tested in CI, and part of the release.
- `openflux.pandapower`: solve a pandapower net with OpenFlux (`runpp`), and
  convert in both directions (`from_pandapower`, `to_pandapower`). Unsupported
  elements raise an error; differences in representation are listed.
- Outage screening: `openflux screen` (N-1, or N-2 with `--pairs`; summary, CSV or
  JSON) and WebAssembly `screenOutages`; documents `openflux.screening-request`
  and `openflux.screening-result` v0. Every outage is a full AC or DC power flow
  compared with the base case, on all processors. Parts that an outage leaves
  without supply are reported with their load, and the rest is solved.
- Simulation lab: N-2 outages, networks imported from your own files, links that
  open and run an experiment, outages that open in the Grid workbench
  (`/engineer/grid?case=...&out=...`), and lost load instead of "invalid network"
  where an outage cuts buses off. Screening runs in bulk on several Web Workers:
  2,896 outages of the 2,383-bus network in 4 seconds on a 6-core desktop,
  17,205 double outages of the IEEE 118-bus network in 1.4. The exported N-1 record
  now holds the engine's `openflux.screening-result` rows.
- Validation: a `difficult` tier of eight cases (near voltage collapse, heavily
  loaded, ill-conditioned, two islands, negative reactances, long radial feeder)
  against the same oracle and tolerances, reported apart from the score.
- Website: experiments that run from a link on the landing page, a preview image
  and description for every shared link, `sitemap.xml` and `robots.txt`.
  `OPENFLUX_SITE_URL` sets the address of the site.
- Release workflow: a version tag builds static programs for Linux, and programs
  for macOS and Windows, with wheels, licence texts and checksums as a draft release.
- Python: `openflux.screen` (outage screening against the limits) and a tour
  notebook, `examples/python-tour.ipynb`, that runs as a test.
- Batches: `openflux_solver::batch` and, in Python, `solve_outages` (N-1, N-2)
  and `solve_scenarios` (load and generation profiles) solve many variants of a
  network on all processors, with results as NumPy arrays.
- Deployment guide for operators with a tested reverse-proxy configuration
  (`deploy/`).
- `openflux check --format json` writes an `openflux.check-report` v0.
- Validation: reference set `validation/references/cpf/` (point-of-collapse
  Newton on PYPOWER, `generate_references.py --set cpf`) with `cpf` and
  `cpf-load` checks per case. Before: score 100.0 % (61/61 scored). After:
  100.0 % (99/99: `cpf` 19/19, `cpf-load` 19/19, 14 unscored whose base case
  fails in both); largest error in the maximum loading 5.7e-11, in the
  voltages at the nose 3.5e-10 pu. AC, DC and `ac-qlim` results
  unchanged.
- `openflux solve --format json` carries the same reproducibility record as
  the request API, also for failed solves.
- Generator reactive-limit enforcement with PV-to-PQ switching, off by
  default: `AcOptions::enforce_q_limits`, request option `enforce_q_limits`
  (also in the reproducibility record), `openflux solve --enforce-q-limits`
  and a "Q limits" switch in the Grid workbench. Follows MATPOWER `runpf`
  with `ENFORCE_Q_LIMS = 1`, including moving the slack; new notices
  `reactive_limit_enforced` and `slack_reassigned`, new result status
  `reactive_limits_infeasible` (spec/power-flow.md section 6a). Results with
  the option off are unchanged.
- Validation: reference set `validation/references/qlim/` (generated by
  `generate_references.py --set qlim`; MATPOWER's loop around PYPOWER's
  Newton solver, because PYPOWER 5.1.21's own `ENFORCE_Q_LIMS` fails) and an
  `ac-qlim` check per case. Before: score 100.0 % (45/45 scored: AC 19/19,
  DC 26/26). After: 100.0 % (61/61: AC 19/19, DC 26/26, `ac-qlim` 16/16,
  10 unscored where both fail). AC and DC errors unchanged (AC largest Pg
  1.6e-9 MW, Vm 1.2e-13 pu); `ac-qlim` largest Qg 2.8e-8 MVAr, Vm 1.3e-10 pu.
- Pillar structure: Learn, Explore, Engineer and Trust, with permanent
  redirects from the old paths, a new shell with a mobile menu and a new
  visual identity (ADR-008, ADR-010).
- Landing page built around a live IEEE 14-bus power flow solved in the
  browser.
- Learn: `openflux.course/v0` content model (ADR-009), Markdown converter
  with strict validation, reader with chapter navigation, KaTeX maths,
  worked examples, self-tests, reading progress and bookmarks, and a mobile
  drawer. Interactive figures for per-unit conversion, three-phase phasors and
  symmetrical components, and power flow on an editable three-bus network
  solved by the engine. First open course: *Power flow fundamentals*
  (4 chapters, CC BY 4.0).
- Lessons open their network in the Grid workbench with a link back; the
  workbench and the Simulation lab link to the lessons that explain them.
- `web/scripts/import-latex-course.mjs`: converts LaTeX study notes into a
  private course outside the repository, with LaTeX numbering, linked
  references, TikZ as SVG and an import report.
- `npm run audit:a11y` covers the Learn pages; `npm run screenshots`.
- Public API `/api/v1` with documentation at `/engineer/api` and an OpenAPI
  3.1 description: day-ahead prices, generation and cross-border flows from
  the month archive, hourly weather from Open-Meteo for seven capitals (open
  licences only, HTTP 451 otherwise; licence, attribution and changes in
  every response), the case library and power flow on the engine;
  per-client rate limits with privacy-preserving keys.

### Fixed

- After an update behind a CDN, the browser engine could fail to start for hours, as the
  CDN combined scripts of the old build with the new WebAssembly file. The addresses of
  these files now contain a version.
- Reading `openflux.network` JSON: long decimals (for example scaled loads) could
  change by one unit in the last place, and with them the reproducibility hash.
- Grid workbench: "fit" left the diagram in a corner instead of fitting it.
- Simulation lab: a slow answer for a previously selected case could replace
  the network of the current one.
- The API rate limiter drops the hashed address of a client within ten minutes
  after its last request, as the privacy page says. Before, it kept them until
  50,000 clients had called or the server restarted.
- Grid workbench: a slow answer for a previously chosen case no longer
  replaces the current network.
- Environment variables that are set but blank count as unset in the web app
  and in `openflux-server`. Before, an empty `OPENFLUX_BACKFILL_MONTHS`
  switched the archive off and an empty `OPENFLUX_BIND` stopped the server
  from starting.

### Changed

- Sparse LU for power networks (ADR-011): minimum degree ordering, and reuse of
  the pivots between Newton iterations. An AC solve of the PGLib cases with 1,354
  and 2,383 buses is 2.6 and 2.8 times faster from start to end (Linux x86_64);
  AC solves of large synthetic meshes, which stay with faer, are unchanged; DC
  preparation of the 10,000-bus mesh is 1.5 times slower. Validation
  before and after: 100.0 % (99/99), no regressions.

- `npm run audit:a11y` audits four pages at a time (`A11Y_JOBS`, `A11Y_ONLY`)
  and waits for real loading indicators instead of the word "loading".
- `openflux.network` JSON is written exactly: engineering values are the
  shortest decimals that read back to the same per-unit values, so
  `openflux convert` is idempotent and a network has the same
  reproducibility hash whether it was loaded from a MATPOWER file or from
  its converted JSON. Before, 3.5 MW was written as 3.5000000000000004 MW.
  Solver results are unchanged (validation 100.0 %, 61/61, before and
  after).
- CI builds the CLI and the case library before the web tests, which had
  failed on every run since the Learn section was added because they read
  the generated `web/public/cases/`.
- Weather is fetched as one fixed window per location (92 days back, 7
  ahead) and cached under one key per location, refreshed hourly; before,
  each requested range and hour made its own cache entry, which was never
  removed. Old entries are deleted when the cache opens.
- Every chart has a folded data table with CSV download as its text
  alternative.

- Engine (`openflux-core`, `openflux-solver`, `openflux-io`): typed network
  model with per-unit conventions, island detection and MATPOWER bus-type
  rules applied per island; validation with stable issue codes; Ybus assembly
  with complex-tap π-model; AC Newton–Raphson in polar form with sparse LU
  (faer) and reusable symbolic analysis; DC power flow with phase shifts and
  shunt conductance; prepare/solve split with structural fingerprint and warm
  start; MATPOWER case reader; `openflux.network` v0,
  `openflux.powerflow-request` v0 and `openflux.powerflow-result` v0 formats;
  reproducibility record (engine version, method, effective options,
  `fnv1a64` network hash) on API results.
- `openflux` CLI (`solve`, `check`, `convert`), `openflux-server` HTTP API,
  `openflux-wasm` WebAssembly binding and `docker/wasm.Dockerfile`.
- Validation harness `openflux-validate` with a 26-case corpus (3
  OpenFlux-authored, 23 PGLib-OPF v23.07), PYPOWER 5.1.21 oracle with
  pandapower 3.5.6 cross-check, baseline regression detection.
  Result on 2026-12-09: score 100 % (45/45 scored checks); AC 19/19 scored
  plus 7 cases where neither solver converges (unscored); DC 26/26.
- Benchmarks `openflux-bench` with corpus and synthetic grids and a committed
  baseline for macOS aarch64.
- Web platform (Next.js 16): Energy overview, Market explorer, Grid workbench
  (engine in a Web Worker with server fallback), Simulation lab (N-1
  contingency screening, load-scaling sweep, `openflux.experiment/v0` export),
  Validation & benchmarks page, Data sources & licences page, privacy, legal
  and about pages; data connectors for Energy-Charts, ENTSO-E and Open-Meteo
  with provenance, quality reports and licence enforcement
  (`OPENFLUX_DATA_MODE`); SQLite response cache; scheduled ingestion.
- Documentation: README, architecture with decision records, roadmap,
  contribution and agent guides, specifications, compliance notes, security
  policy, governance, code of conduct, backlog.

### Changed

- Licence changed from "MIT OR Apache-2.0" to Apache-2.0 only (ADR-005).

### Known limitations

- Reactive-power limits are enforced on request, and not along a PV curve.
- No tap/phase-shifter control or HVDC; two-terminal lines import as fixed loads.
- LU fill-in limits scaling on large meshed grids (30 000-bus synthetic grid:
  0.83 s end to end, 281 MB peak heap on the baseline machine).
