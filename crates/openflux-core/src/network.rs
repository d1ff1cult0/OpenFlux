//! The electrical network model.
//!
//! A [`Network`] is an undirected multigraph: [`Bus`]es are the nodes and
//! [`Branch`]es (lines and transformers) are the edges. Generators, loads and
//! shunts are attached to buses. All quantities follow the conventions of
//! [`crate::units`]: per unit on the system base, angles in radians.
//!
//! The model describes *data*, not a solution. Voltages stored on buses are
//! initial values (and, for generator buses, the generator set point is on the
//! [`Generator`]). Solvers return results in separate types.

use std::collections::HashMap;

use crate::ids::{BranchId, BusId, GenId, LoadId, ShuntId};
use crate::units::PerUnitBase;

/// Role of a bus in the power-flow problem.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum BusKind {
    /// Load bus: specified active and reactive injection, unknown voltage.
    Pq,
    /// Generator bus: specified active injection and voltage magnitude,
    /// unknown reactive injection and voltage angle.
    Pv,
    /// Slack (reference) bus: specified voltage magnitude and angle; absorbs
    /// the active and reactive power imbalance of its island.
    Slack,
    /// De-energized bus that takes no part in the power flow. It must not be
    /// connected to any in-service branch.
    Isolated,
}

/// What tells elements of one kind at the same place apart, such as the circuit
/// number of parallel lines: one or two visible ASCII characters, as in PSS/E.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub struct ElementId([u8; 2]);

impl ElementId {
    /// Reads an identifier; `None` if the text, without blanks around it, is
    /// empty, longer than two characters, or has quotes or other than visible ASCII characters.
    pub fn new(text: &str) -> Option<Self> {
        let allowed = |c: &u8| c.is_ascii_graphic() && !matches!(c, b'\'' | b'"');
        match text.trim().as_bytes() {
            [a] if allowed(a) => Some(Self([*a, b' '])),
            [a, b] if allowed(a) && allowed(b) => Some(Self([*a, *b])),
            _ => None,
        }
    }

    /// The identifier as text.
    pub fn as_str(&self) -> &str {
        let text = std::str::from_utf8(&self.0).unwrap_or_default();
        text.trim_end()
    }
}

/// A network node with a nominal voltage.
#[derive(Clone, Debug, PartialEq)]
pub struct Bus {
    /// User-facing bus number from the source data. Unique within a network.
    pub external_id: u64,
    /// Optional human-readable name.
    pub name: Option<String>,
    /// Power-flow role.
    pub kind: BusKind,
    /// Nominal line-to-line voltage in kV (voltage base of this bus). A value
    /// of zero is accepted (common in benchmark data) but disables conversion
    /// of per-unit impedances to ohm.
    pub base_kv: f64,
    /// Initial voltage magnitude (per unit). Used as the starting point of
    /// iterative solvers at PQ buses.
    pub vm_init_pu: f64,
    /// Initial voltage angle (radians). At the slack bus this is the fixed
    /// reference angle.
    pub va_init_rad: f64,
    /// Lower operating limit of the voltage magnitude (per unit). Reported,
    /// not enforced by power flow.
    pub vm_min_pu: f64,
    /// Upper operating limit of the voltage magnitude (per unit).
    pub vm_max_pu: f64,
    /// Number of the area that the bus belongs to. Not used in calculations.
    pub area: u32,
    /// Number of the zone that the bus belongs to. Not used in calculations.
    pub zone: u32,
}

/// Physical kind of a branch. Both kinds use the same π-model; the kind is
/// kept for reporting and for future kind-specific models (e.g. tap changers).
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum BranchKind {
    /// Overhead line or cable.
    Line,
    /// Two-winding transformer, possibly with off-nominal tap and phase shift.
    Transformer,
}

