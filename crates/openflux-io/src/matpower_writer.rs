//! MATPOWER case file writer (case format version 2).
//!
//! The counterpart of [`crate::matpower`]: reading the file back gives the
//! same buses, branches and generators, bit for bit. MATPOWER has one demand
//! and one shunt per bus, so the loads of a bus are added up, and so are its
//! shunts. What the format cannot hold is returned as notes, which also stand
//! in the comment at the top of the file.

use std::collections::HashSet;
use std::fmt::Write as _;

use openflux_core::units::{deg_to_rad, rad_to_deg};
use openflux_core::{BranchKind, BusKind, Network};

use crate::json::exact_inverse;

/// Longest identifier MATLAB accepts.
const MAX_NAME: usize = 63;

const KEYWORDS: [&str; 20] = [
    "break",
    "case",
    "catch",
    "classdef",
    "continue",
    "else",
    "elseif",
    "end",
    "for",
    "function",
    "global",
    "if",
    "otherwise",
    "parfor",
    "persistent",
    "return",
    "spmd",
    "switch",
    "try",
    "while",
];

/// The name as a MATLAB identifier, which a case file needs for its function.
pub fn function_name(name: &str) -> String {
    let mut out: String = name
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    if !out.starts_with(|c: char| c.is_ascii_alphabetic()) || KEYWORDS.contains(&out.as_str()) {
        out.insert_str(0, "case_");
    }
    out.truncate(MAX_NAME);
    out
}

/// The shortest text MATLAB reads as exactly this number.
fn number(v: f64) -> String {
    if v.is_nan() {
        "NaN".into()
    } else if v.is_infinite() {
        if v > 0.0 { "Inf" } else { "-Inf" }.into()
    } else {
        let text = format!("{v:?}");
        text.strip_suffix(".0").map_or(text.clone(), String::from)
    }
}

fn row(out: &mut String, values: &[f64]) {
    for v in values {
        out.push('\t');
        out.push_str(&number(*v));
    }
    out.push_str(";\n");
}

/// Adds up the values per bus; also returns how many elements were added to a
/// bus that already had one.
fn per_bus(
    buses: usize,
    elements: impl Iterator<Item = (usize, f64, f64)>,
) -> (Vec<[f64; 2]>, usize) {
    let mut sums = vec![[0.0; 2]; buses];
    let (mut seen, mut merged) = (HashSet::new(), 0);
    for (bus, a, b) in elements {
        // The first element is taken as it is, so that a zero keeps its sign.
        if seen.insert(bus) {
            sums[bus] = [a, b];
        } else {
            sums[bus][0] += a;
            sums[bus][1] += b;
            merged += 1;
        }
    }
    (sums, merged)
}

