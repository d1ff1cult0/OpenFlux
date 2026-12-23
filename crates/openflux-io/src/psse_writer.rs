//! PSS/E power-flow raw data writer (`.raw`, version 33).
//!
//! The counterpart of [`crate::psse`]. Version 33 is the one that most programs
//! read. What the format cannot hold as it is comes back as notes. The mapping
//! is in `spec/formats.md`, "PSS/E RAW export".

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;

use openflux_core::units::{deg_to_rad, rad_to_deg};
use openflux_core::{BranchKind, BusId, BusKind, Network};

use crate::IoError;
use crate::json::exact_inverse;
use crate::matpower_writer::{count, rating_notes};

/// The highest bus number of PSS/E.
const MAX_BUS: u64 = 999_997;
/// What PSS/E takes for a generator without a limit, in MW or Mvar.
const NO_LIMIT: f64 = 9999.0;
/// Characters in the name of a bus.
const NAME: usize = 12;
/// Characters in a title line.
const TITLE: usize = 60;

/// The sections after the transformers, in order. All are empty; the last name ends the list.
const EMPTY_SECTIONS: [&str; 14] = [
    "AREA",
    "TWO-TERMINAL DC",
    "VSC DC LINE",
    "IMPEDANCE CORRECTION",
    "MULTI-TERMINAL DC",
    "MULTI-SECTION LINE",
    "ZONE",
    "INTER-AREA TRANSFER",
    "OWNER",
    "FACTS DEVICE",
    "SWITCHED SHUNT",
    "GNE",
    "INDUCTION MACHINE",
    "",
];

/// The shortest text that reads as exactly this number, with a point.
fn number(v: f64) -> String {
    format!("{v:?}")
}

/// Text in quotes: no quotes or control characters inside, plain ASCII, padded to `width`.
fn quoted(text: &str, width: usize) -> String {
    let plain = text.chars().map(|c| match c {
        ' '..='~' if c != '\'' => c,
        _ => '_',
    });
    let short: String = plain.take(width).collect();
    format!("'{short:width$}'")
}

/// Identifiers of two characters for the elements with the same key.
struct Identifiers<K>(HashMap<K, usize>);

impl<K: std::hash::Hash + Eq> Identifiers<K> {
    fn new() -> Self {
        Self(HashMap::new())
    }

    /// 1 to 99, then A0 to ZZ.
    fn next(&mut self, key: K) -> Result<String, IoError> {
        const SECOND: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        let used = self.0.entry(key).or_insert(0);
        *used += 1;
        if *used <= 99 {
            return Ok(format!("'{used:<2}'"));
        }
        let (first, second) = ((*used - 100) / 36, (*used - 100) % 36);
        if first >= 26 {
            return Err(IoError::Unsupported(
                "more than 1035 elements of one kind at the same place, which a PSS/E RAW file has \
                 no identifiers for"
                    .into(),
            ));
        }
        let first = char::from(b'A' + first as u8);
        Ok(format!("'{first}{}'", char::from(SECOND[second])))
    }
}