/// A two-terminal series element modelled as a π-equivalent with an ideal
/// phase-shifting transformer at the *from* end:
///
/// ```text
///   from ──[ 1/(τ e^{jθ}) : 1 ]──┬──[ r + jx ]──┬── to
///                                jb/2          jb/2
/// ```
///
/// `τ` is [`Branch::tap_ratio`] and `θ` is [`Branch::phase_shift_rad`]. This is
/// the MATPOWER branch model (MATPOWER manual, section 3.2).
#[derive(Clone, Debug, PartialEq)]
pub struct Branch {
    /// Bus at the tap side.
    pub from: BusId,
    /// Bus at the impedance side.
    pub to: BusId,
    /// Tells parallel branches apart, if the source data has it.
    pub id: Option<ElementId>,
    /// Line or transformer.
    pub kind: BranchKind,
    /// Series resistance (per unit).
    pub r_pu: f64,
    /// Series reactance (per unit). May be negative (series compensation).
    pub x_pu: f64,
    /// Total line-charging susceptance (per unit), split equally between both ends.
    pub b_pu: f64,
    /// Off-nominal turns ratio `τ` (dimensionless, 1.0 for lines).
    pub tap_ratio: f64,
    /// Phase-shift angle `θ` in radians; positive values delay the *to*-side voltage.
    pub phase_shift_rad: f64,
    /// Long-term apparent power rating in MVA, if known.
    pub rate_a_mva: Option<f64>,
    /// Apparent power (MVA) it can carry for a limited time after an outage, if known.
    pub rate_b_mva: Option<f64>,
    /// A third rating in MVA, often for a shorter time still, if known.
    pub rate_c_mva: Option<f64>,
    /// Loading above which the branch counts as overloaded, in percent of the
    /// rating (100 unless something else is given).
    pub max_loading_percent: f64,
    /// Whether the branch is connected.
    pub in_service: bool,
}

/// A generating unit.
#[derive(Clone, Debug, PartialEq)]
pub struct Generator {
    /// Connection bus.
    pub bus: BusId,
    /// Tells the generators of a bus apart, if the source data has it.
    pub id: Option<ElementId>,
    /// Scheduled active power output (per unit). At the slack bus this is only
    /// an initial value; the solver determines the actual output.
    pub p_pu: f64,
    /// Reactive power output (per unit). Only used if the generator sits at a
    /// PQ bus; otherwise the solver determines it.
    pub q_pu: f64,
    /// Voltage magnitude set point (per unit) for PV and slack buses.
    pub vm_setpoint_pu: f64,
    /// Minimum reactive output (per unit). A power flow reports a violation, or enforces
    /// the limit on request.
    pub q_min_pu: f64,
    /// Maximum reactive output (per unit); treated like the minimum.
    pub q_max_pu: f64,
    /// Minimum active output (per unit).
    pub p_min_pu: f64,
    /// Maximum active output (per unit).
    pub p_max_pu: f64,
    /// Whether the generator is connected.
    pub in_service: bool,
}

/// A constant-power load (`P` and `Q` independent of voltage).
#[derive(Clone, Debug, PartialEq)]
pub struct Load {
    /// Connection bus.
    pub bus: BusId,
    /// Tells the loads of a bus apart, if the source data has it.
    pub id: Option<ElementId>,
    /// Active power consumption at 1 pu voltage (per unit).
    pub p_pu: f64,
    /// Reactive power consumption at 1 pu voltage (per unit).
    pub q_pu: f64,
    /// How the consumption depends on the voltage; by default it does not.
    pub voltage: VoltageShares,
    /// Whether the load is connected.
    pub in_service: bool,
}

/// The parts of a load that are a constant impedance and a constant current, in
/// percent of its power at 1 pu voltage (the "ZIP" model). The rest is constant
/// power. Fits to measurements can give negative parts, or more than 100.
#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct VoltageShares {
    /// Part of the active power that grows with the square of the voltage.
    pub z_p_percent: f64,
    /// Part of the active power that is proportional to the voltage.
    pub i_p_percent: f64,
    /// Part of the reactive power that grows with the square of the voltage.
    pub z_q_percent: f64,
    /// Part of the reactive power that is proportional to the voltage.
    pub i_q_percent: f64,
}

impl VoltageShares {
    /// Whether the load is constant power.
    pub fn is_constant_power(&self) -> bool {
        *self == Self::default()
    }

    /// Whether all parts are numbers.
    pub fn is_finite(&self) -> bool {
        [
            self.z_p_percent,
            self.i_p_percent,
            self.z_q_percent,
            self.i_q_percent,
        ]
        .iter()
        .all(|v| v.is_finite())
    }
}

/// A constant-admittance shunt element. It draws `|V|² (g − jb)` per unit.
#[derive(Clone, Debug, PartialEq)]
pub struct Shunt {
    /// Connection bus.
    pub bus: BusId,
    /// Conductance (per unit, at 1 pu voltage).
    pub g_pu: f64,
    /// Susceptance (per unit, at 1 pu voltage). Positive = capacitive.
    pub b_pu: f64,
    /// Whether the shunt is connected.
    pub in_service: bool,
}

/// Errors raised while *building* a network. Physical plausibility is checked
/// separately by [`crate::validate`], which reports all problems at once.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum ModelError {
    /// A bus with the same external number already exists.
    #[error("duplicate bus number {0}")]
    DuplicateBus(u64),
    /// An element references a bus index that does not exist.
    #[error("{element} references {bus}, but the network has only {bus_count} buses")]
    UnknownBus {
        /// Description of the referencing element.
        element: String,
        /// The missing bus.
        bus: BusId,
        /// Number of buses in the network.
        bus_count: usize,
    },
}

