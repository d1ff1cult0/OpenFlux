//! pandapower nets, as `pandapower.to_json` writes them (`.json`).
//!
//! A net describes equipment (ohm per kilometre, short-circuit voltages, tap
//! positions, switches); this module does what `pandapower.runpp` does before
//! it solves, and builds the same per-unit network: buses joined by closed
//! switches become one, a line with one open end keeps its charging, a
//! three-winding transformer becomes a star, and iron losses become shunts.
//! Files of pandapower 2 and 3 are read. The formulas are in
//! `spec/formats.md`, "pandapower import".
//!
//! What a network cannot represent, such as a static var compensator, is an
//! error and not a note, because results without it would be wrong.

use std::collections::{BTreeMap, HashMap};

use serde_json::{Map, Value};

use openflux_core::BusId;
use openflux_solver::solve_dc;

use crate::json::{self, BranchDoc, BusDoc, GenDoc, KindDoc, LoadDoc, NetworkDoc, ShuntDoc};
use crate::{Import, IoError};

/// Tables of elements that take part in `runpp` and have no counterpart here.
const UNSUPPORTED: [&str; 10] = [
    "svc",
    "tcsc",
    "ssc",
    "vsc",
    "vsc_stacked",
    "vsc_bipolar",
    "b2b_vsc",
    "line_dc",
    "source_dc",
    "load_dc",
];
/// pandapower's way to write "no limit", in kA and in MVA or MVAr.
const UNLIMITED_KA: f64 = 9e4;
const UNLIMITED: f64 = 1e8;

/// Whether the text of a `.json` file is a pandapower net.
pub fn is_net(text: &str) -> bool {
    // In any other document the quotes of a class would be escaped. Version 1
    // wrote the tables alone, which `parse` refuses with advice.
    (text.contains("\"_class\"") && text.contains("\"pandapowerNet\""))
        || (text.contains("\"ext_grid\":") && text.contains("\"bus\":"))
}

fn unsupported(message: impl Into<String>) -> IoError {
    IoError::Unsupported(message.into())
}

/// Replaces `NaN` and `Infinity`, which Python writes and JSON does not have, by `null`.
fn without_nan(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    let mut in_string = false;
    while let Some(c) = rest.chars().next() {
        if in_string {
            let end = rest.find(['"', '\\']).unwrap_or(rest.len());
            if rest[end..].starts_with('\\') {
                let escaped = rest[end + 1..].chars().next().map_or(0, char::len_utf8);
                out.push_str(&rest[..end + 1 + escaped]);
                rest = &rest[end + 1 + escaped..];
            } else {
                let end = (end + 1).min(rest.len());
                out.push_str(&rest[..end]);
                rest = &rest[end..];
                in_string = false;
            }
            continue;
        }
        if let Some(word) = ["NaN", "Infinity", "-Infinity"]
            .iter()
            .find(|w| rest.starts_with(**w))
        {
            out.push_str("null");
            rest = &rest[word.len()..];
            continue;
        }
        in_string = c == '"';
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }
    out
}

/// A table of the net: a pandas `DataFrame` in the "split" orientation.
#[derive(Default)]
struct Table {
    name: &'static str,
    index: Vec<i64>,
    columns: HashMap<String, usize>,
    data: Vec<Vec<Value>>,
}

impl Table {
    fn read(net: &Map<String, Value>, name: &'static str) -> Result<Self, IoError> {
        let mut table = Self {
            name,
            ..Self::default()
        };
        let Some(frame) = net.get(name) else {
            return Ok(table);
        };
        let content = frame.get("_object").unwrap_or(frame);
        let parsed;
        let content = match content {
            Value::String(text) => {
                parsed = serde_json::from_str::<Value>(text)
                    .or_else(|_| serde_json::from_str(&without_nan(text)))?;
                &parsed
            }
            other => other,
        };
        let list = |key: &str| content.get(key).and_then(Value::as_array);
        let (Some(columns), Some(index), Some(data)) =
            (list("columns"), list("index"), list("data"))
        else {
            // Tables without rows are written in several ways.
            if content.as_object().is_none_or(Map::is_empty) {
                return Ok(table);
            }
            return Err(unsupported(format!(
                "the table {name} of this pandapower file is not in the form that pandapower 2 and 3 write. \
                 Open the file with pandapower.from_json and save it again with pandapower.to_json"
            )));
        };
        for (k, column) in columns.iter().enumerate() {
            if let Some(column) = column.as_str() {
                table.columns.insert(column.to_owned(), k);
            }
        }
        let whole = |row: &Value| row.as_array().is_none_or(|r| r.len() == columns.len());
        if index.len() != data.len() || !data.iter().all(whole) {
            return Err(unsupported(format!(
                "the table {name} of this pandapower file lacks values: it has {} rows with {} columns, and not as many values",
                index.len(),
                columns.len()
            )));
        }
        for (row, id) in data.iter().zip(index) {
            let (Some(id), Some(row)) = (id.as_i64(), row.as_array()) else {
                return Err(unsupported(format!(
                    "the table {name} of this pandapower file has the row {id}, which is not a number"
                )));
            };
            table.index.push(id);
            table.data.push(row.clone());
        }
        Ok(table)
    }

    fn has(&self, column: &str) -> bool {
        self.columns.contains_key(column)
    }

    fn rows(&self) -> impl Iterator<Item = Row<'_>> {
        (0..self.index.len()).map(|at| Row { table: self, at })
    }
}

/// A row of a table.
#[derive(Clone, Copy)]
struct Row<'a> {
    table: &'a Table,
    at: usize,
}

impl Row<'_> {
    fn id(&self) -> i64 {
        self.table.index[self.at]
    }

    fn what(&self) -> String {
        format!("{} {}", self.table.name, self.id())
    }

    fn value(&self, column: &str) -> Option<&Value> {
        let column = *self.table.columns.get(column)?;
        self.table.data[self.at]
            .get(column)
            .filter(|v| !v.is_null())
    }

    /// The number in a column, if the column exists and has one here.
    fn get(&self, column: &str) -> Option<f64> {
        match self.value(column)? {
            Value::Bool(b) => Some(f64::from(u8::from(*b))),
            other => other.as_f64(),
        }
    }

    fn or(&self, column: &str, default: f64) -> f64 {
        self.get(column).unwrap_or(default)
    }

    /// A number without which the element cannot be calculated.
    fn need(&self, column: &str) -> Result<f64, IoError> {
        self.get(column)
            .ok_or_else(|| unsupported(format!("{} has no {column}", self.what())))
    }

    fn text(&self, column: &str) -> &str {
        self.value(column).and_then(Value::as_str).unwrap_or("")
    }

    fn flag(&self, column: &str, default: bool) -> bool {
        self.get(column).map_or(default, |v| v != 0.0)
    }

    fn on(&self) -> bool {
        self.flag("in_service", true)
    }

    fn bus(&self, column: &str) -> Result<i64, IoError> {
        let at = self.get(column).ok_or_else(|| {
            unsupported(format!(
                "{} has no {column}. In a net made from a CIM or CGMES model the boundary files were \
                 probably left out: give them to from_cim together with the model",
                self.what()
            ))
        })?;
        #[expect(clippy::cast_possible_truncation, reason = "a row number of a table")]
        Ok(at as i64)
    }
}

/// The options of `runpp` that change the network. A net can carry its own.
struct Options {
    pi_model: bool,
    losses: String,
    angles: bool,
    voltage_dependent: bool,
    neglect_open: bool,
    rx_ratio: f64,
}

