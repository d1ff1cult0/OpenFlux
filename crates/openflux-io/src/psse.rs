//! PSS/E power-flow raw data files (`.raw`), versions 29 to 35.
//!
//! A RAW file is a list of sections, each a list of free-format records and a
//! terminating record that starts with `0`. [`parse`] splits a file into
//! sections and fields; [`RawCase::to_import`] builds the network and says what it
//! could not represent.
//!
//! What maps exactly: buses, constant-power and constant-admittance loads,
//! fixed shunts, generators, branches with their line shunts, two- and
//! three-winding transformers (the latter as a star with an added bus) and
//! switching devices. What is held at its value in the file, or
//! left out, is listed in [`Import::notes`]. The formulas are in
//! `spec/formats.md`, "PSS/E RAW import".

use std::collections::BTreeMap;

use openflux_core::units::deg_to_rad;
use openflux_core::{
    Branch, BranchKind, Bus, BusId, BusKind, ElementId, Generator, Load, Network, Shunt,
    VoltageShares,
};

use crate::{Import, IoError};

/// Reactance given to branches without any impedance (per unit).
const ZERO_IMPEDANCE_X_PU: f64 = 1e-5;

/// The note for branches with more than three ratings.
const OTHER_RATINGS: &str = "only the first three ratings (A, B, C) are kept";

/// A section of a RAW file.
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Section {
    SystemWide,
    Bus,
    Load,
    FixedShunt,
    Generator,
    Branch,
    SwitchingDevice,
    Transformer,
    Area,
    TwoTerminalDc,
    VscDc,
    ImpedanceCorrection,
    MultiTerminalDc,
    MultiSectionLine,
    Zone,
    InterAreaTransfer,
    Owner,
    Facts,
    SwitchedShunt,
    Gne,
    InductionMachine,
    Substation,
}

/// Sections in file order with the name used in `BEGIN ... DATA`.
const SECTIONS: [(Section, &str); 22] = [
    (Section::SystemWide, "SYSTEM-WIDE"),
    (Section::Bus, "BUS"),
    (Section::Load, "LOAD"),
    (Section::FixedShunt, "FIXED SHUNT"),
    (Section::Generator, "GENERATOR"),
    (Section::Branch, "BRANCH"),
    (Section::SwitchingDevice, "SYSTEM SWITCHING DEVICE"),
    (Section::Transformer, "TRANSFORMER"),
    (Section::Area, "AREA"),
    (Section::TwoTerminalDc, "TWO-TERMINAL DC"),
    (Section::VscDc, "VOLTAGE SOURCE CONVERTER"),
    (Section::ImpedanceCorrection, "IMPEDANCE CORRECTION"),
    (Section::MultiTerminalDc, "MULTI-TERMINAL DC"),
    (Section::MultiSectionLine, "MULTI-SECTION LINE"),
    (Section::Zone, "ZONE"),
    (Section::InterAreaTransfer, "INTER-AREA TRANSFER"),
    (Section::Owner, "OWNER"),
    (Section::Facts, "FACTS"),
    (Section::SwitchedShunt, "SWITCHED SHUNT"),
    (Section::Gne, "GNE"),
    (Section::InductionMachine, "INDUCTION MACHINE"),
    (Section::Substation, "SUBSTATION"),
];

/// Other names that programs write for some of the sections.
const OTHER_NAMES: [(Section, &str); 5] = [
    (Section::SwitchingDevice, "SWITCHING DEVICE"),
    (Section::VscDc, "VSC DC"),
    (
        Section::ImpedanceCorrection,
        "TRANSFORMER IMPEDANCE CORRECTION",
    ),
    (Section::MultiTerminalDc, "MULTITERMINAL DC"),
    (Section::InterAreaTransfer, "AREA TRANSACTION"),
];

/// The name of a section in messages.
fn name_of(section: Section) -> &'static str {
    let named = SECTIONS.iter().find(|(s, _)| *s == section);
    named.map_or("", |(_, name)| name)
}

/// Whether a section exists in a version (only those that differ matter).
fn exists(section: Section, version: u32) -> bool {
    match section {
        Section::SystemWide | Section::SwitchingDevice | Section::Substation => version >= 34,
        Section::InductionMachine => version >= 33,
        Section::Gne => version >= 32,
        // Before version 31, fixed shunts are part of the bus records.
        Section::FixedShunt => version >= 31,
        _ => true,
    }
}

/// The sections of a version, in file order.
fn sections_of(version: u32) -> Vec<Section> {
    let all = SECTIONS.iter().map(|(s, _)| *s);
    let mut order: Vec<Section> = all.filter(|s| exists(*s, version)).collect();
    if version <= 30 {
        order.retain(|s| *s != Section::SwitchedShunt);
        let after = order.iter().position(|s| *s == Section::VscDc);
        order.insert(after.map_or(0, |k| k + 1), Section::SwitchedShunt);
    }
    order
}

/// The version in the comment of the first line, such as `/ PSS/E-29.3` or `/ PSS(tm)E-30 RAW`:
/// old files have it only there.
fn version_in_comment(first: &str) -> Option<f64> {
    let upper = first.to_ascii_uppercase();
    let program = &upper[upper.find("PSS")? + 3..];
    let (between, rest) = program.split_once('E')?;
    if between.len() > 5 {
        return None;
    }
    let rest = rest.trim_start_matches(['-', ' ']);
    let end = rest.find(|c: char| !(c.is_ascii_digit() || c == '.'));
    rest[..end.unwrap_or(rest.len())].parse().ok()
}

/// The section named after `words` in a terminating record,
/// `0 / END OF X DATA, BEGIN Y DATA`.
fn section_after(words: &str, record: &str) -> Option<Section> {
    let upper = record.to_ascii_uppercase();
    let rest = &upper[upper.find(words)? + words.len()..];
    // The longest name wins: "SYSTEM SWITCHING DEVICE" before "SYSTEM...".
    SECTIONS
        .iter()
        .chain(&OTHER_NAMES)
        .filter(|(_, name)| rest.trim_start().starts_with(name))
        .max_by_key(|(_, name)| name.len())
        .map(|(s, _)| *s)
}

/// One record: its line number and its fields. An empty field stands for the
/// default value.
#[derive(Clone, Debug, PartialEq)]
struct Record {
    line: usize,
    fields: Vec<String>,
}

/// Splits a record at commas or blanks. Text in single or double quotes keeps both, and
/// `/` outside quotes starts a comment.
fn split_fields(text: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut current = String::new();
    // Whether `current` holds a field that has begun, and whether the last
    // separator was a comma (then a further comma means an empty field).
    let (mut begun, mut after_comma) = (false, true);
    let mut quote = None;
    for c in text.chars() {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            } else {
                current.push(c);
            }
            continue;
        }
        match c {
            '\'' | '"' => {
                quote = Some(c);
                begun = true;
            }
            '/' => break,
            ',' => {
                if begun || after_comma {
                    fields.push(std::mem::take(&mut current));
                }
                (begun, after_comma) = (false, true);
            }
            c if c.is_whitespace() => {
                if begun {
                    fields.push(std::mem::take(&mut current));
                    (begun, after_comma) = (false, false);
                }
            }
            c => {
                current.push(c);
                begun = true;
            }
        }
    }
    if begun {
        fields.push(current);
    }
    fields
}

impl Record {
    fn error(&self, message: impl Into<String>) -> IoError {
        IoError::Parse {
            line: self.line,
            message: message.into(),
        }
    }

    fn text(&self, index: usize) -> &str {
        self.fields.get(index).map_or("", |f| f.trim())
    }

    fn optional(&self, index: usize, name: &str) -> Result<Option<f64>, IoError> {
        let text = self.text(index);
        if text.is_empty() {
            return Ok(None);
        }
        // Fortran writes double-precision exponents with D.
        let value: f64 = text
            .replace(['d', 'D'], "E")
            .parse()
            .map_err(|_| self.error(format!("{name}: expected a number, found '{text}'")))?;
        // Larger numbers mean nothing here and could overflow in a conversion.
        if value.abs() < 1e100 {
            Ok(Some(value))
        } else {
            Err(self.error(format!("{name}: '{text}' is not a usable number")))
        }
    }

    fn number(&self, index: usize, name: &str, default: f64) -> Result<f64, IoError> {
        Ok(self.optional(index, name)?.unwrap_or(default))
    }

    fn integer(&self, index: usize, name: &str, default: i64) -> Result<i64, IoError> {
        let value = self.number(index, name, default as f64)?;
        if value.fract() == 0.0 && value.abs() < 1e15 {
            Ok(value as i64)
        } else {
            Err(self.error(format!("{name}: expected an integer, found {value}")))
        }
    }

    /// A bus number. Older files mark the metered end of a branch with a minus sign.
    fn bus_number(&self, index: usize, name: &str) -> Result<u64, IoError> {
        match self.integer(index, name, 0)?.unsigned_abs() {
            0 => Err(self.error(format!("{name}: bus number is missing"))),
            n => Ok(n),
        }
    }

