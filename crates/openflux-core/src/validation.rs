//! Network validation.
//!
//! [`validate`] checks a [`Network`] and returns *all* problems it finds, each
//! with a stable machine-readable [`IssueCode`], a [`Severity`] and a message
//! that names the offending element by its user-facing identifier.
//!
//! * [`Severity::Error`]: the power flow is undefined or the data is corrupt.
//!   Solvers refuse to run.
//! * [`Severity::Warning`]: the case is solvable but something is unusual or
//!   is being reinterpreted (e.g. a PV bus without generator becomes PQ).
//!
//! Validation never modifies the network.

use std::fmt;

use crate::ids::BusId;
use crate::network::{BranchKind, BusKind, Network};
use crate::topology::{BusClassification, Islands, classify_buses, islands};

/// How serious an issue is.
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Severity {
    /// Solvable, but worth the user's attention.
    Warning,
    /// The problem is ill-posed; solvers refuse to run.
    Error,
}

/// Stable identifier of an issue type. The string form (see
/// [`IssueCode::as_str`]) is part of the machine-readable output format.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum IssueCode {
    /// The MVA base is not a positive finite number.
    InvalidBaseMva,
    /// A numeric field is NaN or infinite where a finite value is required.
    NonFiniteValue,
    /// A branch connects a bus to itself; an error if it is in service.
    SelfLoop,
    /// A branch has zero series impedance; its admittance is infinite.
    ZeroImpedance,
    /// A branch has so small a series impedance that rounding can keep a power
    /// flow above its tolerance.
    NearZeroImpedance,
    /// A branch has zero series reactance; DC power flow is undefined for it.
    ZeroReactance,
    /// A tap ratio is not a positive finite number.
    InvalidTapRatio,
    /// A line has a non-unity ratio or a phase shift (likely mislabelled).
    LineWithTap,
    /// An in-service branch connects to an isolated bus.
    BranchToIsolatedBus,
    /// An in-service generator, load or shunt is attached to an isolated bus.
    ElementAtIsolatedBus,
    /// A voltage set point or initial magnitude is not positive.
    InvalidVoltage,
    /// Voltage limits are inverted (min > max).
    InvertedVoltageLimits,
    /// Generator limits are inverted (min > max).
    InvertedGeneratorLimits,
    /// In-service generators at one bus have different voltage set points.
    ConflictingVoltageSetpoints,
    /// A bus's effective power-flow kind differs from its stored kind.
    BusReclassified,
    /// An island has no slack bus and no generator that could become one.
    IslandWithoutSlack,
    /// An island has more than one slack bus.
    MultipleSlacks,
    /// The network has no energized bus.
    EmptyNetwork,
    /// No branch in service has a rating (see [`missing_ratings`]).
    NoBranchRatings,
}

impl IssueCode {
    /// Stable snake_case name used in machine-readable output.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidBaseMva => "invalid_base_mva",
            Self::NonFiniteValue => "non_finite_value",
            Self::SelfLoop => "self_loop",
            Self::ZeroImpedance => "zero_impedance",
            Self::NearZeroImpedance => "near_zero_impedance",
            Self::ZeroReactance => "zero_reactance",
            Self::InvalidTapRatio => "invalid_tap_ratio",
            Self::LineWithTap => "line_with_tap",
            Self::BranchToIsolatedBus => "branch_to_isolated_bus",
            Self::ElementAtIsolatedBus => "element_at_isolated_bus",
            Self::InvalidVoltage => "invalid_voltage",
            Self::InvertedVoltageLimits => "inverted_voltage_limits",
            Self::InvertedGeneratorLimits => "inverted_generator_limits",
            Self::ConflictingVoltageSetpoints => "conflicting_voltage_setpoints",
            Self::BusReclassified => "bus_reclassified",
            Self::IslandWithoutSlack => "island_without_slack",
            Self::MultipleSlacks => "multiple_slacks",
            Self::EmptyNetwork => "empty_network",
            Self::NoBranchRatings => "no_branch_ratings",
        }
    }
}

/// Series impedance below which a branch gets
/// [`IssueCode::NearZeroImpedance`]. The rounding error of a branch flow grows
/// with `1/|z|`. In 155 networks of 9 to 1354 buses with one bus split by a
/// coupler of impedance `z`, all power flows converged to 1e-8 pu for `z` of
/// 1e-7 and above, 145 for 1e-8 and 44 for 1e-9.
const NEAR_ZERO_IMPEDANCE_PU: f64 = 1e-7;