impl Options {
    fn read(net: &Map<String, Value>, notes: &mut Vec<String>) -> Self {
        let empty = Map::new();
        let stored = net
            .get("user_pf_options")
            .and_then(Value::as_object)
            .unwrap_or(&empty);
        let flag =
            |key: &str, default: bool| stored.get(key).and_then(Value::as_bool).unwrap_or(default);
        let text = |key: &str| stored.get(key).and_then(Value::as_str);
        let ignored: Vec<&str> = [
            "enforce_q_lims",
            "enforce_p_lims",
            "distributed_slack",
            "run_control",
            "tdpf",
            "consider_line_temperature",
        ]
        .into_iter()
        .filter(|key| flag(key, false))
        .collect();
        if !ignored.is_empty() {
            notes.push(format!(
                "options of runpp stored in the net that are not used: {}",
                ignored.join(", ")
            ));
        }
        Self {
            pi_model: text("trafo_model") == Some("pi"),
            losses: text("trafo3w_losses").unwrap_or("hv").to_lowercase(),
            angles: flag("calculate_voltage_angles", true),
            voltage_dependent: flag("voltage_depend_loads", true),
            neglect_open: flag("neglect_open_switch_branches", false),
            rx_ratio: stored
                .get("switch_rx_ratio")
                .and_then(Value::as_f64)
                .unwrap_or(2.0),
        }
    }
}

/// What pandapower knows of a tap changer after its tables are read.
struct Tap {
    /// 1 on the high-voltage side, -1 on the other.
    direction: f64,
    ideal: bool,
    /// Steps from the neutral position.
    steps: f64,
    percent: f64,
    degree: f64,
    /// The ratio and the angle in degrees at this position, if a table has them.
    tabular: Option<(f64, f64)>,
}

/// The row of `tables` for the position of `r`, if it has a table (pandapower 3).
/// Without a row for the position pandapower calculates with ones; that is refused here.
fn characteristic<'a>(
    tables: &'a Table,
    r: &Row<'_>,
    flag: &str,
    position: &str,
) -> Result<Option<Row<'a>>, IoError> {
    if !r.on() || !r.flag(flag, false) {
        return Ok(None);
    }
    let (id, step) = (r.need("id_characteristic_table")?, r.need(position)?);
    let row = tables
        .rows()
        .find(|t| t.get("id_characteristic") == Some(id) && t.get("step") == Some(step));
    row.map(Some).ok_or_else(|| {
        unsupported(format!(
            "{} has {position} {step}, and number {id} of {} has no row for it",
            r.what(),
            tables.name
        ))
    })
}

impl Tap {
    /// The tap changer of a transformer whose table has this row for its position.
    fn from_table(r: &Row<'_>, row: &Row<'_>) -> Result<Option<Self>, IoError> {
        let direction = match r.text("tap_side") {
            "" => return Ok(None),
            "hv" => 1.0,
            _ => -1.0,
        };
        Ok(Some(Self {
            direction,
            ideal: false,
            steps: 0.0,
            percent: 0.0,
            degree: 0.0,
            tabular: Some((row.need("voltage_ratio")?, row.need("angle_deg")?)),
        }))
    }

    /// The tap changer `""` or `"2"` of a transformer. `None` if it has no
    /// effect; `idle` counts those that are away from neutral all the same.
    fn read(row: Row<'_>, which: &str, idle: &mut usize) -> Option<Self> {
        let column = |name: &str| format!("tap{which}_{name}");
        let steps = row.get(&column("pos"))? - row.or(&column("neutral"), 0.0);
        let percent = row.or(&column("step_percent"), 0.0);
        let degree = row.or(&column("step_degree"), 0.0);
        let ideal = if row.table.has(&column("changer_type")) {
            match row.text(&column("changer_type")) {
                "Ideal" => true,
                "Ratio" | "Symmetrical" => false,
                _ => {
                    if steps != 0.0 && (percent != 0.0 || degree != 0.0) {
                        *idle += 1;
                    }
                    return None;
                }
            }
        } else {
            // Before pandapower 3 a column said which ones shift the phase only.
            row.flag(&column("phase_shifter"), false) || percent == 0.0
        };
        Some(Self {
            direction: if row.text(&column("side")) == "hv" {
                1.0
            } else if row.text(&column("side")).is_empty() {
                return None;
            } else {
                -1.0
            },
            ideal,
            steps,
            percent,
            degree,
            tabular: None,
        })
    }

    /// Applies the tap to the rated voltages, and returns its phase shift in degrees.
    fn apply(&self, hv: &mut f64, lv: &mut f64) -> f64 {
        if let Some((ratio, angle)) = self.tabular {
            *(if self.direction > 0.0 { hv } else { lv }) *= ratio;
            return self.direction * angle;
        }
        if self.ideal {
            return self.direction
                * if self.degree == 0.0 {
                    2.0 * (self.steps * self.percent / 200.0).asin().to_degrees()
                } else {
                    self.steps * self.degree
                };
        }
        let rated = if self.direction > 0.0 { hv } else { lv };
        let added = *rated * self.steps * self.percent / 100.0;
        let angle = self.degree.to_radians();
        let (along, across) = (*rated + added * angle.cos(), added * angle.sin());
        *rated = along.hypot(across);
        (self.direction * across / along).atan().to_degrees()
    }
}

/// A transformer with two windings, or one leg of the star of three.
struct Transformer {
    hv_kv: f64,
    lv_kv: f64,
    shift_deg: f64,
    sn_mva: f64,
    vk_percent: f64,
    vkr_percent: f64,
    pfe_kw: f64,
    i0_percent: f64,
    parallel: f64,
    /// Parts of the leakage resistance and reactance on the high-voltage side.
    r_part: f64,
    x_part: f64,
    taps: Vec<Tap>,
}

/// A bus to which an end of a branch goes: that of a pandapower index, or an added one.
#[derive(Clone, Copy)]
enum End {
    Bus(i64),
    Added(usize),
    /// An open switch, at a bus of this pandapower index.
    Open(i64),
    /// A bus out of service, which leaves a line connected at its other end.
    Off(i64),
}

struct Builder {
    base: f64,
    options: Options,
    doc: NetworkDoc,
    /// Place in `doc.buses` of every bus of the net.
    place: HashMap<i64, usize>,
    /// Buses out of service.
    off: Vec<bool>,
    next_id: u64,
    /// Where the buses are, if the net says so.
    known: HashMap<usize, Point>,
    /// Added buses at an open switch, and where the bus on its other side is.
    toward: HashMap<usize, Point>,
    open_ends: usize,
    /// Branches with both ends at one bus.
    loops: usize,
}

impl Builder {
    fn at(&self, bus: i64, what: &str) -> Result<usize, IoError> {
        self.place
            .get(&bus)
            .copied()
            .ok_or_else(|| unsupported(format!("{what} refers to bus {bus}, which does not exist")))
    }

    fn id(&self, place: usize) -> u64 {
        self.doc.buses[place].id
    }

    fn kv(&self, place: usize) -> f64 {
        self.doc.buses[place].base_kv
    }

    fn add_bus(&mut self, name: String, base_kv: f64) -> usize {
        let id = self.next_id;
        self.next_id += 1;
        self.doc.buses.push(bus(id, Some(name), base_kv));
        self.off.push(false);
        self.doc.buses.len() - 1
    }

    fn shunt(&mut self, place: usize, g_mw: f64, b_mvar: f64, in_service: bool) {
        if g_mw != 0.0 || b_mvar != 0.0 {
            self.doc.shunts.push(ShuntDoc {
                bus: self.id(place),
                g_mw,
                b_mvar,
                in_service,
            });
        }
    }

