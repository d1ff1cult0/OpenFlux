# Data formats

All exchange between the engine, the web platform, the validation harness and
users happens through the JSON documents below. Internal structures (sparse
matrices, internal indices, solver state) are never part of a format.

Two identification styles exist for historical reasons:

- `"format": "openflux.network", "version": 0` (separate fields): network
  and power-flow and continuation result documents;
- `"format": "openflux.experiment/v0"` or `"schema": "openflux.corpus/v0"`
  (version in the string): all other documents.

Consumers must check both the name and the version.

## Versioning policy

- **Software** follows semantic versioning (`0.x` while the API is unstable).
- **Format versions** increase on any breaking change: removing or renaming a
  field, changing a unit, a default or the meaning of a value. Adding an
  optional field with a default that preserves existing behaviour is not
  breaking. Readers reject unknown fields where marked "strict" below, so new
  input fields in strict documents are breaking for older readers.
- **Numerical behaviour** changes (a different converged state for the same
  input, different defaults, new failure modes) are recorded in
  `CHANGELOG.md` with before/after validation numbers, even when no format
  changes.

## `openflux.network` v0

Defined in `crates/openflux-io/src/json.rs`; TypeScript mirror in
`web/src/engine/types.ts`. Strict: unknown fields are rejected. Buses are
referenced by their external number. Engineering units in field names;
impedances in per unit on the system base. Unbounded limits are `null`.

| Field | Type | Default | Meaning |
|---|---|---|---|
| `format` | string | required | `"openflux.network"` |
| `version` | integer | required | `0` |
| `name` | string | `""` | Case name |
| `base_mva` | number | required | System power base (MVA) |
| `frequency_hz` | number | unknown | Nominal frequency (Hz); not used in calculations |
| `buses` | array | required | See below |
| `branches`, `generators`, `loads`, `shunts` | array | `[]` | See below |

**Bus**: `id` (integer, unique external number), `name` (optional), `kind`
(`"pq"`, `"pv"`, `"slack"`, `"isolated"`), `base_kv` (kV, line-to-line; 0
accepted), `vm_pu` (initial magnitude, default 1), `va_deg` (initial angle,
degrees, default 0; the fixed reference at slack buses), `vm_min_pu` /
`vm_max_pu` (operating limits, defaults 0.9 / 1.1, `null` = none; reported, not enforced), `area` and `zone` (numbers, default 1;
not used in calculations).

Branches, generators and loads can have an `id`: one or two visible ASCII characters without quotes that
tell elements at the same place apart, such as the circuit number of parallel lines. It is only a name: results and
requests count elements by their position.

**Branch**: `from`, `to` (bus numbers), `kind` (`"line"` or `"transformer"`;
default transformer if `tap_ratio ≠ 1` or `phase_shift_deg ≠ 0`), `r_pu`,
`x_pu` (series impedance, required), `b_pu` (total charging susceptance,
default 0), `tap_ratio` (off-nominal ratio on the from side, default 1),
`phase_shift_deg` (default 0), `rate_a_mva` (rating; `null`/absent =
unlimited), `rate_b_mva` and `rate_c_mva` (ratings for a limited time after an outage;
used only where a study asks for them), `max_loading_percent` (loading above which it counts as overloaded, in
percent of the rating, default 100; a study's `overload_percent` is a percentage of
this limit), `in_service` (default true).

**Generator**: `bus`, `p_mw` (required in Rust; optional in the TS type),
`q_mvar` (used only at PQ buses, default 0), `vm_setpoint_pu` (default 1),
`q_min_mvar`, `q_max_mvar`, `p_min_mw`, `p_max_mw` (`null` = unbounded),
`in_service` (default true).

**Load**: `bus`, `p_mw` (required), `q_mvar` (default 0), both at 1 pu voltage,
`in_service` (default true). A load is constant power, unless it has one of
`const_z_p_percent`, `const_i_p_percent`, `const_z_q_percent` and
`const_i_q_percent` (default 0): the parts of `p_mw` and `q_mvar` that are a
constant impedance and a constant current, with the names and the meaning they have
in pandapower:

```text
P(V) = p_mw · (1 − z − i + i·V + z·V²),   z = const_z_p_percent / 100,  i = const_i_p_percent / 100
```

The AC methods all use it, including outages, scenarios, connection capacity and
continuation, where the parts scale with the load. DC and `openflux balance` take the
voltage as 1 pu. `load_mw` in results and `lost_load_mw` are what the loads draw at the
voltage of the solution. MATPOWER files have constant power only: the writer takes the
value at the voltage of the bus in the network, with a note.

**Shunt**: `bus`, `g_mw` (MW consumed at 1 pu, default 0), `b_mvar` (MVAr
injected at 1 pu, positive = capacitive, default 0), `in_service` (default true).

`openflux convert` writes this format from the other ones. From MATPOWER, bus
demand becomes one load per bus, and bus `GS`/`BS` one shunt per bus.

## PSS/E RAW import

`crates/openflux-io/src/psse.rs` reads PSS/E power-flow raw data files (`.raw`),
versions 29 to 35. It is available as `openflux convert grid.raw`, for every
other command that takes a case file, as `openflux.load("grid.raw")` in Python
and with Import in the web app, which also has a page that converts files.

The import never drops equipment silently: it returns notes on everything that
is approximated or left out. The CLI prints them on standard error, Python warns
and keeps them in `Network.notes`, and the web app shows them with the result.

With `S` the system base (`SBASE`), `Vb` the base voltage of the winding's bus,
and `n = NOMV/Vb` (1 if `NOMV` is 0):

