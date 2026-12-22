//! Balancing generation and load.
//!
//! A power flow takes the active output of every generator as given, except at
//! the slack bus, which supplies whatever is missing: the losses, and any
//! difference between the set points and the load. If the set points were never
//! meant to cover the load (optimal-power-flow benchmarks store placeholders),
//! that difference is large, has to come from one bus, and often leaves the
//! power flow without a solution.
//!
//! [`balance_generation`] shares the difference over the generators of each
//! island instead, in proportion to the room each has left: with an imbalance
//! `D` and set points `P⁰`,
//!
//! ```text
//! P_g = P⁰_g + D · h_g / Σ h,   h_g = P_max − P⁰   if D > 0,
//!                               h_g = P⁰ − P_min   if D < 0.
//! ```
//!
//! `D` first covers the load and shunts, then also the losses: after each AC
//! power flow the difference between the slack bus's output and its set point is
//! added, until it is below [`TOLERANCE_PU`]. The result is the network with a
//! distributed slack. A network that is balanced already keeps its set points.
//!
//! No generator leaves its limits. Generators without a limit in the direction
//! of `D` keep their set points while the others have room, and share the rest
//! equally. This is not an economic dispatch: costs play no part.

use num_complex::Complex64;
use openflux_core::topology::islands;
use openflux_core::{GenId, Network};

use crate::ac::{AcOptions, AcPowerFlow};
use crate::error::PowerFlowError;
use crate::solution::PowerFlowSolution;

/// Largest difference between the slack bus's output and its set point, per unit.
pub const TOLERANCE_PU: f64 = 1e-6;

/// Power flows after which balancing gives up. Each one reduces the difference
/// by the marginal losses, usually to a tenth or less.
const MAX_PASSES: usize = 50;

/// A network whose generators cover its load and losses.
#[derive(Clone, Debug)]
pub struct Balance {
    /// The network with the new active set points; nothing else changes.
    pub network: Network,
    /// Its power flow.
    pub solution: PowerFlowSolution,
    /// Number of power flows solved.
    pub passes: usize,
}

/// Generators of one island and what they start from.
struct Island {
    /// In-service generators.
    generators: Vec<GenId>,
    /// Their set points in the original network.
    initial_pu: Vec<f64>,
    /// Imbalance to share, per unit.
    imbalance_pu: f64,
}

/// Shares `imbalance` over generators in proportion to the `room` each has in its
/// direction; those with infinite room share equally what the others leave.
///
/// # Errors
/// The part that does not fit.
pub fn share(imbalance: f64, room: &[f64]) -> Result<Vec<f64>, f64> {
    let finite: f64 = room.iter().filter(|r| r.is_finite()).sum();
    let unlimited = room.iter().filter(|r| r.is_infinite()).count();
    let size = imbalance.abs();
    let rest = (size - finite).max(0.0);
    // Filling the last room may exceed it by rounding.
    if unlimited == 0 && rest > 1e-9 * (1.0 + size) {
        return Err(rest);
    }
    let part = if finite > 0.0 {
        (size / finite).min(1.0)
    } else {
        0.0
    };
    Ok(room
        .iter()
        .map(|r| {
            let own = if r.is_infinite() {
                rest / unlimited as f64
            } else {
                r * part
            };
            own.copysign(imbalance)
        })
        .collect())
}

fn dispatch(network: &mut Network, island: &Island) -> Result<(), PowerFlowError> {
    let room: Vec<f64> = island
        .generators
        .iter()
        .zip(&island.initial_pu)
        .map(|(g, p)| {
            let g = &network.generators()[g.index()];
            if island.imbalance_pu > 0.0 {
                (g.p_max_pu - p).max(0.0)
            } else {
                (p - g.p_min_pu).max(0.0)
            }
        })
        .collect();
    let shares = share(island.imbalance_pu, &room).map_err(|rest| {
        let mw = |pu: f64| pu * network.base_mva();
        let total: f64 = island.initial_pu.iter().sum();
        let (limit, verb) = if island.imbalance_pu > 0.0 {
            ("maximum", "produce")
        } else {
            ("minimum", "go down to")
        };
        PowerFlowError::GenerationLimits {
            reason: format!(
                "the generators would have to {verb} {:.1} MW, {:.1} MW beyond their {limit}",
                mw(total + island.imbalance_pu),
                mw(rest)
            ),
        }
    })?;
    for ((g, p), extra) in island.generators.iter().zip(&island.initial_pu).zip(shares) {
        network.generator_mut(*g).p_pu = p + extra;
    }
    Ok(())
}