    fn load(&mut self, place: usize, p_mw: f64, q_mvar: f64, in_service: bool) {
        self.doc.loads.push(LoadDoc {
            bus: self.id(place),
            id: None,
            p_mw,
            q_mvar,
            const_z_p_percent: 0.0,
            const_i_p_percent: 0.0,
            const_z_q_percent: 0.0,
            const_i_q_percent: 0.0,
            in_service,
        });
    }

    /// Adds a branch. The admittances `(g, b)` in per unit stand at its two ends,
    /// behind the tap at the first; the equal part of `b` becomes its charging.
    fn branch(
        &mut self,
        mut branch: BranchDoc,
        ends: [End; 2],
        [from, to]: [(f64, f64); 2],
        what: &str,
    ) -> Result<(), IoError> {
        // A branch with both ends open, or that hangs on nothing, has no current.
        let switched = |e: &End| matches!(e, End::Open(_));
        let open = |e: &End| matches!(e, End::Open(_) | End::Off(_));
        if ends.iter().all(open) || (self.options.neglect_open && ends.iter().any(switched)) {
            branch.in_service = false;
        }
        let mut places = [0; 2];
        for (place, end) in places.iter_mut().zip(ends) {
            *place = match end {
                End::Bus(b) => self.at(b, what)?,
                End::Added(place) => place,
                End::Open(b) | End::Off(b) => {
                    let at = self.at(b, what)?;
                    if branch.in_service {
                        self.open_ends += 1;
                        let kv = self.kv(at);
                        let added = self.add_bus(format!("open end of {what}"), kv);
                        if let Some(&there) = self.known.get(&at) {
                            self.toward.insert(added, there);
                        }
                        added
                    } else {
                        at
                    }
                }
            };
        }
        if places.iter().any(|&p| self.off[p]) {
            branch.in_service = false;
        }
        branch.from = self.id(places[0]);
        branch.to = self.id(places[1]);
        branch.b_pu = 2.0 * from.1;
        let tap = branch.tap_ratio * branch.tap_ratio;
        if branch.in_service {
            self.shunt(places[0], self.base * from.0 / tap, 0.0, true);
            let b_to = to.1 - from.1;
            self.shunt(places[1], self.base * to.0, self.base * b_to, true);
        }
        if places[0] == places[1] {
            // Closed switches join its ends. What it still draws is a shunt: its charging, and
            // the current that a tap drives around.
            self.loops += 1;
            if branch.in_service {
                let ratio = branch.tap_ratio;
                let around =
                    1.0 + 1.0 / tap - 2.0 * branch.phase_shift_deg.to_radians().cos() / ratio;
                let y = divide((around, 0.0), (branch.r_pu, branch.x_pu));
                let b = y.1 + branch.b_pu / 2.0 * (1.0 + 1.0 / tap);
                self.shunt(places[0], self.base * y.0, self.base * b, true);
            }
            return Ok(());
        }
        self.doc.branches.push(branch);
        Ok(())
    }

    /// Resistance, reactance and the shunt admittances at both ends, and the
    /// ratio and phase shift, all in per unit of the two buses.
    fn transformer(
        &mut self,
        t: &Transformer,
        ends: [End; 2],
        rate: f64,
        limit: f64,
        in_service: bool,
        what: &str,
    ) -> Result<(), IoError> {
        let kv = |this: &Self, end: End| match end {
            End::Bus(b) | End::Open(b) | End::Off(b) => this.at(b, what).map(|p| this.kv(p)),
            End::Added(p) => Ok(this.kv(p)),
        };
        let (bus_hv, bus_lv) = (kv(self, ends[0])?, kv(self, ends[1])?);
        let (mut hv, mut lv) = (t.hv_kv, t.lv_kv);
        let mut shift = if self.options.angles {
            t.shift_deg
        } else {
            0.0
        };
        for tap in &t.taps {
            if tap.ideal && tap.percent != 0.0 && tap.degree != 0.0 {
                return Err(unsupported(format!(
                    "{what} is an ideal phase shifter with both a step in percent and one in degrees"
                )));
            }
            shift += tap.apply(&mut hv, &mut lv);
        }
        let to_pu = (lv / bus_lv).powi(2) * self.base / t.sn_mva / 100.0 / t.parallel;
        let z = t.vk_percent * to_pu;
        let mut r = t.vkr_percent * to_pu;
        let mut x = (z * z - r * r).max(0.0).sqrt().copysign(z);
        let pfe = t.pfe_kw * 1e-3;
        let magnetizing = ((t.i0_percent / 100.0 * t.sn_mva).powi(2) - pfe * pfe)
            .max(0.0)
            .sqrt();
        let y = t.parallel * (bus_lv / lv).powi(2) / self.base;
        let (g, b) = (pfe * y, -magnetizing * y);
        let mut sides = [(g / 2.0, b / 2.0); 2];
        if !self.options.pi_model && (g != 0.0 || b != 0.0) {
            // The magnetizing branch stands in the middle of the leakage
            // impedance; from star to delta.
            let za = (r * t.r_part, x * t.x_part);
            let zb = (r * (1.0 - t.r_part), x * (1.0 - t.x_part));
            let zc = divide((1.0, 0.0), (g, b));
            let sum = add(add(multiply(za, zb), multiply(za, zc)), multiply(zb, zc));
            (r, x) = divide(sum, zc);
            sides = [divide(zb, sum), divide(za, sum)];
        }
        let branch = BranchDoc {
            tap_ratio: (hv / lv) / (bus_hv / bus_lv),
            phase_shift_deg: shift,
            ..branch("transformer", r, x, rate, limit, in_service)
        };
        self.branch(branch, ends, sides, what)
    }
}

type Complex = (f64, f64);
/// East and north, or x and y upwards.
type Point = [f64; 2];

fn add(a: Complex, b: Complex) -> Complex {
    (a.0 + b.0, a.1 + b.1)
}

fn multiply(a: Complex, b: Complex) -> Complex {
    (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0)
}

fn divide(a: Complex, b: Complex) -> Complex {
    let d = b.0 * b.0 + b.1 * b.1;
    ((a.0 * b.0 + a.1 * b.1) / d, (a.1 * b.0 - a.0 * b.1) / d)
}

fn bus(id: u64, name: Option<String>, base_kv: f64) -> BusDoc {
    BusDoc {
        id,
        name,
        kind: KindDoc::Pq,
        base_kv,
        vm_pu: 1.0,
        va_deg: 0.0,
        vm_min_pu: 0.9,
        vm_max_pu: 1.1,
        area: 1,
        zone: 1,
    }
}

fn branch(kind: &str, r_pu: f64, x_pu: f64, rate: f64, limit: f64, on: bool) -> BranchDoc {
    BranchDoc {
        from: 0,
        to: 0,
        id: None,
        kind: Some(kind.to_owned()),
        r_pu,
        x_pu,
        b_pu: 0.0,
        tap_ratio: 1.0,
        phase_shift_deg: 0.0,
        rate_a_mva: (rate > 0.0 && rate < UNLIMITED).then_some(rate),
        rate_b_mva: None,
        rate_c_mva: None,
        max_loading_percent: if limit > 0.0 { limit } else { 100.0 },
        in_service: on,
    }
}