| In the file | In the network |
|---|---|
| Load `PL`, `QL` | Load |
| Load `YP`, `YQ` | Shunt `g = YP`, `b = YQ` (exact) |
| Load `IP`, `IQ` | One more load, of constant current |
| Distributed generation of a load (`DGENP`, `DGENQ`, version 34 and later) | Negative load; note |
| Fixed shunt, or `GL` and `BL` of a bus up to version 30 | Shunt |
| Switched shunt | Shunt at `BINIT`, in service up to version 31, which has no `STAT`; note if it is not locked |
| Generator | Generator that holds its own bus at `VS`; note if it regulates another bus. At a bus of type 1 it is out of service, as in PSS/E; note. `QT = QB` fixes the reactive power only if the limits are enforced; note |
| Branch `GI`, `BI`, `GJ`, `BJ` | Shunts at its two buses; note |
| Branch with `R = X = 0` | `x = 1e-5` pu; note |
| Winding ratio `t` | `CW` 1: `WINDV`; 2: `WINDV/Vb`; 3: `WINDV n`. A blank `WINDV` is 1, or `n` with `CW` 3 |
| Impedance between two windings | `CZ` 1: as given, also if `NOMV` differs from `Vb` (note); 2: times `n1² S/SBASE1-2`; 3: `r = 1e-6 R/SBASE1-2`, `x = sqrt(X² - r²)`, then as 2 |
| Two-winding transformer | One branch with `tap = t1/t2`, `shift = ANG1` and the impedance times `t2²` |
| Areas, zones, identifiers of loads, generators and branches, `BASFRQ` | Kept, and not used in calculations |
| Voltage limits up to version 30, which has none | 0.9 and 1.1 pu |
| Names of areas and zones, owners, `MBASE`, `ZR`, `ZX`, controls | Not kept |
| Three-winding transformer | An added star bus, numbered above the highest bus number, and three branches with `z1 = (z12 + z31 - z23)/2` and so on; note |
| Magnetizing admittance | Shunt at the bus of winding 1. `CM` 1: as given; 2: from no-load loss and exciting current; note |
| Ratings | The first three (A, B, C); note if there are others that differ. Note if `XFRRAT` or `NXFRAT` says that they are currents |
| `COD`, `TAB` | Ratio and angle stay as in the file, impedance corrections are not applied; note |
| Two-terminal DC line | Fixed loads at both ends (below); note |
| Switching device (versions 34 and 35) | Branch with its reactance, or `1e-5` pu if that is 0 |
| VSC and multi-terminal DC, FACTS, GNE, induction machines | Left out; note |

A two-terminal DC line runs at its scheduled power or current. The inverter's DC
voltage is `VSCHD - I RCOMP`, the rectifier's is higher by `I RDC`, and `I`
follows from the schedule. The converters' reactive power is `P tan(phi)` with
`cos(phi) = Vdc / (NB 3 sqrt(2)/pi EBAS TR/TAP |V|)`, at the AC voltage in the
file.

A comment that ends a section (`0 / END OF BRANCH DATA`) has to fit the section that the lines before
it were read as: where the line between two sections is missing, the file is refused. A file that
stops before its switched shunts without `Q` gets a note that it may be cut off.

The version is the third number of the first line, or in files that do not have it there, the one in the
comment (`/ PSS/E-29.3`). Up to version 30 the switched shunts come before the impedance corrections. The layouts of
versions 29 to 31 follow the readers of MATPOWER and PowerFlowData.jl; for the switched shunts of version 31 no
file was at hand.

A bus may be given by its extended name instead of its number, `'NORTH       150.0'`: twelve characters and the
base voltage. Two buses with the same name and voltage cannot be told apart, and the file is refused.

Older versions, change files (`IC = 1`) and switching devices as the first releases of version 34 wrote them
(with a name in place of the reactance) are refused. PSS/E is a product of Siemens, which has no part in OpenFlux.

The reader is tested against PowerModels.jl: RAW and MATPOWER files of the same
networks give the same voltages (within 1e-6 pu), and three-winding
transformers give PowerModels' published solutions. For version 30, VeraGridEngine 7.0.5 finds the same
voltages as OpenFlux in four test networks (within 1e-15 pu), and the version 29 case of MATPOWER's tests is
solved at the voltages in the file (largest mismatch 1e-9 pu).

## PSS/E RAW export

`crates/openflux-io/src/psse_writer.rs` writes a network as a RAW file of version 33, the one most
programs read, with the voltages of the network as the starting point: `openflux convert grid.m -o grid.raw` (or `--to raw`), `Network.save("grid.raw")` in
Python, and Export in the Grid workbench.

| In the network | In the file |
|---|---|
| Base, name | `SBASE`, first title line. Ratings are in MVA (`XFRRAT = NXFRAT = 0`). `BASFRQ` is `frequency_hz`, or 60 if that is not known |
| Bus | The same number if it is 1 to 999997, otherwise the lowest free one; note. Names have 12 ASCII characters; note if one changes |
| Bus that holds its voltage, without a generator in service | `IDE = 1` |
| Area, zone | `AREA`, `ZONE`; 1 if there is none |
| Load `P0 (z V² + i V + p)` | `PL = p P0`, `IP = i P0`, `YP = z P0`; the same for `Q`, but `YQ = -z Q0` |
| Generator | Holds its own bus, `MBASE = SBASE`, `ZX = 1`. An infinite limit is 9999; note |
| Generator in service at a PQ bus | Load of `-P`, `-Q`; note |
| Line | Branch |
| Transformer, or line with a ratio or angle | Two windings, `CW = CZ = CM = 1`, `WINDV1 = tap`, `ANG1 = shift`, `WINDV2 = 1` |
| Charging `b` of a transformer | Fixed shunts `b/(2 tap²)` at the first and `b/2` at the second bus; note |
| Ratings | `RATEA`, `RATEB`, `RATEC`; loading limits other than 100 % are left out; note |
| `id` of a load, generator or branch | Kept, if no other element at that place has it (note). Loads of a bus with the same identifier are one record |
| Elements without `id` | The first free identifier of 1 to 99, then A0 to ZZ; more is an error |

Tests write every case of the corpus, read it again and compare the solutions (1e-9 pu). Other
programs were a manual check on 2026-12-23, not part of the test suite. The 27 networks of the corpus
that have a solution, up to 2,853 buses, and one with voltage-dependent loads:

