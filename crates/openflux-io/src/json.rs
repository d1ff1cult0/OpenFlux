//! The native OpenFlux network format, `openflux.network` version 0 (JSON).
//!
//! The format is declarative and uses engineering units in field names: powers
//! in MW/MVAr, angles in degrees, impedances in per unit on the system base,
//! voltages in per unit. Buses are referenced by their external number.
//! Unbounded limits are written as `null`. The schema is documented in
//! `spec/formats.md`; [`to_json_string`] and [`from_json_str`] round-trip
//! every field of the core model.
//!
//! ```json
//! {
//!   "format": "openflux.network", "version": 0, "name": "two-bus", "base_mva": 100,
//!   "buses": [ {"id": 1, "kind": "slack", "base_kv": 110},
//!              {"id": 2, "kind": "pq", "base_kv": 110} ],
//!   "branches": [ {"from": 1, "to": 2, "r_pu": 0.01, "x_pu": 0.1} ],
//!   "generators": [ {"bus": 1, "p_mw": 0, "vm_setpoint_pu": 1.0} ],
//!   "loads": [ {"bus": 2, "p_mw": 50, "q_mvar": 20} ]
//! }
//! ```

use serde::{Deserialize, Deserializer, Serialize};

use openflux_core::units::{deg_to_rad, rad_to_deg};
use openflux_core::{
    Branch, BranchKind, Bus, BusKind, ElementId, Generator, Load, Network, Shunt, VoltageShares,
};

use crate::IoError;

/// Format identifier.
pub const FORMAT: &str = "openflux.network";
/// Current format version.
pub const VERSION: u32 = 0;

fn yes() -> bool {
    true
}
fn one() -> f64 {
    1.0
}
fn vmin() -> f64 {
    0.9
}
fn vmax() -> f64 {
    1.1
}

fn or_no_minimum<'de, D: Deserializer<'de>>(value: D) -> Result<f64, D::Error> {
    Ok(Option::deserialize(value)?.unwrap_or(f64::NEG_INFINITY))
}
fn or_no_maximum<'de, D: Deserializer<'de>>(value: D) -> Result<f64, D::Error> {
    Ok(Option::deserialize(value)?.unwrap_or(f64::INFINITY))
}

/// Document root.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct NetworkDoc {
    /// Must be `"openflux.network"`.
    pub format: String,
    /// Must be `0`.
    pub version: u32,
    /// Case name.
    #[serde(default)]
    pub name: String,
    /// System base (MVA).
    pub base_mva: f64,
    /// Nominal frequency (Hz). Not used in calculations.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frequency_hz: Option<f64>,
    /// Buses.
    pub buses: Vec<BusDoc>,
    /// Lines and transformers.
    #[serde(default)]
    pub branches: Vec<BranchDoc>,
    /// Generators.
    #[serde(default)]
    pub generators: Vec<GenDoc>,
    /// Loads.
    #[serde(default)]
    pub loads: Vec<LoadDoc>,
    /// Shunts.
    #[serde(default)]
    pub shunts: Vec<ShuntDoc>,
}

/// Bus kind names.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum KindDoc {
    /// PQ bus.
    Pq,
    /// PV bus.
    Pv,
    /// Slack bus.
    Slack,
    /// Isolated bus.
    Isolated,
}

/// A bus.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BusDoc {
    /// External bus number (unique).
    pub id: u64,
    /// Optional name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Power-flow role.
    pub kind: KindDoc,
    /// Nominal voltage (kV).
    pub base_kv: f64,
    /// Initial voltage magnitude (pu). Default 1.
    #[serde(default = "one")]
    pub vm_pu: f64,
    /// Initial voltage angle (degrees). Default 0.
    #[serde(default)]
    pub va_deg: f64,
    /// Lower voltage limit (pu); `null` means none. Default 0.9.
    #[serde(default = "vmin", deserialize_with = "or_no_minimum")]
    pub vm_min_pu: f64,
    /// Upper voltage limit (pu); `null` means none. Default 1.1.
    #[serde(default = "vmax", deserialize_with = "or_no_maximum")]
    pub vm_max_pu: f64,
    /// Number of the area. Default 1. Not used in calculations.
    #[serde(default = "first", skip_serializing_if = "is_first")]
    pub area: u32,
    /// Number of the zone. Default 1. Not used in calculations.
    #[serde(default = "first", skip_serializing_if = "is_first")]
    pub zone: u32,
}