/// An electrical network.
#[derive(Clone, Debug, PartialEq)]
pub struct Network {
    /// Optional case name.
    pub name: String,
    /// Nominal frequency, if known. Not used in calculations.
    pub frequency_hz: Option<f64>,
    base: PerUnitBase,
    buses: Vec<Bus>,
    branches: Vec<Branch>,
    generators: Vec<Generator>,
    loads: Vec<Load>,
    shunts: Vec<Shunt>,
    bus_by_external: HashMap<u64, BusId>,
}

impl Network {
    /// Creates an empty network with the given system power base in MVA.
    pub fn new(name: impl Into<String>, base_mva: f64) -> Self {
        Self {
            name: name.into(),
            frequency_hz: None,
            base: PerUnitBase::new(base_mva),
            buses: Vec::new(),
            branches: Vec::new(),
            generators: Vec::new(),
            loads: Vec::new(),
            shunts: Vec::new(),
            bus_by_external: HashMap::new(),
        }
    }

    /// The per-unit base.
    pub fn base(&self) -> PerUnitBase {
        self.base
    }

    /// System power base in MVA.
    pub fn base_mva(&self) -> f64 {
        self.base.base_mva
    }

    /// Adds a bus. Its external number must be unique.
    pub fn add_bus(&mut self, bus: Bus) -> Result<BusId, ModelError> {
        if self.bus_by_external.contains_key(&bus.external_id) {
            return Err(ModelError::DuplicateBus(bus.external_id));
        }
        let id = BusId::new(self.buses.len());
        self.bus_by_external.insert(bus.external_id, id);
        self.buses.push(bus);
        Ok(id)
    }

    fn check_bus(&self, bus: BusId, element: impl FnOnce() -> String) -> Result<(), ModelError> {
        if bus.index() < self.buses.len() {
            Ok(())
        } else {
            Err(ModelError::UnknownBus {
                element: element(),
                bus,
                bus_count: self.buses.len(),
            })
        }
    }

    /// Adds a branch between two existing buses.
    pub fn add_branch(&mut self, branch: Branch) -> Result<BranchId, ModelError> {
        let n = self.branches.len();
        self.check_bus(branch.from, || format!("branch#{n} (from)"))?;
        self.check_bus(branch.to, || format!("branch#{n} (to)"))?;
        self.branches.push(branch);
        Ok(BranchId::new(n))
    }

    /// Adds a generator at an existing bus.
    pub fn add_generator(&mut self, generator: Generator) -> Result<GenId, ModelError> {
        let n = self.generators.len();
        self.check_bus(generator.bus, || format!("gen#{n}"))?;
        self.generators.push(generator);
        Ok(GenId::new(n))
    }

    /// Adds a load at an existing bus.
    pub fn add_load(&mut self, load: Load) -> Result<LoadId, ModelError> {
        let n = self.loads.len();
        self.check_bus(load.bus, || format!("load#{n}"))?;
        self.loads.push(load);
        Ok(LoadId::new(n))
    }

    /// Adds a shunt at an existing bus.
    pub fn add_shunt(&mut self, shunt: Shunt) -> Result<ShuntId, ModelError> {
        let n = self.shunts.len();
        self.check_bus(shunt.bus, || format!("shunt#{n}"))?;
        self.shunts.push(shunt);
        Ok(ShuntId::new(n))
    }

    /// All buses, indexable by [`BusId::index`].
    pub fn buses(&self) -> &[Bus] {
        &self.buses
    }
    /// All branches, indexable by [`BranchId::index`].
    pub fn branches(&self) -> &[Branch] {
        &self.branches
    }
    /// All generators, indexable by [`GenId::index`].
    pub fn generators(&self) -> &[Generator] {
        &self.generators
    }
    /// All loads, indexable by [`LoadId::index`].
    pub fn loads(&self) -> &[Load] {
        &self.loads
    }
    /// All shunts, indexable by [`ShuntId::index`].
    pub fn shunts(&self) -> &[Shunt] {
        &self.shunts
    }

    /// Looks up a bus by its external number.
    pub fn bus_by_external_id(&self, external_id: u64) -> Option<BusId> {
        self.bus_by_external.get(&external_id).copied()
    }

    /// Shared access to one bus.
    pub fn bus(&self, id: BusId) -> &Bus {
        &self.buses[id.index()]
    }