fn count(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

/// Lowest number of the group a bus is in.
fn root(group: &mut BTreeMap<i64, i64>, bus: i64) -> i64 {
    let mut top = bus;
    while let Some(&up) = group.get(&top).filter(|&&up| up != top) {
        top = up;
    }
    let mut at = bus;
    while let Some(up) = group.insert(at, top).filter(|&up| up != at) {
        at = up;
    }
    top
}

/// Reads a net written by `pandapower.to_json`; `name` is used if it has none.
pub fn parse(text: &str, name: &str) -> Result<Import, IoError> {
    let file: Value = serde_json::from_str(text)
        .or_else(|error| serde_json::from_str(&without_nan(text)).map_err(|_| error))?;
    // Before version 2.1 the net was JSON text inside JSON.
    let inner = match file.get("_object") {
        Some(Value::String(text)) => serde_json::from_str(text)
            .or_else(|error| serde_json::from_str(&without_nan(text)).map_err(|_| error))?,
        _ => Value::Null,
    };
    let net = inner
        .as_object()
        .or_else(|| file.get("_object").and_then(Value::as_object))
        .ok_or_else(|| {
            unsupported(
                "this file is not in the form that pandapower 2 and 3 write. Open it with \
                 pandapower.from_json and save it again with pandapower.to_json",
            )
        })?;
    let mut notes = Vec::new();

    let mut missing = Vec::new();
    for name in UNSUPPORTED {
        let n = Table::read(net, name)?.rows().filter(Row::on).count();
        if n > 0 {
            missing.push(format!("{n} {name}"));
        }
    }
    for (name, column, what) in [
        (
            "trafo",
            "tap_dependent_impedance",
            "with an impedance that depends on the tap",
        ),
        (
            "trafo3w",
            "tap_dependent_impedance",
            "with an impedance that depends on the tap",
        ),
    ] {
        let table = Table::read(net, name)?;
        // pandapower 3 has tap tables instead, and leaves the older column unread.
        if column == "tap_dependent_impedance" && table.has("tap_dependency_table") {
            continue;
        }
        let n = table
            .rows()
            .filter(|r| r.on() && r.flag(column, false))
            .count();
        if n > 0 {
            missing.push(format!("{n} {name} {what}"));
        }
    }
    let impedances = Table::read(net, "impedance")?;
    let uneven = |r: &Row<'_>| {
        r.on() && (r.get("rft_pu") != r.get("rtf_pu") || r.get("xft_pu") != r.get("xtf_pu"))
    };
    let n = impedances.rows().filter(uneven).count();
    if n > 0 {
        missing.push(format!("{n} impedance that differs in the two directions"));
    }
    if !missing.is_empty() {
        return Err(unsupported(format!(
            "this pandapower net has elements that OpenFlux cannot represent: {}. \
             Take them out of service in pandapower to open the rest",
            missing.join(", ")
        )));
    }

    let options = Options::read(net, &mut notes);
    let base = net.get("sn_mva").and_then(Value::as_f64).unwrap_or(1.0);
    let f_hz = net.get("f_hz").and_then(Value::as_f64).unwrap_or(50.0);
    let own_name = net.get("name").and_then(Value::as_str).unwrap_or("");
    let mut b = Builder {
        base,
        options,
        doc: NetworkDoc {
            format: json::FORMAT.to_owned(),
            version: json::VERSION,
            name: if own_name.trim().is_empty() {
                name
            } else {
                own_name
            }
            .to_owned(),
            base_mva: base,
            frequency_hz: Some(f_hz),
            buses: Vec::new(),
            branches: Vec::new(),
            generators: Vec::new(),
            loads: Vec::new(),
            shunts: Vec::new(),
        },
        place: HashMap::new(),
        off: Vec::new(),
        next_id: 0,
        known: HashMap::new(),
        toward: HashMap::new(),
        open_ends: 0,
        loops: 0,
    };

    let switches = Table::read(net, "switch")?;
    let ext_grids = Table::read(net, "ext_grid")?;
    let gens = Table::read(net, "gen")?;
    read_buses(&mut b, net, &switches, [&ext_grids, &gens], &mut notes)?;
    read_sources(&mut b, net, &ext_grids, &gens)?;
    if !b.doc.buses.iter().any(|b| b.kind == KindDoc::Slack) {
        return Err(unsupported(
            "this pandapower net has no external grid in service, and no generator with slack=True",
        ));
    }
    read_branches(&mut b, net, &switches, &impedances, &mut notes)?;
    read_injections(&mut b, net, &mut notes)?;
    if b.open_ends > 0 {
        notes.push(format!(
            "{} with one open end: a bus is added there, so that their charging counts",
            count(b.open_ends, "branch", "branches")
        ));
    }
    if b.loops > 0 {
        notes.push(format!(
            "{} left out, because closed switches join the two ends",
            count(b.loops, "branch is", "branches are")
        ));
    }
    let dead = switch_off_dead_areas(&mut b);
    if dead > 0 {
        notes.push(format!(
            "{} without a connection to an external grid, or out of service",
            count(dead, "bus", "buses")
        ));
    }
    let controllers = Table::read(net, "controller")?
        .rows()
        .filter(Row::on)
        .count();
    if controllers > 0 {
        notes.push(format!(
            "{} not run: taps and set points are as in the file, as in runpp without run_control",
            count(controllers, "controller is", "controllers are")
        ));
    }

    let mut network = json::from_doc(&b.doc)?;
    // Start as runpp does: from the mean of the voltage set points, and from the
    // angles of the DC power flow, for transformers shift the phase by up to 180 degrees.
    let set: Vec<f64> = [&ext_grids, &gens]
        .into_iter()
        .flat_map(Table::rows)
        .filter(Row::on)
        .map(|r| r.or("vm_pu", 1.0))
        .collect();
    #[expect(clippy::cast_precision_loss, reason = "a number of generators")]
    let start = set.iter().sum::<f64>() / set.len() as f64;
    if start > 0.0 {
        for i in 0..network.buses().len() {
            network.update_bus(BusId::new(i), |b| b.vm_init_pu = start);
        }
    }
    if let Ok(solution) = solve_dc(&network) {
        for (i, va) in solution.va_rad.into_iter().enumerate() {
            network.update_bus(BusId::new(i), |b| b.va_init_rad = va);
        }
    }
    Ok(Import {
        network,
        notes,
        places: places(&b),
    })
}

/// The coordinates in a GeoJSON point, which is how pandapower 3 keeps them.
fn geo_point(text: &str) -> Option<Point> {
    let point: Value = serde_json::from_str(text).ok()?;
    let at = point.get("coordinates")?;
    let point = [at.get(0)?.as_f64()?, at.get(1)?.as_f64()?];
    (point.iter().all(|v| v.is_finite())).then_some(point)
}