/// Shares the difference between generation and load over the generators and
/// solves the AC power flow; see the module documentation.
pub fn balance_generation(net: &Network, options: &AcOptions) -> Result<Balance, PowerFlowError> {
    let mut network = net.clone();
    // Nothing below changes the structure this is prepared for.
    let solver = AcPowerFlow::new(&network)?;
    let topology = islands(&network);
    let mut parts: Vec<Island> = topology
        .islands
        .iter()
        .map(|_| Island {
            generators: Vec::new(),
            initial_pu: Vec::new(),
            imbalance_pu: 0.0,
        })
        .collect();
    for (k, g) in net.generators().iter().enumerate() {
        if let (true, Some(i)) = (g.in_service, topology.island_of[g.bus.index()]) {
            parts[i].generators.push(GenId::new(k));
            parts[i].initial_pu.push(g.p_pu);
            parts[i].imbalance_pu -= g.p_pu;
        }
    }
    for l in net.loads() {
        if let (true, Some(i)) = (l.in_service, topology.island_of[l.bus.index()]) {
            parts[i].imbalance_pu += l.p_pu;
        }
    }
    // Set points that cover the losses too show up as a small surplus. Taking
    // it for losses at first keeps a balanced network exactly as it is; if it
    // is not, the passes below find out.
    for island in &mut parts {
        let total: f64 = island.initial_pu.iter().sum();
        if island.imbalance_pu < 0.0 && -island.imbalance_pu < 0.1 * total {
            island.imbalance_pu = 0.0;
        }
    }

    let mut voltages: Option<Vec<Complex64>> = None;
    for passes in 1..=MAX_PASSES {
        for island in &parts {
            dispatch(&mut network, island)?;
        }
        let solution = solver.solve(&network, options, voltages.as_deref())?;
        let mut largest = 0.0f64;
        for island in &mut parts {
            let missing: f64 = island
                .generators
                .iter()
                .map(|g| solution.gen_p_pu[g.index()] - network.generators()[g.index()].p_pu)
                .sum();
            island.imbalance_pu += missing;
            largest = largest.max(missing.abs());
        }
        if largest < TOLERANCE_PU {
            return Ok(Balance {
                network,
                solution,
                passes,
            });
        }
        voltages = Some(
            solution
                .vm_pu
                .iter()
                .zip(&solution.va_rad)
                .map(|(vm, va)| Complex64::from_polar(*vm, *va))
                .collect(),
        );
    }
    Err(PowerFlowError::GenerationLimits {
        reason: format!("the losses keep growing after {MAX_PASSES} power flows"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use openflux_core::{Branch, Bus, BusKind, Generator, Load};

    /// Two generators and a load at one end of a line each, with the limits given.
    fn network(set_points: [f64; 2], limits: [(f64, f64); 2], load: f64) -> Network {
        let mut net = Network::new("t", 100.0);
        let ids: Vec<_> = [BusKind::Slack, BusKind::Pv, BusKind::Pq]
            .into_iter()
            .enumerate()
            .map(|(i, kind)| net.add_bus(Bus::new(i as u64 + 1, kind, 110.0)).unwrap())
            .collect();
        for k in 0..2 {
            net.add_branch(Branch::line(ids[k], ids[2], 0.01, 0.1, 0.0))
                .unwrap();
            net.add_generator(Generator {
                p_pu: set_points[k],
                p_min_pu: limits[k].0,
                p_max_pu: limits[k].1,
                ..Generator::new(ids[k], 0.0, 1.0)
            })
            .unwrap();
        }
        net.add_load(Load::new(ids[2], load, 0.1)).unwrap();
        net
    }

    fn set_points(net: &Network) -> Vec<f64> {
        net.generators().iter().map(|g| g.p_pu).collect()
    }

    fn balance(net: &Network) -> Balance {
        let b = balance_generation(net, &AcOptions::default()).unwrap();
        // The slack bus produces its set point, and all of it is used.
        for (g, p) in b.network.generators().iter().zip(&b.solution.gen_p_pu) {
            assert!((g.p_pu - p).abs() < TOLERANCE_PU, "{} {p}", g.p_pu);
        }
        b
    }

    #[test]
    fn a_shortage_is_shared_by_headroom() {
        let net = network([0.2, 0.1], [(0.0, 0.5), (0.0, 1.0)], 0.8);
        let p = set_points(&balance(&net).network);
        assert!(p[0] + p[1] > 0.8, "{p:?}");
        let used = [(p[0] - 0.2) / 0.3, (p[1] - 0.1) / 0.9];
        assert!((used[0] - used[1]).abs() < 1e-12, "{used:?}");
    }

    #[test]
    fn a_surplus_is_shared_by_the_room_above_the_minimum() {
        let net = network([1.0, 2.0], [(0.5, 5.0), (0.0, 5.0)], 1.0);
        let p = set_points(&balance(&net).network);
        let used = [(1.0 - p[0]) / 0.5, (2.0 - p[1]) / 2.0];
        assert!((used[0] - used[1]).abs() < 1e-12, "{used:?}");
    }

    #[test]
    fn balanced_set_points_do_not_move() {
        let net = network([0.2, 0.1], [(0.0, 0.5), (0.0, 1.0)], 0.8);
        let once = balance(&net).network;
        let twice = balance(&once);
        assert_eq!(twice.passes, 1);
        assert_eq!(set_points(&once), set_points(&twice.network));
    }

    #[test]
    fn unlimited_generators_take_what_the_others_cannot() {
        let free = f64::INFINITY;
        let net = network([0.0, 0.0], [(0.0, 0.3), (0.0, free)], 0.8);
        let p = set_points(&balance(&net).network);
        assert_eq!(p[0], 0.3);
        assert!(p[1] > 0.5 && p[1] < 0.52, "{p:?}");
        let net = network([0.0, 0.0], [(0.0, free), (0.0, free)], 0.8);
        let p = set_points(&balance(&net).network);
        assert_eq!(p[0], p[1]);
    }

    #[test]
    fn missing_capacity_is_an_error_with_numbers() {
        let net = network([0.0, 0.0], [(0.0, 0.3), (0.0, 0.3)], 0.8);
        let e = balance_generation(&net, &AcOptions::default()).unwrap_err();
        assert_eq!(
            e.to_string(),
            "generation cannot follow the load: the generators would have to produce 80.0 MW, \
             20.0 MW beyond their maximum"
        );
    }
}