/// A branch.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BranchDoc {
    /// From bus number.
    pub from: u64,
    /// To bus number.
    pub to: u64,
    /// One or two characters that tell parallel branches apart.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// `"line"` or `"transformer"`. Default: transformer if `tap_ratio != 1`
    /// or `phase_shift_deg != 0`, else line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Series resistance (pu).
    pub r_pu: f64,
    /// Series reactance (pu).
    pub x_pu: f64,
    /// Total charging susceptance (pu). Default 0.
    #[serde(default)]
    pub b_pu: f64,
    /// Off-nominal turns ratio. Default 1.
    #[serde(default = "one")]
    pub tap_ratio: f64,
    /// Phase shift (degrees). Default 0.
    #[serde(default)]
    pub phase_shift_deg: f64,
    /// Rating (MVA); `null` or absent means unlimited.
    #[serde(default)]
    pub rate_a_mva: Option<f64>,
    /// Rating (MVA) for a limited time after an outage.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_b_mva: Option<f64>,
    /// Third rating (MVA), often for a shorter time still.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_c_mva: Option<f64>,
    /// Loading above which the branch is overloaded (% of the rating). Default 100.
    #[serde(default = "hundred", skip_serializing_if = "is_hundred")]
    pub max_loading_percent: f64,
    /// Status. Default true.
    #[serde(default = "yes")]
    pub in_service: bool,
}

/// A generator.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct GenDoc {
    /// Bus number.
    pub bus: u64,
    /// One or two characters that tell those of a bus apart.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Active output (MW).
    pub p_mw: f64,
    /// Reactive output (MVAr), used only at PQ buses. Default 0.
    #[serde(default)]
    pub q_mvar: f64,
    /// Voltage set point (pu). Default 1.
    #[serde(default = "one")]
    pub vm_setpoint_pu: f64,
    /// Reactive limits (MVAr); `null` means unbounded.
    #[serde(default)]
    pub q_min_mvar: Option<f64>,
    /// See `q_min_mvar`.
    #[serde(default)]
    pub q_max_mvar: Option<f64>,
    /// Active limits (MW); `null` means unbounded.
    #[serde(default)]
    pub p_min_mw: Option<f64>,
    /// See `p_min_mw`.
    #[serde(default)]
    pub p_max_mw: Option<f64>,
    /// Status. Default true.
    #[serde(default = "yes")]
    pub in_service: bool,
}

fn first() -> u32 {
    1
}

fn is_first(value: &u32) -> bool {
    *value == 1
}

fn hundred() -> f64 {
    100.0
}

fn is_hundred(value: &f64) -> bool {
    *value == 100.0
}

fn is_zero(value: &f64) -> bool {
    *value == 0.0
}

/// A load. Its power is constant, or depends on the voltage through the four
/// percentages, as in pandapower.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LoadDoc {
    /// Bus number.
    pub bus: u64,
    /// One or two characters that tell those of a bus apart.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Active demand at 1 pu voltage (MW).
    pub p_mw: f64,
    /// Reactive demand at 1 pu voltage (MVAr). Default 0.
    #[serde(default)]
    pub q_mvar: f64,
    /// Part of the active demand that is a constant impedance (%). Default 0.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub const_z_p_percent: f64,
    /// Part of the active demand that is a constant current (%). Default 0.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub const_i_p_percent: f64,
    /// Part of the reactive demand that is a constant impedance (%). Default 0.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub const_z_q_percent: f64,
    /// Part of the reactive demand that is a constant current (%). Default 0.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub const_i_q_percent: f64,
    /// Status. Default true.
    #[serde(default = "yes")]
    pub in_service: bool,
}

/// A shunt; `g_mw` is consumed and `b_mvar` injected at 1 pu voltage
/// (MATPOWER `GS`/`BS` convention).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ShuntDoc {
    /// Bus number.
    pub bus: u64,
    /// Conductance as MW at 1 pu. Default 0.
    #[serde(default)]
    pub g_mw: f64,
    /// Susceptance as MVAr at 1 pu (positive = capacitive). Default 0.
    #[serde(default)]
    pub b_mvar: f64,
    /// Status. Default true.
    #[serde(default = "yes")]
    pub in_service: bool,
}

