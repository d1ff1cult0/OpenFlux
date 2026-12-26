//! MATPOWER case file reader (case format version 2).
//!
//! The reader understands the subset of MATLAB syntax that MATPOWER case files
//! use: assignments `mpc.<field> = <value>;` where the value is a number, a
//! quoted string, a numeric matrix `[ ... ]` (rows separated by `;` or line
//! breaks, columns by whitespace or commas, `Inf`/`NaN` allowed) or a cell
//! array `{ ... }` (skipped, except `bus_name`). `%` starts a comment. Fields other than
//! `baseMVA`, `bus`, `gen`, `branch` and `bus_name` are ignored, so OPF-only data such as
//! `gencost` does not prevent loading.
//!
//! Cases of distribution networks end with statements that convert units, such
//! as `mpc.bus(:, [PD, QD]) = mpc.bus(:, [PD, QD]) / 1e3;`. These are carried
//! out. Any other statement that could change the tables is an error.
//!
//! Column semantics follow the MATPOWER manual, appendix B ("caseformat").
//! Unit conversions applied when building a [`Network`]:
//!
//! * MW, MVAr → per unit (÷ `baseMVA`); degrees → radians;
//! * bus `PD`/`QD` → one [`Load`] per bus with non-zero demand;
//! * bus `GS`/`BS` (MW/MVAr at 1 pu) → one [`Shunt`] per bus with non-zero values;
//! * branch `TAP = 0` means a line (ratio 1); a non-zero ratio or shift makes
//!   the branch a [`BranchKind::Transformer`];
//! * branch `RATE_A` of 0 or `Inf` means unlimited; generator `±Inf` limits are kept.

use openflux_core::units::deg_to_rad;
use openflux_core::{Branch, BranchKind, Bus, BusKind, Generator, Load, Network, Shunt};

use crate::matpower_expr::{Variables, assign_part, evaluate};
use crate::{Import, IoError};

/// A numeric matrix with the line number of each row.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Matrix {
    /// Rows of values.
    pub rows: Vec<Vec<f64>>,
    /// 1-based source line of each row.
    pub lines: Vec<usize>,
}

/// The raw content of a MATPOWER case file.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MatpowerCase {
    /// Function name (`function mpc = <name>`), if present.
    pub name: Option<String>,
    /// `mpc.version`.
    pub version: Option<String>,
    /// `mpc.baseMVA`.
    pub base_mva: Option<f64>,
    /// `mpc.bus`.
    pub bus: Matrix,
    /// `mpc.gen`.
    pub gen_data: Matrix,
    /// `mpc.branch`.
    pub branch: Matrix,
    /// `mpc.bus_name`, one name per row of `bus`.
    pub bus_name: Vec<String>,
    /// Whether the file has `mpc.gen` and `mpc.branch`, also if they are empty.
    pub given: [bool; 2],
}

struct Scanner<'a> {
    src: &'a [u8],
    pos: usize,
    line: usize,
}

impl<'a> Scanner<'a> {
    fn peek(&self) -> Option<u8> {
        self.src.get(self.pos).copied()
    }

    fn bump(&mut self) -> Option<u8> {
        let c = self.peek()?;
        self.pos += 1;
        if c == b'\n' {
            self.line += 1;
        }
        Some(c)
    }

    /// Skips a comment to the end of its line, or a block between `%{` and `%}`, which
    /// stand alone on their lines, to the end of the block.
    fn skip_comment(&mut self) {
        let alone = |marker: &[u8], line: &[u8]| line.trim_ascii() == marker;
        let end = |from: usize| {
            let rest = self.src[from..].iter();
            rest.take_while(|c| **c != b'\n').count() + from
        };
        let begin = self.src[..self.pos].iter().rposition(|c| *c == b'\n');
        let line = &self.src[begin.map_or(0, |i| i + 1)..end(self.pos)];
        if alone(b"%{", line) {
            let (mut depth, mut from) = (0, self.pos);
            loop {
                let to = end(from);
                let line = &self.src[from..to];
                depth += i32::from(alone(b"%{", line)) - i32::from(alone(b"%}", line));
                self.pos = to;
                if depth == 0 || to == self.src.len() {
                    return;
                }
                from = to + 1;
                self.line += 1;
            }
        }
        while let Some(c) = self.peek() {
            if c == b'\n' {
                break;
            }
            self.pos += 1;
        }
    }

