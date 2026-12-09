//! Deterministic synthetic networks for scaling benchmarks.
//!
//! These networks are **synthetic**: a `w × h` meshed grid of 110 kV buses
//! with pseudo-random (fixed-seed) line parameters and loads, one slack bus
//! in the centre, and PV generators on a regular lattice that together supply
//! 90 % of the load. They have realistic sparsity (average degree ≈ 4) and
//! moderate loading so that Newton–Raphson converges in a few iterations. They
//! are not models of any real system and are labelled `synthetic` in reports.

use openflux_core::{Branch, Bus, BusId, BusKind, Generator, Load, Network};

/// 64-bit linear congruential generator (Knuth MMIX constants); sufficient
/// for reproducible parameter jitter.
struct Lcg(u64);

impl Lcg {
    fn next_f64(&mut self) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
    fn range(&mut self, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * self.next_f64()
    }
}

/// Builds a synthetic `w × h` grid network (see module docs).
pub fn grid(w: usize, h: usize, seed: u64) -> Network {
    assert!(w >= 2 && h >= 2);
    let mut rng = Lcg(seed);
    let mut net = Network::new(format!("synthetic_grid_{w}x{h}"), 100.0);
    let center = (h / 2) * w + w / 2;
    let gen_stride = 5;
    let ids: Vec<BusId> = (0..w * h)
        .map(|k| {
            let (r, c) = (k / w, k % w);
            let kind = if k == center {
                BusKind::Slack
            } else if r % gen_stride == 2 && c % gen_stride == 2 {
                BusKind::Pv
            } else {
                BusKind::Pq
            };
            net.add_bus(Bus::new(k as u64 + 1, kind, 110.0))
                .expect("unique ids")
        })
        .collect();
    let line = |net: &mut Network, a: usize, b: usize, rng: &mut Lcg| {
        let x = rng.range(0.02, 0.05);
        let br = Branch::line(
            ids[a],
            ids[b],
            x * rng.range(0.1, 0.3),
            x,
            rng.range(0.0, 0.02),
        );
        net.add_branch(br).expect("valid buses");
    };
    for r in 0..h {
        for c in 0..w {
            let k = r * w + c;
            if c + 1 < w {
                line(&mut net, k, k + 1, &mut rng);
            }
            if r + 1 < h {
                line(&mut net, k, k + w, &mut rng);
            }
        }
    }
    let mut total = 0.0;
    for k in 0..w * h {
        if net.bus(ids[k]).kind == BusKind::Pq {
            let p = rng.range(0.005, 0.02);
            total += p;
            net.add_load(Load::new(ids[k], p, 0.3 * p))
                .expect("valid bus");
        }
    }
    let pv: Vec<usize> = (0..w * h)
        .filter(|&k| net.bus(ids[k]).kind == BusKind::Pv)
        .collect();
    let share = if pv.is_empty() {
        0.0
    } else {
        0.9 * total / pv.len() as f64
    };
    net.add_generator(Generator::new(ids[center], 0.0, 1.02))
        .expect("valid bus");
    for k in pv {
        net.add_generator(Generator::new(ids[k], share, 1.01))
            .expect("valid bus");
    }
    net
}

#[cfg(test)]
mod tests {
    use super::*;
    use openflux_solver::{AcOptions, solve_ac};

    #[test]
    fn grid_is_valid_deterministic_and_solvable() {
        let a = grid(12, 10, 7);
        let b = grid(12, 10, 7);
        assert_eq!(a, b);
        assert!(!openflux_core::validate(&a).has_errors());
        let sol = solve_ac(&a, &AcOptions::default()).unwrap();
        assert!(sol.convergence.iterations <= 6);
        assert!(sol.vm_pu.iter().all(|v| (0.9..1.1).contains(v)));
    }
}