    /// An area or a zone, which is 1 if the field is blank.
    fn group(&self, index: usize, name: &str) -> Result<u32, IoError> {
        let number = self.integer(index, name, 1)?;
        u32::try_from(number).map_err(|_| self.error(format!("{name} is negative: {number}")))
    }

    /// The identifier of an element, which is 1 if the field is blank.
    fn id(&self, index: usize) -> Option<ElementId> {
        match self.text(index) {
            "" => ElementId::new("1"),
            text => ElementId::new(text),
        }
    }

    /// Whether ratings after the first three say something else than those.
    fn other_ratings(&self, index: usize, end: usize) -> bool {
        let value = |i| self.text(i).parse::<f64>().unwrap_or(0.0);
        let kept = [index, index + 1, index + 2].map(value);
        (index + 3..end).any(|i| value(i) > 0.0 && !kept.contains(&value(i)))
    }

    /// Ratings A, B and C, of which 0 means that there is none.
    fn ratings(&self, index: usize) -> Result<[Option<f64>; 3], IoError> {
        let one = |k: usize, name| -> Result<_, IoError> {
            let value = self.optional(index + k, name)?;
            Ok(value.filter(|r| *r > 0.0))
        };
        Ok([one(0, "RATEA")?, one(1, "RATEB")?, one(2, "RATEC")?])
    }
}

/// The records of a RAW file by section.
#[derive(Clone, Debug)]
pub struct RawCase {
    version: u32,
    base_mva: f64,
    frequency_hz: Option<f64>,
    /// Whether transformers and other branches are rated on current.
    on_current: [bool; 2],
    sections: BTreeMap<Section, Vec<Record>>,
    /// The section in which the file stops, if equipment should still follow.
    stops_in: Option<Section>,
}

/// Splits the text of a RAW file into sections and fields.
pub fn parse(text: &str) -> Result<RawCase, IoError> {
    let mut lines = text
        .lines()
        .enumerate()
        .map(|(i, l)| (i + 1, l.trim_start_matches('\u{feff}')))
        // `@!` lines are comments, used for column headings since version 34.
        .filter(|(_, l)| !l.trim_start().starts_with("@!"));
    let (line, first) = lines.next().ok_or(IoError::Parse {
        line: 1,
        message: "the file is empty".into(),
    })?;
    let id = Record {
        line,
        fields: split_fields(first),
    };
    if id.integer(0, "IC", 0)? != 0 {
        return Err(IoError::Unsupported(
            "PSS/E RAW file with IC = 1, which only holds changes to another case".into(),
        ));
    }
    let base_mva = id.number(1, "SBASE", 100.0)?;
    let frequency_hz = id.optional(5, "BASFRQ")?.filter(|f| *f > 0.0);
    if base_mva < 1e-6 {
        return Err(id.error(format!(
            "SBASE must be positive and not almost zero, found {base_mva}"
        )));
    }
    let revision = match id.optional(2, "REV")? {
        Some(v) => Some(v),
        None => version_in_comment(first),
    };
    let version = match revision {
        // The revision may have a minor part, such as 35.3.
        Some(v @ 29.0..36.0) => v.trunc() as u32,
        Some(v) => {
            return Err(IoError::Unsupported(format!(
                "PSS/E RAW version {v} (versions 29 to 35 can be read)"
            )));
        }
        None => {
            return Err(IoError::Unsupported(
                "a PSS/E RAW file without a version number in its first line, as old files are. \
                 Versions 29 to 35 can be read: if you know that it is one of them, put its \
                 number third in that line, as in `0, 100.0, 30`"
                    .into(),
            ));
        }
    };
    let on_current = [
        id.number(3, "XFRRAT", 0.0)? > 0.0,
        id.number(4, "NXFRAT", 0.0)? > 0.0,
    ];
    // Two title lines, which may hold anything.
    lines.next();
    lines.next();

    let order = sections_of(version);
    let mut current = Some(order[0]);
    let mut sections: BTreeMap<Section, Vec<Record>> = BTreeMap::new();
    for (line, text) in lines {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed == "Q" {
            current = None;
            break;
        }
        let Some(section) = current else { break };
        // A quoted '0' is a name, not the end of a section.
        let ends = trimmed
            .strip_prefix('0')
            .is_some_and(|r| r.is_empty() || r.starts_with([' ', '\t', ',', '/']));
        if ends && !within_record(section, sections.get(&section)) {
            // The next records would be read as other equipment than they are.
            if let (Some(ended), Some(first)) = (
                section_after("END OF ", trimmed).filter(|s| *s != section),
                sections.get(&section).and_then(|r| r.first()),
            ) {
                return Err(IoError::Parse {
                    line,
                    message: format!(
                        "this line ends the {} data, but the {name} data begin before line {} and \
                         do not end; a line such as '0 / END OF {name} DATA' is missing",
                        name_of(ended),
                        first.line,
                        name = name_of(section),
                    ),
                });
            }
            current = section_after("BEGIN ", trimmed).or_else(|| {
                let next = order.iter().position(|s| *s == section)? + 1;
                order.get(next).copied()
            });
            continue;
        }
        sections.entry(section).or_default().push(Record {
            line,
            fields: split_fields(trimmed),
        });
    }
    number_named_buses(&mut sections);
    if !sections.contains_key(&Section::Bus) {
        return Err(IoError::Parse {
            line: 1,
            message: "no bus data found; is this a PSS/E RAW file?".into(),
        });
    }
    Ok(RawCase {
        version,
        base_mva,
        frequency_hz,
        on_current,
        stops_in: current.filter(|s| *s <= Section::SwitchedShunt || sections.contains_key(s)),
        sections,
    })
}

/// Characters of the name in an extended bus name; the base voltage follows.
const EXTENDED_NAME: usize = 12;

/// Puts the number of the bus where a record has its extended name, `'NORTH       150.0'`: PSS/E can
/// write either. A minus sign before it marks the metered end, as with a number.
fn number_named_buses(sections: &mut BTreeMap<Section, Vec<Record>>) {
    let is_extended = |field: &str| field.len() > EXTENDED_NAME;
    let used = sections.iter().filter(|(s, _)| **s != Section::Bus);
    let mut fields = used
        .flat_map(|(_, records)| records)
        .flat_map(|r| &r.fields);
    if !fields.any(|f| is_extended(f)) {
        return;
    }
    let mut numbers = std::collections::HashMap::new();
    for r in sections.get(&Section::Bus).into_iter().flatten() {
        let name: String = r.text(1).chars().take(EXTENDED_NAME).collect();
        if let (Ok(kv), false) = (r.number(2, "BASKV", 0.0), name.is_empty()) {
            // Of two buses with the same name and voltage, neither can be meant.
            let entry = numbers.entry((name.trim().to_owned(), kv.to_bits()));
            entry
                .and_modify(|n| *n = None)
                .or_insert(Some(r.text(0).to_owned()));
        }
    }
    let number_of = |field: &str| -> Option<&String> {
        let split = field.char_indices().nth(EXTENDED_NAME)?.0;
        let kv: f64 = field[split..].trim().parse().ok()?;
        let key = (field[..split].trim().to_owned(), kv.to_bits());
        numbers.get(&key)?.as_ref()
    };
    for (_, records) in sections.iter_mut().filter(|(s, _)| **s != Section::Bus) {
        for field in records.iter_mut().flat_map(|r| &mut r.fields) {
            if !is_extended(field) {
                continue;
            }
            let metered = field.strip_prefix('-').and_then(number_of);
            let number = match (number_of(field), metered) {
                (Some(n), _) => n.clone(),
                (None, Some(n)) => format!("-{n}"),
                (None, None) => continue,
            };
            *field = number;
        }
    }
}

/// Whether the next line belongs to a transformer that has begun: its second
/// to fifth lines may start with a zero (a resistance of 0).
fn within_record(section: Section, records: Option<&Vec<Record>>) -> bool {
    if section != Section::Transformer {
        return false;
    }
    let records = records.map_or(&[][..], Vec::as_slice);
    let mut i = 0;
    while i < records.len() {
        i += transformer_lines(&records[i]);
    }
    i > records.len()
}

/// Lines of a transformer record: four with two windings, five with three.
fn transformer_lines(first: &Record) -> usize {
    let two = matches!(first.text(2), "" | "0") || first.text(2).parse() == Ok(0.0);
    if two { 4 } else { 5 }
}

/// Collects what an import could not represent, grouped by kind.
#[derive(Default)]
pub(crate) struct Notes(Vec<(String, Vec<String>)>);

impl Notes {
    /// Adds `item` (such as "bus 5") to the note with this explanation.
    pub(crate) fn add(&mut self, explanation: &str, item: String) {
        match self.0.iter_mut().find(|(e, _)| e == explanation) {
            Some((_, items)) => items.push(item),
            None => self.0.push((explanation.into(), vec![item])),
        }
    }

    pub(crate) fn finish(self) -> Vec<String> {
        const SHOWN: usize = 5;
        self.0
            .into_iter()
            .map(|(explanation, items)| {
                let more = items.len().saturating_sub(SHOWN);
                let list = items[..items.len() - more].join(", ");
                if more > 0 {
                    format!("{explanation}: {list} and {more} more")
                } else {
                    format!("{explanation}: {list}")
                }
            })
            .collect()
    }
}