pub(crate) fn count(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

/// Notes on ratings and loading limits that a file for `program` cannot hold.
pub(crate) fn rating_notes(net: &Network, program: &str) -> Vec<String> {
    let mut notes = Vec::new();
    let limited = net
        .branches()
        .iter()
        .filter(|b| b.max_loading_percent != 100.0)
        .count();
    if limited > 0 {
        notes.push(format!(
            "left out the loading limit of {}, which is not 100 % of the rating",
            count(limited, "branch", "branches")
        ));
    }
    let zero_rated = net
        .branches()
        .iter()
        .filter(|b| b.rate_a_mva == Some(0.0))
        .count();
    if zero_rated > 0 {
        notes.push(format!(
            "{} with a rating of 0 MVA, which {program} reads as unlimited",
            count(zero_rated, "branch", "branches")
        ));
    }
    notes
}

/// The numbers of the buses in the file: their own, or the lowest free ones for
/// those that `program` does not allow.
pub(crate) fn bus_numbers(
    net: &Network,
    program: &str,
    max: u64,
    notes: &mut Vec<String>,
) -> Vec<u64> {
    let allowed = |id: u64| (1..=max).contains(&id);
    let ids = || net.buses().iter().map(|b| b.external_id);
    let taken: HashSet<u64> = ids().filter(|id| allowed(*id)).collect();
    let mut free = (1..).filter(|id| !taken.contains(id));
    let mut changed = Vec::new();
    let numbers = ids()
        .map(|id| {
            if allowed(id) {
                return id;
            }
            let new = free.next().expect("numbers do not end");
            changed.push(format!("{id} is now {new}"));
            new
        })
        .collect();
    if !changed.is_empty() {
        let more = changed.len().saturating_sub(5);
        changed.truncate(5);
        notes.push(format!(
            "gave other numbers to buses, as {program} allows {}: {}{}",
            if max == u64::MAX {
                "1 and above".to_owned()
            } else {
                format!("1 to {max}")
            },
            changed.join(", "),
            if more > 0 {
                format!(" and {more} more")
            } else {
                String::new()
            }
        ));
    }
    numbers
}

/// Writes a network as a MATPOWER case. Every line of `comment` becomes a
/// comment line at the top (use it for the source and licence of the data).
/// Returns the text and notes on what the format could not hold.
pub fn to_matpower(net: &Network, comment: &str) -> (String, Vec<String>) {
    let base = net.base_mva();
    let mw = |pu: f64| exact_inverse(pu, pu * base, |mw| mw / base);
    let deg = |rad: f64| exact_inverse(rad, rad_to_deg(rad), deg_to_rad);
    let n = net.buses().len();
    let on_loads = net.loads().iter().filter(|l| l.in_service);
    let (loads, merged_loads) = per_bus(
        n,
        on_loads.map(|l| {
            // MATPOWER has constant power only; at this voltage it is the same.
            let (p, q) = l.power_at(net.bus(l.bus).vm_init_pu);
            (l.bus.index(), p, q)
        }),
    );
    let on_shunts = net.shunts().iter().filter(|s| s.in_service);
    let (shunts, merged_shunts) = per_bus(n, on_shunts.map(|s| (s.bus.index(), s.g_pu, s.b_pu)));

    let mut notes = Vec::new();
    let numbers = bus_numbers(net, "MATPOWER", u64::MAX, &mut notes);
    let off = net.loads().iter().filter(|l| !l.in_service).count();
    if off > 0 {
        notes.push(format!(
            "left out {} that {} out of service",
            count(off, "load", "loads"),
            if off == 1 { "is" } else { "are" }
        ));
    }
    let dependent = net.loads().iter();
    let dependent = dependent
        .filter(|l| l.in_service && !l.voltage.is_constant_power())
        .count();
    if dependent > 0 {
        notes.push(format!(
            "wrote {} that {} on the voltage as constant power, at the voltage of the bus in the network",
            count(dependent, "load", "loads"),
            if dependent == 1 { "depends" } else { "depend" }
        ));
    }
    let off = net.shunts().iter().filter(|s| !s.in_service).count();
    if off > 0 {
        notes.push(format!(
            "left out {} that {} out of service",
            count(off, "shunt", "shunts"),
            if off == 1 { "is" } else { "are" }
        ));
    }
    if merged_loads > 0 {
        notes.push(format!(
            "added {} to another load at the same bus",
            count(merged_loads, "load", "loads")
        ));
    }
    if merged_shunts > 0 {
        notes.push(format!(
            "added {} to another shunt at the same bus",
            count(merged_shunts, "shunt", "shunts")
        ));
    }
    notes.extend(rating_notes(net, "MATPOWER"));

    let mut out = format!("function mpc = {}\n", function_name(&net.name));
    let _ = writeln!(
        out,
        "% MATPOWER case written by OpenFlux {}",
        env!("CARGO_PKG_VERSION")
    );
    for line in comment.lines().chain(notes.iter().map(String::as_str)) {
        let line: String = line.chars().filter(|c| !c.is_control()).collect();
        let _ = writeln!(out, "% {line}");
    }
    let _ = write!(
        out,
        "mpc.version = '2';\nmpc.baseMVA = {};\n\n",
        number(base)
    );

    out.push_str(
        "%% bus data\n%\tbus_i\ttype\tPd\tQd\tGs\tBs\tarea\tVm\tVa\tbaseKV\tzone\tVmax\tVmin\nmpc.bus = [\n",
    );
    for (i, b) in net.buses().iter().enumerate() {
        let kind = match b.kind {
            BusKind::Pq => 1.0,
            BusKind::Pv => 2.0,
            BusKind::Slack => 3.0,
            BusKind::Isolated => 4.0,
        };
        let _ = write!(out, "\t{}", numbers[i]);
        row(
            &mut out,
            &[
                kind,
                mw(loads[i][0]),
                mw(loads[i][1]),
                mw(shunts[i][0]),
                mw(shunts[i][1]),
                f64::from(b.area),
                b.vm_init_pu,
                deg(b.va_init_rad),
                b.base_kv,
                f64::from(b.zone),
                b.vm_max_pu,
                b.vm_min_pu,
            ],
        );
    }

    out.push_str(
        "];\n\n%% generator data\n%\tbus\tPg\tQg\tQmax\tQmin\tVg\tmBase\tstatus\tPmax\tPmin\tPc1\tPc2\tQc1min\tQc1max\tQc2min\tQc2max\tramp_agc\tramp_10\tramp_30\tramp_q\tapf\nmpc.gen = [\n",
    );
    for g in net.generators() {
        let _ = write!(out, "\t{}", numbers[g.bus.index()]);
        let mut values = [0.0; 20];
        values[..9].copy_from_slice(&[
            mw(g.p_pu),
            mw(g.q_pu),
            mw(g.q_max_pu),
            mw(g.q_min_pu),
            g.vm_setpoint_pu,
            base,
            f64::from(u8::from(g.in_service)),
            mw(g.p_max_pu),
            mw(g.p_min_pu),
        ]);
        row(&mut out, &values);
    }

    out.push_str(
        "];\n\n%% branch data\n%\tfbus\ttbus\tr\tx\tb\trateA\trateB\trateC\tratio\tangle\tstatus\tangmin\tangmax\nmpc.branch = [\n",
    );
    for br in net.branches() {
        // A ratio of 0 means a line; a transformer keeps its ratio even if it is 1.
        let line = br.kind == BranchKind::Line && br.tap_ratio == 1.0 && br.phase_shift_rad == 0.0;
        let _ = write!(
            out,
            "\t{}\t{}",
            numbers[br.from.index()],
            numbers[br.to.index()]
        );
        row(
            &mut out,
            &[
                br.r_pu,
                br.x_pu,
                br.b_pu,
                br.rate_a_mva.unwrap_or(0.0),
                br.rate_b_mva.unwrap_or(0.0),
                br.rate_c_mva.unwrap_or(0.0),
                if line { 0.0 } else { br.tap_ratio },
                deg(br.phase_shift_rad),
                f64::from(u8::from(br.in_service)),
                -360.0,
                360.0,
            ],
        );
    }
    out.push_str("];\n");

    if net.buses().iter().any(|b| b.name.is_some()) {
        out.push_str("\n%% bus names\nmpc.bus_name = {\n");
        for b in net.buses() {
            let name: String = b
                .name
                .as_deref()
                .unwrap_or("")
                .chars()
                .filter(|c| !c.is_control())
                .collect();
            let _ = writeln!(out, "\t'{}';", name.replace('\'', "''"));
        }
        out.push_str("};\n");
    }
    (out, notes)
}

#[cfg(test)]
mod tests {
    use openflux_core::{Bus, Load, Shunt};

    use super::*;
    use crate::matpower;

    #[test]
    fn names_become_matlab_identifiers() {
        assert_eq!(function_name("case14"), "case14");
        assert_eq!(function_name("IEEE 14-bus"), "IEEE_14_bus");
        assert_eq!(function_name("9bus"), "case_9bus");
        assert_eq!(function_name(""), "case_");
        assert_eq!(function_name("end"), "case_end");
        assert_eq!(function_name(&"x".repeat(80)).len(), MAX_NAME);
    }

    #[test]
    fn numbers_are_short_and_exact() {
        for (v, text) in [
            (0.0, "0"),
            (-360.0, "-360"),
            (0.1, "0.1"),
            (f64::INFINITY, "Inf"),
            (f64::NEG_INFINITY, "-Inf"),
        ] {
            assert_eq!(number(v), text);
        }
        for v in [1e-20, 1e300, 1.0 / 3.0, 5e-324] {
            assert_eq!(number(v).parse::<f64>().unwrap(), v);
        }
    }

    #[test]
    fn elements_of_one_bus_are_added_up_and_reported() {
        let mut net = Network::new("two loads", 100.0);
        let bus = |id, kind, name: Option<&str>| Bus {
            external_id: id,
            name: name.map(String::from),
            kind,
            base_kv: 110.0,
            vm_init_pu: 1.0,
            va_init_rad: 0.0,
            vm_min_pu: 0.9,
            vm_max_pu: 1.1,
            area: 2,
            zone: 7,
        };
        let a = net
            .add_bus(bus(7, BusKind::Slack, Some("O'Brien\n% x")))
            .unwrap();
        net.add_bus(bus(8, BusKind::Pq, None)).unwrap();
        net.add_load(Load::new(a, 0.25, 0.5)).unwrap();
        net.add_load(Load::new(a, 0.5, 0.25)).unwrap();
        let mut off = Load::new(a, 9.0, 9.0);
        off.in_service = false;
        net.add_load(off).unwrap();
        net.add_shunt(Shunt::new(a, 0.0, 0.1)).unwrap();

        let (text, notes) = to_matpower(&net, "Source: a test\nLicence: none");
        assert_eq!(
            notes,
            [
                "left out 1 load that is out of service",
                "added 1 load to another load at the same bus"
            ]
        );
        assert!(text.starts_with("function mpc = two_loads\n% MATPOWER case written by OpenFlux"));
        assert!(text.contains("\n% Source: a test\n% Licence: none\n% left out 1 load"));
        assert!(text.contains("\n\t'O''Brien% x';\n\t'';\n"));
        let back = matpower::parse(&text).unwrap().to_network("").unwrap();
        assert_eq!(back.loads().len(), 1);
        assert_eq!((back.loads()[0].p_pu, back.loads()[0].q_pu), (0.75, 0.75));
        assert_eq!(back.shunts(), net.shunts());
    }

    #[test]
    fn loads_that_depend_on_the_voltage_are_written_at_the_voltage_of_the_bus() {
        let mut net = Network::new("zip", 100.0);
        let a = net.add_bus(Bus::new(1, BusKind::Slack, 10.0)).unwrap();
        net.update_bus(a, |b| b.vm_init_pu = 0.5);
        net.add_generator(openflux_core::Generator::new(a, 0.0, 1.0))
            .unwrap();
        let mut load = Load::new(a, 0.4, 0.2);
        load.voltage.i_p_percent = 100.0;
        load.voltage.z_q_percent = 50.0;
        net.add_load(load).unwrap();
        let (text, notes) = to_matpower(&net, "");
        assert_eq!(
            notes,
            [
                "wrote 1 load that depends on the voltage as constant power, at the voltage of the bus in the network"
            ]
        );
        let back = matpower::parse(&text).unwrap().to_network("").unwrap();
        assert_eq!((back.loads()[0].p_pu, back.loads()[0].q_pu), (0.2, 0.125));
    }
}