/// One validation finding.
#[derive(Clone, Debug, PartialEq)]
pub struct Issue {
    /// Severity.
    pub severity: Severity,
    /// Stable code.
    pub code: IssueCode,
    /// Human-readable explanation that names the element.
    pub message: String,
}

impl fmt::Display for Issue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let sev = match self.severity {
            Severity::Error => "error",
            Severity::Warning => "warning",
        };
        write!(f, "{sev}[{}]: {}", self.code.as_str(), self.message)
    }
}

/// Result of [`validate`], including the topology computed on the way so that
/// solvers need not recompute it.
#[derive(Clone, Debug)]
pub struct ValidationReport {
    /// All findings, errors first, then in discovery order.
    pub issues: Vec<Issue>,
    /// Island decomposition.
    pub islands: Islands,
    /// Effective power-flow bus kinds.
    pub classification: BusClassification,
}

impl ValidationReport {
    /// True if at least one issue has [`Severity::Error`].
    pub fn has_errors(&self) -> bool {
        self.issues.iter().any(|i| i.severity == Severity::Error)
    }

    /// Iterator over errors.
    pub fn errors(&self) -> impl Iterator<Item = &Issue> {
        self.issues.iter().filter(|i| i.severity == Severity::Error)
    }

    /// Iterator over warnings.
    pub fn warnings(&self) -> impl Iterator<Item = &Issue> {
        self.issues
            .iter()
            .filter(|i| i.severity == Severity::Warning)
    }
}

struct Collector {
    issues: Vec<Issue>,
}

impl Collector {
    fn push(&mut self, severity: Severity, code: IssueCode, message: String) {
        self.issues.push(Issue {
            severity,
            code,
            message,
        });
    }
    fn error(&mut self, code: IssueCode, message: String) {
        self.push(Severity::Error, code, message);
    }
    fn warn(&mut self, code: IssueCode, message: String) {
        self.push(Severity::Warning, code, message);
    }
}

fn kind_name(kind: BusKind) -> &'static str {
    match kind {
        BusKind::Pq => "PQ",
        BusKind::Pv => "PV",
        BusKind::Slack => "slack",
        BusKind::Isolated => "isolated",
    }
}

/// Warns if no branch in service has a rating, so that a study of loadings finds
/// no overload whatever happens. It is not part of [`validate`]: a power flow
/// needs no ratings.
pub fn missing_ratings(net: &Network) -> Option<Issue> {
    let mut on = net.branches().iter().filter(|b| b.in_service).peekable();
    (on.peek().is_some() && on.all(|b| b.rate_a_mva.is_none())).then(|| Issue {
        severity: Severity::Warning,
        code: IssueCode::NoBranchRatings,
        message: "no branch has a rating (rate A): loadings are unknown and no overload is found"
            .into(),
    })
}

