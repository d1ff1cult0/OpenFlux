//! IEEE Common Data Format for solved load-flow cases (1973), the format of
//! the test cases that universities publish.
//!
//! Every bus and branch is one line with fixed columns, where numbers may touch
//! and fields may be empty. Where the numbers of a line do not fit the columns,
//! [`parse`] takes them in order, if none is missing. The number of items that a
//! header states is not used: it is wrong in well-known files.
//! The mapping is in `spec/formats.md`, "IEEE CDF import".

use openflux_core::units::deg_to_rad;
use openflux_core::{
    Branch, BranchKind, Bus, BusKind, ElementId, Generator, Load, Network, Shunt, VoltageShares,
};

use crate::psse::Notes;
use crate::{Import, IoError};

/// Reactance given to branches without any impedance (per unit).
const ZERO_IMPEDANCE_X_PU: f64 = 1e-5;

/// Stands for "no limit" of a generator, in MW or MVAr, as in PSS/E.
const NO_LIMIT: f64 = 9999.0;

/// The fields of a bus after its name, with their columns from 1.
const BUS: [(&str, usize, usize); 15] = [
    ("load flow area", 19, 20),
    ("loss zone", 21, 23),
    ("type", 24, 26),
    ("final voltage", 27, 33),
    ("final angle", 34, 40),
    ("load MW", 41, 49),
    ("load MVAR", 50, 59),
    ("generation MW", 60, 67),
    ("generation MVAR", 68, 75),
    ("base KV", 76, 83),
    ("desired volts", 84, 90),
    ("maximum MVAR", 91, 98),
    ("minimum MVAR", 99, 106),
    ("shunt conductance", 107, 114),
    ("shunt susceptance", 115, 122),
];

/// The fields of a branch.
const BRANCH: [(&str, usize, usize); 16] = [
    ("tap bus number", 1, 4),
    ("Z bus number", 5, 9),
    ("load flow area", 10, 12),
    ("loss zone", 13, 15),
    ("circuit", 16, 17),
    ("type", 18, 19),
    ("resistance", 20, 29),
    ("reactance", 30, 40),
    ("line charging", 41, 50),
    ("rating 1", 51, 55),
    ("rating 2", 56, 61),
    ("rating 3", 62, 67),
    ("control bus", 68, 72),
    ("side", 73, 74),
    ("transformer turns ratio", 75, 82),
    ("transformer angle", 83, 90),
];

/// Whether a text is in this format.
pub fn is_cdf(text: &str) -> bool {
    text.lines().any(|l| starts(l, "BUS DATA FOLLOW"))
}

fn starts(line: &str, words: &str) -> bool {
    let head = line.trim_start().as_bytes().get(..words.len());
    head.is_some_and(|h| h.eq_ignore_ascii_case(words.as_bytes()))
}

/// The columns `first` to `last`, counted from 1, without blanks around them.
fn columns(line: &str, first: usize, last: usize) -> String {
    let text: String = line
        .chars()
        .skip(first - 1)
        .take(last + 1 - first)
        .collect();
    text.trim().to_string()
}

/// Whether the numbers of a line are in their columns: no field has two words,
/// and no border between fields goes through a number.
fn fits(line: &str, fields: &[(&str, usize, usize)]) -> bool {
    let chars: Vec<char> = line.chars().collect();
    let blank = |column: usize| chars.get(column - 1).is_none_or(|c| c.is_whitespace());
    fields.iter().all(|&(_, first, last)| {
        let one = columns(line, first, last).split_whitespace().count() <= 1;
        if first == 1 || blank(first) || blank(first - 1) {
            return one;
        }
        // Two numbers that touch, such as 0.90431.10435, make no number together.
        let start = (1..first).rev().find(|c| blank(*c)).unwrap_or(0) + 1;
        let end = (first..=chars.len()).find(|c| blank(*c));
        let word = columns(line, start, end.unwrap_or(chars.len() + 1) - 1);
        one && word.parse::<f64>().is_err()
    })
}