- VeraGridEngine 7.0.5: within 1e-8 pu, except case2383wp_k (0.11 pu). It gives the 124 generators of
  that case whose `QB` equals `QT` a fixed reactive power, while OpenFlux applies limits only on request.
- ANDES 2.0.0 (without the voltage-dependent loads): within 2e-6 pu, except where it assumes something else. It turns loads below
  0.8 pu into impedances (two heavily loaded cases, 0.002 pu; within 1e-5 pu without that) and takes 100 MVA as the base of line
  impedances (ofd_long_feeder has 10 MVA; within 3e-7 pu with that base).

PSS/E itself was not available.

## pandapower import

`crates/openflux-io/src/pandapower.rs` reads the files of `pandapower.to_json`, of
pandapower 2 and 3. A `.json` file is taken for one if it says so. Python is not needed;
with it, `from_pandapower(net)` uses pandapower's own matrices and keeps the way back to
the tables of the net.

The network is the one `runpp` solves with `calculate_voltage_angles=True`,
`trafo_model="t"` and `trafo3w_losses="hv"`, or with these options, `voltage_depend_loads`,
`neglect_open_switch_branches` and `switch_rx_ratio` as `user_pf_options` of the net has
them. With `S` the `sn_mva` of the net and `Vb` the `vn_kv` of a bus:

- Buses joined by closed switches without impedance are one bus, with the lowest number. A
  branch between two of them is left out; what it draws is a shunt.
- Line: `r = r_ohm_per_km * length_km / parallel / (Vb^2/S)`, `b` and `g` from `c_nf_per_km` and
  `g_us_per_km`; the conductance is a shunt at each end.
- Transformer: the tap changes `vn_hv_kv` or `vn_lv_kv` by the vector
  `1 + steps * tap_step_percent/100 * exp(j tap_step_degree)`; an ideal one adds its angle.
  `z = vk_percent/100 * S/sn_mva * (V_lv/Vb_lv)^2 / parallel` on the low-voltage side. The
  magnetizing branch of `pfe_kw` and `i0_percent` is in the middle of `z` and is converted
  from star to delta. What is unequal at the two ends, and iron losses, are shunts.
- Three windings: a star of three transformers around an added bus.
- An open switch at a line or transformer, or a bus out of service at one end of a line,
  gives an added bus at that end. With both ends open the branch is out of service.
- An extended ward is a load, a shunt and a voltage source behind its impedance. A DC line is
  a generator at each end with its transfer as set point.
- Buses that no external grid (or generator with `slack`) supplies are `isolated`.
- The initial angles are those of the DC power flow.
- Coordinates (`bus.geo` or `bus_geodata`) are not part of the network. The import returns them next to it, with places
  for the added buses, and drawings use them. Values that are all degrees count as longitude and latitude.

SVC, SSC, TCSC, VSC and DC networks, transformers with a tap table or an impedance that
depends on the tap, shunts with a table of steps and impedances that differ in the two
directions are an error that names them. Notes say what else changes: controllers that are
not run, options that are not used, and loads that depend on the voltage next to others at
the same bus, for which pandapower takes a mean.

Checked with pandapower 3.5.6: the 59 of its networks that `runpp` solves (up to 9,241 buses)
have the same voltages within 1e-9 pu, as have random variants with every element above. The
example files of versions 2.0 to 2.13 in its repository agree within 2e-8 pu.
`crates/openflux-python/tests/test_pandapower.py` repeats this for twelve networks.

## IEEE CDF import

`crates/openflux-io/src/cdf.rs` reads the IEEE Common Data Format of 1973 for solved load flows, the format of the
[test cases of the University of Washington](https://labs.ece.uw.edu/pstca/). It is known by its content (a line that starts with
`BUS DATA FOLLOW`), so the extension can be `.cdf`, `.txt` or anything that is not another format here.

- Fields come from their columns; numbers may touch and fields may be empty. A line whose numbers do not fit the columns
  is read in order if no field is missing (16 after the name of a bus, 21 for a branch), and is an error otherwise. The
  number of items in a header is not used.
- Title: the base in MVA (columns 32 to 37) and the name of the case (46 to 73).
- Bus types 0 and 1 are load buses, 2 holds its voltage and 3 is the slack. Type 1 has voltage limits that are not used.
  The final voltage and angle are the initial values. Shunts are per unit on the base of the case.
- Buses of type 2 and 3, and others with generation, have one generator. It holds the desired voltage, or the final one if that is
  0. Reactive limits that are equal count as not given (9999 MVAr). The format has no limits of active power (9999 MW).
- Branches: the turns ratio and angle are at the first ("tap") bus, as in MATPOWER; a ratio of 0 is a line. Ratings of 0 are
  none. Taps and angles that control something keep their final value.
- Loss zones and interchange data are not read. Voltage limits are 0.9 and 1.1 pu, as the format has none for all buses.

Notes name generators whose desired voltage is not the one in the solution, generators that regulate another bus, taps and
phase shifters that move, and branches without impedance.

Checked on 2026-12-26 with the files for 14, 30, 57, 118 and 300 buses. The first, third and fourth give the voltages of PYPOWER's
cases within 1e-14 pu. The 300-bus case has the solution in its file within 0.0004 pu and 0.05 degrees; MATPOWER's `case300.m` is the same
network except for the phase shift of -11.4 degrees of branch 196-2040, which it has as 0.

## MATPOWER import

`crates/openflux-io/src/matpower.rs` reads case format version 2: `baseMVA`, `bus`, `gen`,
`branch` and `bus_name`. Costs, DC lines, angle limits, areas and zones are
ignored. An element of a table may be an expression without blanks, such as `12/sqrt(3)`.

