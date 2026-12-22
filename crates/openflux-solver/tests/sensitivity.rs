//! Distribution factors against hand calculation and against DC power flows.

use openflux_core::{Branch, BranchId, Bus, BusId, BusKind, Generator, Load, Network};
use openflux_solver::{lodf, ptdf, solve_dc};

fn all(net: &Network) -> Vec<BranchId> {
    (0..net.branches().len()).map(BranchId::new).collect()
}

fn buses(net: &mut Network, count: u64, slacks: &[u64]) -> Vec<BusId> {
    (1..=count)
        .map(|i| {
            let slack = slacks.contains(&i);
            let kind = if slack { BusKind::Slack } else { BusKind::Pq };
            let id = net.add_bus(Bus::new(i, kind, 110.0)).unwrap();
            if slack {
                net.add_generator(Generator::new(id, 0.0, 1.0)).unwrap();
            }
            id
        })
        .collect()
}

/// A mesh with a parallel pair, a transformer with a phase shift, a series
/// capacitor (negative reactance), a branch out of service and a radial bus.
fn mesh() -> Network {
    let mut net = Network::new("mesh", 100.0);
    let b = buses(&mut net, 7, &[1]);
    for (f, t, x) in [
        (0, 1, 0.1),
        (0, 1, 0.15),
        (1, 2, 0.2),
        (2, 3, -0.03),
        (3, 4, 0.12),
        (4, 0, 0.25),
        (1, 4, 0.3),
        (5, 6, 0.1),
    ] {
        net.add_branch(Branch::line(b[f], b[t], 0.0, x, 0.0))
            .unwrap();
    }
    let mut transformer = Branch::line(b[2], b[5], 0.0, 0.08, 0.0);
    transformer.tap_ratio = 0.95;
    transformer.phase_shift_rad = 0.1;
    net.add_branch(transformer.clone()).unwrap();
    let mut second = transformer;
    second.from = b[4];
    second.phase_shift_rad = -0.05;
    net.add_branch(second).unwrap();
    let mut spare = Branch::line(b[0], b[3], 0.0, 0.1, 0.0);
    spare.in_service = false;
    net.add_branch(spare).unwrap();
    for (i, p) in [(1, 0.4), (2, 0.3), (3, 0.5), (5, 0.2), (6, 0.25)] {
        net.add_load(Load::new(b[i], p, 0.0)).unwrap();
    }
    net
}

fn flows(net: &Network) -> Vec<f64> {
    let solution = solve_dc(net).unwrap();
    solution.branch_flows.iter().map(|f| f.p_from_pu).collect()
}

#[test]
fn triangle_splits_two_to_one() {
    let mut net = Network::new("triangle", 100.0);
    let b = buses(&mut net, 3, &[1]);
    for (f, t) in [(0, 1), (1, 2), (0, 2)] {
        net.add_branch(Branch::line(b[f], b[t], 0.0, 0.1, 0.0))
            .unwrap();
    }
    // From bus 2 two thirds go straight to bus 1 and one third over bus 3.
    let expected = [0.0, -2.0, -1.0, 0.0, 1.0, -1.0, 0.0, -1.0, -2.0];
    let table = ptdf(&net, &all(&net), 1).unwrap();
    for (got, want) in table.iter().zip(expected) {
        assert!((got - want / 3.0).abs() < 1e-12, "{table:?}");
    }
    // The other two sides take over the whole flow: without 1 to 2 it goes
    // 1 to 3 to 2, so backwards through the branch from 2 to 3.
    let expected = [-1.0, -1.0, 1.0, -1.0, -1.0, 1.0, 1.0, 1.0, -1.0];
    let table = lodf(&net, &all(&net), 1).unwrap();
    for (got, want) in table.iter().zip(expected) {
        assert!((got - want).abs() < 1e-12, "{table:?}");
    }
}

#[test]
fn ptdf_is_the_change_of_a_dc_power_flow() {
    let net = mesh();
    let n = net.buses().len();
    let table = ptdf(&net, &all(&net), 2).unwrap();
    let before = flows(&net);
    for i in 0..n {
        let mut more = net.clone();
        more.add_load(Load::new(BusId::new(i), -0.7, 0.0)).unwrap();
        for (k, (a, b)) in flows(&more).iter().zip(&before).enumerate() {
            let factor = table[k * n + i];
            assert!((a - b - 0.7 * factor).abs() < 1e-12, "branch {k}, bus {i}");
        }
    }
    // A selection has the rows asked for, in that order.
    let some = [BranchId::new(4), BranchId::new(1)];
    let part = ptdf(&net, &some, 1).unwrap();
    assert_eq!(part[..n], table[4 * n..5 * n]);
    assert_eq!(part[n..], table[n..2 * n]);
}

#[test]
fn lodf_is_the_dc_power_flow_after_an_outage() {
    let net = mesh();
    let m = net.branches().len();
    let table = lodf(&net, &all(&net), 3).unwrap();
    let before = flows(&net);
    for o in 0..m {
        let column: Vec<f64> = (0..m).map(|k| table[k * m + o]).collect();
        if o == 7 {
            assert!(column.iter().all(|f| f.is_nan()), "radial branch");
            continue;
        }
        let mut without = net.clone();
        without.branch_mut(BranchId::new(o)).in_service = false;
        for (k, after) in flows(&without).iter().enumerate() {
            let predicted = before[k] + column[k] * before[o];
            assert!((after - predicted).abs() < 1e-11, "branch {k}, outage {o}");
        }
    }
}

#[test]
fn a_branch_between_two_slack_buses_has_factors() {
    // 1 - 2 - 3 with slack buses at both ends: no outage cuts bus 2 off.
    let mut net = Network::new("two slacks", 100.0);
    let b = buses(&mut net, 3, &[1, 3]);
    for (f, t) in [(0, 1), (1, 2)] {
        net.add_branch(Branch::line(b[f], b[t], 0.0, 0.1, 0.0))
            .unwrap();
    }
    let table = lodf(&net, &all(&net), 1).unwrap();
    for (got, want) in table.iter().zip([-1.0, -1.0, -1.0, -1.0]) {
        assert!((got - want).abs() < 1e-12, "{table:?}");
    }
}