    /// Skips spaces, tabs, comments and (if `newlines`) line breaks.
    fn skip_blank(&mut self, newlines: bool) {
        while let Some(c) = self.peek() {
            match c {
                b' ' | b'\t' | b'\r' => {
                    self.bump();
                }
                b'\n' if newlines => {
                    self.bump();
                }
                b'%' => self.skip_comment(),
                b'.' if self.src[self.pos..].starts_with(b"...") => {
                    // Line continuation: skip to the end of the line.
                    self.skip_comment();
                    self.bump();
                }
                _ => break,
            }
        }
    }

    fn ident(&mut self) -> String {
        let start = self.pos;
        while let Some(c) = self.peek() {
            if c.is_ascii_alphanumeric() || c == b'_' {
                self.pos += 1;
            } else {
                break;
            }
        }
        String::from_utf8_lossy(&self.src[start..self.pos]).into_owned()
    }

    fn err(&self, message: impl Into<String>) -> IoError {
        IoError::Parse {
            line: self.line,
            message: message.into(),
        }
    }

    fn string(&mut self) -> Result<String, IoError> {
        let quote = self.bump().expect("caller checked the quote");
        let mut text = Vec::new();
        while let Some(c) = self.peek() {
            if c == quote {
                self.bump();
                // A doubled quote stands for the quote itself.
                if self.peek() != Some(quote) {
                    return Ok(String::from_utf8_lossy(&text).into_owned());
                }
            }
            if c == b'\n' {
                break;
            }
            text.push(c);
            self.pos += 1;
        }
        Err(self.err("unterminated string"))
    }

    /// An element of a matrix: a number, or an expression without blanks such as
    /// `12/sqrt(3)`.
    fn number_token(&mut self) -> Result<f64, IoError> {
        let start = self.pos;
        let mut plain = true;
        while let Some(c) = self.peek() {
            match c {
                b'.' | b'+' | b'-' => {}
                b'*' | b'/' | b'^' | b'(' | b')' => plain = false,
                _ if c.is_ascii_alphanumeric() || c == b'_' => {}
                _ => break,
            }
            self.pos += 1;
        }
        let tok = std::str::from_utf8(&self.src[start..self.pos]).unwrap_or("");
        let value = parse_number(tok).or_else(|| {
            let none = (MatpowerCase::default(), Variables::new());
            let value = evaluate(tok, &none.0, &none.1).ok()?;
            value.as_scalar().filter(|_| !plain)
        });
        value.ok_or_else(|| self.err(format!("expected a number, found {tok:?}")))
    }

    /// Skips to the `end` of an `if`, or to its `else` if `stop_at_else`.
    fn skip_block(&mut self, stop_at_else: bool) -> Result<(), IoError> {
        let mut depth = 1;
        loop {
            self.skip_blank(true);
            if self.peek().is_none() {
                return Err(self.err("an if without end"));
            }
            let line = self.line;
            let statement = self.statement()?;
            match first_word(&statement) {
                "end" => depth -= 1,
                "else" if stop_at_else && depth == 1 => return Ok(()),
                "elseif" if depth == 1 => {
                    return Err(not_supported(line, &statement, "elseif is not carried out"));
                }
                "elseif" => {}
                word if BLOCKS.contains(&word) => depth += 1,
                _ => {}
            }
            if depth == 0 {
                return Ok(());
            }
        }
    }

    /// The rest of the statement without comments and line breaks. It ends at a
    /// `;`, a `,` or a line break outside brackets.
    fn statement(&mut self) -> Result<String, IoError> {
        let start = self.line;
        let mut text = Vec::new();
        let mut depth = 0usize;
        while let Some(c) = self.peek() {
            match c {
                b'%' => {
                    self.skip_comment();
                    continue;
                }
                b'.' if self.src[self.pos..].starts_with(b"...") => {
                    self.skip_comment();
                    self.bump();
                    text.push(b' ');
                    continue;
                }
                b'(' | b'[' | b'{' => depth += 1,
                b')' | b']' | b'}' => depth = depth.saturating_sub(1),
                b';' | b',' | b'\n' if depth == 0 => {
                    self.bump();
                    return Ok(String::from_utf8_lossy(&text).trim().to_string());
                }
                // After a value a quote is a transpose, elsewhere a string.
                b'\'' | b'"' if !matches!(text.last(), Some(p) if p.is_ascii_alphanumeric() || b"_)]}'".contains(p)) =>
                {
                    let from = self.pos;
                    self.string()?;
                    text.extend_from_slice(&self.src[from..self.pos]);
                    continue;
                }
                _ => {}
            }
            text.push(if c == b'\n' { b' ' } else { c });
            self.bump();
        }
        if depth > 0 {
            return Err(IoError::Parse {
                line: start,
                message: "unterminated bracket".into(),
            });
        }
        Ok(String::from_utf8_lossy(&text).trim().to_string())
    }