/// Places for all buses from the coordinates of some, or `None` if there are
/// too few for that. A bus at an open switch lies on its line, just before the
/// bus on the other side; any other goes between its neighbours, or next to
/// one. The same as `from_coordinates` in the Python package.
fn places(b: &Builder) -> Option<Vec<Point>> {
    let all: Vec<Point> = b.known.values().chain(b.toward.values()).copied().collect();
    let first = *all.first()?;
    if b.known.len() < 2 || all.iter().all(|p| *p == first) {
        return None;
    }
    // Coordinates that are all degrees count as longitude and latitude.
    let degrees = all
        .iter()
        .all(|p| p[0].abs() <= 180.0 && p[1].abs() <= 85.0);
    #[expect(clippy::cast_precision_loss, reason = "a number of buses")]
    let mean = |v: &mut dyn Iterator<Item = f64>, n: usize| v.sum::<f64>() / n as f64;
    let narrower = if degrees {
        mean(&mut all.iter().map(|p| p[1]), all.len())
            .to_radians()
            .cos()
    } else {
        1.0
    };
    let map = |p: &Point| [p[0] * narrower, p[1]];

    let number: HashMap<u64, usize> = b.doc.buses.iter().map(|x| x.id).zip(0..).collect();
    let mut near = vec![Vec::new(); b.doc.buses.len()];
    for line in &b.doc.branches {
        let (from, to) = (number[&line.from], number[&line.to]);
        near[from].push(to);
        near[to].push(from);
    }
    for list in &mut near {
        list.sort_unstable();
        list.dedup();
    }
    let mut at: Vec<Option<Point>> = (0..near.len()).map(|k| b.known.get(&k).map(map)).collect();
    let mut lengths: Vec<f64> = b
        .doc
        .branches
        .iter()
        .filter_map(|l| {
            let (a, b) = (at[number[&l.from]]?, at[number[&l.to]]?);
            Some((a[0] - b[0]).hypot(a[1] - b[1]))
        })
        .filter(|&length| length > 0.0)
        .collect();
    lengths.sort_unstable_by(f64::total_cmp);
    let extent = all
        .iter()
        .fold(0f64, |m, p| m.max((p[0] - first[0]).hypot(p[1] - first[1])));
    let aside = 0.4
        * lengths
            .get(lengths.len() / 2)
            .copied()
            .unwrap_or(0.05 * extent);
    while at.iter().any(Option::is_none) {
        let mut found = Vec::new();
        for (k, bus) in (0..at.len()).filter(|&k| at[k].is_none()).enumerate() {
            let beside: Vec<Point> = near[bus].iter().filter_map(|&n| at[n]).collect();
            if beside.is_empty() {
                continue;
            }
            let mut p = [0, 1].map(|i| mean(&mut beside.iter().map(|p| p[i]), beside.len()));
            if let Some(end) = b.toward.get(&bus).map(map) {
                p = [0, 1].map(|i| p[i] + 0.8 * (end[i] - p[i]));
            } else if beside.len() == 1 {
                // Directions that differ from bus to bus: the golden angle.
                #[expect(clippy::cast_precision_loss, reason = "a number of buses")]
                let (sin, cos) = (k as f64 * 2.399_963).sin_cos();
                p = [p[0] + aside * cos, p[1] + aside * sin];
            }
            found.push((bus, p));
        }
        if found.is_empty() {
            return None;
        }
        for (bus, p) in found {
            at[bus] = Some(p);
        }
    }
    at.into_iter().collect()
}

/// Buses, with those that closed switches join made one.
fn read_buses(
    b: &mut Builder,
    net: &Map<String, Value>,
    switches: &Table,
    sources: [&Table; 2],
    notes: &mut Vec<String>,
) -> Result<(), IoError> {
    let buses = Table::read(net, "bus")?;
    if buses.index.is_empty() {
        return Err(unsupported("this pandapower net has no buses"));
    }
    let mut group: BTreeMap<i64, i64> = buses
        .rows()
        .filter(Row::on)
        .map(|r| (r.id(), r.id()))
        .collect();
    for s in switches.rows() {
        if s.text("et") != "b" || !s.flag("closed", true) || s.or("z_ohm", 0.0) > 0.0 {
            continue;
        }
        let (one, other) = (s.bus("bus")?, s.bus("element")?);
        if group.contains_key(&one) && group.contains_key(&other) {
            let (one, other) = (root(&mut group, one), root(&mut group, other));
            group.insert(one.max(other), one.min(other));
        }
    }
    let geodata = Table::read(net, "bus_geodata")?;
    let older: HashMap<i64, Point> = geodata
        .rows()
        .filter_map(|r| Some((r.id(), [r.get("x")?, r.get("y")?])))
        .collect();
    // Base voltage of a group is that of its bus with a source, as in pandapower.
    let mut source_kv: HashMap<i64, f64> = HashMap::new();
    let kv: HashMap<i64, f64> = buses
        .rows()
        .map(|r| Ok((r.id(), r.need("vn_kv")?)))
        .collect::<Result<_, IoError>>()?;
    for r in sources.iter().flat_map(|t| t.rows()).filter(Row::on) {
        let at = r.bus("bus")?;
        if let (true, Some(&kv)) = (group.contains_key(&at), kv.get(&at)) {
            source_kv.entry(root(&mut group, at)).or_insert(kv);
        }
    }
    let mut order: Vec<usize> = (0..buses.index.len()).collect();
    order.sort_by_key(|&k| buses.index[k]);
    let mut limits: Vec<[Option<f64>; 2]> = Vec::new();
    for at in order {
        let row = Row { table: &buses, at };
        let id = row.id();
        let number = u64::try_from(id)
            .map_err(|_| unsupported(format!("bus {id} has a negative number")))?;
        let on = group.contains_key(&id);
        let first = if on { root(&mut group, id) } else { id };
        let place = if first == id {
            let name = Some(row.text("name").trim().to_owned()).filter(|n| !n.is_empty());
            let kv = source_kv.get(&id).copied().unwrap_or(kv[&id]);
            b.doc.buses.push(bus(number, name, kv));
            b.off.push(!on);
            limits.push([None; 2]);
            b.doc.buses.len() - 1
        } else {
            b.place[&first]
        };
        b.place.insert(id, place);
        if let Some(point) = geo_point(row.text("geo")).or_else(|| older.get(&id).copied()) {
            b.known.entry(place).or_insert(point);
        }
        b.next_id = b.next_id.max(number + 1);
        // Of joined buses the tightest limits count.
        let [low, high] = &mut limits[place];
        if let Some(v) = row.get("min_vm_pu") {
            *low = Some(low.map_or(v, |l| l.max(v)));
        }
        if let Some(v) = row.get("max_vm_pu") {
            *high = Some(high.map_or(v, |h| h.min(v)));
        }
    }
    let joined = buses.index.len() - b.doc.buses.len();
    if joined > 0 {
        notes.push(format!(
            "{} joined with another by closed switches; each group has the lowest of their numbers",
            count(joined, "bus is", "buses are")
        ));
    }
    let mut without = 0;
    for (doc, [low, high]) in b.doc.buses.iter_mut().zip(limits) {
        without += usize::from(low.is_none() || high.is_none());
        doc.vm_min_pu = low.unwrap_or(doc.vm_min_pu);
        doc.vm_max_pu = high.unwrap_or(doc.vm_max_pu);
    }
    if without > 0 {
        notes.push(format!(
            "{} without a voltage limit in the net, for which studies use 0.9 to 1.1 pu",
            count(without, "bus", "buses")
        ));
    }
    Ok(())
}