fn finite_or_none(v: f64) -> Option<f64> {
    v.is_finite().then_some(v)
}

/// The engineering-unit value to write for an internal value, so that reading
/// the document back gives exactly the same internal value.
///
/// `approx` is the direct conversion (e.g. `pu * base`), and `read` the
/// conversion applied when the document is read (e.g. `mw / base`). The
/// direct conversion does not always survive the way back (`0.035 * 100` is
/// `3.5000000000000004`, which reads back as a different number), so the
/// shortest decimal near `approx` that reads back exactly is chosen. This
/// makes `convert` idempotent and the canonical form, and with it the
/// reproducibility record's network hash, independent of how often a
/// network was converted. Falls back to `approx` if no such decimal exists.
pub(crate) fn exact_inverse(internal: f64, approx: f64, read: impl Fn(f64) -> f64) -> f64 {
    if !approx.is_finite() {
        return approx;
    }
    for digits in (1..=17).filter(|&d| may_round_to(approx, d)) {
        let candidate = format!("{:.*e}", digits - 1, approx)
            .parse::<f64>()
            .unwrap_or(approx);
        if read(candidate).to_bits() == internal.to_bits() {
            return candidate;
        }
    }
    approx
}

/// False if rounding `value` to so many significant digits changes it by more
/// than 16 units of its relative precision, which no value that reads back
/// exactly is away from it. Spares [`exact_inverse`] most of its candidates.
fn may_round_to(value: f64, digits: usize) -> bool {
    // The powers of ten that are exact.
    const POWERS: [f64; 23] = [
        1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16,
        1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
    ];
    let power = |k: i32| POWERS.get(k.unsigned_abs() as usize).copied();
    let size = value.abs();
    if size == 0.0 {
        return true;
    }
    let mut exponent = size.log10().floor() as i32;
    // The logarithm can be on the wrong side of a power of ten.
    let at_least = |k: i32| power(k).map(|p| if k < 0 { size >= 1.0 / p } else { size >= p });
    if at_least(exponent + 1) == Some(true) {
        exponent += 1;
    } else if at_least(exponent) == Some(false) {
        exponent -= 1;
    }
    let shift = digits as i32 - 1 - exponent;
    let Some(p) = power(shift) else { return true };
    let scaled = if shift < 0 { size / p } else { size * p };
    (scaled - scaled.round()).abs() <= 16.0 * f64::EPSILON * scaled
}