    fn matrix(&mut self) -> Result<Matrix, IoError> {
        self.bump(); // '['
        let mut m = Matrix::default();
        let mut row: Vec<f64> = Vec::new();
        let mut row_line = self.line;
        let finish_row = |m: &mut Matrix, row: &mut Vec<f64>, line: usize| {
            // As in MATLAB. A row that lacks a value would have the others in wrong columns.
            if let Some(first) = m
                .rows
                .first()
                .filter(|f| !row.is_empty() && f.len() != row.len())
            {
                return Err(IoError::Parse {
                    line,
                    message: format!(
                        "this row has {} columns, but the first row of the table has {}",
                        row.len(),
                        first.len()
                    ),
                });
            }
            if !row.is_empty() {
                m.rows.push(core::mem::take(row));
                m.lines.push(line);
            }
            Ok(())
        };
        loop {
            self.skip_blank(false);
            match self.peek() {
                None => return Err(self.err("unterminated matrix")),
                Some(b']') => {
                    self.bump();
                    finish_row(&mut m, &mut row, row_line)?;
                    return Ok(m);
                }
                Some(b';') | Some(b'\n') => {
                    finish_row(&mut m, &mut row, row_line)?;
                    self.bump();
                    row_line = self.line;
                }
                Some(b',') => {
                    self.bump();
                }
                Some(_) => {
                    if row.is_empty() {
                        row_line = self.line;
                    }
                    row.push(self.number_token()?);
                }
            }
        }
    }

    /// Reads a cell array and returns the strings in it.
    fn cell_strings(&mut self) -> Result<Vec<String>, IoError> {
        let mut strings = Vec::new();
        let start_line = self.line;
        let mut depth = 0usize;
        while let Some(c) = self.peek() {
            match c {
                b'{' => {
                    depth += 1;
                    self.bump();
                }
                b'}' => {
                    depth -= 1;
                    self.bump();
                    if depth == 0 {
                        return Ok(strings);
                    }
                }
                b'\'' | b'"' => {
                    strings.push(self.string()?);
                }
                b'%' => self.skip_comment(),
                _ => {
                    self.bump();
                }
            }
        }
        Err(IoError::Parse {
            line: start_line,
            message: "unterminated cell array".into(),
        })
    }
}

fn parse_number(tok: &str) -> Option<f64> {
    match tok {
        "Inf" | "inf" | "+Inf" => Some(f64::INFINITY),
        "-Inf" | "-inf" => Some(f64::NEG_INFINITY),
        "NaN" | "nan" => Some(f64::NAN),
        _ => tok.parse().ok(),
    }
}

/// Statements that a later `end` closes.
const BLOCKS: [&str; 7] = ["if", "for", "while", "switch", "try", "parfor", "elseif"];

/// Fields that make up the network.
const READ: [&str; 6] = ["version", "baseMVA", "bus", "gen", "branch", "bus_name"];

/// Statements that leave the tables alone.
const HARMLESS: [&str; 8] = [
    "define_constants",
    "end",
    "endfunction",
    "return",
    "clear",
    "clc",
    "format",
    "disp",
];

/// A statement that cannot be carried out.
fn not_supported(line: usize, statement: &str, reason: &str) -> IoError {
    let mut short: String = statement.chars().take(70).collect();
    if short.len() < statement.len() {
        short += " ...";
    }
    IoError::Parse {
        line,
        message: format!(
            "this MATLAB statement changes the case and is not supported: {short} ({reason}). \
             Load the case in MATLAB or Octave and write the result with savecase"
        ),
    }
}

fn first_word(statement: &str) -> &str {
    statement
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
        .next()
        .unwrap_or("")
}

/// Whether a statement could change the tables that are read: `target` is what
/// stands before the `=`.
fn touches_tables(target: &str, case_name: &str) -> bool {
    target
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '.'))
        .any(|word| match word.split_once('.') {
            Some((_, field)) => READ.contains(&field),
            None => word == case_name,
        })
}

/// Splits `target = value` at the first `=` that is not a comparison.
fn split_assignment(statement: &str) -> Option<(&str, &str)> {
    let at = statement.find('=')?;
    let comparison =
        statement[at + 1..].starts_with('=') || statement[..at].ends_with(['~', '<', '>', '!']);
    (!comparison).then(|| (statement[..at].trim(), statement[at + 1..].trim()))
}

