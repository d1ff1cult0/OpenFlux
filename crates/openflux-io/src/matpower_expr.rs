//! The MATLAB statements that MATPOWER cases end with, to convert units:
//!
//! ```matlab
//! Vbase = mpc.bus(1, BASE_KV) * 1e3;
//! mpc.branch(:, [BR_R BR_X]) = mpc.branch(:, [BR_R BR_X]) / (Vbase^2 / Sbase);
//! ```
//!
//! Understood are numbers, variables, parts of the tables, the names of their
//! columns, arithmetic and a few functions. Everything else is an error: a
//! statement that is skipped would leave a network that nobody meant.

use std::collections::HashMap;

use crate::matpower::{MatpowerCase, Matrix};

/// A matrix of values, row by row; a scalar has one.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Value {
    rows: usize,
    cols: usize,
    data: Vec<f64>,
}

impl Value {
    fn scalar(v: f64) -> Self {
        Self {
            rows: 1,
            cols: 1,
            data: vec![v],
        }
    }

    pub(crate) fn as_scalar(&self) -> Option<f64> {
        match self.data[..] {
            [v] => Some(v),
            _ => None,
        }
    }

    fn map(mut self, f: impl Fn(f64) -> f64) -> Self {
        self.data.iter_mut().for_each(|v| *v = f(*v));
        self
    }
}

/// Variables of the file; `Err` holds why one could not be evaluated.
pub(crate) type Variables = HashMap<String, Result<Value, String>>;

/// Column numbers (from 1) and bus types as `define_constants` names them.
fn constant(name: &str) -> Option<f64> {
    const BUS: [&str; 13] = [
        "BUS_I", "BUS_TYPE", "PD", "QD", "GS", "BS", "BUS_AREA", "VM", "VA", "BASE_KV", "ZONE",
        "VMAX", "VMIN",
    ];
    const BRANCH: [&str; 13] = [
        "F_BUS",
        "T_BUS",
        "BR_R",
        "BR_X",
        "BR_B",
        "RATE_A",
        "RATE_B",
        "RATE_C",
        "TAP",
        "SHIFT",
        "BR_STATUS",
        "ANGMIN",
        "ANGMAX",
    ];
    const GEN: [&str; 10] = [
        "GEN_BUS",
        "PG",
        "QG",
        "QMAX",
        "QMIN",
        "VG",
        "MBASE",
        "GEN_STATUS",
        "PMAX",
        "PMIN",
    ];
    const TYPES: [&str; 4] = ["PQ", "PV", "REF", "NONE"];
    match name {
        "pi" => return Some(std::f64::consts::PI),
        "Inf" | "inf" => return Some(f64::INFINITY),
        "NaN" | "nan" => return Some(f64::NAN),
        _ => {}
    }
    [&BUS[..], &BRANCH, &GEN, &TYPES]
        .iter()
        .find_map(|names| names.iter().position(|n| *n == name))
        .map(|i| i as f64 + 1.0)
}

fn table<'a>(case: &'a MatpowerCase, name: &str) -> Option<&'a Matrix> {
    match name {
        "bus" => Some(&case.bus),
        "gen" => Some(&case.gen_data),
        "branch" => Some(&case.branch),
        _ => None,
    }
}

/// Which rows or columns an index selects, from 0.
fn select(index: Option<&Value>, count: usize) -> Result<Vec<usize>, String> {
    let Some(index) = index else {
        return Ok((0..count).collect());
    };
    index
        .data
        .iter()
        .map(|&v| {
            if v >= 1.0 && v <= count as f64 && v.fract() == 0.0 {
                Ok(v as usize - 1)
            } else {
                Err(format!("index {v} is outside 1 to {count}"))
            }
        })
        .collect()
}

fn width(m: &Matrix) -> usize {
    m.rows.iter().map(Vec::len).min().unwrap_or(0)
}

struct Parser<'a> {
    text: &'a [u8],
    pos: usize,
    case: &'a MatpowerCase,
    variables: &'a Variables,
    depth: usize,
}

/// Brackets and signs inside each other; more would only exhaust the stack.
const MAX_DEPTH: usize = 100;

type Outcome<T> = Result<T, String>;

