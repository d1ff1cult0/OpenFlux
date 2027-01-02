<!-- Made by content/learn/notebooks.py. Edit content/learn/guides/course.json instead. -->

# Power-system analysis in Python: guides and notebooks

60 short guides with code that runs, 54 of them as a notebook in this folder. Read them [on the website](https://openflux.eu/learn/guides), or open one in Google Colab without installing anything. The code of most guides runs in the tests of this repository, and must give the output that is printed there.

## Outages and limits

- **[N-1 contingency analysis in Python](https://openflux.eu/learn/guides/n-1-python)** · [notebook](n-1-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/n-1-python.ipynb)  
  Run an AC N-1 contingency analysis of a pandapower or MATPOWER network in Python, rank the outages and allow for short-time ratings.
- **[N-1 for every hour of a year](https://openflux.eu/learn/guides/n-1-every-hour)** · [notebook](n-1-every-hour.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/n-1-every-hour.ipynb)  
  Run an AC N-1 analysis for all 8,784 hours of a year on a pandapower net in Python, count the hours that are not secure, and find the lines that cause them.
- **[PTDF and LODF matrices in Python](https://openflux.eu/learn/guides/ptdf-lodf-python)** · [notebook](ptdf-lodf-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/ptdf-lodf-python.ipynb)  
  Compute PTDF and LODF matrices in Python, predict flows after an outage, and see how far the linear estimate is from full AC power flows on 118 buses.
- **[Redispatch in Python: which plants relieve an overloaded line?](https://openflux.eu/learn/guides/redispatch-python)** · [notebook](redispatch-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/redispatch-python.ipynb)  
  Find the generators that relieve an overloaded line with AC sensitivities in Python, compute the smallest redispatch with a small linear program, and compare with the PTDF and with full power flows.
- **[How to draw a PV curve and find the maximum loading](https://openflux.eu/learn/guides/pv-curve)** · [notebook](pv-curve.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/pv-curve.ipynb)  
  Draw the PV curve of a power network and find its maximum loading with a continuation power flow, in the browser or in a few lines of Python.
- **[QV curve and reactive margin in Python](https://openflux.eu/learn/guides/qv-curve-python)** · [notebook](qv-curve-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/qv-curve-python.ipynb)  
  Draw the QV curve of a bus with a condenser and a sweep of its voltage, read the reactive margin in Mvar, check it with a growing load, and see how it goes to zero at the nose of the PV curve.
- **[Is 70 % line loading N-1 secure? AC outages for every PyPSA snapshot](https://openflux.eu/learn/guides/pypsa-n-1)** · [notebook](pypsa-n-1.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/pypsa-n-1.ipynb)  
  Test a PyPSA dispatch against the outage of every line with AC power flows, see what s_max_pu = 0.7 leaves insecure in the German grid, and give the optimisation the outages that matter.
- **[Line rating from kA to MVA, and s_nom in PyPSA](https://openflux.eu/learn/guides/line-rating-ka-mva)** · [notebook](line-rating-ka-mva.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/line-rating-ka-mva.ipynb)  
  Turn a line rating in kA into MVA for s_nom in PyPSA, with the square root of 3 and parallel circuits, compare loading in MVA and in current, and see what a wrong factor hides in an N-1 study.
- **[Dynamic line rating in Python: a year of real weather](https://openflux.eu/learn/guides/dynamic-line-rating-python)** · [notebook](dynamic-line-rating-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/dynamic-line-rating-python.ipynb)  
  The heat balance of IEEE 738 in 20 lines of NumPy, over a year of hourly weather: how much more an overhead line could carry than its static rating, in which hours it is less, and which simple rules promise too much.

## How much fits on the grid

- **[Connection capacity: how much can every substation take?](https://openflux.eu/learn/guides/connection-capacity)** · [notebook](connection-capacity.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/connection-capacity.ipynb)  
  Make a connection-capacity map in Python: the largest wind farm, solar plant or load at every bus of a 110 kV pandapower net that keeps all limits, also after every outage (N-1).
- **[Flexible connections: how much energy does curtailment cost?](https://openflux.eu/learn/guides/flexible-connection)** · [notebook](flexible-connection.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/flexible-connection.ipynb)  
  How large can a wind farm be if it curtails when the grid is full? An hourly N-1 study in Python: twice the firm connection capacity loses about 1 % of the energy, and solar can share the connection.
- **[PV hosting capacity with thousands of random build-outs](https://openflux.eu/learn/guides/hosting-capacity)** · [notebook](hosting-capacity.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/hosting-capacity.ipynb)  
  How much solar power fits on a distribution grid? A Monte Carlo hosting-capacity study in Python on a pandapower net: 10,000 random build-outs in half a minute, and the largest plant at every bus.
- **[Voltage sensitivity in Python: dV/dP and dV/dQ from the Jacobian](https://openflux.eu/learn/guides/voltage-sensitivity-python)** · [notebook](voltage-sensitivity-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/voltage-sensitivity-python.ipynb)  
  Get dV/dP and dV/dQ from the Jacobian of a power flow in Python or pandapower, compare them with R and X by hand, and find the reactive power that cancels a voltage rise.
- **[A year of quarter-hours on a pandapower net](https://openflux.eu/learn/guides/pandapower-time-series)** · [notebook](../simbench-year.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/simbench-year.ipynb)  
  Solve all 35,136 steps of a SimBench year with pandapower profiles in seconds, count the hours above the voltage limit, and see how much more solar and wind fits.
- **[On-load tap changer over a year, in Python](https://openflux.eu/learn/guides/tap-changer-python)** · [notebook](tap-changer-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/tap-changer-python.ipynb)  
  Run a pandapower net with DiscreteTapControl for a year of quarter-hours in seconds, and weigh the width of the voltage band against the number of tap operations.
- **[Feeder reconfiguration: solve all 50,751 radial layouts of the 33-bus network](https://openflux.eu/learn/guides/feeder-reconfiguration)** · [notebook](../feeder-reconfiguration.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/feeder-reconfiguration.ipynb)  
  Find the layout of the Baran and Wu 33-bus feeder with the lowest losses by solving every radial layout with an AC power flow in Python, in under a second.
- **[Distributed generation on the 33-bus feeder: the best place and size for one unit](https://openflux.eu/learn/guides/distributed-generation-33-bus)** · [notebook](distributed-generation-33-bus.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/distributed-generation-33-bus.ipynb)  
  Find the best place and size of one distributed generator on the Baran and Wu 33-bus feeder by trying all of them in Python, with losses, voltages and power factor, and see why published results fall into two groups.

## Your files and programs

- **[Free load flow software compared: which program for which job?](https://openflux.eu/learn/guides/load-flow-software)** · [notebook](load-flow-software.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/load-flow-software.ipynb)  
  pandapower, MATPOWER, PyPSA, PowerModels.jl, OpenDSS, PowSyBl, VeraGrid, ANDES, power-grid-model and OpenFlux: what each is best at, the same 118-bus network in six of them, and the three settings that explain different voltages.
- **[Power flow does not converge: eight causes and how to find them](https://openflux.eu/learn/guides/power-flow-does-not-converge)** · [notebook](power-flow-does-not-converge.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/power-flow-does-not-converge.ipynb)  
  Why a power flow does not converge, on the IEEE 14-bus system broken in eight ways: too much load, kW for MW, bad impedances, reactive limits or a bad start, with quick tests in pandapower.
- **[Run a MATPOWER case without MATLAB](https://openflux.eu/learn/guides/matpower-without-matlab)**  
  Solve a MATPOWER .m case file without MATLAB in the browser, on the command line or in Python, and know which parts of the file are read.
- **[Open a PSS/E RAW file without PSS/E and convert it to MATPOWER](https://openflux.eu/learn/guides/psse-raw)**  
  Read PSS/E RAW files of versions 29 to 35 without a PSS/E licence, solve them, convert them to MATPOWER, and check what the conversion approximates.
- **[PSS/E RAW to pandapower, and check that the voltages stay the same](https://openflux.eu/learn/guides/psse-raw-to-pandapower)** · [notebook](psse-raw-to-pandapower.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/psse-raw-to-pandapower.ipynb)  
  Convert a PSS/E .raw file to a pandapower net in two lines of Python, compare the voltages with those in the file, and see why the routes through MATPOWER and PowSyBl change them.
- **[Convert a MATPOWER case to a PSS/E RAW file](https://openflux.eu/learn/guides/matpower-to-psse)**  
  Convert MATPOWER .m files to PSS/E RAW version 33 in the browser, in Python or on the command line, without MATLAB or PSS/E, and check that the power flow stays the same.
- **[Convert a pandapower net to PSS/E or MATPOWER](https://openflux.eu/learn/guides/pandapower-to-psse)** · [notebook](pandapower-to-psse.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/pandapower-to-psse.ipynb)  
  A RAW file or a MATPOWER case from a pandapower net, in Python or in the browser, with the same voltages in VeraGrid and ANDES, and what switches, taps and iron losses become.
- **[Open a CIM (CGMES) model in Python, and convert it to PSS/E or MATPOWER](https://openflux.eu/learn/guides/cgmes-python)** · [notebook](cgmes-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/cgmes-python.ipynb)  
  Read a CGMES model with pandapower, solve it, compare the voltages with the SV profile of the sender, and save it as PSS/E RAW, MATPOWER or a file for the browser. With what the boundary files are for.
- **[Read the IEEE test cases in Common Data Format (CDF)](https://openflux.eu/learn/guides/ieee-common-data-format)** · [notebook](ieee-common-data-format.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/ieee-common-data-format.ipynb)  
  Open ieee14cdf.txt to ieee300cdf.txt in Python or the browser, convert them to MATPOWER or PSS/E, and compare with the published solution, also for the lost phase shift of the 300-bus case.
- **[Which IEEE 118-bus system? The versions of the test cases compared](https://openflux.eu/learn/guides/ieee-test-case-versions)** · [notebook](ieee-test-case-versions.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/ieee-test-case-versions.ipynb)  
  The IEEE 14, 30, 57, 118 and 300-bus cases of the original files, MATPOWER, PGLib-OPF and pandapower differ in loads, set points and taps. See every difference, and what to write in a paper.
- **[AC power flow for many PyPSA snapshots](https://openflux.eu/learn/guides/pypsa-ac-power-flow)** · [notebook](pypsa-ac-power-flow.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/pypsa-ac-power-flow.ipynb)  
  Check an optimised PyPSA dispatch with an AC power flow of every snapshot, solved together, and spread the losses over all generators.
- **[Why pandapower and MATPOWER give different results for the same case](https://openflux.eu/learn/guides/pandapower-from-ppc)** · [notebook](pandapower-from-ppc.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/pandapower-from-ppc.ipynb)  
  Five ways in which pandapower's from_ppc converter changes a MATPOWER or PYPOWER case, how large each effect is, and how to check your own case.
- **[A power-flow dataset for machine learning: 100,000 samples in seconds](https://openflux.eu/learn/guides/power-flow-dataset)** · [notebook](power-flow-dataset.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/power-flow-dataset.ipynb)  
  Generate AC power-flow training data in Python: 100,000 samples of the IEEE 118-bus network and 32,000 topologies in seconds, a check of every sample, and baselines for a neural network.
- **[Draw a power network in Python, with or without coordinates](https://openflux.eu/learn/guides/draw-network-python)** · [notebook](draw-network-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/draw-network-python.ipynb)  
  A single-line diagram from a PSS/E RAW file, or a plot of a MATPOWER, pandapower or PyPSA network, with the loading of its lines and the voltages of its buses, as an SVG, also when the file has no coordinates.

## How power flow works

- **[Line impedance in Python: Carson's equations and Kron reduction](https://openflux.eu/learn/guides/line-parameters-python)** · [notebook](line-parameters-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/line-parameters-python.ipynb)  
  R, X and C of an overhead line from its geometry in 30 lines of NumPy: Carson's equations, Kron reduction, sequence impedances and bundles, checked on the IEEE 13-node feeder.
- **[Sag and tension in Python: how low does a hot line hang?](https://openflux.eu/learn/guides/sag-tension-python)** · [notebook](sag-tension-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/sag-tension-python.ipynb)  
  Sag and tension of an overhead line by temperature in Python: the catenary, the change of state with SciPy, ice and wind, the ruling span, and the highest temperature for a clearance, checked on a published example.
- **[Y-bus matrix in Python: build, change and reduce it](https://openflux.eu/learn/guides/y-bus-python)** · [notebook](y-bus-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/y-bus-python.ipynb)  
  Build the bus admittance matrix (Ybus) in Python from line data, with taps and shunts as a sparse SciPy matrix, take a line out, and reduce it with Kron reduction.
- **[Transformer tap ratio and phase shift in the Y-bus: the pi model and seven mistakes](https://openflux.eu/learn/guides/transformer-tap-y-bus)** · [notebook](transformer-tap-y-bus.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/transformer-tap-y-bus.ipynb)  
  Put transformer taps and phase shifts in the Y-bus and a Newton-Raphson power flow in Python, from the nameplate on, see what the ratio at the wrong side or with the wrong sign does to 300 buses, and find such mistakes with two tests.
- **[A 3-bus load flow problem, solved step by step](https://openflux.eu/learn/guides/three-bus-load-flow)** · [notebook](three-bus-load-flow.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/three-bus-load-flow.ipynb)  
  The classic exercise with a slack, a PV and a PQ bus: Y-bus, Jacobian, every Newton-Raphson and Gauss-Seidel iteration, flows and losses.
- **[Gauss-Seidel load flow in Python](https://openflux.eu/learn/guides/gauss-seidel-python)** · [notebook](gauss-seidel-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/gauss-seidel-python.ipynb)  
  A Gauss-Seidel load flow with PV buses in Python, with the number of iterations on 5 to 118 buses, the best acceleration factor, and why the usual stopping rule can be 1 degree off.
- **[Backward/forward sweep load flow in Python (33-bus feeder)](https://openflux.eu/learn/guides/backward-forward-sweep)** · [notebook](backward-forward-sweep.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/backward-forward-sweep.ipynb)  
  A backward/forward sweep load flow for radial distribution feeders in Python, checked on the 33-bus feeder of Baran and Wu, for a year of hours at once, up to the loading limit.
- **[Write a Newton-Raphson power flow in Python](https://openflux.eu/learn/guides/newton-raphson-python)** · [notebook](newton-raphson-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/newton-raphson-python.ipynb)  
  A complete Newton-Raphson AC power flow in less than 60 lines of Python and NumPy, step by step: admittance matrix, Jacobian and iteration, checked on the IEEE 14 and 118-bus networks.
- **[Load flow in MATLAB or Octave: Newton-Raphson and Gauss-Seidel](https://openflux.eu/learn/guides/newton-raphson-matlab)**  
  Short MATLAB functions for the Y-bus, Newton-Raphson, Gauss-Seidel, line flows and losses, without a toolbox, checked on a 3-bus exercise and the IEEE 14 and 118-bus systems.
- **[Fast decoupled load flow in Python (XB and BX)](https://openflux.eu/learn/guides/fast-decoupled-python)** · [notebook](fast-decoupled-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/fast-decoupled-python.ipynb)  
  The fast decoupled load flow of Stott and Alsac in 30 lines of Python, with B' and B'', its iterations against Newton-Raphson on 14 to 2,383 buses, and when high R/X or load makes it fail.
- **[DC power flow in Python, and how far it is from AC](https://openflux.eu/learn/guides/dc-power-flow-python)** · [notebook](dc-power-flow-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/dc-power-flow-python.ipynb)  
  A DC power flow in a few lines of Python, its error against AC on networks of 14 to 2,383 buses, which lines are worst, and how to repair most of it.
- **[Slack bus and distributed slack in Python](https://openflux.eu/learn/guides/distributed-slack-python)** · [notebook](distributed-slack-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/distributed-slack-python.ipynb)  
  What the slack bus does, how much its choice changes losses and line loading in the IEEE 118-bus network, and how to share the difference over all generators with participation factors, checked against pandapower.
- **[Generator reactive limits in power flow: PV to PQ switching in Python](https://openflux.eu/learn/guides/reactive-limits-python)** · [notebook](reactive-limits-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/reactive-limits-python.ipynb)  
  Enforce the reactive limits of generators in a Newton-Raphson power flow in Python: PV to PQ switching, the step back that many loops leave out, cycles, the slack bus, and why MATPOWER, pandapower and OpenFlux can differ.
- **[ZIP loads in a power flow (Python)](https://openflux.eu/learn/guides/zip-load-model)** · [notebook](zip-load-model.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/zip-load-model.ipynb)  
  Voltage-dependent loads in a Newton-Raphson power flow with two extra lines of Python, and what they change on a 33-bus feeder: losses, voltage reduction (CVR) and the loading limit.
- **[IEEE 14-bus system: power flow solution with all voltages and angles](https://openflux.eu/learn/guides/ieee-14-bus)**  
  The textbook power flow solution of the IEEE 14-bus system: voltages, angles, generator outputs and losses, with a link and a script that reproduce it.
- **[Why the starting point matters: the load-flow fractal](https://openflux.eu/learn/guides/load-flow-fractal)** · [notebook](load-flow-fractal.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/load-flow-fractal.ipynb)  
  Newton-Raphson can end at the wrong voltage. An interactive map of a two-bus power flow shows which starting points lead where, with a fractal boundary and the NumPy code.
- **[Short-circuit calculation in Python: symmetrical components and IEC 60909](https://openflux.eu/learn/guides/short-circuit-python)** · [notebook](short-circuit-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/short-circuit-python.ipynb)  
  Symmetrical and unsymmetrical faults in Python with NumPy: sequence networks, the four kinds of faults, voltages behind star-delta transformers, and IEC 60909 by hand with the result of pandapower.
- **[Transient stability in Python: swing equation and critical clearing time](https://openflux.eu/learn/guides/transient-stability-python)** · [notebook](transient-stability-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/transient-stability-python.ipynb)  
  The swing equation of the WSCC 9-bus system in NumPy: internal voltages from a power flow, Kron reduction to the three machines, and the critical clearing time of a fault on every line.
- **[Load frequency control in Python: droop, inertia and AGC](https://openflux.eu/learn/guides/frequency-control-python)** · [notebook](frequency-control-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/frequency-control-python.ipynb)  
  The frequency after a load step with NumPy and SciPy: droop, inertia, the smallest stable droop, secondary control, and why two areas need the flow between them in their control error.
- **[Overcurrent relay coordination in Python: a linear program](https://openflux.eu/learn/guides/relay-coordination-python)** · [notebook](relay-coordination-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/relay-coordination-python.ipynb)  
  Trip times of inverse-time relays, the time multipliers of a feeder by hand and with SciPy, relays in a loop, and the 3-bus case of the literature: which rules are active in it, and what a standard solver finds.
- **[Power system state estimation in Python: weighted least squares and bad data](https://openflux.eu/learn/guides/state-estimation-python)** · [notebook](state-estimation-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/state-estimation-python.ipynb)  
  Weighted least squares in NumPy for the IEEE 14-bus system: the measurements and their Jacobian, the chi-square test, the meter with the wrong sign found by its normalized residual, and why a power flow cannot find it. Same voltages as pandapower.

## Prices and markets

- **[Day-ahead electricity prices in Python, without an API key](https://openflux.eu/learn/guides/day-ahead-prices-python)** · [notebook](day-ahead-prices-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/day-ahead-prices-python.ipynb)  
  Download a year of day-ahead electricity prices with pandas, look at the months, the daily shape and the hours below zero, and compute the most a battery could earn with a small linear program.
- **[Forecast day-ahead electricity prices in Python, and beat the naive forecast](https://openflux.eu/learn/guides/price-forecast-python)** · [notebook](price-forecast-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/price-forecast-python.ipynb)  
  An honest rolling backtest of day-ahead price forecasts in Python: three naive forecasts, a ridge regression in a few lines of NumPy, a test for look-ahead, a Diebold-Mariano test, and why MAPE fails with negative prices.
- **[Economic dispatch in Python: lambda iteration with limits and losses](https://openflux.eu/learn/guides/economic-dispatch-python)** · [notebook](economic-dispatch-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/economic-dispatch-python.ipynb)  
  The cheapest way to share a demand over power plants: equal marginal cost by formula, lambda iteration with generation limits, penalty factors for losses, a check with SciPy, and which plants should run at all.
- **[Unit commitment in Python: which power plants run, and when?](https://openflux.eu/learn/guides/unit-commitment-python)** · [notebook](unit-commitment-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/unit-commitment-python.ipynb)  
  The 10-unit test case of Kazarlis as a mixed-integer program in SciPy, solved in a second with a proof of the optimum, what reserve and minimum times cost, why the price does not pay for the starts, and 100 units.
- **[DC optimal power flow and locational marginal prices in Python](https://openflux.eu/learn/guides/dc-opf-python)** · [notebook](dc-opf-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/dc-opf-python.ipynb)  
  The cheapest dispatch with line limits as a linear program in SciPy, the price at every bus from its shadow prices, congestion rent, and the 118-bus cost that PGLib publishes, checked with an AC power flow.
- **[Battery storage in optimal power flow, in Python](https://openflux.eu/learn/guides/battery-opf-python)** · [notebook](battery-opf-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/battery-opf-python.ipynb)  
  A 24-hour DC optimal power flow with a battery as a linear program in SciPy: at which bus it saves most, what its owner earns, when a stronger line is better, and the same numbers from PyPSA.
- **[AC optimal power flow in Python with CasADi and IPOPT](https://openflux.eu/learn/guides/ac-opf-python)** · [notebook](ac-opf-python.ipynb), [Colab](https://colab.research.google.com/github/d1ff1cult0/OpenFlux/blob/main/examples/guides/ac-opf-python.ipynb)  
  The cheapest dispatch with losses, reactive power and voltage limits in one function: the costs that PGLib publishes for five networks, a check with a separate power flow program, prices per bus, and a lower bound from a relaxation.
- **[Electricity prices in Home Assistant, without an API key](https://openflux.eu/learn/guides/home-assistant-electricity-prices)**  
  Day-ahead prices of 15 European zones as sensors in Home Assistant, with the cheapest hours of the day and an automation that charges in them. One request, no account and no add-on.

To move a network around instead of programming it: the [Grid workbench](https://openflux.eu/engineer/grid) and the [calculators](https://openflux.eu/engineer/calculators) run in your browser.