/// Converts a network into its document form.
pub fn to_doc(net: &Network) -> NetworkDoc {
    let base = net.base_mva();
    let ext = |b: openflux_core::BusId| net.bus(b).external_id;
    let mw = |pu: f64| exact_inverse(pu, pu * base, |mw| mw / base);
    let deg = |rad: f64| exact_inverse(rad, rad_to_deg(rad), deg_to_rad);
    let id = |id: Option<ElementId>| id.map(|id| id.as_str().to_owned());
    NetworkDoc {
        format: FORMAT.into(),
        version: VERSION,
        name: net.name.clone(),
        base_mva: base,
        frequency_hz: net.frequency_hz,
        buses: net
            .buses()
            .iter()
            .map(|b| BusDoc {
                id: b.external_id,
                name: b.name.clone(),
                kind: match b.kind {
                    BusKind::Pq => KindDoc::Pq,
                    BusKind::Pv => KindDoc::Pv,
                    BusKind::Slack => KindDoc::Slack,
                    BusKind::Isolated => KindDoc::Isolated,
                },
                base_kv: b.base_kv,
                vm_pu: b.vm_init_pu,
                va_deg: deg(b.va_init_rad),
                vm_min_pu: b.vm_min_pu,
                vm_max_pu: b.vm_max_pu,
                area: b.area,
                zone: b.zone,
            })
            .collect(),
        branches: net
            .branches()
            .iter()
            .map(|br| BranchDoc {
                from: ext(br.from),
                to: ext(br.to),
                id: id(br.id),
                kind: Some(match br.kind {
                    BranchKind::Line => "line".into(),
                    BranchKind::Transformer => "transformer".into(),
                }),
                r_pu: br.r_pu,
                x_pu: br.x_pu,
                b_pu: br.b_pu,
                tap_ratio: br.tap_ratio,
                phase_shift_deg: deg(br.phase_shift_rad),
                rate_a_mva: br.rate_a_mva,
                rate_b_mva: br.rate_b_mva,
                rate_c_mva: br.rate_c_mva,
                max_loading_percent: br.max_loading_percent,
                in_service: br.in_service,
            })
            .collect(),
        generators: net
            .generators()
            .iter()
            .map(|g| GenDoc {
                bus: ext(g.bus),
                id: id(g.id),
                p_mw: mw(g.p_pu),
                q_mvar: mw(g.q_pu),
                vm_setpoint_pu: g.vm_setpoint_pu,
                q_min_mvar: finite_or_none(mw(g.q_min_pu)),
                q_max_mvar: finite_or_none(mw(g.q_max_pu)),
                p_min_mw: finite_or_none(mw(g.p_min_pu)),
                p_max_mw: finite_or_none(mw(g.p_max_pu)),
                in_service: g.in_service,
            })
            .collect(),
        loads: net
            .loads()
            .iter()
            .map(|l| LoadDoc {
                bus: ext(l.bus),
                id: id(l.id),
                p_mw: mw(l.p_pu),
                q_mvar: mw(l.q_pu),
                const_z_p_percent: l.voltage.z_p_percent,
                const_i_p_percent: l.voltage.i_p_percent,
                const_z_q_percent: l.voltage.z_q_percent,
                const_i_q_percent: l.voltage.i_q_percent,
                in_service: l.in_service,
            })
            .collect(),
        shunts: net
            .shunts()
            .iter()
            .map(|s| ShuntDoc {
                bus: ext(s.bus),
                g_mw: mw(s.g_pu),
                b_mvar: mw(s.b_pu),
                in_service: s.in_service,
            })
            .collect(),
    }
}