/// One winding of a transformer.
struct Winding {
    bus: BusId,
    /// Turns ratio relative to the bus base voltage.
    ratio: f64,
    shift_rad: f64,
    /// Nominal winding voltage relative to the bus base voltage.
    nominal: f64,
    /// A, B and C.
    ratings: [Option<f64>; 3],
}

impl RawCase {
    fn records(&self, section: Section) -> &[Record] {
        self.sections.get(&section).map_or(&[], Vec::as_slice)
    }

    /// Builds the network. `name` becomes its name.
    pub fn to_import(&self, name: &str) -> Result<Import, IoError> {
        let mut net = Network::new(name, self.base_mva);
        net.frequency_hz = self.frequency_hz;
        let mut notes = Notes::default();
        if let Some(section) = self.stops_in {
            notes.add(
                "the file stops before its last section, so equipment may be missing; it stops in",
                format!("the {} data", name_of(section)),
            );
        }
        self.add_buses(&mut net)?;
        self.add_loads(&mut net, &mut notes)?;
        self.add_shunts(&mut net, &mut notes)?;
        self.add_generators(&mut net, &mut notes)?;
        self.add_branches(&mut net, &mut notes)?;
        self.add_switching_devices(&mut net)?;
        self.add_transformers(&mut net, &mut notes)?;
        self.add_dc_lines(&mut net, &mut notes)?;
        self.note_missing(&mut notes)?;
        let rated = |kind| {
            let mut branches = net.branches().iter();
            branches.any(|b| b.kind == kind && b.rate_a_mva.is_some())
        };
        let kinds = [
            (BranchKind::Transformer, "transformers"),
            (BranchKind::Line, "lines"),
        ];
        for ((kind, name), on_current) in kinds.into_iter().zip(self.on_current) {
            if on_current && rated(kind) {
                notes.add(
                    "the file has ratings of current, expressed as MVA; compute the loading from the current for the same percentages",
                    name.into(),
                );
            }
        }
        Ok(Import {
            network: net,
            notes: notes.finish(),
            places: None,
        })
    }

    fn pu(&self, mw: f64) -> f64 {
        mw / self.base_mva
    }

    fn add_buses(&self, net: &mut Network) -> Result<(), IoError> {
        for r in self.records(Section::Bus) {
            let kind = match r.integer(3, "IDE", 1)? {
                1 => BusKind::Pq,
                2 => BusKind::Pv,
                3 => BusKind::Slack,
                4 => BusKind::Isolated,
                other => return Err(r.error(format!("unknown bus type code {other}"))),
            };
            let name = r.text(1);
            // Before version 31, a shunt comes after IDE, and there are no voltage limits.
            let old = self.version <= 30;
            let (area, voltage) = if old { (6, 8) } else { (4, 7) };
            let limit = |index, name, default| match old {
                true => Ok(default),
                false => r.number(index, name, default),
            };
            let bus = net.add_bus(Bus {
                external_id: r.bus_number(0, "I")?,
                name: (!name.is_empty()).then(|| name.to_string()),
                kind,
                base_kv: r.number(2, "BASKV", 0.0)?,
                vm_init_pu: r.number(voltage, "VM", 1.0)?,
                va_init_rad: deg_to_rad(r.number(voltage + 1, "VA", 0.0)?),
                vm_max_pu: limit(9, "NVHI", 1.1)?,
                vm_min_pu: limit(10, "NVLO", 0.9)?,
                area: r.group(area, "AREA")?,
                zone: r.group(area + 1, "ZONE")?,
            });
            let bus = bus.map_err(|e| r.error(e.to_string()))?;
            if old {
                let (g, b) = (r.number(4, "GL", 0.0)?, r.number(5, "BL", 0.0)?);
                if g != 0.0 || b != 0.0 {
                    net.add_shunt(Shunt::new(bus, self.pu(g), self.pu(b)))?;
                }
            }
        }
        Ok(())
    }

    fn bus(&self, net: &Network, r: &Record, index: usize, name: &str) -> Result<BusId, IoError> {
        let number = r.bus_number(index, name)?;
        net.bus_by_external_id(number)
            .ok_or_else(|| r.error(format!("{name} refers to unknown bus {number}")))
    }

    fn add_loads(&self, net: &mut Network, notes: &mut Notes) -> Result<(), IoError> {
        for r in self.records(Section::Load) {
            let bus = self.bus(net, r, 0, "I")?;
            let number = net.bus(bus).external_id;
            let in_service = r.integer(2, "STATUS", 1)? != 0;
            let id = r.id(1);
            let value = |index, name| r.number(index, name, 0.0);
            let (p, q) = (value(5, "PL")?, value(6, "QL")?);
            let (ip, iq) = (value(7, "IP")?, value(8, "IQ")?);
            // A constant admittance draws |V|² YP and −|V|² YQ, which is a shunt.
            let (yp, yq) = (value(9, "YP")?, value(10, "YQ")?);
            if yp != 0.0 || yq != 0.0 {
                net.add_shunt(Shunt {
                    in_service,
                    ..Shunt::new(bus, self.pu(yp), self.pu(yq))
                })?;
            }
            if self.version >= 34 && r.integer(16, "DGENF", 0)? != 0 {
                let (p, q) = (value(14, "DGENP")?, value(15, "DGENQ")?);
                if p != 0.0 || q != 0.0 {
                    net.add_load(Load {
                        id,
                        in_service,
                        ..Load::new(bus, self.pu(-p), self.pu(-q))
                    })?;
                    notes.add(
                        "distributed generation of loads becomes a negative load",
                        format!("bus {number}"),
                    );
                }
            }
            if p != 0.0 || q != 0.0 || [ip, iq, yp, yq] == [0.0; 4] {
                net.add_load(Load {
                    id,
                    in_service,
                    ..Load::new(bus, self.pu(p), self.pu(q))
                })?;
            }
            if ip != 0.0 || iq != 0.0 {
                net.add_load(Load {
                    id,
                    in_service,
                    voltage: VoltageShares {
                        i_p_percent: 100.0,
                        i_q_percent: 100.0,
                        ..VoltageShares::default()
                    },
                    ..Load::new(bus, self.pu(ip), self.pu(iq))
                })?;
            }
        }
        Ok(())
    }

    fn add_shunts(&self, net: &mut Network, notes: &mut Notes) -> Result<(), IoError> {
        for r in self.records(Section::FixedShunt) {
            let bus = self.bus(net, r, 0, "I")?;
            let (g, b) = (r.number(3, "GL", 0.0)?, r.number(4, "BL", 0.0)?);
            net.add_shunt(Shunt {
                in_service: r.integer(2, "STATUS", 1)? != 0,
                ..Shunt::new(bus, self.pu(g), self.pu(b))
            })?;
        }
        // Version 35 has an identifier after the bus and a node after the regulated bus.
        // Before version 32 there is no status.
        let (mode, status, initial) = match self.version {
            35.. => (2, Some(4), 11),
            32..35 => (1, Some(3), 9),
            _ => (1, None, 7),
        };
        for r in self.records(Section::SwitchedShunt) {
            let bus = self.bus(net, r, 0, "I")?;
            let in_service = match status {
                Some(index) => r.integer(index, "STAT", 1)? != 0,
                None => true,
            };
            net.add_shunt(Shunt {
                in_service,
                ..Shunt::new(bus, 0.0, self.pu(r.number(initial, "BINIT", 0.0)?))
            })?;
            if in_service && r.integer(mode, "MODSW", 1)? != 0 {
                notes.add(
                    "switched shunts are held at their initial value (BINIT)",
                    format!("bus {}", net.bus(bus).external_id),
                );
            }
        }
        Ok(())
    }

    fn add_generators(&self, net: &mut Network, notes: &mut Notes) -> Result<(), IoError> {
        // Version 35 has the regulated node after the regulated bus.
        let shift = usize::from(self.version >= 35);
        for r in self.records(Section::Generator) {
            let bus = self.bus(net, r, 0, "I")?;
            let number = net.bus(bus).external_id;
            let mut in_service = r.integer(14 + shift, "STAT", 1)? != 0;
            if in_service && net.bus(bus).kind == BusKind::Pq {
                in_service = false;
                notes.add(
                    "generators at a load bus (type 1) are out of service, as in PSS/E",
                    format!("bus {number}"),
                );
            }
            let value = |index, name, default| r.number(index, name, default).map(|v| self.pu(v));
            net.add_generator(Generator {
                bus,
                id: r.id(1),
                p_pu: value(2, "PG", 0.0)?,
                q_pu: value(3, "QG", 0.0)?,
                q_max_pu: value(4, "QT", 9999.0)?,
                q_min_pu: value(5, "QB", -9999.0)?,
                vm_setpoint_pu: r.number(6, "VS", 1.0)?,
                in_service,
                p_max_pu: value(16 + shift, "PT", 9999.0)?,
                p_min_pu: value(17 + shift, "PB", -9999.0)?,
            })?;
            let g = &net.generators()[net.generators().len() - 1];
            if in_service && g.q_max_pu == g.q_min_pu && net.bus(bus).kind == BusKind::Pv {
                notes.add(
                    "generators with equal reactive limits have a fixed reactive power in PSS/E; here only if the limits are enforced",
                    format!("bus {number}"),
                );
            }
            let regulated = r.integer(7, "IREG", 0)?.unsigned_abs();
            if in_service && regulated != 0 && regulated != number {
                notes.add(
                    "generators that regulate another bus hold their set point at their own bus",
                    format!("bus {number} (regulates {regulated})"),
                );
            }
        }
        Ok(())
    }