    /// Mutable access to one bus. Changing `external_id` is not supported
    /// through this accessor (the lookup table would go stale), so it is
    /// restored after `f` runs.
    pub fn update_bus<R>(&mut self, id: BusId, f: impl FnOnce(&mut Bus) -> R) -> R {
        let bus = &mut self.buses[id.index()];
        let external = bus.external_id;
        let out = f(bus);
        bus.external_id = external;
        out
    }

    /// Mutable access to one branch. Validate the network again after
    /// changing its terminals.
    pub fn branch_mut(&mut self, id: BranchId) -> &mut Branch {
        &mut self.branches[id.index()]
    }
    /// Mutable access to one generator.
    pub fn generator_mut(&mut self, id: GenId) -> &mut Generator {
        &mut self.generators[id.index()]
    }
    /// Mutable access to one load.
    pub fn load_mut(&mut self, id: LoadId) -> &mut Load {
        &mut self.loads[id.index()]
    }
    /// Mutable access to one shunt.
    pub fn shunt_mut(&mut self, id: ShuntId) -> &mut Shunt {
        &mut self.shunts[id.index()]
    }

    /// A 64-bit fingerprint of everything that determines the *structure* of
    /// the power-flow problem: bus kinds, branch parameters and status, shunt
    /// parameters and status, and generator placement and status (which
    /// decides whether a PV bus stays PV).
    ///
    /// Two networks with equal fingerprints share the bus admittance matrix,
    /// the bus-type partition and therefore the Jacobian sparsity pattern, so
    /// cached factorization structure may be reused. Load and generator set
    /// points are deliberately excluded. See `spec/incremental.md`.
    ///
    /// The hash (FNV-1a over the exact bit patterns) is deterministic across
    /// platforms and runs. A collision would require two different structures
    /// with equal 64-bit hashes; callers that cannot accept that risk should
    /// compare the data directly.
    pub fn structural_fingerprint(&self) -> u64 {
        let mut h = Fnv1a::new();
        h.write_u64(self.base.base_mva.to_bits());
        h.write_u64(self.buses.len() as u64);
        for bus in &self.buses {
            h.write_u64(bus.kind as u64);
        }
        h.write_u64(self.branches.len() as u64);
        for br in &self.branches {
            h.write_u64(br.from.index() as u64);
            h.write_u64(br.to.index() as u64);
            for v in [br.r_pu, br.x_pu, br.b_pu, br.tap_ratio, br.phase_shift_rad] {
                h.write_u64(v.to_bits());
            }
            h.write_u64(br.in_service as u64);
        }
        h.write_u64(self.shunts.len() as u64);
        for sh in &self.shunts {
            h.write_u64(sh.bus.index() as u64);
            h.write_u64(sh.g_pu.to_bits());
            h.write_u64(sh.b_pu.to_bits());
            h.write_u64(sh.in_service as u64);
        }
        h.write_u64(self.generators.len() as u64);
        for g in &self.generators {
            h.write_u64(g.bus.index() as u64);
            h.write_u64(g.in_service as u64);
        }
        h.finish()
    }
}

/// FNV-1a, 64 bit. Used only for change detection, not for security.
struct Fnv1a(u64);

impl Fnv1a {
    const OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
    const PRIME: u64 = 0x0000_0100_0000_01b3;

    fn new() -> Self {
        Self(Self::OFFSET)
    }

    fn write_u64(&mut self, v: u64) {
        for byte in v.to_le_bytes() {
            self.0 ^= u64::from(byte);
            self.0 = self.0.wrapping_mul(Self::PRIME);
        }
    }

    fn finish(&self) -> u64 {
        self.0
    }
}

/// Convenience constructors used by tests, examples and importers.
impl Bus {
    /// A bus with flat-start initial voltage (1 pu, 0 rad) and limits 0.9–1.1 pu.
    pub fn new(external_id: u64, kind: BusKind, base_kv: f64) -> Self {
        Self {
            external_id,
            name: None,
            kind,
            base_kv,
            vm_init_pu: 1.0,
            va_init_rad: 0.0,
            vm_min_pu: 0.9,
            vm_max_pu: 1.1,
            area: 1,
            zone: 1,
        }
    }
}

impl Branch {
    /// An in-service line with series impedance `r + jx` and total charging `b`.
    pub fn line(from: BusId, to: BusId, r_pu: f64, x_pu: f64, b_pu: f64) -> Self {
        Self {
            from,
            to,
            id: None,
            kind: BranchKind::Line,
            r_pu,
            x_pu,
            b_pu,
            tap_ratio: 1.0,
            phase_shift_rad: 0.0,
            rate_a_mva: None,
            rate_b_mva: None,
            rate_c_mva: None,
            max_loading_percent: 100.0,
            in_service: true,
        }
    }