/// External grids, generators and DC lines: everything that holds a voltage.
fn read_sources(
    b: &mut Builder,
    net: &Map<String, Value>,
    ext_grids: &Table,
    gens: &Table,
) -> Result<(), IoError> {
    let source = |b: &mut Builder, place: usize, p_mw: f64, vm: f64, on: bool| {
        if on && !b.off[place] && b.doc.buses[place].kind == KindDoc::Pq {
            b.doc.buses[place].kind = KindDoc::Pv;
        }
        let doc = GenDoc {
            bus: b.id(place),
            id: None,
            p_mw,
            q_mvar: 0.0,
            vm_setpoint_pu: vm,
            q_min_mvar: None,
            q_max_mvar: None,
            p_min_mw: None,
            p_max_mw: None,
            in_service: on,
        };
        b.doc.generators.push(doc);
    };
    let limit = |r: &Row<'_>, column: &str| r.get(column).filter(|v| v.abs() < UNLIMITED);
    for r in ext_grids.rows() {
        let at = b.at(r.bus("bus")?, &r.what())?;
        source(b, at, 0.0, r.or("vm_pu", 1.0), r.on());
        if r.on() && !b.off[at] {
            b.doc.buses[at].kind = KindDoc::Slack;
            if b.options.angles {
                b.doc.buses[at].va_deg = r.or("va_degree", 0.0);
            }
        }
    }
    for r in gens.rows() {
        let at = b.at(r.bus("bus")?, &r.what())?;
        let p = r.need("p_mw")? * r.or("scaling", 1.0);
        source(b, at, p, r.or("vm_pu", 1.0), r.on());
        if r.on() && !b.off[at] && r.flag("slack", false) {
            b.doc.buses[at].kind = KindDoc::Slack;
        }
        let doc = b.doc.generators.last_mut().expect("just added");
        doc.p_min_mw = limit(&r, "min_p_mw");
        doc.p_max_mw = limit(&r, "max_p_mw");
        doc.q_min_mvar = limit(&r, "min_q_mvar");
        doc.q_max_mvar = limit(&r, "max_q_mvar");
    }
    for r in Table::read(net, "dcline")?.rows() {
        let p = r.need("p_mw")?;
        let arrives = p.abs() * (1.0 - r.or("loss_percent", 0.0) / 100.0) - r.or("loss_mw", 0.0);
        let (from, to) = if p > 0.0 { (-p, arrives) } else { (arrives, p) };
        for (side, p) in [("to", to), ("from", from)] {
            let at = b.at(r.bus(&format!("{side}_bus"))?, &r.what())?;
            source(b, at, p, r.or(&format!("vm_{side}_pu"), 1.0), r.on());
            // What it transfers is a set point: it does not make up for lost generation.
            let doc = b.doc.generators.last_mut().expect("just added");
            doc.p_min_mw = Some(p);
            doc.p_max_mw = Some(p);
            doc.q_min_mvar = limit(&r, &format!("min_q_{side}_mvar"));
            doc.q_max_mvar = limit(&r, &format!("max_q_{side}_mvar"));
        }
    }
    // pandapower never limits the reactive power of the reference.
    for g in &mut b.doc.generators {
        if b.doc
            .buses
            .iter()
            .any(|x| x.id == g.bus && x.kind == KindDoc::Slack)
        {
            g.q_min_mvar = None;
            g.q_max_mvar = None;
        }
    }
    Ok(())
}

/// Lines, transformers, impedances and switches with an impedance.
fn read_branches(
    b: &mut Builder,
    net: &Map<String, Value>,
    switches: &Table,
    impedances: &Table,
    notes: &mut Vec<String>,
) -> Result<(), IoError> {
    let mut open: HashMap<(&str, i64, i64), ()> = HashMap::new();
    for s in switches.rows().filter(|s| !s.flag("closed", true)) {
        let kind = match s.text("et") {
            "l" => "line",
            "t" => "trafo",
            "t3" => "trafo3w",
            _ => continue,
        };
        open.insert((kind, s.bus("element")?, s.bus("bus")?), ());
    }
    let end = |r: &Row<'_>, column: &str| -> Result<End, IoError> {
        let bus = r.bus(column)?;
        let is_open = open.contains_key(&(r.table.name, r.id(), bus));
        Ok(if is_open {
            End::Open(bus)
        } else {
            End::Bus(bus)
        })
    };

    let omega = 2.0 * b.doc.frequency_hz.unwrap_or(50.0) * std::f64::consts::PI;
    for r in Table::read(net, "line")?.rows() {
        let what = r.what();
        let mut ends = [end(&r, "from_bus")?, end(&r, "to_bus")?];
        // A line to a bus out of service stays connected at its other end.
        let is_off = |b: &Builder, e: End| match e {
            End::Bus(x) => b.at(x, &what).map(|p| b.off[p]),
            _ => Ok(false),
        };
        let dead = [is_off(b, ends[0])?, is_off(b, ends[1])?];
        if dead[0] != dead[1] {
            for (e, dead) in ends.iter_mut().zip(dead) {
                if let (true, End::Bus(x)) = (dead, *e) {
                    *e = End::Off(x);
                }
            }
        }
        let kv = b.kv(b.at(r.bus("from_bus")?, &what)?);
        let base_ohm = kv * kv / b.base;
        let (km, parallel) = (r.need("length_km")?, r.or("parallel", 1.0));
        let series = km / base_ohm / parallel;
        let shunt = km * parallel * base_ohm / 2.0;
        let y = (
            r.or("g_us_per_km", 0.0) * 1e-6 * shunt,
            omega * r.or("c_nf_per_km", 0.0) * 1e-9 * shunt,
        );
        let ka = r.or("max_i_ka", f64::INFINITY);
        let rate = if ka < UNLIMITED_KA {
            3f64.sqrt() * kv * ka * r.or("df", 1.0) * parallel
        } else {
            0.0
        };
        let line = branch(
            "line",
            r.need("r_ohm_per_km")? * series,
            r.need("x_ohm_per_km")? * series,
            rate,
            r.or("max_loading_percent", 100.0),
            r.on(),
        );
        b.branch(line, ends, [y, y], &what)?;
    }

    let mut iron = false;
    let mut idle = 0;
    let tables = Table::read(net, "trafo_characteristic_table")?;
    for r in Table::read(net, "trafo")?.rows() {
        let what = r.what();
        let row = characteristic(&tables, &r, "tap_dependency_table", "tap_pos")?;
        let first = match &row {
            Some(row) => Tap::from_table(&r, row)?,
            None => Tap::read(r, "", &mut idle),
        };
        let leakage = row.unwrap_or(r);
        let parallel = r.or("parallel", 1.0);
        let t = Transformer {
            hv_kv: r.need("vn_hv_kv")?,
            lv_kv: r.need("vn_lv_kv")?,
            shift_deg: r.or("shift_degree", 0.0),
            sn_mva: r.need("sn_mva")?,
            vk_percent: leakage.need("vk_percent")?,
            vkr_percent: leakage.need("vkr_percent")?,
            pfe_kw: r.or("pfe_kw", 0.0),
            i0_percent: r.or("i0_percent", 0.0),
            parallel,
            r_part: r.or("leakage_resistance_ratio_hv", 0.5),
            x_part: r.or("leakage_reactance_ratio_hv", 0.5),
            taps: first
                .into_iter()
                .chain(Tap::read(r, "2", &mut idle))
                .collect(),
        };
        iron |= t.pfe_kw != 0.0;
        let ends = [end(&r, "hv_bus")?, end(&r, "lv_bus")?];
        let rate = t.sn_mva * r.or("df", 1.0) * parallel;
        b.transformer(
            &t,
            ends,
            rate,
            r.or("max_loading_percent", 100.0),
            r.on(),
            &what,
        )?;
    }

    let three = Table::read(net, "trafo3w")?;
    for r in three.rows() {
        let star_losses = read_three_windings(b, &r, &tables, &end, &mut idle)?;
        iron |= star_losses;
    }
    if !three.index.is_empty() {
        notes.push(format!(
            "{} as a star of three, with a bus in the middle",
            count(
                three.index.len(),
                "three-winding transformer",
                "three-winding transformers"
            )
        ));
    }
    if iron {
        notes.push("iron losses of transformers are shunts at their buses".to_owned());
    }
    if idle > 0 {
        notes.push(format!(
            "{} not at the neutral position but without a tap_changer_type, so that the tap has no effect, as in runpp",
            count(idle, "transformer is", "transformers are")
        ));
    }

    for r in impedances.rows() {
        let what = r.what();
        let sn = r.need("sn_mva")?;
        let (z, y) = (b.base / sn, sn / b.base);
        let series = |ft: &str, old: &str| r.get(ft).map_or_else(|| r.need(old), Ok);
        let doc = branch(
            "line",
            series("rft_pu", "r_pu")? * z,
            series("xft_pu", "x_pu")? * z,
            sn,
            r.or("max_loading_percent", 100.0),
            r.on(),
        );
        let side = |s: &str| {
            (
                r.or(&format!("g{s}_pu"), 0.0) * y,
                r.or(&format!("b{s}_pu"), 0.0) * y,
            )
        };
        let ends = [End::Bus(r.bus("from_bus")?), End::Bus(r.bus("to_bus")?)];
        b.branch(doc, ends, [side("f"), side("t")], &what)?;
    }
    for r in switches.rows() {
        let ohm = r.or("z_ohm", 0.0);
        if r.text("et") != "b" || !r.flag("closed", true) || ohm <= 0.0 {
            continue;
        }
        let (one, other) = (r.bus("bus")?, r.bus("element")?);
        let kv = b.kv(b.at(one, &r.what())?);
        let z = ohm * b.base / (kv * kv) / b.options.rx_ratio.hypot(1.0);
        let doc = branch("line", z * b.options.rx_ratio, z, 0.0, 100.0, true);
        b.branch(
            doc,
            [End::Bus(one), End::Bus(other)],
            [(0.0, 0.0); 2],
            &r.what(),
        )?;
    }
    Ok(())
}

