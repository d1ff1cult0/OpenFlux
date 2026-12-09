//! Unit conventions and the per-unit system.
//!
//! # Conventions
//!
//! | Quantity                     | Stored as                        | Field suffix |
//! |------------------------------|----------------------------------|--------------|
//! | active/reactive/apparent power | per unit on `base_mva`         | `_pu`        |
//! | voltage magnitude            | per unit on the bus `base_kv`    | `_pu`        |
//! | voltage angle, phase shift   | radians                          | `_rad`       |
//! | series impedance, shunt admittance | per unit on (`base_mva`, bus `base_kv`) | `_pu` |
//! | nominal voltage              | kilovolt (line-to-line)          | `_kv`        |
//! | apparent power rating        | megavolt-ampere                  | `_mva`       |
//!
//! Power is positive when *injected into* the bus for generators and
//! positive when *consumed* for loads. Shunt admittance `g + jb` draws
//! `S = |V|² (g − jb)` from the bus, so a positive susceptance (capacitor)
//! injects reactive power. These are the conventions of MATPOWER
//! (Zimmerman et al., 2011), which keeps imported cases free of sign changes.
//!
//! # Per-unit system
//!
//! With a three-phase power base `S_base` (MVA) and a line-to-line voltage base
//! `V_base` (kV) at a bus, the derived bases are
//!
//! * `Z_base = V_base² / S_base` (Ω),
//! * `Y_base = 1 / Z_base` (S),
//! * `I_base = S_base / (√3 · V_base)` (kA).
//!
//! A single `S_base` is used throughout the network; each voltage level has its
//! own `V_base`, which is why ideal transformers with nominal ratio disappear
//! from per-unit models and only *off-nominal* tap ratios remain.

/// Converts an angle in degrees to radians.
#[inline]
pub fn deg_to_rad(deg: f64) -> f64 {
    deg.to_radians()
}

/// Converts an angle in radians to degrees.
#[inline]
pub fn rad_to_deg(rad: f64) -> f64 {
    rad.to_degrees()
}

/// Per-unit bases of a network.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct PerUnitBase {
    /// Three-phase apparent power base in MVA.
    pub base_mva: f64,
}

impl PerUnitBase {
    /// Creates a base. `base_mva` must be finite and positive; this is checked
    /// by network validation rather than here so that invalid input can be
    /// reported together with all other problems.
    pub fn new(base_mva: f64) -> Self {
        Self { base_mva }
    }

    /// Converts a power in MW, MVAr or MVA to per unit.
    #[inline]
    pub fn power_to_pu(&self, mw: f64) -> f64 {
        mw / self.base_mva
    }

    /// Converts a per-unit power to MW, MVAr or MVA.
    #[inline]
    pub fn power_from_pu(&self, pu: f64) -> f64 {
        pu * self.base_mva
    }

    /// Impedance base in ohm at a voltage level of `base_kv` (line-to-line).
    #[inline]
    pub fn impedance_base_ohm(&self, base_kv: f64) -> f64 {
        base_kv * base_kv / self.base_mva
    }

    /// Current base in kA at a voltage level of `base_kv` (line-to-line).
    #[inline]
    pub fn current_base_ka(&self, base_kv: f64) -> f64 {
        self.base_mva / (3f64.sqrt() * base_kv)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bases_match_textbook_values() {
        let base = PerUnitBase::new(100.0);
        // 230 kV, 100 MVA: Z_base = 529 Ω, I_base ≈ 0.251 kA.
        assert!((base.impedance_base_ohm(230.0) - 529.0).abs() < 1e-12);
        assert!((base.current_base_ka(230.0) - 0.251_021_856_7).abs() < 1e-9);
        assert_eq!(base.power_to_pu(50.0), 0.5);
        assert_eq!(base.power_from_pu(0.5), 50.0);
    }

    #[test]
    fn angle_conversion() {
        assert!((deg_to_rad(180.0) - core::f64::consts::PI).abs() < 1e-15);
        assert!((rad_to_deg(core::f64::consts::FRAC_PI_2) - 90.0).abs() < 1e-12);
    }
}