impl Parser<'_> {
    fn blank(&mut self) {
        while matches!(self.text.get(self.pos), Some(c) if c.is_ascii_whitespace()) {
            self.pos += 1;
        }
    }

    fn peek(&mut self) -> Option<u8> {
        self.blank();
        self.text.get(self.pos).copied()
    }

    fn take(&mut self, token: &str) -> bool {
        self.blank();
        let found = self.text[self.pos..].starts_with(token.as_bytes());
        if found {
            self.pos += token.len();
        }
        found
    }

    fn expect(&mut self, token: &str) -> Outcome<()> {
        if self.take(token) {
            Ok(())
        } else {
            Err(format!("expected {token:?} before {:?}", self.rest()))
        }
    }

    fn rest(&self) -> String {
        String::from_utf8_lossy(&self.text[self.pos.min(self.text.len())..])
            .chars()
            .take(30)
            .collect()
    }

    fn name(&mut self) -> Option<String> {
        self.blank();
        let start = self.pos;
        while matches!(self.text.get(self.pos), Some(c) if c.is_ascii_alphanumeric() || *c == b'_')
        {
            self.pos += 1;
        }
        let name = &self.text[start..self.pos];
        if name.first().is_some_and(u8::is_ascii_alphabetic) {
            Some(String::from_utf8_lossy(name).into_owned())
        } else {
            self.pos = start;
            None
        }
    }

    fn sum(&mut self) -> Outcome<Value> {
        let mut left = self.product()?;
        loop {
            left = if self.take("+") {
                elementwise(left, self.product()?, |a, b| a + b)?
            } else if self.take("-") {
                elementwise(left, self.product()?, |a, b| a - b)?
            } else {
                return Ok(left);
            };
        }
    }

    fn product(&mut self) -> Outcome<Value> {
        let mut left = self.sign()?;
        loop {
            left = if self.take(".*") {
                elementwise(left, self.sign()?, |a, b| a * b)?
            } else if self.take("./") {
                elementwise(left, self.sign()?, |a, b| a / b)?
            } else if self.take("*") {
                let right = self.sign()?;
                if left.as_scalar().is_none() && right.as_scalar().is_none() {
                    return Err("products of matrices are not supported".into());
                }
                elementwise(left, right, |a, b| a * b)?
            } else if self.take("/") {
                let right = self.sign()?;
                if right.as_scalar().is_none() {
                    return Err("division by a matrix is not supported".into());
                }
                elementwise(left, right, |a, b| a / b)?
            } else {
                return Ok(left);
            };
        }
    }

    fn sign(&mut self) -> Outcome<Value> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err("it is nested too deeply".into());
        }
        let value = if self.take("-") {
            self.sign()?.map(|v| -v)
        } else if self.take("+") {
            self.sign()?
        } else {
            self.power()?
        };
        self.depth -= 1;
        Ok(value)
    }

    fn power(&mut self) -> Outcome<Value> {
        let mut left = self.atom()?;
        loop {
            let each = self.take(".^");
            if !each && !self.take("^") {
                return Ok(left);
            }
            // The exponent may have a sign: 10^-3.
            let negative = self.take("-");
            let right = self.atom()?;
            let right = if negative { right.map(|v| -v) } else { right };
            if !each && (left.as_scalar().is_none() || right.as_scalar().is_none()) {
                return Err("powers of matrices are not supported".into());
            }
            left = elementwise(left, right, f64::powf)?;
        }
    }

    fn number(&mut self) -> Outcome<Value> {
        let start = self.pos;
        let digits = |p: &mut Self| {
            while matches!(p.text.get(p.pos), Some(c) if c.is_ascii_digit()) {
                p.pos += 1;
            }
        };
        digits(self);
        // In "2./x" the point belongs to the operator.
        if self.text.get(self.pos) == Some(&b'.')
            && !matches!(self.text.get(self.pos + 1), Some(b'*' | b'/' | b'^'))
        {
            self.pos += 1;
            digits(self);
        }
        if matches!(self.text.get(self.pos), Some(b'e' | b'E')) {
            let mark = self.pos;
            self.pos += 1;
            if matches!(self.text.get(self.pos), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            let first = self.pos;
            digits(self);
            if self.pos == first {
                self.pos = mark;
            }
        }
        std::str::from_utf8(&self.text[start..self.pos])
            .ok()
            .and_then(|t| t.parse().ok())
            .map(Value::scalar)
            .ok_or_else(|| format!("expected a number before {:?}", self.rest()))
    }

    fn atom(&mut self) -> Outcome<Value> {
        match self.peek() {
            Some(b'(') => {
                self.pos += 1;
                let value = self.sum()?;
                self.expect(")")?;
                Ok(value)
            }
            Some(b'[') => self.list(),
            Some(c) if c.is_ascii_digit() || c == b'.' => self.number(),
            _ => {
                let Some(name) = self.name() else {
                    return Err(match self.peek() {
                        None => "the expression is incomplete".into(),
                        Some(_) => format!("{:?} is not supported", self.rest()),
                    });
                };
                if self.take(".") {
                    return self.field();
                }
                if let Some(value) = self.variables.get(&name) {
                    return value.clone();
                }
                if let Some(value) = constant(&name) {
                    return Ok(Value::scalar(value));
                }
                let function: fn(f64) -> f64 = match name.as_str() {
                    "sqrt" => f64::sqrt,
                    "abs" => f64::abs,
                    "exp" => f64::exp,
                    "log" => f64::ln,
                    "sin" => f64::sin,
                    "cos" => f64::cos,
                    "tan" => f64::tan,
                    "asin" => f64::asin,
                    "acos" => f64::acos,
                    "atan" => f64::atan,
                    _ => return Err(format!("{name:?} is not known")),
                };
                self.expect("(")?;
                let value = self.sum()?;
                self.expect(")")?;
                let result = value.map(function);
                if result.data.iter().any(|v| v.is_nan()) {
                    return Err(format!("{name} has no real value here"));
                }
                Ok(result)
            }
        }
    }

    /// `[BR_R BR_X]` or `[PD, QD]`: one row. A blank separates the elements, so
    /// each is a number or a name.
    fn list(&mut self) -> Outcome<Value> {
        self.expect("[")?;
        let mut data = Vec::new();
        while !self.take("]") {
            let value = self.atom()?;
            data.push(
                value
                    .as_scalar()
                    .ok_or("lists of matrices are not supported")?,
            );
            self.take(",");
        }
        Ok(Value {
            rows: 1,
            cols: data.len(),
            data,
        })
    }

    /// An index: `None` for `:`.
    fn index(&mut self) -> Outcome<Option<Value>> {
        if self.take(":") {
            return Ok(None);
        }
        self.sum().map(Some)
    }

    /// `(rows, columns)`, after the name of a table.
    fn part(&mut self) -> Outcome<(Option<Value>, Option<Value>)> {
        self.expect("(")?;
        let rows = self.index()?;
        self.expect(",")?;
        let cols = self.index()?;
        self.expect(")")?;
        Ok((rows, cols))
    }

    /// What follows `mpc.`.
    fn field(&mut self) -> Outcome<Value> {
        let field = self.name().ok_or("a field name is missing")?;
        if field == "baseMVA" {
            let base = self.case.base_mva.ok_or("baseMVA has no value yet")?;
            return Ok(Value::scalar(base));
        }
        let m = table(self.case, &field).ok_or_else(|| format!("{field:?} is not known"))?;
        let (rows, cols) = self.part()?;
        let rows = select(rows.as_ref(), m.rows.len())?;
        let cols = select(cols.as_ref(), width(m))?;
        Ok(Value {
            rows: rows.len(),
            cols: cols.len(),
            data: rows
                .iter()
                .flat_map(|&r| cols.iter().map(move |&c| m.rows[r][c]))
                .collect(),
        })
    }

    fn end(&mut self) -> Outcome<()> {
        match self.peek() {
            None => Ok(()),
            Some(_) => Err(format!("{:?} is not supported", self.rest())),
        }
    }
}