/// A transformer with three windings as a star of three with two. Returns
/// whether it has iron losses.
fn read_three_windings(
    b: &mut Builder,
    r: &Row<'_>,
    tables: &Table,
    end: &impl Fn(&Row<'_>, &str) -> Result<End, IoError>,
    idle: &mut usize,
) -> Result<bool, IoError> {
    let what = r.what();
    let hv_place = b.at(r.bus("hv_bus")?, &what)?;
    let star_kv = b.kv(hv_place);
    let star = b.add_bus(format!("star point of {what}"), star_kv);
    b.off[star] = !r.on();
    let sides = ["hv", "mv", "lv"];
    let row = characteristic(tables, r, "tap_dependency_table", "tap_pos")?;
    let each = |from: &Row<'_>, what: &str, unit: &str| -> Result<[f64; 3], IoError> {
        let mut out = [0.0; 3];
        for (o, side) in out.iter_mut().zip(sides) {
            *o = from.need(&format!("{what}_{side}_{unit}"))?;
        }
        Ok(out)
    };
    let sn = each(r, "sn", "mva")?;
    // Between two windings each: hv-mv, mv-lv, lv-hv, first on the base of the
    // high-voltage winding.
    let smallest = [sn[0].min(sn[1]), sn[1].min(sn[2]), sn[0].min(sn[2])];
    let on_hv = |v: [f64; 3]| [0, 1, 2].map(|k| sn[0] * v[k] / smallest[k]);
    let star_of = |v: [f64; 3]| [v[0] + v[2] - v[1], v[1] + v[0] - v[2], v[2] + v[1] - v[0]];
    let scaled = |v: [f64; 3]| [0, 1, 2].map(|k| 0.5 * sn[k] / sn[0] * v[k]);
    let leakage = row.unwrap_or(*r);
    let (vk, vkr) = (
        on_hv(each(&leakage, "vk", "percent")?),
        on_hv(each(&leakage, "vkr", "percent")?),
    );
    let vki = [0, 1, 2].map(|k| (vk[k] * vk[k] - vkr[k] * vkr[k]).max(0.0).sqrt());
    let (vkr, vki) = (scaled(star_of(vkr)), scaled(star_of(vki)));

    let hv_kv = r.need("vn_hv_kv")?;
    let (pfe_kw, i0_percent) = (r.or("pfe_kw", 0.0), r.or("i0_percent", 0.0));
    let own = r.text("loss_side");
    let losses = if own.is_empty() {
        b.options.losses.clone()
    } else {
        own.to_lowercase()
    };
    if losses == "star" && r.on() {
        let pfe = pfe_kw * 1e-3;
        let q = ((sn[0] * i0_percent / 100.0).powi(2) - pfe * pfe)
            .max(0.0)
            .sqrt();
        let ratio = (star_kv / hv_kv).powi(2);
        b.shunt(star, pfe * ratio, -q * ratio, true);
    }
    let tap_side = r.text("tap_side").to_owned();
    let mut tap = match &row {
        Some(row) => Tap::from_table(r, row)?,
        None => Tap::read(*r, "", idle),
    };
    if let Some(tap) = &mut tap {
        tap.direction = if tap_side == "hv" { 1.0 } else { -1.0 };
        if r.flag("tap_at_star_point", false) {
            // The same change of ratio, seen from the other side of the winding.
            let angle = tap.degree.to_radians();
            let t = (tap.percent * angle.cos(), tap.percent * angle.sin());
            let below = (100.0 + t.0 * tap.steps, t.1 * tap.steps);
            let t = divide((100.0 * t.0, 100.0 * t.1), below);
            tap.percent = t.0.hypot(t.1);
            tap.degree = t.1.atan2(t.0).to_degrees() - 180.0;
            tap.direction = -tap.direction;
            tap.tabular = tap.tabular.map(|(ratio, angle)| (1.0 / ratio, -angle));
        }
    }
    for (k, side) in sides.into_iter().enumerate() {
        let here = losses == side;
        let t = Transformer {
            hv_kv,
            lv_kv: r.need(&format!("vn_{side}_kv"))?,
            shift_deg: if k == 0 {
                0.0
            } else {
                r.or(&format!("shift_{side}_degree"), 0.0)
            },
            sn_mva: sn[k],
            vk_percent: vki[k].hypot(vkr[k]).copysign(vki[k]),
            vkr_percent: vkr[k],
            pfe_kw: if here { pfe_kw } else { 0.0 },
            i0_percent: if here { i0_percent } else { 0.0 },
            parallel: 1.0,
            r_part: 0.5,
            x_part: 0.5,
            taps: if tap_side == side {
                tap.take().into_iter().collect()
            } else {
                Vec::new()
            },
        };
        let outer = end(r, &format!("{side}_bus"))?;
        let ends = if k == 0 {
            [outer, End::Added(star)]
        } else {
            [End::Added(star), outer]
        };
        let limit = r.or("max_loading_percent", 100.0);
        b.transformer(&t, ends, sn[k], limit, r.on(), &format!("{what} {side}"))?;
    }
    Ok(pfe_kw != 0.0)
}