MATPOWER's distribution cases hold loads in kW and impedances in ohm, and end with statements
that convert them. These are carried out: scalar variables, assignments to parts of the three
tables, the column names of `define_constants`, `+ - * / ^` and their elementwise forms, `sqrt`,
`abs`, `exp`, `log`, the trigonometric functions, and `if`/`else`/`end` on a value from the file.
Any other statement that could change the tables is an error with its line number. All 79 cases
that MATPOWER ships (commit a3a6d82) give the same loads and impedances as an independent
reading in Python.

## MATPOWER export

`crates/openflux-io/src/matpower_writer.rs` writes a network as a MATPOWER case,
format version 2: `openflux convert grid.raw -o grid.m` (or `--to matpower`),
`Network.save("grid.m")` in Python, and Export in the Grid workbench.

- Numbers are the shortest decimals that read back to exactly the same per-unit
  value. Every corpus case written and read again is identical, bit for bit.
- MATPOWER has one demand and one shunt per bus: elements at the same bus are
  added up, and elements out of service are left out. Both are reported as notes
  and in the comment at the top of the file.
- `TAP` is 0 for a line and the ratio, also if it is 1, for a transformer. Ratings
  B and C, areas, zones, angle limits and costs are not in the network model: they
  are written as 0, 0, 1, 1, ±360 degrees and not at all. The files therefore serve
  power flow and not optimal power flow.
- Bus numbers start at 1: a bus 0 gets the lowest free number, with a note.
- The case name is turned into a MATLAB identifier. Bus names go to `mpc.bus_name`,
  which the reader takes over if it has one name for every bus.

Written files were also read with matpowercaseframes 2.1.1 and solved with PYPOWER
5.1.21: voltages agree with OpenFlux on the original file within 2e-13 pu (nine
networks of up to 2,383 buses, five of them from RAW files). This was a manual
check, not part of the test suite.

## `openflux.powerflow-request` v0

Defined in `crates/openflux-io/src/api.rs`. Accepted by `POST /v0/powerflow`
(`openflux-server`), the WebAssembly function `solvePowerflow` and the web
worker. Strict.

```json
{ "network": { "format": "openflux.network", "version": 0, "...": "..." },
  "method": "ac",
  "options": { "tolerance_pu": 1e-8, "max_iterations": 10, "flat_start": false,
               "enforce_q_limits": false } }
```

| Field | Default | Meaning |
|---|---|---|
| `network` | required | An `openflux.network` v0 document |
| `method` | `"ac"` | `"ac"` (Newton–Raphson) or `"dc"` |
| `options.tolerance_pu` | `1e-8` | Must be positive and finite |
| `options.max_iterations` | `10` | Capped at 100 |
| `options.flat_start` | `false` | Flat start instead of case data |
| `options.enforce_q_limits` | `false` | Enforce generator reactive limits by PV→PQ switching (AC only; `spec/power-flow.md` section 6a) |

The request has no format field; its identifier
`openflux.powerflow-request/v0` appears in the result's reproducibility record.

## `openflux.powerflow-result` v0

Defined in `crates/openflux-io/src/results.rs` (+ `api.rs` for
`reproducibility`). Units: MW, MVAr, MVA, per-unit magnitudes, degrees (not
wrapped). Elements are listed in network order; `index` fields are 1-based.

Every document has `format` (`"openflux.powerflow-result"`), `version` (0),
`status`, and except for `bad_request` also `case` and `method`
(`"ac-newton-raphson"` or `"dc"`).

| `status` | Meaning | Extra fields |
|---|---|---|
| `converged` | Solution satisfies the tolerance | see below |
| `not_converged` | Iteration limit reached | `error.details`: `iterations`, `max_mismatch_pu`, `worst_bus`, `tolerance_pu`, `mismatch_history_pu` |
| `diverged` | Non-finite mismatch or non-positive magnitude | `error.details`: `iteration`, `mismatch_history_pu` |
| `singular_matrix` | Sparse LU failed | `error` |
| `reactive_limits_infeasible` | Reactive limits enforced, and no way to keep them found | `error` |
| `invalid_network` | Validation errors | `error.details.issues[]` |
| `bad_request` | Malformed request (API only) | `error.message` |
| `error` | Any other solver error | `error` |

Only `converged` documents carry values, so a failure cannot be mistaken for
a solution. Failed documents carry `error: {message, details}`. With reactive limits
enforced, `error.details.converges_without_reactive_limits` is `true` where the power flow
converges without them, so that they are the reason.

Converged documents:

- `base_mva`
- `convergence`: `iterations`, `max_mismatch_pu`, `tolerance_pu` (`null`
  for DC), `mismatch_history_pu[]`
- `summary`: `buses`, `branches`, `generation_mw`, `generation_mvar`,
  `load_mw`, `load_mvar`, `branch_losses_mw`, `branch_losses_mvar`,
  `vm_min_pu`, `vm_max_pu` (energized buses), `overloaded_branches`
  (loading > 100 %)
- `buses[]`: `id`, `kind` (effective kind used by the solver), `vm_pu`,
  `va_deg`, `p_injection_mw`, `q_injection_mvar` (net generation minus load)
- `generators[]`: `index`, `bus`, `in_service`, `p_mw`, `q_mvar`
- `branches[]`: `index`, `from`, `to`, `in_service`, `p_from_mw`,
  `q_from_mvar`, `p_to_mw`, `q_to_mvar` (power *into* the branch at each end),
  `p_loss_mw`, `q_loss_mvar`, `loading_percent` (max of both ends ÷
  `rate_a_mva`; omitted if unrated or out of service)
- `notices[]`: `{code, message}`: `reactive_limit_violation`, and with
  reactive limits enforced `reactive_limit_enforced`, `slack_reassigned`,
  `held_on_wrong_side`, `reactive_limits_released` and
  `slack_at_reactive_limit` (`spec/power-flow.md`, section 6a)
- `validation[]`: warnings `{severity, code, message}` with stable codes

**Reproducibility record.** Results produced through the request API (server,
WebAssembly) and by `openflux solve --format json` carry:

```json
"reproducibility": {
  "engine": "openflux", "engine_version": "0.1.0",
  "request_format": "openflux.powerflow-request/v0",
  "method": "ac-newton-raphson",
  "options": { "tolerance_pu": 1e-8, "max_iterations": 10, "initialization": "case_data",
               "enforce_q_limits": false },
  "network_hash": "fnv1a64:<16 hex digits>"
}
```

`network_hash` is FNV-1a (64 bit) over the canonical `openflux.network`
serialisation of the parsed network; it identifies inputs and is not a
security measure. `options` are the *effective* values after defaults and
caps. Two results with identical records must be identical. `bad_request`
documents have no record. The CLI's flags are the request options of the
same name, so the CLI and the API write the same record for the same network
and options (`request_format` included), failed solves included.

The canonical serialisation is exact: engineering values are written as the
shortest decimal that reads back to the same internal per-unit value (so a
load of 3.5 MW stays 3.5, not 3.5000000000000004), which makes
`openflux convert` idempotent and the hash the same whether a network was
loaded from a MATPOWER file or from its converted JSON.

## `openflux.continuation-request` v0

Defined in `crates/openflux-io/src/continuation.rs`. Accepted by
`POST /v0/continuation` (`openflux-server`), the WebAssembly function
`solveContinuation` and the web worker (`op: "continuation"`). Strict.

| Field | Default | Meaning |
|---|---|---|
| `network` | required | An `openflux.network` v0 document, the base loading |
| `direction` | `"load_and_generation"` | What grows: `"load_and_generation"` or `"load_only"` (`spec/power-flow.md` section 6b) |
| `options.tolerance_pu` | `1e-8` | Tolerance of the base case and of every corrector |
| `options.max_iterations` | `20` | Newton limit of the base case and of each corrector, capped at 100 |
| `options.flat_start` | `false` | Flat start of the base case |

## `openflux.continuation-result` v0

Written by the continuation request and by `openflux cpf --format json`.
Every document has `format`, `version` (0) and `status`, and except for
`bad_request` also `case`, `method` (`"cpf-pseudo-arc-length"`), `direction` and
`reproducibility` (as in power-flow results, with
`request_format: "openflux.continuation-request/v0"` and every step-control
setting in `options`).

`status` is `converged`, `continuation_failed` (the curve could not be traced
to its nose), `bad_request`, or a power-flow status when the base case fails.
Only `converged` documents carry values:

- `summary`: `lambda_max` (loads at the limit are `1 + lambda_max` times the
  base), `base_load_mw`, `max_load_mw`, `margin_mw` (their difference),
  `critical_bus` (bus number, `null` if no bus has a free voltage), `steps`,
  `corrector_iterations`
- `buses[]`: `id`, `kind`, `vm_base_pu`, `vm_nose_pu`, `nose_dvm` (voltage
  direction at the nose, largest entry in magnitude −1; 0 at PV, slack and
  isolated buses)
- `curve[]`, the PV curve from the base case to the nose, both included:
  `lambda`, `load_mw`, `vm_pu[]` in the order of `buses[]`
- `base`, `nose`: complete `openflux.powerflow-result` documents at
  `lambda = 0` and at the nose
- `validation[]`: warnings, as in power-flow results

`openflux cpf --format csv` writes `curve[]` as a table with the columns
`lambda`, `load_mw` and one `vm_<bus number>` per bus.

## `openflux.balance-request` and `openflux.balance-result` v0

Balancing generation (spec/power-flow.md section 6c), defined in
`crates/openflux-io/src/balance.rs`. Accepted by `POST /v0/balance` and the
WebAssembly function `balanceGeneration`; `openflux balance` and
`openflux.balance` in Python return the network itself.

The request has `network` and the `options` of a power-flow request. The result
has `status`, `case`, `method` (`"headroom-proportional"`), `reproducibility` and,
only with `status: "converged"`:

- `network`: the `openflux.network` document with new active set points
- `summary`: `generation_before_mw` and `generation_mw` (sums of the set points),
  `load_mw`, `branch_losses_mw`, `power_flows` (number solved)

If the limits of the generators leave no balanced dispatch, `status` is
`"generation_limits"`.

## `openflux.diagnosis` v0

Why an AC power flow has no solution (spec/power-flow.md section 6e), defined in
`crates/openflux-io/src/diagnosis.rs`. The request is an `openflux.powerflow-request`
without `method: "dc"`. Accepted by `POST /v0/diagnosis` (`openflux-server`) and the WebAssembly
function `diagnosePowerflow`; written by `openflux diagnose --format json` and returned by `openflux.diagnose` in Python.

| Field | Meaning |
|---|---|
| `status`, `error` | Those of the power flow (`openflux.powerflow-result`) |
| `findings` | Empty if the power flow converges, or if no reason was found |
| `loading_factor` | The largest load and generation with a solution, as a multiple of those in the network, if the continuation found it; else `null` |
| `start` | `null`, or if there is a solution after all its voltages: `{id, vm_pu, va_deg}` per energized bus, the fields of a bus in `openflux.network` |
| `case`, `reproducibility` | As in `openflux.powerflow-result` |

A finding has a stable `code`, `certainty` (`"shown"` or `"suspected"`), `message`, the
`buses` (numbers) and `branches` (1-based positions) it is about, and `remedy`: `null`,
`"start"` (use the voltages in `start`), `"balance"` (`openflux balance`) or
`"ignore_reactive_limits"`.

## `openflux.screening-request` v0

Defined in `crates/openflux-io/src/screening.rs`. Accepted by the WebAssembly
function `screenOutages` and the web worker (`op: "screen"`). Strict.