/// The numbers of a line. `all` is how many fields a complete line has, also
/// those that are not in `fields`.
fn numbers<const N: usize>(
    line: &str,
    fields: &[(&str, usize, usize); N],
    all: usize,
    number: usize,
) -> Result<[f64; N], IoError> {
    let error = |message: String| IoError::Parse {
        line: number,
        message,
    };
    let texts: Vec<String> = if fits(line, fields) {
        let fields = fields.iter();
        fields.map(|f| columns(line, f.1, f.2)).collect()
    } else {
        let rest = columns(line, fields[0].1, line.len());
        let words: Vec<String> = rest.split_whitespace().map(String::from).collect();
        if words.len() < all {
            return Err(error(format!(
                "the numbers are not in the columns of the format, and there are {} of the {all} fields",
                words.len()
            )));
        }
        words
    };
    let mut values = [0.0; N];
    for ((value, (name, ..)), text) in values.iter_mut().zip(fields).zip(&texts) {
        if !text.is_empty() {
            let read = text.parse::<f64>().ok().filter(|v| v.is_finite());
            *value = read.ok_or_else(|| error(format!("{name} is {text:?}, not a number")))?;
        }
    }
    Ok(values)
}

/// A number that counts or names something.
fn whole(value: f64, name: &str, line: usize) -> Result<u32, IoError> {
    if value.fract() == 0.0 && (0.0..=f64::from(u32::MAX)).contains(&value) {
        return Ok(value as u32);
    }
    Err(IoError::Parse {
        line,
        message: format!("{name} is {value}, not a whole number"),
    })
}

/// The base power and the name of the case, from the line before the buses.
fn title(line: &str, number: usize) -> Result<(f64, String), IoError> {
    let positive = |text: &str| {
        text.parse::<f64>()
            .ok()
            .filter(|v| *v > 0.0 && v.is_finite())
    };
    // Where the columns are shifted, the base is the first number with a point.
    let shifted = || {
        let mut words = line.split_whitespace();
        words.find_map(|w| w.contains('.').then(|| positive(w)).flatten())
    };
    let base = positive(&columns(line, 32, 37)).or_else(shifted);
    let base = base.ok_or_else(|| IoError::Parse {
        line: number,
        message: "no MVA base in columns 32 to 37 of the title".into(),
    })?;
    Ok((base, columns(line, 46, 73)))
}

