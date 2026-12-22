//! Batches of variants against one solve at a time.

use openflux_core::{Branch, BranchId, Bus, BusKind, Generator, Load, LoadId, Network};
use openflux_solver::batch::{Scenarios, solve_outages, solve_scenarios};
use openflux_solver::{AcOptions, PowerFlowError, PowerFlowSolution, solve_ac};

type Outcome = Result<PowerFlowSolution, PowerFlowError>;

/// A 4 x 4 grid with a parallel line, an out-of-service line, an isolated bus
/// and a radial bus behind the last branch.
fn grid() -> Network {
    let mut net = Network::new("grid", 100.0);
    let ids: Vec<_> = (0..16)
        .map(|i| {
            let kind = match i {
                0 => BusKind::Slack,
                10 => BusKind::Pv,
                _ => BusKind::Pq,
            };
            net.add_bus(Bus::new(i + 1, kind, 110.0)).unwrap()
        })
        .collect();
    let radial = net.add_bus(Bus::new(17, BusKind::Pq, 110.0)).unwrap();
    net.add_bus(Bus::new(18, BusKind::Isolated, 110.0)).unwrap();
    for i in 0..16 {
        let x = 0.05 + 0.003 * i as f64;
        if i % 4 != 3 {
            net.add_branch(Branch::line(ids[i], ids[i + 1], 0.1 * x, x, 0.02))
                .unwrap();
        }
        if i < 12 {
            net.add_branch(Branch::line(ids[i], ids[i + 4], 0.2 * x, 1.5 * x, 0.01))
                .unwrap();
        }
        net.add_load(Load::new(ids[i], 0.1 + 0.01 * i as f64, 0.03))
            .unwrap();
    }
    net.add_branch(Branch::line(ids[0], ids[1], 0.01, 0.09, 0.0))
        .unwrap();
    let mut spare = Branch::line(ids[0], ids[15], 0.01, 0.1, 0.0);
    spare.in_service = false;
    net.add_branch(spare).unwrap();
    net.add_branch(Branch::line(ids[15], radial, 0.02, 0.1, 0.0))
        .unwrap();
    net.add_load(Load::new(radial, 0.1, 0.02)).unwrap();
    net.add_generator(Generator::new(ids[0], 0.0, 1.02))
        .unwrap();
    net.add_generator(Generator::new(ids[10], 0.6, 1.01))
        .unwrap();
    net
}

fn options() -> AcOptions {
    AcOptions {
        tolerance_pu: 1e-12,
        ..AcOptions::default()
    }
}

fn outages(net: &Network, sets: &[Vec<BranchId>], threads: usize) -> Vec<Outcome> {
    let mut out: Vec<Option<Outcome>> = vec![None; sets.len()];
    solve_outages(net, sets, &options(), threads, |i, r| {
        assert!(out[i].replace(r).is_none(), "outage {i} reported twice");
    });
    out.into_iter().map(|r| r.expect("reported")).collect()
}

fn assert_close(a: &PowerFlowSolution, b: &PowerFlowSolution) {
    assert_eq!(a.bus_kinds, b.bus_kinds);
    for (x, y) in a.voltages().iter().zip(b.voltages()) {
        assert!((x - y).norm() < 1e-11, "{x} {y}");
    }
    for (x, y) in a.branch_flows.iter().zip(&b.branch_flows) {
        assert!((x.p_from_pu - y.p_from_pu).abs() < 1e-10);
        assert!((x.q_to_pu - y.q_to_pu).abs() < 1e-10);
    }
}

#[test]
fn outages_match_single_solves_for_any_number_of_threads() {
    let net = grid();
    let n = net.branches().len();
    let mut sets: Vec<Vec<BranchId>> = (0..n).map(|k| vec![BranchId::new(k)]).collect();
    // Two at a time, the same branch twice, and none at all.
    sets.extend((0..n).map(|k| vec![BranchId::new(k), BranchId::new((k * 7 + 3) % n)]));
    sets.push(vec![BranchId::new(2), BranchId::new(2)]);
    sets.push(vec![]);
    let results = outages(&net, &sets, 1);
    let mut split = 0;
    for (set, result) in sets.iter().zip(&results) {
        let mut single = net.clone();
        for &b in set {
            single.branch_mut(b).in_service = false;
        }
        match (result, solve_ac(&single, &options())) {
            (Ok(a), Ok(b)) => assert_close(a, &b),
            (
                Err(PowerFlowError::InvalidNetwork { .. }),
                Err(PowerFlowError::InvalidNetwork { .. }),
            ) => {
                split += 1;
            }
            (a, b) => panic!("{set:?}: {a:?} but alone {b:?}"),
        }
    }
    assert!(split >= 2, "some outages must cut off the radial bus");
    assert_eq!(outages(&net, &sets, 4), results);
}

#[test]
fn scenarios_match_single_solves() {
    let net = grid();
    let nl = net.loads().len();
    let factor = |s: usize| if s == 5 { 100.0 } else { 0.5 + 0.1 * s as f64 };
    let table = |f: fn(&Load) -> f64| {
        Some(
            (0..12)
                .flat_map(|s| net.loads().iter().map(move |l| factor(s) * f(l)))
                .collect::<Vec<_>>(),
        )
    };
    let scenarios = Scenarios {
        count: 12,
        load_p_pu: table(|l| l.p_pu),
        load_q_pu: table(|l| l.q_pu),
        gen_p_pu: None,
    };
    let mut seen = 0;
    solve_scenarios(&net, &scenarios, &options(), 3, |s, result| {
        seen += 1;
        let mut single = net.clone();
        for k in 0..nl {
            let load = single.load_mut(LoadId::new(k));
            load.p_pu *= factor(s);
            load.q_pu *= factor(s);
        }
        match (result, solve_ac(&single, &options())) {
            (Ok(a), Ok(b)) => assert_close(&a, &b),
            (Err(_), Err(_)) => assert_eq!(s, 5),
            (a, b) => panic!("scenario {s}: {a:?} but alone {b:?}"),
        }
    })
    .unwrap();
    assert_eq!(seen, 12);
}