    /// Reactance and resistance as they are, or a small reactance if both are 0.
    fn series(r_pu: f64, x_pu: f64, notes: &mut Notes, item: impl Fn() -> String) -> (f64, f64) {
        if r_pu != 0.0 || x_pu != 0.0 {
            return (r_pu, x_pu);
        }
        notes.add(
            "branches without impedance get a reactance of 1e-5 pu",
            item(),
        );
        (0.0, ZERO_IMPEDANCE_X_PU)
    }

    fn add_branches(&self, net: &mut Network, notes: &mut Notes) -> Result<(), IoError> {
        // Since version 34 a name follows B, and there are twelve ratings.
        let (rating, shunts) = if self.version >= 34 { (7, 19) } else { (6, 9) };
        for r in self.records(Section::Branch) {
            let from = self.bus(net, r, 0, "I")?;
            let to = self.bus(net, r, 1, "J")?;
            let item = |net: &Network| {
                let number = |b| net.bus(b).external_id;
                format!("{} to {} ('{}')", number(from), number(to), r.text(2))
            };
            let in_service = r.integer(shunts + 4, "ST", 1)? != 0;
            if r.other_ratings(rating, shunts) {
                notes.add(OTHER_RATINGS, item(net));
            }
            let (r_pu, x_pu) = Self::series(
                r.number(3, "R", 0.0)?,
                r.number(4, "X", 0.0)?,
                notes,
                || item(net),
            );
            let [rate_a_mva, rate_b_mva, rate_c_mva] = r.ratings(rating)?;
            net.add_branch(Branch {
                id: r.id(2),
                rate_a_mva,
                rate_b_mva,
                rate_c_mva,
                max_loading_percent: 100.0,
                in_service,
                ..Branch::line(from, to, r_pu, x_pu, r.number(5, "B", 0.0)?)
            })
            .map_err(|e| r.error(e.to_string()))?;
            let ends = [(from, shunts, "GI", "BI"), (to, shunts + 2, "GJ", "BJ")];
            for (bus, index, g_name, b_name) in ends {
                let g = r.number(index, g_name, 0.0)?;
                let b = r.number(index + 1, b_name, 0.0)?;
                if in_service && (g != 0.0 || b != 0.0) {
                    net.add_shunt(Shunt::new(bus, g, b))?;
                    notes.add(
                        "line shunts become bus shunts, which stay when the line is taken out",
                        item(net),
                    );
                }
            }
        }
        Ok(())
    }

    fn add_switching_devices(&self, net: &mut Network) -> Result<(), IoError> {
        let records = self.records(Section::SwitchingDevice);
        for r in records {
            // The first releases of version 34 had a name in place of the reactance, and
            // fewer fields.
            if r.fields.len() <= 11 && r.number(3, "X", 0.0).is_err() {
                return Err(IoError::Unsupported(format!(
                    "the switching device in line {} of the PSS/E RAW file, which is written as in \
                     the first releases of version 34 (save the case as version 33 or 35)",
                    r.line
                )));
            }
            let from = self.bus(net, r, 0, "I")?;
            let to = self.bus(net, r, 1, "J")?;
            let x = r.number(3, "X", 0.0)?;
            let [rate_a_mva, rate_b_mva, rate_c_mva] = r.ratings(4)?;
            net.add_branch(Branch {
                id: r.id(2),
                rate_a_mva,
                rate_b_mva,
                rate_c_mva,
                max_loading_percent: 100.0,
                in_service: r.integer(16, "STAT", 1)? != 0,
                ..Branch::line(
                    from,
                    to,
                    0.0,
                    if x == 0.0 { ZERO_IMPEDANCE_X_PU } else { x },
                    0.0,
                )
            })
            .map_err(|e| r.error(e.to_string()))?;
        }
        Ok(())
    }

    /// Reads `WINDVn, NOMVn, ANGn, RATAn` of a winding. `cw` is the unit of the ratio.
    fn winding(net: &Network, r: &Record, bus: BusId, cw: i64) -> Result<Winding, IoError> {
        let base_kv = net.bus(bus).base_kv;
        let per_base = |kv: f64| {
            if base_kv > 0.0 {
                Ok(kv / base_kv)
            } else {
                Err(r.error(format!(
                    "the base voltage of bus {} is needed for a winding voltage in kV",
                    net.bus(bus).external_id
                )))
            }
        };
        let nominal = match r.number(1, "NOMV", 0.0)? {
            0.0 => 1.0,
            kv => per_base(kv)?,
        };
        let ratio = match (cw, r.optional(0, "WINDV")?) {
            (2, Some(kv)) => per_base(kv)?,
            (3, Some(v)) => v * nominal,
            (_, Some(v)) => v,
            (3, None) => nominal,
            (_, None) => 1.0,
        };
        if ratio < 1e-6 {
            return Err(r.error(format!(
                "winding ratio must be positive and not almost zero, found {ratio}"
            )));
        }
        Ok(Winding {
            bus,
            ratio,
            shift_rad: deg_to_rad(r.number(2, "ANG", 0.0)?),
            nominal,
            ratings: r.ratings(3)?,
        })
    }