/// Parses the text of a MATPOWER case file.
pub fn parse(text: &str) -> Result<MatpowerCase, IoError> {
    let mut s = Scanner {
        src: text.as_bytes(),
        pos: 0,
        line: 1,
    };
    let mut case = MatpowerCase::default();
    let mut case_name = String::from("mpc");
    let mut variables = Variables::new();
    loop {
        s.skip_blank(true);
        let Some(c) = s.peek() else { break };
        let (line, start) = (s.line, s.pos);
        if c.is_ascii_alphabetic() {
            let word = s.ident();
            if word == "function" {
                let header = s.statement()?;
                if let Some((result, name)) = split_assignment(&header) {
                    let ident = |c: char| !(c.is_ascii_alphanumeric() || c == '_');
                    let name = name.split(ident).next().unwrap_or("");
                    if !name.is_empty() {
                        case.name = Some(name.to_string());
                    }
                    if !result.is_empty() && !result.contains(ident) {
                        case_name = result.to_string();
                    }
                }
                continue;
            }
            s.skip_blank(false);
            if s.peek() == Some(b'.') && !s.src[s.pos..].starts_with(b"...") {
                s.bump();
                let field = s.ident();
                s.skip_blank(false);
                if s.peek() == Some(b'=') && READ.contains(&field.as_str()) {
                    s.bump();
                    s.skip_blank(false);
                    read_field(&mut s, &mut case, &field, &variables)?;
                    continue;
                }
            }
        }
        // Anything else is taken as a whole.
        (s.pos, s.line) = (start, line);
        let statement = s.statement()?;
        if let Some(condition) = statement.strip_prefix("if ") {
            let value = evaluate(condition, &case, &variables)
                .and_then(|v| v.as_scalar().ok_or_else(|| "it is not one number".into()))
                .map_err(|e| not_supported(line, &statement, &e))?;
            if value == 0.0 {
                s.skip_block(true)?;
            }
            continue;
        }
        if statement == "else" {
            // The end of a branch that was carried out.
            s.skip_block(false)?;
            continue;
        }
        run_statement(&statement, line, &mut case, &case_name, &mut variables)?;
    }
    Ok(case)
}

/// Reads the value of a field, after the `=`.
fn read_field(
    s: &mut Scanner<'_>,
    case: &mut MatpowerCase,
    field: &str,
    variables: &Variables,
) -> Result<(), IoError> {
    let line = s.line;
    match (field, s.peek()) {
        (_, None) => {
            return Err(IoError::Parse {
                line,
                message: format!("missing value for mpc.{field}"),
            });
        }
        ("bus" | "gen" | "branch", Some(b'[')) => {
            let m = s.matrix()?;
            match field {
                "bus" => case.bus = m,
                "gen" => (case.gen_data, case.given[0]) = (m, true),
                _ => (case.branch, case.given[1]) = (m, true),
            }
        }
        ("bus_name", Some(b'{')) => case.bus_name = s.cell_strings()?,
        ("version", Some(b'\'' | b'"')) => case.version = Some(s.string()?),
        ("baseMVA", Some(_)) => {
            let text = s.statement()?;
            let value = evaluate(&text, case, variables)
                .and_then(|v| v.as_scalar().ok_or_else(|| "it is not one number".into()))
                .map_err(|e| not_supported(line, &format!("baseMVA = {text}"), &e))?;
            case.base_mva = Some(value);
            return Ok(());
        }
        // The version as a number, or names that are not a list: not used.
        ("version" | "bus_name", _) => {
            s.statement()?;
            return Ok(());
        }
        _ => {
            let text = s.statement()?;
            let reason = "only a table of numbers can be assigned";
            return Err(not_supported(line, &format!("{field} = {text}"), reason));
        }
    }
    let line = s.line;
    let rest = s.statement()?;
    if rest.is_empty() {
        Ok(())
    } else {
        Err(not_supported(
            line,
            &rest,
            &format!("it follows the value of {field}"),
        ))
    }
}

fn run_statement(
    statement: &str,
    line: usize,
    case: &mut MatpowerCase,
    case_name: &str,
    variables: &mut Variables,
) -> Result<(), IoError> {
    let first = first_word(statement);
    if HARMLESS.contains(&first) {
        return Ok(());
    }
    if BLOCKS.contains(&first) {
        let reason = "loops and this kind of condition are not carried out";
        return Err(not_supported(line, statement, reason));
    }
    let Some((target, value)) = split_assignment(statement) else {
        return Ok(()); // a call without a result
    };
    // mpc.bus(:, PD) = ...
    let part = target
        .strip_prefix(first)
        .and_then(|t| t.trim_start().strip_prefix('.'))
        .and_then(|t| t.find('(').map(|i| (t[..i].trim(), &t[i..])))
        .filter(|(field, _)| ["bus", "gen", "branch"].contains(field));
    if let Some((field, part)) = part {
        return assign_part(field, part, value, case, variables)
            .map_err(|e| not_supported(line, statement, &e));
    }
    if touches_tables(target, case_name) {
        return Err(not_supported(line, statement, "unknown form"));
    }
    if target == first {
        let result = evaluate(value, case, variables)
            .map_err(|e| format!("{target} from line {line} has no value: {e}"));
        variables.insert(target.to_string(), result);
    }
    Ok(())
}