/// Validates a network. See the module documentation.
pub fn validate(net: &Network) -> ValidationReport {
    let mut c = Collector { issues: Vec::new() };
    let bus_name = |b: BusId| format!("bus {}", net.bus(b).external_id);

    let base = net.base_mva();
    if !(base.is_finite() && base > 0.0) {
        c.error(
            IssueCode::InvalidBaseMva,
            format!("base_mva must be positive and finite, got {base}"),
        );
    }

    for (i, bus) in net.buses().iter().enumerate() {
        let name = bus_name(BusId::new(i));
        for (field, v) in [
            ("base_kv", bus.base_kv),
            ("vm_init_pu", bus.vm_init_pu),
            ("va_init_rad", bus.va_init_rad),
        ] {
            if !v.is_finite() {
                c.error(IssueCode::NonFiniteValue, format!("{name}: {field} is {v}"));
            }
        }
        if bus.vm_init_pu.is_finite() && bus.vm_init_pu <= 0.0 && bus.kind != BusKind::Isolated {
            c.error(
                IssueCode::InvalidVoltage,
                format!(
                    "{name}: initial voltage magnitude {} pu is not positive",
                    bus.vm_init_pu
                ),
            );
        }
        if bus.vm_min_pu > bus.vm_max_pu {
            c.warn(
                IssueCode::InvertedVoltageLimits,
                format!(
                    "{name}: vm_min {} pu exceeds vm_max {} pu",
                    bus.vm_min_pu, bus.vm_max_pu
                ),
            );
        }
    }

    for (i, br) in net.branches().iter().enumerate() {
        let name = format!(
            "branch {} ({} -> {})",
            i + 1,
            net.bus(br.from).external_id,
            net.bus(br.to).external_id
        );
        for (field, v) in [
            ("r_pu", br.r_pu),
            ("x_pu", br.x_pu),
            ("b_pu", br.b_pu),
            ("tap_ratio", br.tap_ratio),
            ("phase_shift_rad", br.phase_shift_rad),
            ("max_loading_percent", br.max_loading_percent),
        ] {
            if !v.is_finite() {
                c.error(IssueCode::NonFiniteValue, format!("{name}: {field} is {v}"));
            }
        }
        if br.from == br.to {
            let message = format!("{name} connects a bus to itself");
            if br.in_service {
                c.error(IssueCode::SelfLoop, message);
            } else {
                c.warn(IssueCode::SelfLoop, message);
            }
        }
        if !(br.tap_ratio.is_finite() && br.tap_ratio > 0.0) {
            c.error(
                IssueCode::InvalidTapRatio,
                format!("{name}: tap ratio must be positive, got {}", br.tap_ratio),
            );
        }
        if br.kind == BranchKind::Line && (br.tap_ratio != 1.0 || br.phase_shift_rad != 0.0) {
            c.warn(
                IssueCode::LineWithTap,
                format!(
                    "{name} is a line but has tap ratio {} and phase shift {} rad",
                    br.tap_ratio, br.phase_shift_rad
                ),
            );
        }
        if !br.in_service {
            continue;
        }
        if br.r_pu == 0.0 && br.x_pu == 0.0 {
            c.error(
                IssueCode::ZeroImpedance,
                format!("{name} has zero series impedance"),
            );
        } else if br.x_pu == 0.0 {
            c.warn(
                IssueCode::ZeroReactance,
                format!("{name} has zero reactance; DC power flow is undefined"),
            );
        }
        let z = br.r_pu.hypot(br.x_pu);
        if z > 0.0 && z < NEAR_ZERO_IMPEDANCE_PU {
            c.warn(
                IssueCode::NearZeroImpedance,
                format!(
                    "{name} has an impedance of only {z:.1e} pu; rounding can keep the AC power flow above a tolerance of 1e-8 pu (use 1e-5 pu for a bus coupler, or a looser tolerance)"
                ),
            );
        }
        for end in [br.from, br.to] {
            if net.bus(end).kind == BusKind::Isolated {
                c.error(
                    IssueCode::BranchToIsolatedBus,
                    format!("{name} is in service but {} is isolated", bus_name(end)),
                );
            }
        }
    }

    let mut setpoint: Vec<Option<f64>> = vec![None; net.buses().len()];
    for (i, g) in net.generators().iter().enumerate() {
        let name = format!("generator {} at {}", i + 1, bus_name(g.bus));
        for (field, v) in [
            ("p_pu", g.p_pu),
            ("q_pu", g.q_pu),
            ("vm_setpoint_pu", g.vm_setpoint_pu),
        ] {
            if !v.is_finite() {
                c.error(IssueCode::NonFiniteValue, format!("{name}: {field} is {v}"));
            }
        }
        if g.q_min_pu > g.q_max_pu || g.p_min_pu > g.p_max_pu {
            c.warn(
                IssueCode::InvertedGeneratorLimits,
                format!("{name} has inverted limits"),
            );
        }
        if !g.in_service {
            continue;
        }
        if net.bus(g.bus).kind == BusKind::Isolated {
            c.warn(
                IssueCode::ElementAtIsolatedBus,
                format!("{name} is in service at an isolated bus and is ignored"),
            );
        }
        if matches!(net.bus(g.bus).kind, BusKind::Pv | BusKind::Slack) {
            if g.vm_setpoint_pu.is_finite() && g.vm_setpoint_pu <= 0.0 {
                c.error(
                    IssueCode::InvalidVoltage,
                    format!(
                        "{name}: voltage set point {} pu is not positive",
                        g.vm_setpoint_pu
                    ),
                );
            }
            match setpoint[g.bus.index()] {
                Some(v) if v != g.vm_setpoint_pu => c.warn(
                    IssueCode::ConflictingVoltageSetpoints,
                    format!(
                        "{} has generators with set points {v} and {} pu; the last in-service generator's set point is used (MATPOWER behaviour)",
                        bus_name(g.bus),
                        g.vm_setpoint_pu
                    ),
                ),
                _ => {}
            }
            setpoint[g.bus.index()] = Some(g.vm_setpoint_pu);
        }
    }

    for (i, l) in net.loads().iter().enumerate() {
        if !(l.p_pu.is_finite() && l.q_pu.is_finite() && l.voltage.is_finite()) {
            c.error(
                IssueCode::NonFiniteValue,
                format!(
                    "load {} at {} has a non-finite value",
                    i + 1,
                    bus_name(l.bus)
                ),
            );
        }
        if l.in_service && net.bus(l.bus).kind == BusKind::Isolated {
            c.warn(
                IssueCode::ElementAtIsolatedBus,
                format!(
                    "load {} is in service at isolated {} and is ignored",
                    i + 1,
                    bus_name(l.bus)
                ),
            );
        }
    }
    for (i, s) in net.shunts().iter().enumerate() {
        if !(s.g_pu.is_finite() && s.b_pu.is_finite()) {
            c.error(
                IssueCode::NonFiniteValue,
                format!(
                    "shunt {} at {} has a non-finite value",
                    i + 1,
                    bus_name(s.bus)
                ),
            );
        }
        if s.in_service && net.bus(s.bus).kind == BusKind::Isolated {
            c.warn(
                IssueCode::ElementAtIsolatedBus,
                format!(
                    "shunt {} is in service at isolated {} and is ignored",
                    i + 1,
                    bus_name(s.bus)
                ),
            );
        }
    }

    let islands = islands(net);
    let classification = classify_buses(net, &islands);
    if islands.islands.is_empty() {
        c.error(
            IssueCode::EmptyNetwork,
            "the network has no energized bus".to_string(),
        );
    }
    for r in &classification.reclassified {
        let why = if r.to == BusKind::Slack {
            "its island has no slack bus with an in-service generator"
        } else {
            "it has no in-service generator"
        };
        c.warn(
            IssueCode::BusReclassified,
            format!(
                "{} is treated as {} instead of {} because {why}",
                bus_name(r.bus),
                kind_name(r.to),
                kind_name(r.from)
            ),
        );
    }
    for &k in &classification.islands_without_slack {
        let members = &islands.islands[k];
        let shown: Vec<String> = members
            .iter()
            .take(8)
            .map(|&b| net.bus(b).external_id.to_string())
            .collect();
        let more = if members.len() > 8 {
            format!(", ... ({} buses)", members.len())
        } else {
            String::new()
        };
        c.error(
            IssueCode::IslandWithoutSlack,
            format!(
                "island {} (buses {}{more}) has no in-service generator at a slack or PV bus, so its voltage angle reference is undefined",
                k + 1,
                shown.join(", ")
            ),
        );
    }
    for &k in &classification.islands_with_multiple_slacks {
        c.warn(
            IssueCode::MultipleSlacks,
            format!("island {} has more than one slack bus; each is held at its voltage set point and angle", k + 1),
        );
    }

    c.issues.sort_by_key(|i| core::cmp::Reverse(i.severity));
    ValidationReport {
        issues: c.issues,
        islands,
        classification,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::network::{Branch, Bus, Generator, Load};

    fn codes(r: &ValidationReport) -> Vec<(Severity, IssueCode)> {
        r.issues.iter().map(|i| (i.severity, i.code)).collect()
    }

    #[test]
    fn valid_two_bus_has_no_issues() {
        let mut net = Network::new("t", 100.0);
        let a = net.add_bus(Bus::new(1, BusKind::Slack, 1.0)).unwrap();
        let b = net.add_bus(Bus::new(2, BusKind::Pq, 1.0)).unwrap();
        net.add_branch(Branch::line(a, b, 0.01, 0.1, 0.0)).unwrap();
        net.add_generator(Generator::new(a, 0.0, 1.0)).unwrap();
        net.add_load(Load::new(b, 0.5, 0.2)).unwrap();
        let r = validate(&net);
        assert!(r.issues.is_empty(), "{:?}", r.issues);
    }

    #[test]
    fn warns_about_an_impedance_too_small_for_double_precision() {
        let with = |r: f64, x: f64, in_service: bool| {
            let mut net = Network::new("t", 100.0);
            let a = net.add_bus(Bus::new(1, BusKind::Slack, 1.0)).unwrap();
            let b = net.add_bus(Bus::new(2, BusKind::Pq, 1.0)).unwrap();
            net.add_branch(Branch::line(a, b, 0.01, 0.1, 0.0)).unwrap();
            let mut coupler = Branch::line(a, b, r, x, 0.0);
            coupler.in_service = in_service;
            net.add_branch(coupler).unwrap();
            net.add_generator(Generator::new(a, 0.0, 1.0)).unwrap();
            validate(&net).issues
        };
        let found = with(0.0, 6e-10, true);
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(found[0].code, IssueCode::NearZeroImpedance);
        assert_eq!(found[0].severity, Severity::Warning);
        assert!(found[0].message.starts_with("branch 2 (1 -> 2)"));
        assert!(found[0].message.contains("6.0e-10 pu"));
        assert!(with(0.0, 1e-5, true).is_empty());
        assert!(with(0.0, 6e-10, false).is_empty());
        // The size counts, not the sign: series compensation has x < 0.
        assert!(with(0.0, -0.05, true).is_empty());
    }

    #[test]
    fn a_loop_at_one_bus_is_an_error_only_in_service() {
        for (in_service, severity) in [(true, Severity::Error), (false, Severity::Warning)] {
            let mut net = Network::new("t", 100.0);
            let a = net.add_bus(Bus::new(1, BusKind::Slack, 1.0)).unwrap();
            let mut branch = Branch::line(a, a, 0.0, 0.1, 0.0);
            branch.in_service = in_service;
            net.add_branch(branch).unwrap();
            net.add_generator(Generator::new(a, 0.0, 1.0)).unwrap();
            assert_eq!(codes(&validate(&net)), [(severity, IssueCode::SelfLoop)]);
        }
    }

    #[test]
    fn reports_every_problem_with_errors_first() {
        let mut net = Network::new("t", -1.0);
        let a = net.add_bus(Bus::new(10, BusKind::Slack, 1.0)).unwrap();
        let b = net.add_bus(Bus::new(20, BusKind::Pq, 1.0)).unwrap();
        let c = net.add_bus(Bus::new(30, BusKind::Pv, 1.0)).unwrap();
        net.add_branch(Branch::line(a, b, 0.0, 0.0, 0.0)).unwrap();
        net.add_branch(Branch::line(b, b, 0.0, 0.1, 0.0)).unwrap();
        net.add_branch(Branch::transformer(b, c, 0.0, 0.1, -1.0, 0.0))
            .unwrap();
        net.add_generator(Generator::new(a, 0.0, 1.0)).unwrap();
        let r = validate(&net);
        let got = codes(&r);
        assert!(r.has_errors());
        for expected in [
            (Severity::Error, IssueCode::InvalidBaseMva),
            (Severity::Error, IssueCode::ZeroImpedance),
            (Severity::Error, IssueCode::SelfLoop),
            (Severity::Error, IssueCode::InvalidTapRatio),
            (Severity::Warning, IssueCode::BusReclassified),
        ] {
            assert!(got.contains(&expected), "missing {expected:?} in {got:?}");
        }
        let first_warning = got
            .iter()
            .position(|(s, _)| *s == Severity::Warning)
            .unwrap();
        assert!(
            got[..first_warning]
                .iter()
                .all(|(s, _)| *s == Severity::Error)
        );
        assert!(
            r.issues
                .iter()
                .any(|i| i.message.contains("branch 1 (10 -> 20)"))
        );
    }

    #[test]
    fn island_without_slack_is_an_error_naming_buses() {
        let mut net = Network::new("t", 100.0);
        let a = net.add_bus(Bus::new(1, BusKind::Slack, 1.0)).unwrap();
        let b = net.add_bus(Bus::new(2, BusKind::Pq, 1.0)).unwrap();
        let c = net.add_bus(Bus::new(3, BusKind::Pq, 1.0)).unwrap();
        net.add_branch(Branch::line(a, b, 0.0, 0.1, 0.0)).unwrap();
        net.add_generator(Generator::new(a, 0.0, 1.0)).unwrap();
        net.add_load(Load::new(c, 0.1, 0.0)).unwrap();
        let r = validate(&net);
        let err = r.errors().next().unwrap();
        assert_eq!(err.code, IssueCode::IslandWithoutSlack);
        assert!(err.message.contains("buses 3"), "{}", err.message);
    }
}
