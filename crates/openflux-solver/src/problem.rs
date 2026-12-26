//! Shared problem setup: validation gate, bus partition, specified injections
//! and initial voltages.

use std::borrow::Cow;

use num_complex::Complex64;
use openflux_core::{BusKind, Network, ValidationReport, validate};

use crate::error::PowerFlowError;

/// Effective bus partition for one network structure.
#[derive(Clone, Debug)]
pub struct BusPartition {
    /// Effective kind of every bus (MATPOWER `bustypes` rules, see
    /// [`openflux_core::topology`]).
    pub kinds: Vec<BusKind>,
    /// Slack buses, increasing index.
    pub slack: Vec<usize>,
    /// PV buses, increasing index.
    pub pv: Vec<usize>,
    /// PQ buses, increasing index.
    pub pq: Vec<usize>,
    /// Non-slack energized buses (PV ∪ PQ), increasing index.
    pub pvpq: Vec<usize>,
}

impl BusPartition {
    pub(crate) fn from_kinds(kinds: Vec<BusKind>) -> Self {
        let pick =
            |k: BusKind| -> Vec<usize> { (0..kinds.len()).filter(|&i| kinds[i] == k).collect() };
        let (slack, pv, pq) = (pick(BusKind::Slack), pick(BusKind::Pv), pick(BusKind::Pq));
        let pvpq = (0..kinds.len())
            .filter(|&i| matches!(kinds[i], BusKind::Pv | BusKind::Pq))
            .collect();
        Self {
            kinds,
            slack,
            pv,
            pq,
            pvpq,
        }
    }
}

/// Validates the network and returns the partition, or the validation errors.
pub fn checked_partition(
    net: &Network,
) -> Result<(BusPartition, ValidationReport), PowerFlowError> {
    let report = validate(net);
    if report.has_errors() {
        return Err(PowerFlowError::InvalidNetwork {
            errors: report.errors().cloned().collect(),
        });
    }
    let partition = BusPartition::from_kinds(report.classification.kinds.clone());
    Ok((partition, report))
}

/// Specified complex injections `S_spec = Σ S_gen − Σ S_load` per bus (per
/// unit) at 1 pu voltage, counting in-service elements at energized buses only. Generator
/// reactive output at PV and slack buses is included but not used by the
/// solvers (it is an unknown there), as in MATPOWER's `makeSbus`.
pub fn specified_injections(
    net: &Network,
    kinds: &[BusKind],
) -> Result<Vec<Complex64>, PowerFlowError> {
    let mut s = vec![Complex64::new(0.0, 0.0); kinds.len()];
    for g in net.generators() {
        if g.in_service && kinds[g.bus.index()] != BusKind::Isolated {
            s[g.bus.index()] += Complex64::new(g.p_pu, g.q_pu);
        }
    }
    for l in net.loads() {
        if l.in_service && kinds[l.bus.index()] != BusKind::Isolated {
            s[l.bus.index()] -= Complex64::new(l.p_pu, l.q_pu);
        }
    }
    if let Some(i) = s
        .iter()
        .position(|v| !(v.re.is_finite() && v.im.is_finite()))
    {
        return Err(PowerFlowError::NonFiniteInjection {
            bus: net.buses()[i].external_id,
        });
    }
    Ok(s)
}

/// Specified injections as a function of the voltage:
/// `S_i(|V_i|) = S_i⁰ + a_i |V_i| + b_i |V_i|²`, where `a` and `b` come from the
/// constant-current and constant-impedance parts of the loads.
#[derive(Clone, Debug)]
pub(crate) struct Injections {
    constant: Vec<Complex64>,
    /// `(i, a_i, b_i)` for the buses where one of them is not zero.
    dependent: Vec<(usize, Complex64, Complex64)>,
}

impl Injections {
    /// The set points of `net`.
    pub fn new(net: &Network, kinds: &[BusKind]) -> Result<Self, PowerFlowError> {
        Ok(Self::split(net, kinds, specified_injections(net, kinds)?))
    }