fn elementwise(a: Value, b: Value, f: impl Fn(f64, f64) -> f64) -> Outcome<Value> {
    if let Some(b) = b.as_scalar() {
        return Ok(a.map(|v| f(v, b)));
    }
    if let Some(a) = a.as_scalar() {
        return Ok(b.map(|v| f(a, v)));
    }
    if (a.rows, a.cols) != (b.rows, b.cols) {
        return Err("the matrices differ in size".into());
    }
    let data = a.data.iter().zip(&b.data).map(|(&a, &b)| f(a, b)).collect();
    Ok(Value { data, ..a })
}

/// The value of an expression.
pub(crate) fn evaluate(text: &str, case: &MatpowerCase, variables: &Variables) -> Outcome<Value> {
    let mut p = Parser {
        text: text.as_bytes(),
        pos: 0,
        case,
        variables,
        depth: 0,
    };
    let value = p.sum()?;
    p.end()?;
    Ok(value)
}

/// Carries out `mpc.<field><target> = <value>`, with `target` such as `(:, PD)`.
pub(crate) fn assign_part(
    field: &str,
    target: &str,
    value: &str,
    case: &mut MatpowerCase,
    variables: &Variables,
) -> Outcome<()> {
    let value = evaluate(value, case, variables)?;
    let mut p = Parser {
        text: target.as_bytes(),
        pos: 0,
        case,
        variables,
        depth: 0,
    };
    let (rows, cols) = p.part()?;
    p.end()?;
    let m = match field {
        "bus" => &mut case.bus,
        "gen" => &mut case.gen_data,
        _ => &mut case.branch,
    };
    let rows = select(rows.as_ref(), m.rows.len())?;
    let cols = select(cols.as_ref(), width(m))?;
    let single = value.as_scalar();
    if single.is_none() && (value.rows, value.cols) != (rows.len(), cols.len()) {
        return Err("the two sides differ in size".into());
    }
    for (i, &r) in rows.iter().enumerate() {
        for (j, &c) in cols.iter().enumerate() {
            m.rows[r][c] = single.unwrap_or_else(|| value.data[i * cols.len() + j]);
        }
    }
    Ok(())
}