/// Reads a case. `name` is used if the title has none.
pub fn parse(text: &str, name: &str) -> Result<Import, IoError> {
    let lines: Vec<(usize, &str)> = (1..).zip(text.lines()).collect();
    let section = |words: &str| {
        let start = lines.iter().position(|(_, l)| starts(l, words));
        start.ok_or_else(|| IoError::Parse {
            line: lines.len(),
            message: format!("no line {words:?}"),
        })
    };
    let records = |start: usize| {
        let rest = lines[start + 1..].iter();
        rest.take_while(|(_, l)| !starts(l, "-9"))
            .filter(|(_, l)| !l.trim().is_empty())
    };
    let bus_start = section("BUS DATA FOLLOW")?;
    let before = lines[..bus_start].iter().rev();
    let head = before.clone().find(|(_, l)| !l.trim().is_empty());
    let (number, line) = head.ok_or_else(|| IoError::Parse {
        line: 1,
        message: "no title line before the buses".into(),
    })?;
    let (base, title) = title(line, *number)?;
    let mut net = Network::new(if title.is_empty() { name } else { &title }, base);
    let mut notes = Notes::default();

    for &(line, record) in records(bus_start) {
        let error = |message: String| IoError::Parse { line, message };
        let id = columns(record, 1, 4);
        let id: u64 = id
            .parse()
            .map_err(|_| error(format!("bus number (columns 1 to 4) is {id:?}")))?;
        let [
            area,
            zone,
            kind,
            vm,
            va,
            load_p,
            load_q,
            p,
            q,
            kv,
            desired,
            q_max,
            q_min,
            g,
            b,
        ] = numbers(record, &BUS, 16, line)?;
        let kind = match kind {
            0.0 | 1.0 => BusKind::Pq,
            2.0 => BusKind::Pv,
            3.0 => BusKind::Slack,
            other => return Err(error(format!("bus type is {other}, not 0, 1, 2 or 3"))),
        };
        let label = columns(record, 6, 17);
        let vm = if vm > 0.0 { vm } else { 1.0 };
        let bus = net
            .add_bus(Bus {
                external_id: id,
                name: (!label.is_empty()).then_some(label),
                kind,
                base_kv: kv,
                vm_init_pu: vm,
                va_init_rad: deg_to_rad(va),
                vm_max_pu: 1.1,
                vm_min_pu: 0.9,
                area: whole(area, "load flow area", line)?,
                zone: whole(zone, "loss zone", line)?,
            })
            .map_err(|e| error(e.to_string()))?;
        if load_p != 0.0 || load_q != 0.0 {
            net.add_load(Load {
                bus,
                id: None,
                p_pu: load_p / base,
                q_pu: load_q / base,
                voltage: VoltageShares::default(),
                in_service: true,
            })?;
        }
        if g != 0.0 || b != 0.0 {
            net.add_shunt(Shunt::new(bus, g, b))?;
        }
        let regulates = kind != BusKind::Pq;
        if !regulates && p == 0.0 && q == 0.0 {
            continue;
        }
        let unlimited = !regulates || q_max == q_min;
        let (q_max, q_min) = match unlimited {
            true => (NO_LIMIT, -NO_LIMIT),
            false => (q_max, q_min),
        };
        let set = if desired > 0.0 { desired } else { vm };
        net.add_generator(Generator {
            bus,
            id: None,
            p_pu: p / base,
            q_pu: q / base,
            vm_setpoint_pu: set,
            q_min_pu: q_min / base,
            q_max_pu: q_max / base,
            p_min_pu: -NO_LIMIT / base,
            p_max_pu: NO_LIMIT / base,
            in_service: true,
        })?;
        if regulates && (set - vm).abs() > 5e-4 {
            notes.add(
                "generators hold their desired voltage; the solution in the file has another one, because of a reactive limit or a printing error",
                format!("bus {id} ({set} and {vm} pu)"),
            );
        }
        let remote = columns(record, 124, 127).parse::<u64>().unwrap_or(0);
        if regulates && remote != 0 && remote != id {
            notes.add(
                "generators that regulate another bus hold the desired voltage at their own bus",
                format!("bus {id} for bus {remote}"),
            );
        }
    }

    let branch_start = section("BRANCH DATA FOLLOW")?;
    if !lines[branch_start..].iter().any(|(_, l)| starts(l, "-9")) {
        notes.add(
            "the file stops before its last section, so equipment may be missing; it stops in",
            "the BRANCH data".into(),
        );
    }
    for &(line, record) in records(branch_start) {
        let error = |message: String| IoError::Parse { line, message };
        let [
            tap,
            z,
            _,
            _,
            circuit,
            kind,
            r,
            x,
            charging,
            a,
            b,
            c,
            _,
            _,
            ratio,
            angle,
        ] = numbers(record, &BRANCH, 21, line)?;
        let end = |value: f64, name: &str| {
            let id = u64::from(whole(value, name, line)?);
            let bus = net.bus_by_external_id(id);
            bus.ok_or_else(|| error(format!("{name} is {id}, and there is no such bus")))
        };
        let (from, to) = (end(tap, "tap bus number")?, end(z, "Z bus number")?);
        let item = || format!("{tap}-{z}");
        match kind {
            2.0 | 3.0 => notes.add(
                "transformers that change their tap hold the final ratio of the file",
                item(),
            ),
            4.0 => notes.add(
                "phase shifters that control a flow hold the final angle of the file",
                item(),
            ),
            _ => {}
        }
        let mut x = x;
        if r == 0.0 && x == 0.0 {
            x = ZERO_IMPEDANCE_X_PU;
            notes.add(
                "branches without impedance get a reactance of 0.00001 pu",
                item(),
            );
        }
        let rating = |mva: f64| (mva > 0.0).then_some(mva);
        let transformer = ratio > 0.0 || angle != 0.0;
        net.add_branch(Branch {
            from,
            to,
            id: ElementId::new(&circuit.to_string()),
            kind: if transformer {
                BranchKind::Transformer
            } else {
                BranchKind::Line
            },
            r_pu: r,
            x_pu: x,
            b_pu: charging,
            tap_ratio: if ratio > 0.0 { ratio } else { 1.0 },
            phase_shift_rad: deg_to_rad(angle),
            rate_a_mva: rating(a),
            rate_b_mva: rating(b),
            rate_c_mva: rating(c),
            max_loading_percent: 100.0,
            in_service: true,
        })?;
    }
    Ok(Import {
        network: net,
        notes: notes.finish(),
        places: None,
    })
}