    /// `nominal` are the injections at 1 pu voltage, which include all loads.
    pub fn split(net: &Network, kinds: &[BusKind], nominal: Vec<Complex64>) -> Self {
        let mut constant = nominal;
        let mut parts = std::collections::BTreeMap::new();
        for l in net.loads() {
            let i = l.bus.index();
            if !l.in_service || kinds[i] == BusKind::Isolated || l.voltage.is_constant_power() {
                continue;
            }
            let part = |p: f64, q: f64| Complex64::new(l.p_pu * p / 100.0, l.q_pu * q / 100.0);
            let (a, b) = (
                part(l.voltage.i_p_percent, l.voltage.i_q_percent),
                part(l.voltage.z_p_percent, l.voltage.z_q_percent),
            );
            constant[i] += a + b;
            let zero = Complex64::new(0.0, 0.0);
            let sum: &mut (Complex64, Complex64) = parts.entry(i).or_insert((zero, zero));
            sum.0 -= a;
            sum.1 -= b;
        }
        let dependent = parts.into_iter().map(|(i, (a, b))| (i, a, b)).collect();
        Self {
            constant,
            dependent,
        }
    }

    /// The injections at the voltage magnitudes `vm`.
    pub fn at(&self, vm: &[f64]) -> Cow<'_, [Complex64]> {
        if self.dependent.is_empty() {
            return Cow::Borrowed(&self.constant);
        }
        let mut s = self.constant.clone();
        for &(i, a, b) in &self.dependent {
            s[i] += vm[i] * (a + vm[i] * b);
        }
        Cow::Owned(s)
    }

    /// `(i, dS_i/d|V_i|)` where it is not zero.
    pub fn slopes<'a>(&'a self, vm: &'a [f64]) -> impl Iterator<Item = (usize, Complex64)> + 'a {
        let dependent = self.dependent.iter();
        dependent.map(|&(i, a, b)| (i, a + 2.0 * vm[i] * b))
    }

    /// Whether the injection of bus `i` can be other than zero, as `(P, Q)`.
    pub fn present(&self, i: usize) -> (bool, bool) {
        let own = self.dependent.binary_search_by_key(&i, |d| d.0).ok();
        own.map(|k| &self.dependent[k])
            .into_iter()
            .flat_map(|&(_, a, b)| [a, b])
            .chain([self.constant[i]])
            .fold((false, false), |(p, q), s| {
                (p || s.re != 0.0, q || s.im != 0.0)
            })
    }
}

/// Voltage magnitude set point of each bus: the set point of the *last*
/// in-service generator at PV and slack buses (MATPOWER assigns generator set
/// points in order, so later ones overwrite earlier ones), `None` elsewhere.
pub fn voltage_setpoints(net: &Network, kinds: &[BusKind]) -> Vec<Option<f64>> {
    let mut vset = vec![None; kinds.len()];
    for g in net.generators() {
        let i = g.bus.index();
        if g.in_service && matches!(kinds[i], BusKind::Pv | BusKind::Slack) {
            vset[i] = Some(g.vm_setpoint_pu);
        }
    }
    vset
}

/// How the iterative solver chooses its starting point.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum Initialization {
    /// Bus voltages from the case data, with generator set points at PV and
    /// slack buses (MATPOWER `runpf` default).
    #[default]
    CaseData,
    /// `|V| = 1` pu at PQ buses and zero angle at all non-slack buses;
    /// generator set points at PV and slack buses; slack angle from the data.
    Flat,
}

impl Initialization {
    /// Stable name used in machine-readable output.
    pub fn as_str(self) -> &'static str {
        match self {
            Initialization::CaseData => "case_data",
            Initialization::Flat => "flat",
        }
    }
}

/// Initial complex voltages. Isolated buses get `0`.
pub fn initial_voltages(net: &Network, kinds: &[BusKind], init: Initialization) -> Vec<Complex64> {
    let vset = voltage_setpoints(net, kinds);
    net.buses()
        .iter()
        .enumerate()
        .map(|(i, bus)| {
            if kinds[i] == BusKind::Isolated {
                return Complex64::new(0.0, 0.0);
            }
            let (mut vm, mut va) = (bus.vm_init_pu, bus.va_init_rad);
            if init == Initialization::Flat {
                vm = 1.0;
                if kinds[i] != BusKind::Slack {
                    va = 0.0;
                }
            }
            if let Some(v) = vset[i] {
                vm = v;
            }
            Complex64::from_polar(vm, va)
        })
        .collect()
}