    fn add_transformers(&self, net: &mut Network, notes: &mut Notes) -> Result<(), IoError> {
        // Control mode and impedance correction table of a winding: nine more
        // ratings since version 34, and a node number in version 35.
        let (cod, tab) = match self.version {
            35 => (15, 23),
            34 => (15, 22),
            _ => (6, 13),
        };
        let mut next_bus = net.buses().iter().map(|b| b.external_id).max().unwrap_or(0) + 1;
        let records = self.records(Section::Transformer);
        let mut i = 0;
        while i < records.len() {
            let r = &records[i];
            let count = transformer_lines(r);
            let lines = records
                .get(i..i + count)
                .ok_or_else(|| r.error("the transformer record is cut off"))?;
            i += count;
            let z = &lines[1];

            let buses = (0..count - 2)
                .map(|k| self.bus(net, r, k, ["I", "J", "K"][k]))
                .collect::<Result<Vec<_>, _>>()?;
            let item = |net: &Network| {
                let numbers: Vec<String> = buses
                    .iter()
                    .map(|b| net.bus(*b).external_id.to_string())
                    .collect();
                format!("{} ('{}')", numbers.join(" to "), r.text(3))
            };
            let code = |index, name, max: i64| match r.integer(index, name, 1)? {
                c if (1..=max).contains(&c) => Ok(c),
                c => Err(r.error(format!("{name} must be 1 to {max}, found {c}"))),
            };
            let (cw, cz, cm) = (code(4, "CW", 3)?, code(5, "CZ", 3)?, code(6, "CM", 2)?);
            let status = r.integer(11, "STAT", 1)?;
            let id = r.id(3);
            let windings = buses
                .iter()
                .zip(&lines[2..])
                .map(|(b, l)| Self::winding(net, l, *b, cw))
                .collect::<Result<Vec<_>, _>>()?;
            if lines[2..count].iter().any(|l| l.other_ratings(3, cod)) {
                notes.add(OTHER_RATINGS, item(net));
            }
            for l in &lines[2..count] {
                // The second winding of a two-winding transformer has no controls.
                if status != 0 && l.integer(cod, "COD", 0)? > 0 {
                    notes.add(
                        "transformers with automatic tap or phase control are held at the ratio and angle in the file",
                        item(net),
                    );
                }
                if status != 0 && l.integer(tab, "TAB", 0)? != 0 {
                    notes.add(
                        "impedance correction tables of transformers are not applied",
                        item(net),
                    );
                }
            }

            // Impedance between the windings `a` and `b` on the system base.
            let pair = |k: usize, names: [&str; 3], a: &Winding| -> Result<(f64, f64), IoError> {
                let mut resistance = z.number(3 * k, names[0], 0.0)?;
                let mut reactance = z.number(3 * k + 1, names[1], 0.0)?;
                if cz == 1 {
                    return Ok((resistance, reactance));
                }
                let base = z.number(3 * k + 2, names[2], self.base_mva)?;
                if base <= 0.0 {
                    return Err(z.error(format!("{} must be positive", names[2])));
                }
                if cz == 3 {
                    // Load loss in watts and the magnitude of the impedance.
                    resistance = resistance * 1e-6 / base;
                    let square = reactance * reactance - resistance * resistance;
                    if square < 0.0 {
                        return Err(z.error("load loss exceeds the impedance magnitude"));
                    }
                    reactance = square.sqrt();
                }
                let scale = a.nominal * a.nominal * self.base_mva / base;
                Ok((resistance * scale, reactance * scale))
            };
            if cz == 1 && windings.iter().any(|w| (w.nominal - 1.0).abs() > 1e-9) {
                notes.add(
                    "impedances of transformers with CZ = 1 are taken on the base voltage of the bus, not on the nominal voltage of the winding, which differs",
                    item(net),
                );
            }
            let first = pair(0, ["R1-2", "X1-2", "SBASE1-2"], &windings[0])?;

            // STAT of three windings: 2, 3 and 4 take out winding 2, 3 and 1.
            let connected = |k: usize| match (count, status) {
                (_, 0) => false,
                (5, 2) => k != 1,
                (5, 3) => k != 2,
                (5, 4) => k != 0,
                (4, s) => s == 1,
                _ => true,
            };
            let transformer = |w: &Winding, to, (r_pu, x_pu), ratio, shift, in_service| Branch {
                from: w.bus,
                to,
                id,
                kind: BranchKind::Transformer,
                r_pu,
                x_pu,
                b_pu: 0.0,
                tap_ratio: ratio,
                phase_shift_rad: shift,
                rate_a_mva: w.ratings[0],
                rate_b_mva: w.ratings[1],
                rate_c_mva: w.ratings[2],
                max_loading_percent: 100.0,
                in_service,
            };
            if count == 4 {
                // The impedance lies between two ideal transformers. Moving the
                // second one to the first multiplies it by the square of its ratio.
                let [w1, w2] = [&windings[0], &windings[1]];
                let t2 = w2.ratio * w2.ratio;
                let series = Self::series(first.0 * t2, first.1 * t2, notes, || item(net));
                let branch = transformer(
                    w1,
                    w2.bus,
                    series,
                    w1.ratio / w2.ratio,
                    w1.shift_rad,
                    connected(0),
                );
                net.add_branch(branch).map_err(|e| r.error(e.to_string()))?;
            } else {
                let second = pair(1, ["R2-3", "X2-3", "SBASE2-3"], &windings[1])?;
                let third = pair(2, ["R3-1", "X3-1", "SBASE3-1"], &windings[2])?;
                let half = |a: f64, b: f64, c: f64| (a + b - c) / 2.0;
                let star = [
                    (first, third, second),
                    (first, second, third),
                    (second, third, first),
                ]
                .map(|(a, b, c)| (half(a.0, b.0, c.0), half(a.1, b.1, c.1)));
                let name = r.text(10);
                let any = (0..3).any(connected);
                let centre = net
                    .add_bus(Bus {
                        external_id: next_bus,
                        name: Some(format!(
                            "star point {}",
                            if name.is_empty() {
                                item(net)
                            } else {
                                name.to_string()
                            }
                        )),
                        kind: if any { BusKind::Pq } else { BusKind::Isolated },
                        base_kv: net.bus(buses[0]).base_kv,
                        vm_init_pu: z.number(9, "VMSTAR", 1.0)?,
                        va_init_rad: deg_to_rad(z.number(10, "ANSTAR", 0.0)?),
                        // Not a real bus, so no operating limits.
                        vm_min_pu: 0.0,
                        vm_max_pu: 2.0,
                        area: net.bus(buses[0]).area,
                        zone: net.bus(buses[0]).zone,
                    })
                    .map_err(|e| r.error(e.to_string()))?;
                next_bus += 1;
                notes.add(
                    "three-winding transformers become three branches to an added bus",
                    format!("{} at bus {}", item(net), net.bus(centre).external_id),
                );
                for (k, w) in windings.iter().enumerate() {
                    let series = Self::series(star[k].0, star[k].1, notes, || item(net));
                    let branch = transformer(w, centre, series, w.ratio, w.shift_rad, connected(k));
                    net.add_branch(branch).map_err(|e| r.error(e.to_string()))?;
                }
            }

            let (mag1, mag2) = (r.number(7, "MAG1", 0.0)?, r.number(8, "MAG2", 0.0)?);
            if connected(0) && (mag1 != 0.0 || mag2 != 0.0) {
                let (g, b) = if cm == 1 {
                    (mag1, mag2)
                } else {
                    // No-load loss in watts and exciting current on the winding base.
                    let nominal = windings[0].nominal * windings[0].nominal;
                    let base = z.number(2, "SBASE1-2", self.base_mva)?;
                    let g = mag1 * 1e-6 / self.base_mva / nominal;
                    let y = mag2 * base / self.base_mva / nominal;
                    (g, -(y * y - g * g).max(0.0).sqrt())
                };
                net.add_shunt(Shunt::new(buses[0], g, b))?;
                notes.add(
                    "magnetizing admittances become shunts at the first winding's bus, which stay when the transformer is taken out",
                    item(net),
                );
            }
        }
        Ok(())
    }

    /// Two-terminal DC lines as a load at the rectifier and a negative load at
    /// the inverter. The scheduled voltage, compounded by `RCOMP`, and the
    /// scheduled power or current give the current and with it both powers.
    fn add_dc_lines(&self, net: &mut Network, notes: &mut Notes) -> Result<(), IoError> {
        for lines in self.records(Section::TwoTerminalDc).chunks(3) {
            let r = &lines[0];
            let mode = r.integer(1, "MDC", 0)?;
            if mode == 0 {
                continue;
            }
            let [_, rectifier, inverter] = lines else {
                return Err(r.error("the two-terminal DC record is cut off"));
            };
            let resistance = r.number(2, "RDC", 0.0)?;
            let schedule = r.number(3, "SETVL", 0.0)?;
            let voltage = r.number(4, "VSCHD", 0.0)?;
            let compounding = r.number(6, "RCOMP", 0.0)?;
            // Voltages in kV and currents in kA: the inverter voltage is
            // VSCHD − I·RCOMP, the rectifier voltage is higher by I·RDC.
            let current = match mode {
                1 => {
                    // A negative set point is the power at the inverter.
                    let end = if schedule < 0.0 { 0.0 } else { resistance };
                    let slope = end - compounding;
                    let square = voltage * voltage + 4.0 * slope * schedule.abs();
                    if voltage <= 0.0 || square < 0.0 {
                        return Err(r.error("the DC line cannot carry its scheduled power"));
                    }
                    2.0 * schedule.abs() / (voltage + square.sqrt())
                }
                2 => schedule / 1000.0,
                other => return Err(r.error(format!("MDC must be 0, 1 or 2, found {other}"))),
            };
            let received = current * (voltage - current * compounding);
            let sent = received + current * current * resistance;
            let inverter_kv = voltage - current * compounding;
            let rectifier_kv = inverter_kv + current * resistance;
            let mut reactive_known = true;
            let ends = [
                (rectifier, "IPR", sent, rectifier_kv),
                (inverter, "IPI", -received, inverter_kv),
            ];
            for (record, name, mw, dc_kv) in ends {
                let bus = self.bus(net, record, 0, name)?;
                let vm = net.bus(bus).vm_init_pu;
                let mvar = Self::converter_mvar(record, mw, dc_kv, vm)?;
                reactive_known &= mvar.is_some();
                net.add_load(Load::new(bus, self.pu(mw), self.pu(mvar.unwrap_or(0.0))))?;
            }
            let item = format!("'{}' ({received:.1} MW at the inverter)", r.text(0));
            notes.add(
                if reactive_known {
                    "two-terminal DC lines become fixed loads at both ends, with the converters' reactive power at the voltage in the file"
                } else {
                    "two-terminal DC lines become fixed active power at both ends; the converter data does not give their reactive power"
                },
                item,
            );
        }
        Ok(())
    }

    /// Reactive power drawn by a line-commutated converter with `mw` through it.
    ///
    /// Its power factor is the DC voltage over the no-load DC voltage,
    /// NB · (3√2/π) · EBAS · TR / TAP · |V|. This leaves out the exact shape of the
    /// commutation overlap, which matters about 0.3 % on the IEEE 300-bus system.
    /// `None` without usable converter data.
    fn converter_mvar(
        record: &Record,
        mw: f64,
        dc_kv: f64,
        vm_pu: f64,
    ) -> Result<Option<f64>, IoError> {
        let bridges = record.number(1, "NB", 0.0)?;
        let base_kv = record.number(6, "EBAS", 0.0)?;
        let ratio = record.number(7, "TR", 1.0)?;
        let tap = record.number(8, "TAP", 1.0)?;
        let no_load_kv = bridges * 3.0 * std::f64::consts::SQRT_2 / std::f64::consts::PI
            * (base_kv * ratio / tap * vm_pu);
        let power_factor = dc_kv / no_load_kv;
        let usable = power_factor > 0.0 && power_factor <= 1.0;
        Ok(usable.then(|| mw.abs() * power_factor.acos().tan()))
    }