/// Builds a network from its document form.
pub fn from_doc(doc: &NetworkDoc) -> Result<Network, IoError> {
    if doc.format != FORMAT || doc.version != VERSION {
        return Err(IoError::Unsupported(format!(
            "{} version {} (expected {FORMAT} version {VERSION})",
            doc.format, doc.version
        )));
    }
    let base = doc.base_mva;
    let pu = |mw: f64| mw / base;
    let mut net = Network::new(doc.name.clone(), base);
    net.frequency_hz = doc.frequency_hz;
    let id = |id: &Option<String>, what: &str| {
        match id {
        None => Ok(None),
        Some(text) => ElementId::new(text).map(Some).ok_or_else(|| {
            IoError::Unsupported(format!(
                "the id {text:?} of {what} (expected one or two visible ASCII characters, no quotes)"
            ))
        }),
    }
    };
    for b in &doc.buses {
        net.add_bus(Bus {
            external_id: b.id,
            name: b.name.clone(),
            kind: match b.kind {
                KindDoc::Pq => BusKind::Pq,
                KindDoc::Pv => BusKind::Pv,
                KindDoc::Slack => BusKind::Slack,
                KindDoc::Isolated => BusKind::Isolated,
            },
            base_kv: b.base_kv,
            vm_init_pu: b.vm_pu,
            va_init_rad: deg_to_rad(b.va_deg),
            vm_min_pu: b.vm_min_pu,
            vm_max_pu: b.vm_max_pu,
            area: b.area,
            zone: b.zone,
        })?;
    }
    let bus = |net: &Network, id: u64, what: &str| {
        net.bus_by_external_id(id)
            .ok_or_else(|| IoError::Unsupported(format!("{what} refers to unknown bus {id}")))
    };
    for (k, br) in doc.branches.iter().enumerate() {
        let what = format!("branch {}", k + 1);
        let kind = match br.kind.as_deref() {
            Some("line") => BranchKind::Line,
            Some("transformer") => BranchKind::Transformer,
            None if br.tap_ratio != 1.0 || br.phase_shift_deg != 0.0 => BranchKind::Transformer,
            None => BranchKind::Line,
            Some(other) => {
                return Err(IoError::Unsupported(format!(
                    "{what}: unknown kind {other:?}"
                )));
            }
        };
        net.add_branch(Branch {
            from: bus(&net, br.from, &what)?,
            to: bus(&net, br.to, &what)?,
            id: id(&br.id, &what)?,
            kind,
            r_pu: br.r_pu,
            x_pu: br.x_pu,
            b_pu: br.b_pu,
            tap_ratio: br.tap_ratio,
            phase_shift_rad: deg_to_rad(br.phase_shift_deg),
            rate_a_mva: br.rate_a_mva,
            rate_b_mva: br.rate_b_mva,
            rate_c_mva: br.rate_c_mva,
            max_loading_percent: br.max_loading_percent,
            in_service: br.in_service,
        })?;
    }
    for (k, g) in doc.generators.iter().enumerate() {
        net.add_generator(Generator {
            bus: bus(&net, g.bus, &format!("generator {}", k + 1))?,
            id: id(&g.id, &format!("generator {}", k + 1))?,
            p_pu: pu(g.p_mw),
            q_pu: pu(g.q_mvar),
            vm_setpoint_pu: g.vm_setpoint_pu,
            q_min_pu: g.q_min_mvar.map_or(f64::NEG_INFINITY, pu),
            q_max_pu: g.q_max_mvar.map_or(f64::INFINITY, pu),
            p_min_pu: g.p_min_mw.map_or(f64::NEG_INFINITY, pu),
            p_max_pu: g.p_max_mw.map_or(f64::INFINITY, pu),
            in_service: g.in_service,
        })?;
    }
    for (k, l) in doc.loads.iter().enumerate() {
        net.add_load(Load {
            bus: bus(&net, l.bus, &format!("load {}", k + 1))?,
            id: id(&l.id, &format!("load {}", k + 1))?,
            p_pu: pu(l.p_mw),
            q_pu: pu(l.q_mvar),
            voltage: VoltageShares {
                z_p_percent: l.const_z_p_percent,
                i_p_percent: l.const_i_p_percent,
                z_q_percent: l.const_z_q_percent,
                i_q_percent: l.const_i_q_percent,
            },
            in_service: l.in_service,
        })?;
    }
    for (k, s) in doc.shunts.iter().enumerate() {
        net.add_shunt(Shunt {
            bus: bus(&net, s.bus, &format!("shunt {}", k + 1))?,
            g_pu: pu(s.g_mw),
            b_pu: pu(s.b_mvar),
            in_service: s.in_service,
        })?;
    }
    Ok(net)
}

/// Parses a network from JSON text.
pub fn from_json_str(text: &str) -> Result<Network, IoError> {
    let doc: NetworkDoc = serde_json::from_str(text)?;
    from_doc(&doc)
}