| Field | Default | Meaning |
|---|---|---|
| `network` | required | An `openflux.network` v0 document, the base case |
| `method` | `"ac"` | `"ac"` or `"dc"` |
| `outages` | `"branches"` | `"branches"` (every in-service branch in turn, N-1), `"pairs"` (every pair of them, N-2), `"generators"` (every in-service generator in turn), `"all"` (every branch, then every generator), or a list. An entry of the list is a list of branches taken out together, or an object with `branches`, `generators` and `name`, all optional. Branches and generators are 1-based positions in the network |
| `lost_generation` | `"share"` | What covers the output that lost generators have in the base case. `"share"`: the other generators in the same part of the network, in proportion to the room each has from its base-case output to `p_max_mw` (`p_min_mw` if the lost ones consume); the slack bus covers what does not fit and the change in losses. `"slack"`: the slack bus covers all of it. If the slack bus has no generator left, the first bus with one becomes the slack bus |
| `overload_percent` | 100 | Loading in percent of the rating above which a branch counts as overloaded, in the base case and in every outage |
| `outage_rating` | `"a"` | The rating that applies after an outage: `"a"`, `"b"` or `"c"`. A branch without rating C has its rating B there, and without B its rating A. The loadings of the outages are percentages of that rating, and an overload is new or worse compared with the base case on that same rating. `base` always refers to rating A. If no branch has the rating, the answer is `bad_request` |
| `loading` | `"power"` | What a loading compares with the rating: `"power"`, the larger apparent power of the two ends, or `"current"`, each divided by the voltage in per unit at its end, so that the rating is a current at nominal voltage |
| `options` | | As in `openflux.powerflow-request` |

## `openflux.screening-result` v0

Written by the screening request and by `openflux screen --format json`
(`--pairs` for N-2). Every document has `format`, `version` (0) and `status`, and
except for `bad_request` also `case`, `method` and `reproducibility` (with
`request_format: "openflux.screening-request/v0"`; `options.outages` names the
default sets or holds a hash of the list). `status` is that of the base case. If
it is not `converged`, the document has `error` and no rows.

Every outage is a full power flow. Where an outage cuts a part of the network
off from every slack and PV bus, that part is left out and the rest is solved.
A part that keeps a PV bus is solved with that bus as its slack.

- `base`: the limit fields below for the base case
- `summary`: `outages`, `secure`, `with_new_violations` (new or worse), `with_lost_load`,
  `with_missing_generation`, `without_solution` (counts; one outage can be in the two middle ones)
- `outages[]`, in the order asked for:
  - `branches[]`, `status` (a power-flow status), `iterations`
  - `generators[]` and `lost_generation_mw` (their output in the base case), only
    for outages with generators; `name`, only if the request has one
  - limit fields: `max_loading_percent`, `max_loading_branch`, `overloads`
    (branches above `overload_percent` of `rate_a_mva`), `vm_min_pu`, `vm_min_bus`,
    `vm_max_pu`, `vm_max_bus`, `voltage_violations` (buses outside their
    limits by more than 1e-9 pu). `null` without a solution; the voltage
    fields also for DC, the loading fields also if no branch has a rating
  - `new_overloads`: branches overloaded here and not in the base case
  - `worse_overloads`: branches overloaded in the base case too, whose loading is
    more than 5 percentage points higher here
  - `affected_branches[]`: the branches of both counts, highest loading first
  - `new_voltage_violations`: violations at buses that are within their limits
    in the base case
  - `islands`: separate parts that are still supplied; `lost_buses[]`: numbers
    of the buses that are not; `lost_load_mw`: their load
  - `missing_generation_mw`: what the remaining generators have to produce beyond
    the sum of their limits `p_max_mw`, losses included and each separate part by
    itself, as far as it exceeds the same amount in the base case. The power flow
    still has a solution because the slack bus covers it; in operation load would
    have to be shed
  - `secure`: converged, no new or worse violation of any kind, no load lost,
    and `missing_generation_mw` is 0
- `validation[]`: warnings, as in power-flow results

`openflux screen --format csv` writes `outages[]` as a table, with an extra column
`from_to` for the end buses of the branches. No remedial actions, protection or
frequency response are modelled, and the limits of the generator at the slack bus
are not checked.

## `openflux.capacity-request` v0