/// The numbers of the buses in the file: their own, or the lowest free ones for
/// those that PSS/E does not allow.
fn bus_numbers(net: &Network, notes: &mut Vec<String>) -> Vec<u64> {
    let allowed = |id: u64| (1..=MAX_BUS).contains(&id);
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
            "gave other numbers to buses, as PSS/E allows 1 to {MAX_BUS}: {}{}",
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

/// Writes a network as a PSS/E RAW file of version 33. The first line of
/// `comment` becomes the second title line (up to 60 characters). Returns the
/// text and notes on what the format could not hold as it is.
pub fn to_psse(net: &Network, comment: &str) -> Result<(String, Vec<String>), IoError> {
    let base = net.base_mva();
    let mw = |pu: f64| number(exact_inverse(pu, pu * base, |mw| mw / base));
    let deg = |rad: f64| number(exact_inverse(rad, rad_to_deg(rad), deg_to_rad));
    let status = |on: bool| u8::from(on);
    let mut notes = Vec::new();
    let numbers = bus_numbers(net, &mut notes);
    let at = |bus: BusId| numbers[bus.index()];

    let title = |text: &str| -> String {
        let plain = text.chars().filter(|c| !c.is_control());
        plain.take(TITLE).collect()
    };
    let written = format!("Written by OpenFlux {}", env!("CARGO_PKG_VERSION"));
    let second = comment.lines().next().filter(|l| !l.trim().is_empty());
    // Ratings are in MVA (the two zeros). The model has no frequency.
    let mut out = format!(
        "0, {}, 33, 0, 0, 60.0 / {written}\n{}\n{}\n",
        number(base),
        title(&net.name),
        title(second.unwrap_or(&written)),
    );

    let mut generating = vec![false; numbers.len()];
    for g in net.generators().iter().filter(|g| g.in_service) {
        generating[g.bus.index()] = true;
    }
    let mut renamed = 0;
    for (i, b) in net.buses().iter().enumerate() {
        let kind = match b.kind {
            // Without a generator that runs, nothing holds the voltage.
            BusKind::Pv if generating[i] => 2,
            BusKind::Pq | BusKind::Pv => 1,
            BusKind::Slack => 3,
            BusKind::Isolated => 4,
        };
        let name = b.name.as_deref().unwrap_or("");
        let field = quoted(name, NAME);
        renamed += usize::from(field[1..=NAME].trim_end() != name.trim_end());
        let limits = format!("{}, {}", number(b.vm_max_pu), number(b.vm_min_pu));
        let _ = writeln!(
            out,
            "{}, {field}, {}, {kind}, 1, 1, 1, {}, {}, {limits}, {limits}",
            numbers[i],
            number(b.base_kv),
            number(b.vm_init_pu),
            deg(b.va_init_rad),
        );
    }
    if renamed > 0 {
        notes.push(format!(
            "changed {} to at most {NAME} characters without accents and quotes",
            count(renamed, "bus name", "bus names")
        ));
    }

    out.push_str("0 / END OF BUS DATA, BEGIN LOAD DATA\n");
    let mut ids = Identifiers::new();
    for l in net.loads() {
        let v = &l.voltage;
        let part = |power: f64, percent: f64| match percent {
            0.0 => "0.0".into(),
            _ => mw(power * percent / 100.0),
        };
        let rest = |power: f64, z: f64, i: f64| match (z, i) {
            (0.0, 0.0) => mw(power),
            _ => part(power, 100.0 - z - i),
        };
        let _ = writeln!(
            out,
            "{}, {}, {}, 1, 1, {}, {}, {}, {}, {}, {}, 1, 1, 0",
            at(l.bus),
            ids.next(l.bus)?,
            status(l.in_service),
            rest(l.p_pu, v.z_p_percent, v.i_p_percent),
            rest(l.q_pu, v.z_q_percent, v.i_q_percent),
            part(l.p_pu, v.i_p_percent),
            part(l.q_pu, v.i_q_percent),
            part(l.p_pu, v.z_p_percent),
            // Positive for a capacitor.
            part(-l.q_pu, v.z_q_percent),
        );
    }
    // PSS/E does not use the power of a generator at a load bus.
    let at_load_bus =
        |bus: BusId, on: bool| on && matches!(net.bus(bus).kind, BusKind::Pq | BusKind::Isolated);
    let mut as_loads = 0;
    for g in net.generators() {
        if at_load_bus(g.bus, g.in_service) {
            as_loads += 1;
            let _ = writeln!(
                out,
                "{}, {}, 1, 1, 1, {}, {}, 0.0, 0.0, 0.0, 0.0, 1, 1, 0",
                at(g.bus),
                ids.next(g.bus)?,
                mw(-g.p_pu),
                mw(-g.q_pu),
            );
        }
    }
    if as_loads > 0 {
        notes.push(format!(
            "wrote {} at buses that do not hold their voltage as negative loads",
            count(as_loads, "generator", "generators")
        ));
    }

    out.push_str("0 / END OF LOAD DATA, BEGIN FIXED SHUNT DATA\n");
    let mut ids = Identifiers::new();
    let mut shunt = |out: &mut String, bus: BusId, on: bool, g: f64, b: f64| {
        let id = ids.next(bus)?;
        let _ = writeln!(
            out,
            "{}, {id}, {}, {}, {}",
            at(bus),
            status(on),
            mw(g),
            mw(b)
        );
        Ok::<(), IoError>(())
    };
    for s in net.shunts() {
        shunt(&mut out, s.bus, s.in_service, s.g_pu, s.b_pu)?;
    }
    let is_transformer = |b: &openflux_core::Branch| {
        b.kind == BranchKind::Transformer || b.tap_ratio != 1.0 || b.phase_shift_rad != 0.0
    };
    let mut charged = 0;
    for b in net.branches() {
        if is_transformer(b) && b.b_pu != 0.0 {
            charged += 1;
            let half = b.b_pu / 2.0;
            let from = half / (b.tap_ratio * b.tap_ratio);
            shunt(&mut out, b.from, b.in_service, 0.0, from)?;
            shunt(&mut out, b.to, b.in_service, 0.0, half)?;
        }
    }
    if charged > 0 {
        notes.push(format!(
            "wrote the charging of {} as shunts at both buses, which stay when the transformer is taken out",
            count(charged, "transformer", "transformers")
        ));
    }

    out.push_str("0 / END OF FIXED SHUNT DATA, BEGIN GENERATOR DATA\n");
    let mut ids = Identifiers::new();
    let mut unlimited = 0;
    let mut limit = |pu: f64| {
        if pu.is_finite() {
            return mw(pu);
        }
        unlimited += 1;
        number(NO_LIMIT.copysign(pu))
    };
    for g in net.generators() {
        if at_load_bus(g.bus, g.in_service) {
            continue;
        }
        let _ = writeln!(
            out,
            "{}, {}, {}, {}, {}, {}, {}, 0, {}, 0.0, 1.0, 0.0, 0.0, 1.0, {}, 100.0, {}, {}, 1, 1.0",
            at(g.bus),
            ids.next(g.bus)?,
            mw(g.p_pu),
            mw(g.q_pu),
            limit(g.q_max_pu),
            limit(g.q_min_pu),
            number(g.vm_setpoint_pu),
            number(base),
            status(g.in_service),
            limit(g.p_max_pu),
            limit(g.p_min_pu),
        );
    }
    if unlimited > 0 {
        notes.push(format!(
            "wrote {} of generators as 9999 MW or Mvar, which PSS/E takes for no limit",
            count(unlimited, "infinite limit", "infinite limits")
        ));
    }

    // Lines and transformers between two buses share their identifiers.
    let mut ids = Identifiers::new();
    let mut lines = String::new();
    let mut transformers = String::new();
    for b in net.branches() {
        let id = ids.next((b.from.min(b.to), b.from.max(b.to)))?;
        let (from, to, on) = (at(b.from), at(b.to), status(b.in_service));
        let (r, x) = (number(b.r_pu), number(b.x_pu));
        let rate = [b.rate_a_mva, b.rate_b_mva, b.rate_c_mva]
            .map(|r| number(r.unwrap_or(0.0)))
            .join(", ");
        let _ = if is_transformer(b) {
            writeln!(
                transformers,
                "{from}, {to}, 0, {id}, 1, 1, 1, 0.0, 0.0, 2, '{:NAME$}', {on}, 1, 1.0\n\
                 {r}, {x}, {}\n\
                 {}, 0.0, {}, {rate}, 0, 0, 1.1, 0.9, 1.1, 0.9, 33, 0, 0.0, 0.0, 0.0\n\
                 1.0, 0.0",
                "",
                number(base),
                number(b.tap_ratio),
                deg(b.phase_shift_rad),
            )
        } else {
            writeln!(
                lines,
                "{from}, {to}, {id}, {r}, {x}, {}, {rate}, 0.0, 0.0, 0.0, 0.0, {on}, 1, 0.0, 1, 1.0",
                number(b.b_pu),
            )
        };
    }
    notes.extend(rating_notes(net, "PSS/E"));
    out.push_str("0 / END OF GENERATOR DATA, BEGIN BRANCH DATA\n");
    out.push_str(&lines);
    out.push_str("0 / END OF BRANCH DATA, BEGIN TRANSFORMER DATA\n");
    out.push_str(&transformers);
    out.push_str("0 / END OF TRANSFORMER DATA, BEGIN AREA DATA\n");
    for pair in EMPTY_SECTIONS.windows(2) {
        let _ = match pair[1] {
            "" => writeln!(out, "0 / END OF {} DATA", pair[0]),
            next => writeln!(out, "0 / END OF {} DATA, BEGIN {next} DATA", pair[0]),
        };
    }
    out.push_str("Q\n");
    Ok((out, notes))
}
