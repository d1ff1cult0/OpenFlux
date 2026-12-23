# Load flow in MATLAB or Octave

Newton-Raphson and Gauss-Seidel load flow without a toolbox. The guide
[Load flow in MATLAB or Octave](https://openflux.eu/learn/guides/newton-raphson-matlab) explains the
functions and shows their output.

| File | What it does |
|---|---|
| `ybus.m` | Admittance matrix, with charging, tap ratios, phase shifts and shunts |
| `newton_raphson.m` | Voltages by Newton-Raphson, with PV and PQ buses |
| `gauss_seidel.m` | The same by Gauss-Seidel, with an acceleration factor |
| `line_flows.m` | Power into every line at both ends; the sum is its loss |
| `read_case.m` | Reads a MATPOWER case, without MATPOWER |
| `example.m` | A 3-bus exercise, and the IEEE 14 and 118-bus systems |

The code was run in GNU Octave 9.4. Its voltages differ less than 1e-13 pu from those of OpenFlux for the
IEEE 14 and 118-bus systems. To see every Jacobian of your own exercise in the browser, use
[Load flow, step by step](https://openflux.eu/engineer/newton-raphson).