Defined in `crates/openflux-io/src/capacity.rs`; the method is in
[power-flow.md](power-flow.md#6d-connection-capacity). Accepted by the WebAssembly function
`connectionCapacity`. Strict.

| Field | Default | Meaning |
|---|---|---|
| `network` | required | An `openflux.network` v0 document, the network as it is |
| `direction` | `"generation"` | What is connected: `"generation"` or `"load"` |
| `q_per_p` | 0 | Mvar per MW, produced by generation or consumed by a load |
| `max_mw` | the load of the network, or `base_mva` without load | Largest power considered |
| `buses` | all that are not isolated | Numbers of the buses to answer for |
| `balance` | `"slack"` | What compensates the addition: `"slack"`, the slack bus, or `"share"`, all generators in the same part of the network in proportion to the room each has up to its limit, while the slack bus covers the change in losses |
| `outages` | `"none"` | `"none"`, or the outages that must be survived too, as in `openflux.screening-request` |
| `overload_percent`, `loading`, `outage_rating` | 100, `"power"`, `"a"` | As in `openflux.screening-request`; with everything in service, rating A applies. An overload that the outage causes by itself may grow by 5 percentage points, and one that starts with the addition may not, so a higher rating can give a slightly lower capacity |
| `options` | | As in `openflux.powerflow-request` |

## `openflux.capacity-result` v0

| Field | Meaning |
|---|---|
| `status`, `error` | As in `openflux.powerflow-result`; an error is about the network without an addition |
| `case`, `method`, `direction` | Name of the network, `"ac_newton_raphson"`, and the direction asked for |
| `max_considered_mw` | Largest power considered |
| `buses` | One object per bus: `bus`, `max_mw` (the largest power found without a new violation), `limit` and `outage` |
| `outages` | The outages considered, each with `branches` and `generators` (1-based positions) and `name` if it has one |
| `outages_without_solution` | 1-based positions in `outages` of those without a solution as the network is; they set no limit |
| `validation` | Warnings about the network, among them missing ratings |
| `reproducibility` | As in `openflux.powerflow-result`, with the options of the study |

`limit` is what a little more power violates, or null if nothing is violated up to
`max_considered_mw`: `{"kind": "loading", "branch"}` (1-based position),
`{"kind": "voltage", "bus", "vm_pu"}` with the voltage just beyond the capacity,
`{"kind": "generation"}` if the generators would go beyond their limits, or
`{"kind": "no_solution"}`. `outage` is the 1-based position in `outages` of the one in which
that happens, or null with everything in service.

## `openflux.series-request` v0

A power flow for every step of a load profile. Defined in
`crates/openflux-io/src/series.rs`. Accepted by the WebAssembly function
`solveSeries` and the web worker (`op: "series"`). Strict.

| Field | Default | Meaning |
|---|---|---|
| `network` | required | An `openflux.network` v0 document |
| `profile` | required | The profile as CSV text |
| `generation_follows_load` | `true` | Generators without a column share the change in load |
| `first_step`, `steps` | 1, all that follow | Part of the profile to solve |
| `options` | | As in `openflux.powerflow-request` |

A profile has a header and one line per step, at most 100,000. Columns:

| Column | Value |
|---|---|
| `time` (also `timestamp`, `date`, `datetime`) | Label of the step, any text; optional |
| `load`, `generation` | Factor on every load, or on the set point of every generator |
| `load_mw`, `generation_mw` | Their total in MW, divided in proportion to the values in the network |
| one of the four with `@` and a bus number, as in `load_mw@12` | The same for that bus alone |

A column without a bus is for everything that has no column of its own. Loads keep
their power factor. Loads that add up to 0 MW, and generators with set points that
do, get equal parts of a total. Fields are separated by commas, semicolons or tabs;
with the last two, numbers may have a decimal comma. Unknown columns, missing values
and buses without a load or generator in service are errors.

Generators without a column share, per island, the change in load less the change in
profiled generation. Each takes a part in proportion to the room it has within its
limits, as in [power-flow.md](power-flow.md), section 6c. What does not fit and the
change in losses come from the slack bus. With `generation_follows_load: false` it
supplies the whole change. All changes are relative to the network as given: if its
set points do not cover its load, balance it first.

Every step is a separate power flow that starts from the solution of the network as
given. Nothing carries over from one step to the next: no storage, ramp limits or
switching. Results do not depend on the number of threads or on `first_step`.

## `openflux.series-result` v0

Written by the series request and by `openflux series --format json`. Every
document has `format`, `version` (0) and `status`: `completed`, `invalid_network` or
`bad_request`. Steps without a solution do not change it.

- `summary`: `steps`, `within_limits`, `with_overloads`, `with_voltage_violations`,
  `without_solution` (counts of steps), `load_min_mw`, `load_max_mw`,
  `losses_percent_of_load` (over the steps with a solution)
- `steps[]`: `step` (from 1), `time`, `status` (a power-flow status), `iterations`,
  `load_mw`, `generation_mw`, `slack_mw` (output of the generators at slack buses),
  `branch_losses_mw`, and the limit fields of `openflux.screening-result`
- `branches[]`: `index`, `from`, `to`, `max_loading_percent`, `max_loading_step` (the
  first step with it), `steps_overloaded`
- `buses[]`: `id`, `vm_min_pu`, `vm_min_step`, `vm_max_pu`, `vm_max_step`,
  `steps_outside_limits`
- `validation[]`, and `reproducibility` with a hash of the profile

`openflux series --format csv --table steps|branches|buses` writes one of the lists.
`--network-at STEP` writes the network with the set points of one step.

## `openflux.check-report` v0

Written by `openflux check --format json` and returned by the Python
function `openflux.check`; built in `crates/openflux-io/src/results.rs`.
`format`, `version` (0), `case`, `ok` (false if there is an error), the counts
`buses`, `branches`, `generators`, `loads`, `shunts` and `islands`, and
`issues[]` {`severity` (`error` or `warning`), `code` (stable), `message`},
errors first.

## `openflux.experiment/v0`

Produced by the web app as a download; not consumed by the engine. Two variants
exist (`web/src/views/GridWorkbench.tsx`, `web/src/views/SimulationLab.tsx`).

Grid workbench (single power flow):

| Field | Meaning |
|---|---|
| `format` | `"openflux.experiment/v0"` |
| `created_at` | ISO time |
| `description` | Case, number of edits, load scale |
| `case` | `{id, source, license}` for corpus cases, `{id}` for imports |
| `request` | The exact `openflux.powerflow-request` (`network` after edits, `method`) |
| `result` | The `openflux.powerflow-result`, including `reproducibility` |

Simulation lab (batch study):

| Field | Meaning |
|---|---|
| `format` | `"openflux.experiment/v0"` |
| `experiment` | `"n-1-branch-contingency-screening"`, `"n-2-branch-contingency-screening"`, `"load-scaling-sweep"`, `"maximum-loading"` or `"load-profile"` |
| `created_at` | ISO time the run started |
| `engine` | `{name: "openflux", version, runtime: "wasm32 (browser)"}` |
| `case` | `{id, name, source, license}`; for an imported network only `id` (`upload:<file name>`) |
| `network_hash` | From the base-case result's reproducibility record |
| `parameters` | `method`, `solver_options` (effective), plus `outages` (N-1, N-2) or `step` and `scaling` (sweep) or `direction` (maximum loading) or `profile` (name), `profile_status` (`"synthetic"`, `"measured"` or `"imported"`) and, for measured data, `profile_source` (`attribution`, `licence`, `licence_url`, `retrieved_at`, `peak_mw`, `missing_intervals`, `changes`) (load profile) |
| `results` | For N-1 and N-2 an object with `base`, `summary` and `outages` of the `openflux.screening-result`, most severe outage first; rows for the sweep: `scale`, `status`, `loadMw`, `vmMin`, `vmMinBus`, `losses`, `overloads`, `iterations`; for maximum loading an object with `summary`, `buses` and `curve` of the `openflux.continuation-result`; for a load profile an object with `summary`, `worst_step`, `steps`, `branches` and `buses`, the last three as in the `openflux.series-result` |
| `runtime_ms` | Wall time of the run |
| `reproduce` | Free-text instructions |

The sweep scales all load P and Q and generator P set points by the same
factor in steps of `step` up to 3× or the first non-converged step.

## `openflux.corpus/v0`

`validation/corpus.json`, read by `openflux-validate`.

- `schema`, `description`
- `solver_options`: `tolerance_pu`, `max_iterations`, `initialization`, `rationale`
- `tolerances`: `ac` {`vm_pu`, `va_deg`, `p_mw`, `q_mvar`}, `dc` {`va_deg`,
  `p_mw`}, `cpf` {`lambda`, `vm_pu`, `va_deg`, `dvm`} (absolute), `rationale`
- `cases[]`: `id` (stable), `path` and `reference` (relative to
  `validation/`), `format` (`"matpower"`), `source` (with version/commit),
  `license` (SPDX), `tier` (`"core"`, which makes up the score, or
  `"difficult"`), `reason` (why the case is there; required outside `core`),
  `tags[]`

## `openflux.reference/v0`

`validation/references/<id>.json`, written only by
`validation/oracle/generate_references.py`.

- `schema`, `case_id`, `case_path`, `case_sha256` (SHA-256 of the case file;
  a mismatch makes the reference stale), `base_mva`
- `oracle`: `name` (`PYPOWER`), `version`, `numpy`, `python`, `options`
  (`pf_tol_pu`, `pf_max_it`, `enforce_q_lims`, `algorithm`)
- `conventions`: bus and branch order, generator aggregation
- `ac`, `dc`: `converged`, `oracle_runtime_s`, and if converged `bus` {`id[]`,
  `va_deg[]`, `pg_mw[]`, AC also `vm_pu[]`, `qg_mvar[]`} and `branch`
  {`pf_mw[]`, AC also `qf_mvar[]`, `pt_mw[]`, `qt_mvar[]`}; generator values
  are bus totals over in-service generators
- `cross_check`: informational pandapower result (`oracle`, `version`,
  `enforce_q_lims`, `conversion`, `conversion_adjustments` {rewrite: count},
  `converged`, `max_abs_vm_diff_pu`, `max_abs_va_diff_deg` or `error`)

## `openflux.reference-qlim/v0`

`validation/references/qlim/<id>.json`, written only by
`generate_references.py --set qlim`: the AC solution with generator reactive
limits enforced (MATPOWER `ENFORCE_Q_LIMS = 1`). Same fields as
`openflux.reference/v0` except that there is no `dc`, and `ac` additionally
has `passes` (Newton solves), and if converged `limited_generators`,
`pv_to_pq_buses[]` and `slack_bus[]` (final slack, external numbers), or
`reason` if not. `oracle.options.enforce_q_lims` is 1 and
`oracle.options.q_violation_mvar` 5e-6. `cross_check` runs pandapower with
`enforce_q_lims=True`; pandapower never moves the slack, so it differs where
MATPOWER does.

## `openflux.reference-cpf/v0`

`validation/references/cpf/<id>.json`, written only by
`generate_references.py --set cpf`: the maximum loading in both directions of
growth. Header fields as in `openflux.reference/v0`, then
`load_and_generation` and `load_only`, each with `converged`,
`oracle_runtime_s` and, if converged, `lambda_max`, `lambda_lower_bound`
(bisection), `iterations`, `residual`, `critical_bus` and `bus` {`id[]`,
`vm_pu[]`, `va_deg[]`, `dvm[]`} at the nose, otherwise `reason`.

## `openflux.validation-report/v0` and `openflux.validation-baseline/v0`

Report (`validation/reports/latest.json`, published as
`web/public/reports/validation.json` with an added `published_at`):
`format`, `score` (100 × passed / scored), `passed`, `scored`,
`formulations` {`ac`, `dc`, `ac-qlim`, `cpf`, `cpf-load`: `checks`, `scored`, `passed`, `failed`,
`both_nonconvergent`, `reference_nonconvergent`, `convergence_rate`,
`max_errors` {quantity: [value, location]}, `mean_solve_seconds`},
`other_tiers` {tier: `passed`, `scored`, `formulations`}, `tolerances`, `cases[]` {`id`, `buses`, `branches`, `load_seconds`,
`license`, `tier`, `reason`?, `cross_check`}, `checks[]` {`case`, `tier`, `formulation`, `status`,
`detail`?, `errors[]` {`quantity`, `max_abs_error`, `tolerance`,
`location`}, `iterations`?, `solve_seconds`, `peak_heap_bytes`}, `worst`
(five largest error/tolerance ratios), `slowest` (five slowest checks).

Check `status` values: `pass`, `mismatch`, `solver_failed`,
`harness_error` (scored) and `both_nonconvergent`,
`reference_nonconvergent` (not scored). `score`, `passed`, `scored`,
`formulations`, `worst` and `slowest` cover the `core` tier only; `cases` and
`checks` hold every tier.

Baseline (`validation/baseline.json`): `format`, `score`, `checks`
{`"<case>/<formulation>"`: status}.

## `openflux.bench-report/v0`

Written by `openflux-bench` (`benchmarks/results/latest.json`; baselines in
`benchmarks/`; published as `web/public/reports/benchmarks.json`).
`format`, `machine` {`os`, `arch`, `threads`}, `profile` (`release` or
`debug`), `cases[]` {`case`, `kind` (`corpus` or `synthetic`), `buses`,
`branches`, `ac_iterations`, `jacobian_dim`, `jacobian_nnz`, `phases[]`
{`phase`, `reps`, `median_s`, `min_s`, `peak_heap_bytes`}}.

## `openflux.backlog/v0`

See [backlog/README.md](../backlog/README.md).
