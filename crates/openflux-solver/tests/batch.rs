//! Batches of variants against one solve at a time.

use num_complex::Complex64;
use openflux_core::{
    Branch, BranchId, Bus, BusKind, GenId, Generator, Load, LoadId, Network, Shunt,
};
use openflux_solver::batch::{
    BranchChoice, BranchParameters, Outage, Scenarios, screen_outages, solve_outages,
    solve_scenarios,
};
use openflux_solver::{AcOptions, Method, PowerFlowError, PowerFlowSolution, solve_ac, solve_dc};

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
fn outages_with_reactive_limits_match_single_solves_and_the_same_network_without_generators() {
    let mut net = grid();
    // Three more generators, which reach a limit in different passes and outages.
    for (i, vm, q_max) in [(3, 1.03, 0.41), (7, 1.02, 0.14), (13, 0.98, 0.3)] {
        let bus = net.buses().iter().position(|b| b.external_id == i).unwrap();
        let bus = openflux_core::BusId::new(bus);
        net.update_bus(bus, |b| b.kind = BusKind::Pv);
        let mut g = Generator::new(bus, 0.1, vm);
        (g.q_min_pu, g.q_max_pu) = (-0.21, q_max);
        net.add_generator(g).unwrap();
    }
    let options = AcOptions {
        enforce_q_limits: true,
        ..options()
    };
    let sets: Vec<Vec<BranchId>> = (0..net.branches().len())
        .map(|k| vec![BranchId::new(k)])
        .collect();
    let solve = |threads| {
        let mut out: Vec<Option<Outcome>> = vec![None; sets.len()];
        solve_outages(&net, &sets, &options, threads, |i, r| out[i] = Some(r));
        out
    };
    let results = solve(1);
    assert_eq!(solve(4), results);
    let mut held_sets = std::collections::BTreeSet::new();
    for (set, result) in sets.iter().zip(results) {
        let mut single = net.clone();
        single.branch_mut(set[0]).in_service = false;
        let (a, b) = match (result.unwrap(), solve_ac(&single, &options)) {
            (Ok(a), Ok(b)) => (a, b),
            (Err(PowerFlowError::InvalidNetwork { .. }), Err(b)) => {
                assert!(matches!(b, PowerFlowError::InvalidNetwork { .. }));
                continue;
            }
            (a, b) => panic!("{set:?}: {a:?} but alone {b:?}"),
        };
        assert_close(&a, &b);
        assert_eq!(a.notices, b.notices);
        // A held generator is a constant injection.
        let mut held = Vec::new();
        for (i, kind) in a.bus_kinds.iter().enumerate() {
            let bus = openflux_core::BusId::new(i);
            if net.bus(bus).kind == BusKind::Pv && *kind == BusKind::Pq {
                single.update_bus(bus, |b| b.kind = BusKind::Pq);
                held.push(i);
            }
        }
        for (k, q) in a.gen_q_pu.iter().enumerate() {
            single.generator_mut(GenId::new(k)).q_pu = *q;
        }
        let fixed = AcOptions {
            enforce_q_limits: false,
            ..options
        };
        assert_close(&a, &solve_ac(&single, &fixed).unwrap());
        held_sets.insert(held);
    }
    assert!(held_sets.len() >= 5, "{held_sets:?}");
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
        ..Scenarios::default()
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

#[test]
fn voltage_set_points_vary_per_scenario() {
    let net = three_generators([1.0; 3]);
    let ng = net.generators().len();
    let set = |s: usize, k: usize| 0.98 + 0.01 * s as f64 + 0.005 * k as f64;
    let scenarios = Scenarios {
        count: 8,
        gen_vm_pu: Some(
            (0..8)
                .flat_map(|s| (0..ng).map(move |k| set(s, k)))
                .collect(),
        ),
        ..Scenarios::default()
    };
    for enforce_q_limits in [false, true] {
        let options = AcOptions {
            enforce_q_limits,
            ..options()
        };
        solve_scenarios(&net, &scenarios, &options, 3, |s, result| {
            let mut single = net.clone();
            for k in 0..ng {
                single.generator_mut(GenId::new(k)).vm_setpoint_pu = set(s, k);
            }
            let result = result.unwrap();
            assert_close(&result, &solve_ac(&single, &options).unwrap());
            if !enforce_q_limits {
                let bus = net.generators()[0].bus.index();
                assert!((result.voltages()[bus].norm() - set(s, 0)).abs() < 1e-12);
            }
        })
        .unwrap();
    }
}

#[test]
fn branches_have_other_parameters_per_scenario() {
    let net = grid();
    // The first two branches in service, each with three sets of parameters.
    let ids: Vec<usize> = (0..net.branches().len())
        .filter(|&k| net.branches()[k].in_service)
        .take(2)
        .collect();
    let option = |k: usize, j: usize| {
        let b = &net.branches()[ids[k]];
        let f = 1.0 + 0.1 * j as f64;
        BranchParameters {
            r_pu: b.r_pu * f,
            x_pu: b.x_pu * f,
            b_pu: b.b_pu * f,
            tap_ratio: 0.95 + 0.05 * j as f64,
            phase_shift_rad: 0.02 * j as f64,
            y_from_pu: Complex64::new(0.01 * j as f64, 0.0),
            y_to_pu: Complex64::new(0.0, -0.02 * j as f64),
            in_service: true,
        }
    };
    let options = (0..2)
        .map(|k| {
            (
                BranchId::new(ids[k]),
                (0..3).map(|j| option(k, j)).collect(),
            )
        })
        .collect();
    let choice = |s: usize| [s % 3, (s / 3) % 3];
    let scenarios = Scenarios {
        count: 12,
        branches: Some(BranchChoice {
            options,
            chosen: (0..12).flat_map(choice).collect(),
        }),
        ..Scenarios::default()
    };
    let batch = |threads: usize| {
        let mut out = vec![None; 12];
        solve_scenarios(&net, &scenarios, &self::options(), threads, |s, result| {
            out[s] = Some(result.unwrap());
        })
        .unwrap();
        out
    };
    let results = batch(1);
    assert_eq!(batch(3), results);
    for (s, result) in results.iter().enumerate() {
        let mut single = net.clone();
        for k in 0..2 {
            let new = option(k, choice(s)[k]);
            let branch = single.branch_mut(BranchId::new(ids[k]));
            (branch.r_pu, branch.x_pu, branch.b_pu) = (new.r_pu, new.x_pu, new.b_pu);
            (branch.tap_ratio, branch.phase_shift_rad) = (new.tap_ratio, new.phase_shift_rad);
            let ends = [(branch.from, new.y_from_pu), (branch.to, new.y_to_pu)];
            for (bus, y) in ends {
                single.add_shunt(Shunt::new(bus, y.re, y.im)).unwrap();
            }
        }
        assert_close(
            result.as_ref().unwrap(),
            &solve_ac(&single, &self::options()).unwrap(),
        );
    }
}

#[test]
fn branches_are_out_of_service_per_scenario() {
    let net = grid();
    let n = net.branches().len();
    let as_is = |b: &openflux_core::Branch, in_service: bool| BranchParameters {
        r_pu: b.r_pu,
        x_pu: b.x_pu,
        b_pu: b.b_pu,
        tap_ratio: b.tap_ratio,
        phase_shift_rad: b.phase_shift_rad,
        y_from_pu: Complex64::new(0.0, 0.0),
        y_to_pu: Complex64::new(0.0, 0.0),
        in_service: in_service && b.in_service,
    };
    let options = net.branches().iter().enumerate();
    let options = options
        .map(|(k, b)| (BranchId::new(k), vec![as_is(b, true), as_is(b, false)]))
        .collect();
    // Every pair of outages, some of which cut the network in two, and nothing out at the end.
    let mut outages: Vec<Vec<BranchId>> = (0..n * n)
        .map(|k| vec![BranchId::new(k / n), BranchId::new(k % n)])
        .collect();
    outages.push(Vec::new());
    let scenarios = Scenarios {
        count: outages.len(),
        branches: Some(BranchChoice {
            options,
            chosen: outages
                .iter()
                .flat_map(|out| (0..n).map(|k| usize::from(out.contains(&BranchId::new(k)))))
                .collect(),
        }),
        ..Scenarios::default()
    };
    let mut expected = vec![None; outages.len()];
    solve_outages(&net, &outages, &self::options(), 2, |s, r| {
        expected[s] = Some(r)
    });
    for threads in [1, 3] {
        let mut without = 0;
        solve_scenarios(
            &net,
            &scenarios,
            &self::options(),
            threads,
            |s, result| match (&result, expected[s].as_ref().unwrap()) {
                (Ok(a), Ok(b)) => assert_close(a, b),
                (Err(a), Err(b)) => {
                    assert_eq!(std::mem::discriminant(a), std::mem::discriminant(b));
                    without += 1;
                }
                (a, b) => panic!("outage {:?}: {a:?} and {b:?}", outages[s]),
            },
        )
        .unwrap();
        assert!(without > 0 && without < outages.len() / 2);
    }
}

/// The grid with two more generators; upper limits in per unit.
fn three_generators(p_max: [f64; 3]) -> Network {
    let mut net = grid();
    let bus = net.buses().len() - 3; // the last bus of the grid itself
    net.update_bus(openflux_core::BusId::new(bus), |b| b.kind = BusKind::Pv);
    net.add_generator(Generator::new(openflux_core::BusId::new(bus), 0.4, 1.0))
        .unwrap();
    for (k, p_max) in p_max.into_iter().enumerate() {
        net.generator_mut(GenId::new(k)).p_max_pu = p_max;
    }
    net
}

fn without_generators(lost: &[usize]) -> Outage {
    Outage {
        generators: lost.iter().map(|&k| GenId::new(k)).collect(),
        ..Outage::default()
    }
}

/// Set points and power flow of every outage.
fn screened(
    net: &Network,
    outages: &[Outage],
    share_from: Option<&PowerFlowSolution>,
    method: Method,
    threads: usize,
) -> Vec<(Vec<f64>, Outcome)> {
    screen_outages(
        net,
        outages,
        share_from,
        method,
        &options(),
        threads,
        |case| {
            let set_points = case.network.generators().iter().map(|g| g.p_pu).collect();
            (set_points, case.result)
        },
    )
}

#[test]
fn generator_outages_match_single_solves() {
    let net = three_generators([f64::INFINITY; 3]);
    let mut outages: Vec<Outage> = [vec![0], vec![1], vec![2], vec![0, 1], vec![1, 1]]
        .iter()
        .map(|o| without_generators(o))
        .collect();
    outages.push(Outage {
        branches: vec![BranchId::new(3)],
        ..without_generators(&[1])
    });
    outages.push(vec![BranchId::new(3)].into());
    for method in [Method::AcNewtonRaphson, Method::Dc] {
        for threads in [1, 3] {
            let all = screened(&net, &outages, None, method, threads);
            for (outage, (_, result)) in outages.iter().zip(all) {
                let mut single = net.clone();
                for b in &outage.branches {
                    single.branch_mut(*b).in_service = false;
                }
                for g in &outage.generators {
                    single.generator_mut(*g).in_service = false;
                }
                let expected = match method {
                    Method::AcNewtonRaphson => solve_ac(&single, &options()),
                    Method::Dc => solve_dc(&single),
                };
                assert_close(&result.unwrap(), &expected.unwrap());
            }
        }
    }
}

#[test]
fn the_other_generators_share_what_a_lost_one_produced() {
    let net = three_generators([5.0, 1.0, 1.0]);
    let base = solve_ac(&net, &options()).unwrap();
    let outages = [
        without_generators(&[1]),
        without_generators(&[0]),
        without_generators(&[1, 2]),
    ];
    let run = |net: &Network, base: &PowerFlowSolution| {
        screened(net, &outages, Some(base), Method::AcNewtonRaphson, 2)
    };
    let close = |a: f64, b: f64| assert!((a - b).abs() < 1e-12, "{a} {b}");

    // Lost 0.6; room 5 - slack output, and 1 - 0.4.
    let slack = base.gen_p_pu[0];
    let part = 0.6 / (5.0 - slack + 0.6);
    let all = run(&net, &base);
    close(all[0].0[2], 0.4 + 0.6 * part);
    close(all[0].0[1], 0.6);
    // The slack bus supplies its own share and the change in losses.
    let after = all[0].1.as_ref().unwrap();
    let losses = after.gen_p_pu[0] - slack - (5.0 - slack) * part;
    assert!(losses.abs() < 0.02, "{losses}");

    // The output of the generator at the slack bus counts as solved, not as set.
    // Both others have 1.0 pu together, less than is lost: they go to their limits.
    assert!(slack > 1.0);
    close(all[1].0[1], 1.0);
    close(all[1].0[2], 1.0);
    // Only the slack bus is left.
    assert!(all[2].1.is_ok());

    // A generator that consumes: the others go down.
    let mut pump = net.clone();
    pump.generator_mut(GenId::new(1)).p_pu = -0.3;
    pump.generator_mut(GenId::new(2)).p_min_pu = 0.0;
    pump.generator_mut(GenId::new(0)).p_min_pu = 0.0;
    let base = solve_ac(&pump, &options()).unwrap();
    let slack = base.gen_p_pu[0];
    close(run(&pump, &base)[0].0[2], 0.4 - 0.3 * 0.4 / (slack + 0.4));
}

/// Slack - phase shifter - generator bus - unloaded bus, with 0 degrees in the data.
fn behind_a_phase_shifter(shift_deg: f64) -> Network {
    let mut net = Network::new("shifted", 100.0);
    let kinds = [BusKind::Slack, BusKind::Pv, BusKind::Pq];
    let ids: Vec<_> = (1u64..)
        .zip(kinds)
        .map(|(i, kind)| net.add_bus(Bus::new(i, kind, 110.0)).unwrap())
        .collect();
    let shift = shift_deg.to_radians();
    let shifter = Branch::transformer(ids[0], ids[1], 0.01, 0.1, 1.0, shift);
    net.add_branch(shifter).unwrap();
    net.add_branch(Branch::line(ids[1], ids[2], 0.0, 0.05, 0.0))
        .unwrap();
    net.add_generator(Generator::new(ids[0], 0.0, 1.0)).unwrap();
    net.add_generator(Generator::new(ids[1], 0.1, 1.02))
        .unwrap();
    net
}

#[test]
fn a_part_with_another_slack_starts_at_its_own_angle() {
    // The outage of the phase shifter leaves the generator as the slack of its part, at the 0
    // degrees of the data instead of the angle it had. The start has to turn with it: with
    // half a turn between the ends of the line, its open end once got 0 pu.
    let options = options();
    for shift in [-90.0, 30.0, 90.0, 150.0] {
        let net = behind_a_phase_shifter(shift);
        let base = solve_ac(&net, &options).unwrap();
        assert!((base.vm_pu[2] - 1.02).abs() < 1e-8);
        let mut seen = 0;
        let out = [vec![BranchId::new(0)]];
        solve_outages(&net, &out, &options, 1, |_, result| {
            let result = result.unwrap();
            assert!((result.vm_pu[2] - 1.02).abs() < 1e-8, "{shift}: {result:?}");
            assert!(result.va_rad[2].abs() < 1e-8);
            seen += 1;
        });
        assert_eq!(seen, 1);
    }
}

#[test]
fn a_voltage_of_zero_is_not_a_solution() {
    // The slack at 200 degrees and the start of the other bus at 0: Newton-Raphson takes the
    // voltage of the bus without load through zero, where the power balances whatever the
    // current is.
    let mut slack = Bus::new(1, BusKind::Slack, 110.0);
    slack.va_init_rad = 200f64.to_radians();
    let mut two = Network::new("two", 100.0);
    let a = two.add_bus(slack).unwrap();
    let b = two.add_bus(Bus::new(3, BusKind::Pq, 110.0)).unwrap();
    two.add_branch(Branch::line(a, b, 0.008, 0.04, 0.0))
        .unwrap();
    two.add_generator(Generator::new(a, 0.0, 1.0)).unwrap();
    match solve_ac(&two, &options()) {
        Err(PowerFlowError::Diverged { reason, .. }) => {
            assert!(reason.contains("bus 3 went to zero"), "{reason}");
        }
        other => panic!("{other:?}"),
    }
    // With a voltage of its own, the same line has the solution.
    two.update_bus(b, |b| b.va_init_rad = 180f64.to_radians());
    let solution = solve_ac(&two, &options()).unwrap();
    assert!((solution.vm_pu[1] - 1.0).abs() < 1e-8);
}
