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
//! Column semantics follow the MATPOWER manual, appendix B ("caseformat").
//! Unit conversions applied when building a [`Network`]:
//!
//! * MW, MVAr → per unit (÷ `baseMVA`); degrees → radians;
//! * bus `PD`/`QD` → one [`Load`] per bus with non-zero demand;
//! * bus `GS`/`BS` (MW/MVAr at 1 pu) → one [`Shunt`] per bus with non-zero values;
//! * branch `TAP = 0` means a line (ratio 1); a non-zero ratio or shift makes
//!   the branch a [`BranchKind::Transformer`];
//! * branch `RATE_A = 0` means unlimited; generator `±Inf` limits are kept.

use openflux_core::units::deg_to_rad;
use openflux_core::{Branch, BranchKind, Bus, BusKind, Generator, Load, Network, Shunt};

use crate::IoError;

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

    fn skip_comment(&mut self) {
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

    fn number_token(&mut self) -> Result<f64, IoError> {
        let start = self.pos;
        while let Some(c) = self.peek() {
            if c.is_ascii_alphanumeric() || matches!(c, b'.' | b'+' | b'-') {
                self.pos += 1;
            } else {
                break;
            }
        }
        let tok = std::str::from_utf8(&self.src[start..self.pos]).unwrap_or("");
        parse_number(tok).ok_or_else(|| self.err(format!("expected a number, found {tok:?}")))
    }

    fn matrix(&mut self) -> Result<Matrix, IoError> {
        self.bump(); // '['
        let mut m = Matrix::default();
        let mut row: Vec<f64> = Vec::new();
        let mut row_line = self.line;
        let finish_row = |m: &mut Matrix, row: &mut Vec<f64>, line: usize| {
            if !row.is_empty() {
                m.rows.push(core::mem::take(row));
                m.lines.push(line);
            }
        };
        loop {
            self.skip_blank(false);
            match self.peek() {
                None => return Err(self.err("unterminated matrix")),
                Some(b']') => {
                    self.bump();
                    finish_row(&mut m, &mut row, row_line);
                    return Ok(m);
                }
                Some(b';') | Some(b'\n') => {
                    finish_row(&mut m, &mut row, row_line);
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

    fn skip_statement(&mut self) {
        while let Some(c) = self.peek() {
            if c == b'\n' || c == b';' {
                self.bump();
                return;
            }
            if c == b'%' {
                self.skip_comment();
            } else {
                self.bump();
            }
        }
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

/// Parses the text of a MATPOWER case file.
pub fn parse(text: &str) -> Result<MatpowerCase, IoError> {
    let mut s = Scanner {
        src: text.as_bytes(),
        pos: 0,
        line: 1,
    };
    let mut case = MatpowerCase::default();
    loop {
        s.skip_blank(true);
        let Some(c) = s.peek() else { break };
        if !(c.is_ascii_alphabetic()) {
            s.skip_statement();
            continue;
        }
        let word = s.ident();
        if word == "function" {
            // function mpc = name
            s.skip_blank(false);
            s.ident();
            s.skip_blank(false);
            if s.peek() == Some(b'=') {
                s.bump();
                s.skip_blank(false);
                let name = s.ident();
                if !name.is_empty() {
                    case.name = Some(name);
                }
            }
            s.skip_statement();
            continue;
        }
        if s.peek() != Some(b'.') {
            s.skip_statement();
            continue;
        }
        s.bump();
        let field = s.ident();
        let line = s.line;
        s.skip_blank(false);
        if s.peek() != Some(b'=') {
            s.skip_statement();
            continue;
        }
        s.bump();
        s.skip_blank(false);
        match s.peek() {
            Some(b'[') => {
                let m = s.matrix()?;
                match field.as_str() {
                    "bus" => case.bus = m,
                    "gen" => case.gen_data = m,
                    "branch" => case.branch = m,
                    _ => {}
                }
            }
            Some(b'{') => {
                let strings = s.cell_strings()?;
                if field == "bus_name" {
                    case.bus_name = strings;
                }
            }
            Some(b'\'') | Some(b'"') => {
                let v = s.string()?;
                if field == "version" {
                    case.version = Some(v);
                }
            }
            Some(_) => {
                let v = s.number_token()?;
                if field == "baseMVA" {
                    case.base_mva = Some(v);
                }
            }
            None => {
                return Err(IoError::Parse {
                    line,
                    message: format!("missing value for mpc.{field}"),
                });
            }
        }
        s.skip_statement();
    }
    Ok(case)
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
            net.add_branch(Branch {
                from,
                to,
                kind,
                r_pu: row[2],
                x_pu: row[3],
                b_pu: row[4],
                tap_ratio: if ratio == 0.0 { 1.0 } else { ratio },
                phase_shift_rad: deg_to_rad(shift_deg),
                rate_a_mva: (row[5] > 0.0).then_some(row[5]),
                in_service: row[10] > 0.0,
            })?;
        }
        Ok(net)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn reports_line_numbers() {
        let bad =
            "mpc.baseMVA = 100;\nmpc.bus = [\n 1 3 0 0 0 0 1 1 0 230 1 1.1 0.9;\n 2 1 0 0;\n];\n";
        let err = parse(bad).unwrap().to_network("x").unwrap_err();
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
}