    /// An in-service transformer with off-nominal ratio and phase shift.
    pub fn transformer(
        from: BusId,
        to: BusId,
        r_pu: f64,
        x_pu: f64,
        tap_ratio: f64,
        phase_shift_rad: f64,
    ) -> Self {
        Self {
            kind: BranchKind::Transformer,
            tap_ratio,
            phase_shift_rad,
            ..Self::line(from, to, r_pu, x_pu, 0.0)
        }
    }
}

impl Generator {
    /// An in-service generator with unbounded limits.
    pub fn new(bus: BusId, p_pu: f64, vm_setpoint_pu: f64) -> Self {
        Self {
            bus,
            id: None,
            p_pu,
            q_pu: 0.0,
            vm_setpoint_pu,
            q_min_pu: f64::NEG_INFINITY,
            q_max_pu: f64::INFINITY,
            p_min_pu: f64::NEG_INFINITY,
            p_max_pu: f64::INFINITY,
            in_service: true,
        }
    }
}

impl Load {
    /// An in-service constant-power load.
    pub fn new(bus: BusId, p_pu: f64, q_pu: f64) -> Self {
        Self {
            bus,
            id: None,
            p_pu,
            q_pu,
            voltage: VoltageShares::default(),
            in_service: true,
        }
    }

    /// Active and reactive power (per unit) at the voltage `vm_pu`.
    pub fn power_at(&self, vm_pu: f64) -> (f64, f64) {
        if self.voltage.is_constant_power() {
            return (self.p_pu, self.q_pu);
        }
        let of = |z: f64, i: f64| {
            let (z, i) = (z / 100.0, i / 100.0);
            1.0 - z - i + vm_pu * (i + vm_pu * z)
        };
        let v = &self.voltage;
        (
            self.p_pu * of(v.z_p_percent, v.i_p_percent),
            self.q_pu * of(v.z_q_percent, v.i_q_percent),
        )
    }
}

impl Shunt {
    /// An in-service shunt.
    pub fn new(bus: BusId, g_pu: f64, b_pu: f64) -> Self {
        Self {
            bus,
            g_pu,
            b_pu,
            in_service: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn two_bus() -> Network {
        let mut net = Network::new("t", 100.0);
        let a = net.add_bus(Bus::new(1, BusKind::Slack, 110.0)).unwrap();
        let b = net.add_bus(Bus::new(2, BusKind::Pq, 110.0)).unwrap();
        net.add_branch(Branch::line(a, b, 0.01, 0.1, 0.0)).unwrap();
        net.add_generator(Generator::new(a, 0.0, 1.0)).unwrap();
        net.add_load(Load::new(b, 0.5, 0.2)).unwrap();
        net
    }

    #[test]
    fn duplicate_and_unknown_buses_are_rejected() {
        let mut net = two_bus();
        assert_eq!(
            net.add_bus(Bus::new(2, BusKind::Pq, 1.0)),
            Err(ModelError::DuplicateBus(2))
        );
        let err = net.add_branch(Branch::line(BusId::new(0), BusId::new(9), 0.0, 0.1, 0.0));
        assert!(matches!(err, Err(ModelError::UnknownBus { .. })));
        assert_eq!(net.bus_by_external_id(2), Some(BusId::new(1)));
    }

    #[test]
    fn fingerprint_ignores_setpoints_but_tracks_structure() {
        let mut net = two_bus();
        let base = net.structural_fingerprint();
        net.load_mut(LoadId::new(0)).p_pu = 0.7;
        net.generator_mut(GenId::new(0)).vm_setpoint_pu = 1.02;
        assert_eq!(net.structural_fingerprint(), base);
        net.branch_mut(BranchId::new(0)).x_pu = 0.11;
        assert_ne!(net.structural_fingerprint(), base);
        net.branch_mut(BranchId::new(0)).x_pu = 0.1;
        assert_eq!(net.structural_fingerprint(), base);
        net.branch_mut(BranchId::new(0)).in_service = false;
        assert_ne!(net.structural_fingerprint(), base);
    }

    #[test]
    fn update_bus_keeps_external_id() {
        let mut net = two_bus();
        net.update_bus(BusId::new(0), |b| {
            b.external_id = 99;
            b.vm_init_pu = 1.05;
        });
        assert_eq!(net.bus(BusId::new(0)).external_id, 1);
        assert_eq!(net.bus(BusId::new(0)).vm_init_pu, 1.05);
    }
}