    /// Notes for equipment that changes the power flow and is not modelled.
    fn note_missing(&self, notes: &mut Notes) -> Result<(), IoError> {
        const LEFT_OUT: &str =
            "left out because OpenFlux has no model for it, so its power is missing";
        let named = |r: &Record| format!("'{}'", r.text(0));
        // Each of these lines takes three records; the first holds name and mode.
        for r in self.records(Section::VscDc).iter().step_by(3) {
            if r.integer(1, "MDC", 1)? != 0 {
                notes.add(LEFT_OUT, format!("VSC DC line {}", named(r)));
            }
        }
        if let Some(r) = self.records(Section::MultiTerminalDc).first() {
            notes.add(LEFT_OUT, format!("multi-terminal DC line {}", named(r)));
        }
        for r in self.records(Section::Facts) {
            if r.integer(3, "MODE", 1)? != 0 {
                notes.add(
                    LEFT_OUT,
                    format!("FACTS device {} at bus {}", named(r), r.text(1)),
                );
            }
        }
        if let Some(r) = self.records(Section::Gne).first() {
            notes.add(LEFT_OUT, format!("GNE device {}", named(r)));
        }
        for r in self.records(Section::InductionMachine) {
            if r.integer(2, "STAT", 1)? != 0 {
                notes.add(LEFT_OUT, format!("induction machine at bus {}", r.text(0)));
            }
        }
        if !self.records(Section::Substation).is_empty() {
            notes.add(
                "node-breaker data is not used; the bus and branch records are",
                "substation section".into(),
            );
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The same network in every version. `{...}` stands for what differs.
    fn case(version: u32) -> String {
        let late = version >= 34;
        let v35 = version == 35;
        let ratings = |a: f64| {
            if late {
                format!("{a}, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0")
            } else {
                format!("{a}, 0, 0")
            }
        };
        let name = if late { "'a / name, with commas'," } else { "" };
        let node = if v35 { "0," } else { "" };
        let id = if v35 { "'1'," } else { "" };
        let system = if late {
            "GENERAL, THRSHZ=0.0001\n0 / END OF SYSTEM-WIDE DATA, BEGIN BUS DATA\n"
        } else {
            ""
        };
        let switches = match version {
            35 => format!(
                "0 / END OF BRANCH DATA, BEGIN SYSTEM SWITCHING DEVICE DATA\n\
                 20, 30, '1', 0.0001, {}, 0, 1, 1, 2, 'open'\n\
                 0 / END OF SYSTEM SWITCHING DEVICE DATA, BEGIN TRANSFORMER DATA\n",
                ratings(90.0)
            ),
            34 => "0 /\n0 /\n".into(),
            _ => "0 / END OF BRANCH DATA, BEGIN TRANSFORMER DATA\n".into(),
        };
        format!(
            "0, 50.0, {version}, 0, 1, 50.0 / a comment\n\
             title\n\
             0 / second title that looks like the end of a section\n\
             @! I, 'NAME', BASKV\n\
             {system}\
             10,'SOUTH, OLD ',150.0,3,1,1,1,1.02,5.0\n\
             20 'NORTH' 150.0 1 1 1 1 0.99 -1.0 1.05 0.95\n\
             30,,36.0,2,,,,,,1.1,0.9\n\
             0 / END OF BUS DATA, BEGIN LOAD DATA\n\
             20,'1',1,1,1,25.0,5.0,0,0,10.0,-4.0,1\n\
             30,'1',0,1,1,5.0,1.0\n\
             0 / END OF LOAD DATA, BEGIN FIXED SHUNT DATA\n\
             20,'1',1,0.5,6.0\n\
             0 / END OF FIXED SHUNT DATA, BEGIN GENERATOR DATA\n\
             10,'1',30.0,2.0,40.0,-20.0,1.02,0,{node}100,0,1,0,0,1,1,100,80.0,10.0\n\
             30,'1',1.2D1,0,,,1.01,20,{node}100,0,1,0,0,1,1,100,15.0,0\n\
             0 / END OF GENERATOR DATA, BEGIN BRANCH DATA\n\
             10,-20,'1',0.01,0.08,0.03,{name}{r60},0,0.001,0,0.002,1,1,10\n\
             {switches}\
             20,30,0,'T1',1,2,1,0.002,-0.01,2,'TR',1,1,1\n\
             0.004,0.10,25.0\n\
             1.05,0,30.0,{r40},0,0,{node}1.1,0.9,1.1,0.9,33,0,0,0,0\n\
             0.98,0\n\
             0 / END OF TRANSFORMER DATA, BEGIN AREA DATA\n\
             0 / END OF AREA DATA, BEGIN SWITCHED SHUNT DATA\n\
             30,{id}1,0,1,1.0,1.0,0,{node}100,'',-3.0,1,-3.0\n\
             0 / END OF SWITCHED SHUNT DATA\n\
             Q\n\
             anything after Q is ignored\n",
            r60 = ratings(60.0),
            r40 = ratings(40.0),
        )
    }

    fn import(text: &str) -> Import {
        parse(text).unwrap().to_import("x").unwrap()
    }

    #[test]
    fn constant_current_loads_keep_their_model() {
        let text = case(33).replace("25.0,5.0,0,0,10.0,-4.0", "25.0,5.0,7.5,2.5,10.0,-4.0");
        let net = import(&text).network;
        let load = &net.loads()[1];
        assert_eq!((load.p_pu, load.q_pu), (0.15, 0.05));
        let (p, q) = load.power_at(0.9);
        assert!((p - 0.135).abs() < 1e-15 && (q - 0.045).abs() < 1e-15);
        assert_eq!((net.loads()[0].p_pu, net.loads()[0].q_pu), (0.5, 0.1));
    }

    #[test]
    fn every_version_gives_the_same_network() {
        let v33 = import(&case(33));
        let net = &v33.network;
        assert_eq!(net.base_mva(), 50.0);
        assert_eq!(net.buses().len(), 3);
        assert_eq!(net.buses()[0].name.as_deref(), Some("SOUTH, OLD"));
        assert_eq!(net.buses()[1].name.as_deref(), Some("NORTH"));
        assert_eq!(net.buses()[1].vm_max_pu, 1.05);
        assert_eq!(
            (net.buses()[2].name.as_deref(), net.buses()[2].vm_init_pu),
            (None, 1.0)
        );
        // 25 MW and 5 MVAr on 50 MVA; the admittance part becomes a shunt.
        assert_eq!((net.loads()[0].p_pu, net.loads()[0].q_pu), (0.5, 0.1));
        assert!(!net.loads()[1].in_service);
        let shunts: Vec<(u64, f64, f64)> = net
            .shunts()
            .iter()
            .map(|s| (net.bus(s.bus).external_id, s.g_pu, s.b_pu))
            .collect();
        assert_eq!(
            shunts,
            [
                (20, 0.2, -0.08), // load admittance
                (20, 0.01, 0.12), // fixed shunt
                (30, 0.0, -0.06), // switched shunt
                (10, 0.0, 0.001), // line shunts
                (20, 0.0, 0.002),
                (20, 0.002, -0.01), // magnetizing admittance
            ]
        );
        let g = &net.generators()[1];
        assert_eq!((g.p_pu, g.vm_setpoint_pu), (0.24, 1.01));
        assert_eq!((g.p_max_pu, g.q_max_pu), (0.3, 9999.0 / 50.0));
        let line = &net.branches()[0];
        assert_eq!((line.r_pu, line.x_pu, line.b_pu), (0.01, 0.08, 0.03));
        assert_eq!(line.rate_a_mva, Some(60.0));
        let t = &net.branches()[1];
        // From 25 to 50 MVA doubles the impedance; the second ratio is 0.98.
        assert!((t.x_pu - 0.2 * 0.98 * 0.98).abs() < 1e-15);
        assert!((t.tap_ratio - 1.05 / 0.98).abs() < 1e-15);
        assert!((t.phase_shift_rad - 30f64.to_radians()).abs() < 1e-15);
        assert_eq!(
            (t.kind, t.rate_a_mva),
            (BranchKind::Transformer, Some(40.0))
        );
        let notes = v33.notes.join("\n");
        for expected in [
            "regulate another bus",
            "switched shunts",
            "line shunts",
            "magnetizing",
        ] {
            assert!(notes.contains(expected), "{expected} in {notes}");
        }

        for version in [32, 34, 35] {
            let other = import(&case(version));
            assert_eq!(other.notes, v33.notes, "version {version}");
            if version == 35 {
                let switch = &other.network.branches()[1];
                assert_eq!((switch.x_pu, switch.in_service), (1e-4, false));
                assert_eq!(switch.rate_a_mva, Some(90.0));
                assert_eq!(&other.network.branches()[2], t);
            } else {
                assert!(other.network == *net, "version {version}");
            }
        }
    }

    /// Section names are optional, and blanks and commas can be mixed.
    #[test]
    fn sections_follow_in_order_without_names() {
        let bare: String = case(33)
            .replace(
                "BEGIN AREA DATA\n",
                "BEGIN AREA DATA\n0\n0\n0\n0\n0\n0\n0\n0\n0\n0\n",
            )
            .lines()
            .map(|l| match l.strip_prefix("0 / END") {
                Some(rest) if rest.contains("AREA DATA, BEGIN SWITCHED") => String::new(),
                Some(_) => "0\n".into(),
                None => format!("{l}\n"),
            })
            .collect();
        assert!(import(&bare).network == import(&case(33)).network);
    }

    #[test]
    fn old_files_name_their_version_in_a_comment() {
        let v = version_in_comment;
        assert_eq!(
            v("0, 100.00   / PSS/E-29.3    WED, SEP 15 2021  21:04"),
            Some(29.3)
        );
        assert_eq!(
            v("0, 100.0 / PSS(tm)E-30 RAW created by rawd30"),
            Some(30.0)
        );
        assert_eq!(v("0, 100.0 / PSS(R)E 30 RAW created"), Some(30.0));
        assert_eq!(v("0, 100.0 / PSS\u{ae}E-31.0"), Some(31.0));
        assert_eq!(v("0, 100.0 / May 16, 2017; Simulator Version 20"), None);
        assert_eq!(v("0, 100.0 / PSSE case of the year 2020"), None);
        let error = parse("0, 100.0 / a case\n\n\n1,'A',400,3\n0\nQ\n").unwrap_err();
        assert!(
            error.to_string().contains("put its number third"),
            "{error}"
        );
        let error = parse("0, 100.0 / PSS/E-26.2\n\n\n1,'A',400,3\n0\nQ\n").unwrap_err();
        assert!(error.to_string().contains("29 to 35"), "{error}");
    }

    #[test]
    fn sections_of_old_files_have_another_order() {
        // Shunts at the buses, no voltage limits, and switched shunts before the
        // impedance corrections, without a status.
        let text = "0, 100.0 / PSS/E-30.3\n\n\n\
            1,'A',110,3,0,0,4,5,1.02,-3,1\n2,'B',110,1,2,-30,4,6,1.01,-4,1\n0\n\
            2,'1',1,4,6,50,10,0,0,0,0,1\n0\n\
            1,'1',50,0,99,-99,1.02,0,100,0,1,0,0,1,1,100,99,0,1,1\n0\n\
            1,-2,'1',0.01,0.1,0.02,80,90,95,0,0,0,0,1,10,1,1\n0\n0\n4,1,0,5,'AREA'\n0\n0\n0\n\
            2,1,1.05,0.95,0,100,'   ',40,2,20\n0 / end of shunt cards\n\
            1,0,1,30,1.1\n0\n0\n0\n6,'ZONE'\n0\n4,5,'A',10\n0 / end of area transaction cards\n\
            1,'OWNER'\n0\n0\n";
        let import = import(text);
        let net = &import.network;
        assert_eq!(import.notes.len(), 1, "{:?}", import.notes);
        assert!(import.notes[0].contains("BINIT"));
        let bus = &net.buses()[1];
        assert_eq!((bus.area, bus.zone, bus.vm_init_pu), (4, 6, 1.01));
        assert_eq!((bus.vm_min_pu, bus.vm_max_pu), (0.9, 1.1));
        let shunts: Vec<_> = net
            .shunts()
            .iter()
            .map(|s| (s.g_pu, s.b_pu, s.in_service))
            .collect();
        assert_eq!(shunts, [(0.02, -0.3, true), (0.0, 0.4, true)]);
        assert_eq!(net.branches()[0].rate_c_mva, Some(95.0));
    }

    #[test]
    fn switching_devices_of_version_34_are_read_unless_written_the_first_way() {
        let with = |record: &str| case(34).replace("0 /\n0 /\n", &format!("0 /\n{record}\n0 /\n"));
        let ratings = ["90.0"; 12].join(",");
        let late = import(&with(&format!("20,30,'1',0.0001,{ratings},0,1,1,2,'open'"))).network;
        let device = &late.branches()[1];
        assert_eq!((device.x_pu, device.in_service), (0.0001, false));
        let first = with("20,30,'1','NAME',2,0,1,0.0001,90,90,90");
        let error = parse(&first).and_then(|c| c.to_import("x")).unwrap_err();
        assert!(error.to_string().contains("first releases"), "{error}");
    }

    #[test]
    fn extended_names_stand_for_the_numbers_of_buses() {
        let file = |a: &str, b: &str, b_metered: &str, c: &str| {
            format!(
                "0,100,33\n\n\n1,'A',220,3\n22,'NORTH, B',150.0,2\n3,'NORTH, B',20,1\n0\n\
                 {b},'1',1,1,1,50,10\n0\n0\n{a},'1',0\n{b},'1',20,0,9,-9,1.0,{a}\n0\n\
                 {a},{b_metered},'1',0,0.1\n0\n{b},{c},0,'1',1,1,1,0,0,2,'A TRANSFORMER 12'\n0,0.1\n1,0\n1,0\n0\nQ\n"
            )
        };
        let numbers = import(&file("1", "22", "-22", "3"));
        let names = import(&file(
            "'A           220.0'",
            "'NORTH, B    150.0'",
            "'-NORTH, B    150.0'",
            "'NORTH, B     20.00'",
        ));
        assert_eq!(names.network, numbers.network);
        assert_eq!(names.notes, numbers.notes);
        assert_eq!(names.network.loads()[0].bus.index(), 1);

        // Two buses with the same name and voltage cannot be told apart.
        let twice = file("1", "'NORTH, B    150.0'", "22", "3")
            .replace("3,'NORTH, B',20,1", "3,'NORTH, B',150,1");
        let error = parse(&twice).and_then(|c| c.to_import("x")).unwrap_err();
        assert!(error.to_string().starts_with("line 8: I"), "{error}");
    }

    #[test]
    fn splits_free_format_records() {
        let f = |t: &str| split_fields(t);
        assert_eq!(
            f("1, 'a, b / c' ,,3 4 / rest"),
            ["1", "a, b / c", "", "3", "4"]
        );
        assert_eq!(f(",,5"), ["", "", "5"]);
        assert_eq!(f("  7   8 , 9,"), ["7", "8", "9"]);
        assert_eq!(f("''"), [""]);
    }

    const TWO_BUSES: &str = "0,100,33\n\n\n1,'A',400,3\n2,'B',150,1\n3,'C',20,1\n0\n0\n0\n\
        1,'1',0\n0\n0\n";

    /// Ratios and impedances in every unit describe the same transformer.
    #[test]
    fn transformer_units_are_equivalent() {
        // 390/400 kV to 156/150 kV, 200 MVA, x = 12 % and r = 0.5 % on its own base.
        let loss = 0.005 * 200.0 * 1e6;
        let z = 0.12f64.hypot(0.005);
        let scale = (390.0f64 / 400.0).powi(2) * 100.0 / 200.0;
        let (r1, x1) = (0.005 * scale, 0.12 * scale);
        let variants = [
            format!("1,2,0,'1',1,1,1\n{r1},{x1}\n0.975,390\n1.04,156\n"),
            "1,2,0,'1',2,2,1\n0.005,0.12,200\n390,390\n156,156\n".to_string(),
            format!("1,2,0,'1',3,3,1\n{loss},{z},200\n1.0,390\n1.0,156\n"),
        ];
        for text in variants {
            let import = import(&format!("{TWO_BUSES}{text}0\n"));
            let t = &import.network.branches()[0];
            assert!(
                (t.r_pu - r1 * 1.04 * 1.04).abs() < 1e-15,
                "{text}: {}",
                t.r_pu
            );
            assert!(
                (t.x_pu - x1 * 1.04 * 1.04).abs() < 1e-14,
                "{text}: {}",
                t.x_pu
            );
            assert!((t.tap_ratio - 0.975 / 1.04).abs() < 1e-15, "{text}");
        }
    }

    #[test]
    fn three_windings_become_a_star() {
        let text = |status: u8| {
            format!(
                "{TWO_BUSES}1,2,3,'1',1,1,2,50000,0.01,2,'AUTO',{status}\n\
                 0.002,0.10,200,0.004,0.16,100,0.006,0.20,100,0.99,-3\n\
                 1.02,0,0,300\n1,0,0,200\n1,0,30,50\n0\n"
            )
        };
        let import = import(&text(1));
        let net = &import.network;
        let star = &net.buses()[3];
        assert_eq!(star.external_id, 4);
        assert_eq!(star.name.as_deref(), Some("star point AUTO"));
        let x: Vec<f64> = net.branches().iter().map(|b| b.x_pu).collect();
        for (x, expected) in x.iter().zip([0.07, 0.03, 0.13]) {
            assert!((x - expected).abs() < 1e-15, "{x} {expected}");
        }
        // Any two legs in series give back the impedance between their windings.
        assert!((x[0] + x[1] - 0.10).abs() < 1e-15 && (x[1] + x[2] - 0.16).abs() < 1e-15);
        assert!((net.branches()[2].phase_shift_rad - 30f64.to_radians()).abs() < 1e-15);
        // 50 kW no-load loss, and 1 % exciting current of 200 MVA on 100 MVA.
        let m = &net.shunts()[0];
        assert!((m.g_pu - 0.0005).abs() < 1e-15);
        assert!((m.g_pu.hypot(m.b_pu) - 0.02).abs() < 1e-15 && m.b_pu < 0.0);

        let on = |status| -> Vec<bool> {
            let net = parse(&text(status))
                .unwrap()
                .to_import("x")
                .unwrap()
                .network;
            net.branches().iter().map(|b| b.in_service).collect()
        };
        assert_eq!(on(2), [true, false, true]);
        assert_eq!(on(3), [true, true, false]);
        assert_eq!(on(4), [false, true, true]);
        assert_eq!(on(0), [false, false, false]);
    }

    /// The DC line of the IEEE 300-bus system: 100 MW at the inverter, 460 kV, 6.2 ohm.
    #[test]
    fn dc_lines_keep_their_power_and_losses() {
        let text = |line: &str| {
            format!("{TWO_BUSES}0 / BEGIN TWO-TERMINAL DC DATA\n{line}\n1,4,20,15\n2,4,18,20\n0\n")
        };
        let powers = |line: &str| -> (f64, f64) {
            let net = import(&text(line)).network;
            let at = |bus| {
                let of_bus = net
                    .loads()
                    .iter()
                    .filter(|l| net.bus(l.bus).external_id == bus);
                of_bus.map(|l| l.p_pu * 100.0).sum::<f64>()
            };
            (at(1), at(2))
        };
        let current: f64 = 100.0 / 460.0;
        let (sent, received) = powers("'D',1,6.2,-100,460,300,0");
        assert!((received + 100.0).abs() < 1e-10);
        assert!((sent - 100.0 - current * current * 6.2).abs() < 1e-10);
        // Power at the rectifier, and the voltage held there (RCOMP = RDC).
        let (sent, received) = powers("'D',1,6.2,100,460,300,6.2");
        assert!((sent - 100.0).abs() < 1e-10);
        assert!((received + 100.0 - current * current * 6.2).abs() < 1e-10);
        // Current control: 200 A.
        let (_, received) = powers("'D',2,6.2,200,460,300,0");
        assert!((received + 92.0).abs() < 1e-10);
        assert_eq!(powers("'D',0,6.2,-100,460,300,0"), (0.0, 0.0));
    }

    /// Converter data and AC voltages of the IEEE 300-bus system, whose solved
    /// state draws 34.37 MVAr at the rectifier and 40.25 MVAr at the inverter.
    #[test]
    fn dc_converters_draw_reactive_power() {
        let text = "0,100,33\n\n\n1,'R',115,3,1,1,1,1.0435\n2,'I',115,1,1,1,1,0.99819\n\
            0 / BEGIN TWO-TERMINAL DC DATA\n'D',1,6.2,-100,460,300,0\n\
            1,4,20,15,0,6.8,115,0.7478,0.99365\n2,4,18,20,0,6.8,115,0.7478,0.935\n0\n";
        let import = import(text);
        let q: Vec<f64> = import
            .network
            .loads()
            .iter()
            .map(|l| l.q_pu * 100.0)
            .collect();
        // The commutation overlap, which is left out, explains 0.07 MVAr of this.
        assert!((q[0] - 34.37).abs() < 0.12, "{q:?}");
        assert!((q[1] - 40.25).abs() < 0.12, "{q:?}");
        assert!(import.notes[1].contains("reactive power at the voltage"));
    }

    #[test]
    fn a_blank_winding_ratio_is_the_nominal_voltage() {
        let tap = |winding: &str| {
            let text = format!("{TWO_BUSES}1,2,0,'1',3,2,1\n0,0.12,100\n{winding}\n1.0,0\n0\n");
            import(&text).network.branches()[0].tap_ratio
        };
        assert!((tap(",420") - 1.05).abs() < 1e-15);
        assert_eq!(tap(",420"), tap("1.0,420"));
    }

    #[test]
    fn names_may_have_double_quotes() {
        assert_eq!(
            split_fields("7,\"NORTH / 1'\" 'a \"b\"'"),
            ["7", "NORTH / 1'", "a \"b\""]
        );
        let net = import(&case(33).replace("'NORTH'", "\"NORTH 1\"")).network;
        assert_eq!(net.buses()[1].name.as_deref(), Some("NORTH 1"));
    }

    #[test]
    fn a_generator_at_a_load_bus_is_out_of_service() {
        let text = case(33).replace("30,,36.0,2,", "30,,36.0,1,");
        let import = import(&text);
        assert!(!import.network.generators()[1].in_service);
        assert!(
            import
                .notes
                .iter()
                .any(|n| n.contains("load bus (type 1)") && n.contains("bus 30"))
        );
    }

    #[test]
    fn distributed_generation_is_a_negative_load() {
        let text = case(34).replace("10.0,-4.0,1\n", "10.0,-4.0,1,1,0,10.0,2.0,1\n");
        let import = import(&text);
        let loads = import.network.loads();
        assert_eq!((loads[0].p_pu, loads[0].q_pu), (-0.2, -0.04));
        assert!(
            import
                .notes
                .iter()
                .any(|n| n.contains("negative load") && n.contains("bus 20"))
        );
    }

    #[test]
    fn ratings_of_current_are_noted_for_the_kind_that_has_them() {
        let noted = |text: &str| {
            import(text)
                .notes
                .iter()
                .filter(|n| n.contains("ratings of current"))
                .cloned()
                .collect::<Vec<_>>()
        };
        let lines = noted(&case(33));
        assert!(lines.len() == 1 && lines[0].ends_with("lines"), "{lines:?}");
        assert!(noted(&case(33).replace("33, 0, 1, 50.0", "33, 0, 0, 50.0")).is_empty());
    }

    #[test]
    fn equipment_without_a_model_is_reported() {
        let text = format!(
            "{TWO_BUSES}0 / BEGIN FACTS DEVICE DATA\n'S1',2,0,1\n'S2',2,0,0\n\
             0 / BEGIN INDUCTION MACHINE DATA\n3,'1',1\n0\n"
        );
        let notes = import(&text).notes;
        assert_eq!(notes.len(), 1, "{notes:?}");
        assert!(notes[0].contains("FACTS device 'S1' at bus 2, induction machine at bus 3"));
        assert!(!notes[0].contains("S2"));
    }

    #[test]
    fn missing_lines_between_sections_and_an_early_end_are_noticed() {
        let whole = case(33);
        assert!(import(&whole).notes.iter().all(|n| !n.contains("stops")));

        let border = "0 / END OF GENERATOR DATA, BEGIN BRANCH DATA\n";
        assert!(whole.contains(border));
        let error = parse(&whole.replace(border, "")).unwrap_err().to_string();
        assert!(error.contains("this line ends the BRANCH data"), "{error}");
        assert!(
            error.contains("the GENERATOR data begin before line"),
            "{error}"
        );

        let cut = &whole[..whole.find("0 / END OF BRANCH DATA").unwrap()];
        let notes = import(cut).notes;
        assert!(
            notes[0].ends_with("it stops in: the BRANCH data"),
            "{notes:?}"
        );
        // `Q` ends a file at any place.
        assert!(
            import(&format!("{cut}Q\n"))
                .notes
                .iter()
                .all(|n| !n.contains("stops"))
        );
    }

    #[test]
    fn three_ratings_are_kept() {
        let line = |ratings: &str| {
            let text = format!("{TWO_BUSES}1,2,'1',0,0.1,0,{ratings}\n0\nQ\n");
            let import = import(&text.replace("0\n1,2,", "1,2,"));
            assert!(import.notes.is_empty());
            let b = &import.network.branches()[0];
            (b.rate_a_mva, b.rate_b_mva, b.rate_c_mva)
        };
        assert_eq!(line("100,0,0"), (Some(100.0), None, None));
        assert_eq!(line("100,120,140"), (Some(100.0), Some(120.0), Some(140.0)));
        // Version 34 has twelve, of which a fourth that differs is worth a note.
        let late = |ratings: &str| {
            let text = case(34).replace("60, 0, 0, 0,", ratings);
            let import = import(&text);
            let noted = import.notes.iter().any(|n| n.starts_with(OTHER_RATINGS));
            (import.network.branches()[0].rate_c_mva, noted)
        };
        assert_eq!(late("60, 70, 80, 80,"), (Some(80.0), false));
        assert_eq!(late("60, 70, 80, 90,"), (Some(80.0), true));
    }

    #[test]
    fn errors_name_the_line_or_the_version() {
        let error = |text: &str| match parse(text).and_then(|c| c.to_import("x")) {
            Ok(_) => panic!("accepted: {text}"),
            Err(e) => e.to_string(),
        };
        assert!(error("0,100,28\n\n\n1,'A',400,3\n0\n").contains("version 28"));
        assert!(error("0,100 / a case\n\n\n1\n").contains("without a version"));
        assert!(error("1,100,33\n").contains("IC = 1"));
        assert!(error("").contains("empty"));
        let bad = |line: &str| error(&format!("0,100,33\n\n\n1,'A',400,3\n{line}\n0\n"));
        assert_eq!(
            bad("2,'B',x"),
            "line 5: BASKV: expected a number, found 'x'"
        );
        assert!(bad("2,'B',1e308").contains("not a usable number"));
        assert!(bad("2,'B',NaN").contains("not a usable number"));
        assert_eq!(bad("2,'B',1,7"), "line 5: unknown bus type code 7");
        assert!(bad("1,'B',1,1").starts_with("line 5: "));
        let load = "0,100,33\n\n\n1,'A',400,3\n0\n9,'1',1\n0\n";
        assert_eq!(error(load), "line 6: I refers to unknown bus 9");
        let cut = format!("{TWO_BUSES}1,2,0,'1'\n0,0.1\n");
        assert!(error(&cut).contains("cut off"));
    }
}