/// Serializes a network to pretty-printed JSON.
pub fn to_json_string(net: &Network) -> String {
    serde_json::to_string_pretty(&to_doc(net)).expect("network documents always serialize")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// [`exact_inverse`] without its filter.
    fn exact_inverse_by_trial(internal: f64, approx: f64, read: impl Fn(f64) -> f64) -> f64 {
        (0..17)
            .map(|d| format!("{approx:.d$e}").parse::<f64>().unwrap())
            .find(|c| read(*c).to_bits() == internal.to_bits())
            .unwrap_or(approx)
    }

    #[test]
    fn exact_inverse_finds_the_shortest_decimal() {
        let mut state = 0x9e37_79b9_7f4a_7c15_u64;
        let mut random = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state
        };
        let mut values = vec![
            0.0, -0.0, 1.0, 10.0, 0.001, 999.999, 1e22, 1e23, 1e-22, 1e-23, 5e-324, 1e300,
        ];
        for _ in 0..5_000 {
            // Decimals of a few digits, their neighbours, and any number at all.
            let digits = random() % 17;
            let decimal = (random() % 10_u64.pow(digits as u32 + 1)) as f64;
            let short = decimal * 10_f64.powi((random() % 40) as i32 - 30);
            let near = f64::from_bits(short.to_bits() + random() % 3);
            values.extend([short, -near, f64::from_bits(random())]);
        }
        for v in values.into_iter().filter(|v| v.is_finite()) {
            for base in [100.0, 1.0, 0.4, 33.0] {
                let (approx, read) = (v * base, |x: f64| x / base);
                if approx.is_finite() {
                    let found = exact_inverse(v, approx, read);
                    let expected = exact_inverse_by_trial(v, approx, read);
                    assert_eq!(found.to_bits(), expected.to_bits(), "{v:e} * {base}");
                }
            }
            if rad_to_deg(v).is_finite() {
                let found = exact_inverse(v, rad_to_deg(v), deg_to_rad);
                let expected = exact_inverse_by_trial(v, rad_to_deg(v), deg_to_rad);
                assert_eq!(found.to_bits(), expected.to_bits(), "{v:e} rad");
            }
        }
    }

    #[test]
    fn minimal_document_uses_defaults() {
        let text = r#"{
          "format": "openflux.network", "version": 0, "name": "two-bus", "base_mva": 100,
          "buses": [ {"id": 1, "kind": "slack", "base_kv": 110}, {"id": 2, "kind": "pq", "base_kv": 110} ],
          "branches": [ {"from": 1, "to": 2, "r_pu": 0.01, "x_pu": 0.1} ],
          "generators": [ {"bus": 1, "p_mw": 0} ],
          "loads": [ {"bus": 2, "p_mw": 50, "q_mvar": 20} ]
        }"#;
        let net = from_json_str(text).unwrap();
        assert_eq!(net.branches()[0].kind, BranchKind::Line);
        assert_eq!(net.loads()[0].p_pu, 0.5);
        assert_eq!(net.generators()[0].q_max_pu, f64::INFINITY);
        assert!(net.branches()[0].in_service);
    }

    #[test]
    fn loads_keep_their_voltage_dependence() {
        let text = r#"{"format":"openflux.network","version":0,"base_mva":100,
          "buses":[{"id":1,"kind":"slack","base_kv":1}],
          "loads":[{"bus":1,"p_mw":1,"const_z_p_percent":7,"const_i_q_percent":-30.1},{"bus":1,"p_mw":1}]}"#;
        let net = from_json_str(text).unwrap();
        assert_eq!(net.loads()[0].voltage.z_p_percent, 7.0);
        assert_eq!(net.loads()[0].voltage.i_q_percent, -30.1);
        let again = to_json_string(&net);
        assert_eq!(from_json_str(&again).unwrap(), net);
        // Only where there is one: other documents stay as they were.
        assert_eq!(again.matches("const_").count(), 2);
    }

    #[test]
    fn a_bus_can_have_no_voltage_limits() {
        // As the website writes it, and from a MATPOWER file with Inf.
        let text = r#"{"format":"openflux.network","version":0,"base_mva":100,
          "buses":[{"id":1,"kind":"slack","base_kv":1,"vm_min_pu":null,"vm_max_pu":null}]}"#;
        let net = from_json_str(text).unwrap();
        let bus = &net.buses()[0];
        assert_eq!(
            (bus.vm_min_pu, bus.vm_max_pu),
            (f64::NEG_INFINITY, f64::INFINITY)
        );
        assert_eq!(from_json_str(&to_json_string(&net)).unwrap(), net);
        let (raw, _) = crate::psse_writer::to_psse(&net, "").unwrap();
        let again = crate::psse::parse(&raw).unwrap().to_import("x").unwrap();
        let bus = &again.network.buses()[0];
        assert_eq!((bus.vm_min_pu, bus.vm_max_pu), (0.0, 9999.0));
    }

    #[test]
    fn unknown_fields_and_buses_are_rejected() {
        let typo = r#"{"format":"openflux.network","version":0,"base_mva":100,"buses":[{"id":1,"kind":"slack","base_kv":1,"vm_pu_typo":1}]}"#;
        assert!(from_json_str(typo).is_err());
        let dangling = r#"{"format":"openflux.network","version":0,"base_mva":100,"buses":[{"id":1,"kind":"slack","base_kv":1}],"loads":[{"bus":5,"p_mw":1}]}"#;
        assert!(from_json_str(dangling).is_err());
    }
}