fn need_cols(m: &Matrix, what: &str, min: usize) -> Result<(), IoError> {
    for (row, &line) in m.rows.iter().zip(&m.lines) {
        if row.len() < min {
            return Err(IoError::Parse {
                line,
                message: format!(
                    "{what} row has {} columns, at least {min} required",
                    row.len()
                ),
            });
        }
    }
    Ok(())
}

fn bus_number(v: f64, line: usize) -> Result<u64, IoError> {
    if v.fract() == 0.0 && v >= 1.0 && v < 2f64.powi(53) {
        Ok(v as u64)
    } else {
        Err(IoError::Parse {
            line,
            message: format!("bus number {v} is not a positive integer"),
        })
    }
}

impl MatpowerCase {
    /// Converts the raw case into a [`Network`]. `fallback_name` is used if the
    /// file has no `function` line.
    pub fn to_network(&self, fallback_name: &str) -> Result<Network, IoError> {
        if let Some(v) = &self.version {
            if v != "2" {
                return Err(IoError::Unsupported(format!(
                    "MATPOWER case format version {v} (only version 2 is supported)"
                )));
            }
        }
        let base = self.base_mva.ok_or(IoError::Parse {
            line: 1,
            message: "mpc.baseMVA is missing".into(),
        })?;
        if self.bus.rows.is_empty() {
            return Err(IoError::Parse {
                line: 1,
                message: "mpc.bus is missing or empty".into(),
            });
        }
        need_cols(&self.bus, "bus", 13)?;
        need_cols(&self.gen_data, "gen", 10)?;
        need_cols(&self.branch, "branch", 11)?;
        for (name, given) in ["gen", "branch"].into_iter().zip(self.given) {
            if !given {
                return Err(IoError::Parse {
                    line: self.bus.lines[self.bus.lines.len() - 1],
                    message: format!(
                        "mpc.{name} is missing after the buses; the file may be cut off \
                         (a case without any has 'mpc.{name} = [];')"
                    ),
                });
            }
        }

        let name = self
            .name
            .clone()
            .unwrap_or_else(|| fallback_name.to_string());
        let mut net = Network::new(name, base);
        let pu = |mw: f64| mw / base;

        // Names that do not match the buses one to one could end up at the wrong bus.
        let named = self.bus_name.len() == self.bus.rows.len();
        for (i, (row, &line)) in self.bus.rows.iter().zip(&self.bus.lines).enumerate() {
            let kind = match row[1] as i64 {
                1 => BusKind::Pq,
                2 => BusKind::Pv,
                3 => BusKind::Slack,
                4 => BusKind::Isolated,
                _ => {
                    return Err(IoError::Parse {
                        line,
                        message: format!("unknown bus type {}", row[1]),
                    });
                }
            };
            let id = net.add_bus(Bus {
                external_id: bus_number(row[0], line)?,
                name: named
                    .then(|| self.bus_name[i].trim())
                    .filter(|name| !name.is_empty())
                    .map(String::from),
                kind,
                base_kv: row[9],
                vm_init_pu: row[7],
                va_init_rad: deg_to_rad(row[8]),
                vm_min_pu: row[12],
                vm_max_pu: row[11],
                area: row[6] as u32,
                zone: row[10] as u32,
            })?;
            if row[2] != 0.0 || row[3] != 0.0 {
                net.add_load(Load::new(id, pu(row[2]), pu(row[3])))?;
            }
            if row[4] != 0.0 || row[5] != 0.0 {
                net.add_shunt(Shunt::new(id, pu(row[4]), pu(row[5])))?;
            }
        }

        let lookup = |net: &Network, v: f64, line: usize, what: &str| {
            let n = bus_number(v, line)?;
            net.bus_by_external_id(n).ok_or_else(|| IoError::Parse {
                line,
                message: format!("{what} refers to unknown bus {n}"),
            })
        };

        for (row, &line) in self.gen_data.rows.iter().zip(&self.gen_data.lines) {
            let bus = lookup(&net, row[0], line, "generator")?;
            net.add_generator(Generator {
                bus,
                id: None,
                p_pu: pu(row[1]),
                q_pu: pu(row[2]),
                q_max_pu: pu(row[3]),
                q_min_pu: pu(row[4]),
                vm_setpoint_pu: row[5],
                in_service: row[7] > 0.0,
                p_max_pu: pu(row[8]),
                p_min_pu: pu(row[9]),
            })?;
        }

        for (row, &line) in self.branch.rows.iter().zip(&self.branch.lines) {
            let from = lookup(&net, row[0], line, "branch")?;
            let to = lookup(&net, row[1], line, "branch")?;
            let (ratio, shift_deg) = (row[8], row[9]);
            let kind = if ratio != 0.0 || shift_deg != 0.0 {
                BranchKind::Transformer
            } else {
                BranchKind::Line
            };
            let rating = |r: f64| (r > 0.0 && r.is_finite()).then_some(r);
            net.add_branch(Branch {
                from,
                to,
                id: None,
                kind,
                r_pu: row[2],
                x_pu: row[3],
                b_pu: row[4],
                tap_ratio: if ratio == 0.0 { 1.0 } else { ratio },
                phase_shift_rad: deg_to_rad(shift_deg),
                rate_a_mva: rating(row[5]),
                rate_b_mva: rating(row[6]),
                rate_c_mva: rating(row[7]),
                max_loading_percent: 100.0,
                in_service: row[10] > 0.0,
            })?;
        }
        Ok(net)
    }