/// Loads, static generators and whatever else has a power at a bus, and shunts.
fn read_injections(
    b: &mut Builder,
    net: &Map<String, Value>,
    notes: &mut Vec<String>,
) -> Result<(), IoError> {
    let mut dependent: HashMap<u64, bool> = HashMap::new();
    let mut at_bus: HashMap<u64, usize> = HashMap::new();
    let shares = [
        ["const_z_p_percent", "const_z_percent"],
        ["const_i_p_percent", "const_i_percent"],
        ["const_z_q_percent", "const_z_percent"],
        ["const_i_q_percent", "const_i_percent"],
    ];
    for r in Table::read(net, "load")?.rows() {
        let at = b.at(r.bus("bus")?, &r.what())?;
        let scaling = r.or("scaling", 1.0);
        let (p, q) = (r.need("p_mw")? * scaling, r.or("q_mvar", 0.0) * scaling);
        b.load(at, p, q, r.on());
        let doc = b.doc.loads.last_mut().expect("just added");
        if b.options.voltage_dependent {
            // Before pandapower 2.14 one column held both.
            let part = shares.map(|[new, old]| r.get(new).unwrap_or_else(|| r.or(old, 0.0)));
            [
                doc.const_z_p_percent,
                doc.const_i_p_percent,
                doc.const_z_q_percent,
                doc.const_i_q_percent,
            ] = part;
            if r.on() && part.iter().any(|&v| v != 0.0) {
                dependent.insert(doc.bus, true);
            }
        }
        if r.on() {
            *at_bus.entry(doc.bus).or_default() += 1;
        }
    }
    let mut other = 0;
    for r in Table::read(net, "sgen")?.rows() {
        let at = b.at(r.bus("bus")?, &r.what())?;
        let scaling = r.or("scaling", 1.0);
        let (p, q) = (r.need("p_mw")? * scaling, r.or("q_mvar", 0.0) * scaling);
        if r.on() {
            *at_bus.entry(b.id(at)).or_default() += 1;
        }
        if b.doc.buses[at].kind == KindDoc::Pq {
            b.doc.generators.push(GenDoc {
                bus: b.id(at),
                id: None,
                p_mw: p,
                q_mvar: q,
                vm_setpoint_pu: 1.0,
                q_min_mvar: None,
                q_max_mvar: None,
                p_min_mw: None,
                p_max_mw: None,
                in_service: r.on(),
            });
        } else {
            // A generator there would take part in holding the voltage.
            b.load(at, -p, -q, r.on());
            other += 1;
        }
    }
    let phases = |r: &Row<'_>, what: &str, unit: &str| -> f64 {
        ["a", "b", "c"]
            .iter()
            .map(|x| r.or(&format!("{what}_{x}_{unit}"), 0.0))
            .sum()
    };
    for name in [
        "storage",
        "motor",
        "ward",
        "xward",
        "asymmetric_load",
        "asymmetric_sgen",
    ] {
        for r in Table::read(net, name)?.rows() {
            let what = r.what();
            let at = b.at(r.bus("bus")?, &what)?;
            let scaling = r.or("scaling", 1.0);
            let (p, q) = match name {
                "storage" => (r.need("p_mw")? * scaling, r.or("q_mvar", 0.0) * scaling),
                "motor" => {
                    let p = r.need("pn_mech_mw")? / r.or("efficiency_percent", 100.0)
                        * r.or("loading_percent", 100.0)
                        * scaling;
                    let s = p / r.need("cos_phi")?;
                    (p, (s * s - p * p).max(0.0).sqrt())
                }
                "ward" | "xward" => (r.or("ps_mw", 0.0), r.or("qs_mvar", 0.0)),
                "asymmetric_load" => (
                    phases(&r, "p", "mw") * scaling,
                    phases(&r, "q", "mvar") * scaling,
                ),
                _ => (
                    -phases(&r, "p", "mw") * scaling,
                    -phases(&r, "q", "mvar") * scaling,
                ),
            };
            if p != 0.0 || q != 0.0 {
                b.load(at, p, q, r.on());
                other += 1;
                if r.on() {
                    *at_bus.entry(b.id(at)).or_default() += 1;
                }
            }
            if name.ends_with("ward") {
                b.shunt(at, r.or("pz_mw", 0.0), -r.or("qz_mvar", 0.0), r.on());
            }
            if name == "xward" {
                add_voltage_source(b, &r, at)?;
            }
        }
    }
    if other > 0 {
        notes.push(format!(
            "{} in the list of loads: storage, wards, motors, loads per phase, or static generators at a bus with a voltage set point",
            count(other, "other element is", "other elements are")
        ));
    }
    let mixed = dependent.keys().filter(|bus| at_bus[bus] > 1).count();
    if mixed > 0 {
        notes.push(format!(
            "{} a load that depends on the voltage next to other loads or generation. Here each load follows its own \
             voltage dependence; pandapower applies the mean of the loads to the whole bus",
            count(mixed, "bus has", "buses have")
        ));
    }
    let tables = Table::read(net, "shunt_characteristic_table")?;
    for r in Table::read(net, "shunt")?.rows() {
        let at = b.at(r.bus("bus")?, &r.what())?;
        let rated = r.get("vn_kv").unwrap_or_else(|| b.kv(at));
        // A table has the power of all steps together.
        let row = characteristic(&tables, &r, "step_dependency_table", "step")?;
        let (power, steps) = row.map_or_else(|| (r, r.or("step", 1.0)), |row| (row, 1.0));
        let scale = steps * (b.kv(at) / rated).powi(2);
        b.shunt(
            at,
            power.or("p_mw", 0.0) * scale,
            -power.need("q_mvar")? * scale,
            r.on(),
        );
    }
    Ok(())
}

/// The voltage source of an extended ward, behind its impedance.
fn add_voltage_source(b: &mut Builder, r: &Row<'_>, at: usize) -> Result<(), IoError> {
    let what = r.what();
    let kv = b.kv(at);
    let ohm = kv * kv / b.base;
    let inside = b.add_bus(format!("voltage source of {what}"), kv);
    b.off[inside] = !r.on() || b.off[at];
    b.doc.buses[inside].kind = KindDoc::Pv;
    b.doc.generators.push(GenDoc {
        bus: b.id(inside),
        id: None,
        p_mw: 0.0,
        q_mvar: 0.0,
        vm_setpoint_pu: r.or("vm_pu", 1.0),
        q_min_mvar: None,
        q_max_mvar: None,
        p_min_mw: Some(0.0),
        p_max_mw: Some(0.0),
        in_service: r.on(),
    });
    let doc = branch(
        "line",
        r.need("r_ohm")? / ohm,
        r.need("x_ohm")? / ohm,
        0.0,
        100.0,
        r.on(),
    );
    let ends = [End::Added(at), End::Added(inside)];
    b.branch(doc, ends, [(0.0, 0.0); 2], &what)
}

/// Marks buses that no external grid supplies as isolated, with their branches
/// out of service. Returns how many buses of the net these are.
fn switch_off_dead_areas(b: &mut Builder) -> usize {
    let place: HashMap<u64, usize> = b
        .doc
        .buses
        .iter()
        .enumerate()
        .map(|(k, b)| (b.id, k))
        .collect();
    let mut next = vec![Vec::new(); b.doc.buses.len()];
    for line in b.doc.branches.iter().filter(|x| x.in_service) {
        let (from, to) = (place[&line.from], place[&line.to]);
        next[from].push(to);
        next[to].push(from);
    }
    let mut live = vec![false; b.doc.buses.len()];
    let mut todo: Vec<usize> = (0..live.len())
        .filter(|&k| b.doc.buses[k].kind == KindDoc::Slack)
        .collect();
    while let Some(k) = todo.pop() {
        if !std::mem::replace(&mut live[k], true) {
            todo.extend(&next[k]);
        }
    }
    for line in &mut b.doc.branches {
        line.in_service &= live[place[&line.from]];
    }
    for (doc, live) in b.doc.buses.iter_mut().zip(&live) {
        if !live {
            doc.kind = KindDoc::Isolated;
        }
    }
    let real: std::collections::HashSet<usize> = b.place.values().copied().collect();
    real.into_iter().filter(|&k| !live[k]).count()
}