    /// [`Self::to_network`] with notes, of which this format needs none.
    pub fn to_import(&self, fallback_name: &str) -> Result<Import, IoError> {
        let network = self.to_network(fallback_name)?;
        let notes = Vec::new();
        Ok(Import {
            network,
            notes,
            places: None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_three_ratings_are_kept() {
        let ratings = |ratings: &str| {
            let text = format!(
                "mpc.baseMVA = 100;\nmpc.bus = [\n1 3 0 0 0 0 1 1 0 230 1 1.1 0.9;\n2 1 0 0 0 0 1 1 0 230 1 1.1 0.9];\nmpc.gen = [];\nmpc.branch = [1 2 0 0.1 0 {ratings} 0 0 1 -360 360];"
            );
            let import = parse(&text).unwrap().to_import("x").unwrap();
            assert!(import.notes.is_empty());
            let b = &import.network.branches()[0];
            (b.rate_a_mva, b.rate_b_mva, b.rate_c_mva)
        };
        assert_eq!(ratings("100 0 0"), (Some(100.0), None, None));
        assert_eq!(
            ratings("100 120 140"),
            (Some(100.0), Some(120.0), Some(140.0))
        );
        assert_eq!(ratings("Inf 120 Inf"), (None, Some(120.0), None));
    }

    #[test]
    fn bus_names_are_read_if_there_is_one_for_every_bus() {
        let case = |names: &str| {
            let text = format!(
                "mpc.baseMVA = 100;\nmpc.bus = [\n1 3 0 0 0 0 1 1 0 230 1 1.1 0.9;\n2 1 0 0 0 0 1 1 0 230 1 1.1 0.9];\nmpc.bus_name = {names};\nmpc.gen = [];\nmpc.branch = [];"
            );
            let net = parse(&text).unwrap().to_network("x").unwrap();
            let names: Vec<_> = net.buses().iter().map(|b| b.name.clone()).collect();
            names
        };
        assert_eq!(
            case("{\n\t'O''Brien; 1  '; % first\n\t'';\n}"),
            [Some("O'Brien; 1".to_string()), None]
        );
        assert_eq!(case("{'only one'}"), [None, None]);
    }

    const CASE: &str = r#"
function mpc = tiny % comment
mpc.version = '2';
mpc.baseMVA = 100;
mpc.bus = [
	1	3	0	0	0	0	1	1.0	0	230	1	1.1	0.9;
	7	1	50	20	1	-2	1	1.0	-3.5	230	1	1.1	0.9  % trailing comment
];
mpc.gen = [ 1, 60, 0, Inf, -Inf, 1.02, 100, 1, 200, 0 ];
mpc.branch = [
	1	7	0.01	0.1	0.02	0	0	0	0.98	2	1	-360	360;
];
mpc.gencost = [ 2 0 0 3 0.1 1 0 ];
mpc.bus_name = { 'A; [weird]'; 'B' };
"#;

    #[test]
    fn parses_and_converts_units() {
        let raw = parse(CASE).unwrap();
        assert_eq!(raw.name.as_deref(), Some("tiny"));
        assert_eq!(raw.bus.rows.len(), 2);
        assert_eq!(raw.bus.lines, vec![6, 7]);
        let net = raw.to_network("fallback").unwrap();
        assert_eq!(net.name, "tiny");
        assert_eq!(net.buses()[1].external_id, 7);
        assert!((net.buses()[1].va_init_rad - (-3.5f64).to_radians()).abs() < 1e-15);
        assert_eq!(net.loads().len(), 1);
        assert_eq!((net.loads()[0].p_pu, net.loads()[0].q_pu), (0.5, 0.2));
        assert_eq!((net.shunts()[0].g_pu, net.shunts()[0].b_pu), (0.01, -0.02));
        let g = &net.generators()[0];
        assert_eq!(g.q_max_pu, f64::INFINITY);
        assert_eq!(g.q_min_pu, f64::NEG_INFINITY);
        assert_eq!(g.p_pu, 0.6);
        let br = &net.branches()[0];
        assert_eq!(br.kind, BranchKind::Transformer);
        assert_eq!(br.tap_ratio, 0.98);
        assert!((br.phase_shift_rad - 2f64.to_radians()).abs() < 1e-15);
        assert_eq!(br.rate_a_mva, None);
    }

    #[test]
    fn a_file_that_is_cut_off_or_lacks_a_value_is_refused() {
        let error = |text: &str| match parse(text).and_then(|c| c.to_network("x")) {
            Err(IoError::Parse { line, message }) => (line, message),
            other => panic!("unexpected {other:?}"),
        };
        for (table, line) in [("mpc.gen", 7), ("mpc.branch", 7)] {
            let cut = &CASE[..CASE.find(table).unwrap()];
            let (at, message) = error(cut);
            assert!(at == line && message.contains(table), "{at}: {message}");
        }
        // Without its reactive demand, all other values of bus 7 are one column off.
        let (at, message) = error(&CASE.replace("1\t50\t20", "1\t50"));
        assert!(at == 7 && message.contains("12 columns"), "{message}");
        // MATPOWER files have 21 columns of generators, of which 10 are read.
        let short = CASE.replace(
            "200, 0 ]",
            "200, 0, 1; 1, 60, Inf, -Inf, 1.02, 100, 1, 200, 0, 1 ]",
        );
        assert!(error(&short).1.contains("10 columns"));
    }

    #[test]
    fn a_block_comment_is_skipped() {
        let old = "%{\nmpc.bus = [\n%{\n%}\n9 3 0 0 0 0 1 1 0 230 1 1.1 0.9\n];\n  %}\n";
        let raw = parse(&format!("{CASE}{old}")).unwrap();
        assert_eq!((raw.bus.rows.len(), raw.bus.rows[0][0]), (2, 1.0));
        // Line numbers go on, and text after the marker makes it one line.
        let bad = format!("{old}%{{ one line\nmpc.bus = [ x ];");
        let error = parse(&bad).unwrap_err().to_string();
        assert!(error.starts_with("line 9:"), "{error}");
    }

    #[test]
    fn reports_line_numbers() {
        let bad =
            "mpc.baseMVA = 100;\nmpc.bus = [\n 1 3 0 0 0 0 1 1 0 230 1 1.1 0.9;\n 2 1 0 0;\n];\n";
        let err = parse(bad).and_then(|c| c.to_network("x")).unwrap_err();
        match err {
            IoError::Parse { line, message } => {
                assert_eq!(line, 4, "{message}");
                assert!(message.contains("4 columns"));
            }
            other => panic!("unexpected {other:?}"),
        }
        let unknown = "mpc.baseMVA = 100;\nmpc.bus = [1 3 0 0 0 0 1 1 0 230 1 1.1 0.9];\nmpc.gen = [\n9 0 0 0 0 1 100 1 0 0];\nmpc.branch=[];";
        let err = parse(unknown).unwrap().to_network("x").unwrap_err();
        assert!(matches!(err, IoError::Parse { line: 4, .. }), "{err:?}");
    }

    #[test]
    fn rejects_bad_numbers_and_versions() {
        assert!(parse("mpc.bus = [1 2 x];").is_err());
        let v1 = parse(
            "mpc.version = '1';\nmpc.baseMVA = 100;\nmpc.bus = [1 3 0 0 0 0 1 1 0 230 1 1.1 0.9];",
        )
        .unwrap();
        assert!(matches!(v1.to_network("x"), Err(IoError::Unsupported(_))));
    }

    /// The end of MATPOWER's distribution cases, after two buses at 10 kV and a
    /// line in ohm.
    fn feeder(end: &str) -> Result<Network, IoError> {
        let text = format!(
            "function mpc = feeder\nmpc.version = '2';\nmpc.baseMVA = 20/2;\nmpc.bus = [\n\
             1 3 0 0 0 0 1 1 0 30/sqrt(9) 1 1 1;\n2 1 500 200 0 0 1 1 0 10 1 1.1 0.9];\n\
             mpc.gen = [1 0 0 10 -10 1 100 1 10 0];\n\
             mpc.branch = [1 2 0.5 1 0 0 0 0 0 0 1 -360 360];\n{end}"
        );
        parse(&text)?.to_network("x")
    }

    #[test]
    fn unit_conversions_are_carried_out() {
        let net = feeder(
            "[PQ, PV, REF, NONE, BUS_I, BUS_TYPE, PD, QD, ...\n  GS, BS] = idx_bus;\n\
             Vbase = mpc.bus(1, BASE_KV) * 1e3; % in volts\nSbase = mpc.baseMVA * 1e6;\n\
             mpc.branch(:, [BR_R BR_X]) = mpc.branch(:, [BR_R BR_X]) / (Vbase^2 / Sbase);\n\
             mpc.bus(:, [PD, QD]) = ...\n  mpc.bus(:, [PD, QD]) / 1e3;",
        )
        .unwrap();
        assert_eq!(net.base_mva(), 10.0);
        // 0.5 + 1j ohm on 10 kV and 10 MVA, that is 10 ohm.
        assert_eq!(
            (net.branches()[0].r_pu, net.branches()[0].x_pu),
            (0.05, 0.1)
        );
        assert_eq!((net.loads()[0].p_pu, net.loads()[0].q_pu), (0.05, 0.02));

        let net = feeder(
            "pf = 0.8;mpc.bus(:, QD) = mpc.bus(:, PD) * sin(acos(pf));\n\
             mpc.bus(:, PD) = -mpc.bus(:, PD) .* mpc.bus(:, VM) * -pf^2 + 2^-1 - 0.5;",
        )
        .unwrap();
        let load = &net.loads()[0];
        assert!((load.q_pu - 30.0).abs() < 1e-12 && (load.p_pu - 32.0).abs() < 1e-12);
    }

    #[test]
    fn conditions_on_a_flag_of_the_file() {
        let scaled = |flag: u8, block: &str| {
            let net = feeder(&format!("fixed = {flag};\nif fixed\n{block}\nend\nx = 1;")).unwrap();
            (net.loads()[0].p_pu, net.loads()[0].q_pu)
        };
        let block = "k = find(mpc.bus(:, PD));\nif k, y = 2; end\nmpc.bus(k, PD) = 1;";
        assert_eq!(scaled(0, block), (50.0, 20.0));
        let both = "mpc.bus(2, PD) = 10;\nelse\nmpc.bus(2, QD) = 10;";
        assert_eq!(scaled(1, both), (1.0, 20.0));
        assert_eq!(scaled(0, both), (50.0, 1.0));
    }

    #[test]
    fn statements_that_change_the_tables_are_never_skipped() {
        for (statement, reason) in [
            ("mpc = scale_load(1.1, mpc);", "unknown form"),
            ("mpc.bus(k, PD) = 1;", "\"k\" is not known"),
            (
                "k = find(x);\nmpc.bus(k, PD) = 1;",
                "k from line 9 has no value",
            ),
            ("mpc.bus(3, PD) = 1;", "index 3 is outside 1 to 2"),
            ("mpc.bus = mpc.bus * 2;", "only a table"),
            ("mpc.bus(:, PD)' = 1;", "is not supported"),
            ("for i = 1:2\nmpc.bus(i, PD) = 1;\nend", "loops"),
            ("mpc.gen(:, PG) = [1 2 3];", "differ in size"),
            ("[mpc.bus, x] = deal(1, 2);", "unknown form"),
            (
                &format!(
                    "mpc.bus(2, PD) = {}1{};",
                    "(".repeat(100_000),
                    ")".repeat(100_000)
                ),
                "nested too deeply",
            ),
        ] {
            let said = feeder(statement).unwrap_err().to_string();
            assert!(
                said.contains(reason)
                    && (said.starts_with("line 9") || said.starts_with("line 10")),
                "{said}"
            );
        }
        // The transposed matrix that follows a table is not lost either.
        let text = "mpc.bus = [1 3 0 0 0 0 1 1 0 10 1 1 1] * 2;";
        assert!(
            parse(text)
                .unwrap_err()
                .to_string()
                .contains("follows the value")
        );
        // Statements that only concern other data do not matter.
        for harmless in [
            "mpc.gencost(:, 5) = foo(3);",
            "x = magic(4)';\nplot(x);",
            "mpc.areas = [1 1];;mpc.if = {'a'; \"b;\"};",
            "define_constants;\nreturn;",
        ] {
            assert_eq!(
                feeder(harmless).unwrap().loads()[0].p_pu,
                50.0,
                "{harmless}"
            );
        }
    }
}
