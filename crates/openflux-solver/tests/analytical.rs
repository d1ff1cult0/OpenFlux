//! Solver tests against closed-form solutions and physical invariants.

use num_complex::Complex64;
use openflux_core::{Branch, BranchId, Bus, BusKind, Generator, Load, LoadId, Network, Shunt};
use openflux_solver::{
    AcOptions, AcPowerFlow, DcPowerFlow, Initialization, PowerFlowError, PowerFlowSolution,
    solve_ac, solve_dc,
};

/// Slack bus 1 (1 pu, 0 rad) feeding load `p + jq` at bus 2 through `r + jx`.
fn two_bus(r: f64, x: f64, p: f64, q: f64) -> Network {
    let mut net = Network::new("two-bus", 100.0);
    let a = net.add_bus(Bus::new(1, BusKind::Slack, 110.0)).unwrap();
    let b = net.add_bus(Bus::new(2, BusKind::Pq, 110.0)).unwrap();
    net.add_branch(Branch::line(a, b, r, x, 0.0)).unwrap();
    net.add_generator(Generator::new(a, 0.0, 1.0)).unwrap();
    net.add_load(Load::new(b, p, q)).unwrap();
    net
}

/// Receiving-end voltage of the two-bus system: the larger root of
/// `v⁴ + (2(P r + Q x) − 1) v² + (r² + x²)(P² + Q²) = 0` (sending end at 1 pu).
fn two_bus_receiving_voltage(r: f64, x: f64, p: f64, q: f64) -> f64 {
    let b = 2.0 * (p * r + q * x) - 1.0;
    let c = (r * r + x * x) * (p * p + q * q);
    ((-b + (b * b - 4.0 * c).sqrt()) / 2.0).sqrt()
}

fn tight() -> AcOptions {
    AcOptions {
        tolerance_pu: 1e-12,
        max_iterations: 20,
        ..AcOptions::default()
    }
}

#[test]
fn ac_two_bus_matches_closed_form() {
    let (r, x, p, q) = (0.01, 0.1, 0.5, 0.2);
    let sol = solve_ac(&two_bus(r, x, p, q), &tight()).unwrap();
    let v_exact = two_bus_receiving_voltage(r, x, p, q);
    assert!(
        (sol.vm_pu[1] - v_exact).abs() < 1e-11,
        "{} vs {v_exact}",
        sol.vm_pu[1]
    );
    // Slack supplies load plus series loss |I|² (r + jx), with |I| = |S| / |V2|.
    let i2 = (p * p + q * q) / (v_exact * v_exact);
    assert!((sol.gen_p_pu[0] - (p + i2 * r)).abs() < 1e-11);
    assert!((sol.gen_q_pu[0] - (q + i2 * x)).abs() < 1e-11);
    // Angle from V2 = V1 − Z I with I = conj(S / V2).
    let v2 = Complex64::from_polar(sol.vm_pu[1], sol.va_rad[1]);
    let i = (Complex64::new(p, q) / v2).conj();
    let v1 = v2 + Complex64::new(r, x) * i;
    assert!((v1 - Complex64::new(1.0, 0.0)).norm() < 1e-11);
}

#[test]
fn ac_converges_quadratically() {
    let sol = solve_ac(&two_bus(0.02, 0.2, 1.2, 0.5), &tight()).unwrap();
    let h = &sol.convergence.mismatch_history;
    assert!(h.len() >= 4, "{h:?}");
    // Quadratic convergence: e_{k+1} ≤ C e_k² near the solution. Check the
    // last two steps above round-off with a generous constant.
    for w in h.windows(2).skip(1) {
        if w[1] > 1e-13 {
            assert!(w[1] <= 10.0 * w[0] * w[0], "not quadratic: {h:?}");
        }
    }
}

#[test]
fn dc_two_bus_and_loop_match_closed_form() {
    // Two-bus: θ2 = −P x.
    let sol = solve_dc(&two_bus(0.01, 0.1, 0.5, 0.2)).unwrap();
    assert!((sol.va_rad[1] - (-0.05)).abs() < 1e-15);
    assert!((sol.branch_flows[0].p_from_pu - 0.5).abs() < 1e-15);
    assert!((sol.gen_p_pu[0] - 0.5).abs() < 1e-15);

    // Triangle 1-2-3, x12 = 0.1, x13 = 0.2, x23 = 0.1; load 1 pu at bus 3.
    // Flow splits by inverse path reactance: path 1-3 (0.2) and 1-2-3 (0.2) → 0.5 each.
    let mut net = Network::new("tri", 100.0);
    let b: Vec<_> = [BusKind::Slack, BusKind::Pq, BusKind::Pq]
        .iter()
        .enumerate()
        .map(|(i, &k)| net.add_bus(Bus::new(i as u64 + 1, k, 1.0)).unwrap())
        .collect();
    net.add_branch(Branch::line(b[0], b[1], 0.0, 0.1, 0.0))
        .unwrap();
    net.add_branch(Branch::line(b[0], b[2], 0.0, 0.2, 0.0))
        .unwrap();
    net.add_branch(Branch::line(b[1], b[2], 0.0, 0.1, 0.0))
        .unwrap();
    net.add_generator(Generator::new(b[0], 0.0, 1.0)).unwrap();
    net.add_load(Load::new(b[2], 1.0, 0.0)).unwrap();
    let sol = solve_dc(&net).unwrap();
    assert!((sol.va_rad[2] - (-0.1)).abs() < 1e-14);
    assert!((sol.va_rad[1] - (-0.05)).abs() < 1e-14);
    for k in 0..3 {
        assert!((sol.branch_flows[k].p_from_pu - 0.5).abs() < 1e-14);
    }
}

#[test]
fn dc_phase_shifter_and_shunt_conductance() {
    // Two buses joined by a phase shifter (x = 0.1, φ = 0.05 rad) and no load:
    // the shifter forces θ1 − θ2 − φ = P x. With no load at bus 2 but a shunt
    // conductance of 0.2 pu, the flow must supply the shunt: P = 0.2.
    let mut net = Network::new("ps", 100.0);
    let a = net.add_bus(Bus::new(1, BusKind::Slack, 1.0)).unwrap();
    let b = net.add_bus(Bus::new(2, BusKind::Pq, 1.0)).unwrap();
    net.add_branch(Branch::transformer(a, b, 0.0, 0.1, 1.0, 0.05))
        .unwrap();
    net.add_generator(Generator::new(a, 0.0, 1.0)).unwrap();
    net.add_shunt(Shunt::new(b, 0.2, 0.0)).unwrap();
    let sol = solve_dc(&net).unwrap();
    assert!((sol.branch_flows[0].p_from_pu - 0.2).abs() < 1e-14);
    assert!((sol.va_rad[1] - (0.0 - 0.05 - 0.2 * 0.1)).abs() < 1e-14);
    assert!((sol.gen_p_pu[0] - 0.2).abs() < 1e-14);
}

/// Three-bus meshed case with PV bus, tap, phase shift, shunt, line charging.
fn meshed() -> Network {
    let mut net = Network::new("mesh", 100.0);
    let b1 = net.add_bus(Bus::new(1, BusKind::Slack, 230.0)).unwrap();
    let b2 = net.add_bus(Bus::new(2, BusKind::Pv, 230.0)).unwrap();
    let b3 = net.add_bus(Bus::new(3, BusKind::Pq, 115.0)).unwrap();
    net.add_branch(Branch::line(b1, b2, 0.02, 0.06, 0.06))
        .unwrap();
    net.add_branch(Branch::transformer(
        b1,
        b3,
        0.005,
        0.08,
        0.98,
        (-2.0f64).to_radians(),
    ))
    .unwrap();
    net.add_branch(Branch::line(b2, b3, 0.03, 0.12, 0.04))
        .unwrap();
    net.add_generator(Generator::new(b1, 0.0, 1.02)).unwrap();
    net.add_generator(Generator::new(b2, 0.6, 1.01)).unwrap();
    net.add_load(Load::new(b2, 0.2, 0.1)).unwrap();
    net.add_load(Load::new(b3, 1.2, 0.4)).unwrap();
    net.add_shunt(Shunt::new(b3, 0.02, 0.10)).unwrap();
    net
}

/// Kirchhoff check: at every bus, generation − load = Σ branch flows leaving
/// the bus + shunt draw. Independent of the solver's internal mismatch.
fn assert_power_balance(net: &Network, sol: &PowerFlowSolution, tol: f64) {
    let n = net.buses().len();
    let mut lhs = vec![Complex64::new(0.0, 0.0); n];
    for (k, g) in net.generators().iter().enumerate() {
        if g.in_service {
            lhs[g.bus.index()] += Complex64::new(sol.gen_p_pu[k], sol.gen_q_pu[k]);
        }
    }
    for l in net.loads() {
        lhs[l.bus.index()] -= Complex64::new(l.p_pu, l.q_pu);
    }
    let mut rhs = vec![Complex64::new(0.0, 0.0); n];
    for (br, f) in net.branches().iter().zip(&sol.branch_flows) {
        rhs[br.from.index()] += Complex64::new(f.p_from_pu, f.q_from_pu);
        rhs[br.to.index()] += Complex64::new(f.p_to_pu, f.q_to_pu);
    }
    for sh in net.shunts() {
        let vm2 = sol.vm_pu[sh.bus.index()].powi(2);
        rhs[sh.bus.index()] += Complex64::new(sh.g_pu, -sh.b_pu) * vm2;
    }
    for i in 0..n {
        assert!(
            (lhs[i] - rhs[i]).norm() < tol,
            "bus {}: {} vs {}",
            i + 1,
            lhs[i],
            rhs[i]
        );
    }
}

#[test]
fn ac_meshed_satisfies_kirchhoff_and_holds_setpoints() {
    let net = meshed();
    let sol = solve_ac(&net, &tight()).unwrap();
    assert_power_balance(&net, &sol, 1e-10);
    assert!((sol.vm_pu[0] - 1.02).abs() < 1e-15);
    assert!((sol.vm_pu[1] - 1.01).abs() < 1e-15);
    assert_eq!(sol.va_rad[0], 0.0);
    assert!(
        (sol.gen_p_pu[1] - 0.6).abs() < 1e-15,
        "PV generator keeps its schedule"
    );
}

#[test]
fn flat_start_reaches_the_same_solution() {
    let net = meshed();
    let a = solve_ac(&net, &tight()).unwrap();
    let b = solve_ac(
        &net,
        &AcOptions {
            initialization: Initialization::Flat,
            ..tight()
        },
    )
    .unwrap();
    for i in 0..3 {
        assert!((a.vm_pu[i] - b.vm_pu[i]).abs() < 1e-12);
        assert!((a.va_rad[i] - b.va_rad[i]).abs() < 1e-12);
    }
}

#[test]
fn infeasible_load_is_an_error_not_a_solution() {
    // A 0.1 pu reactance line cannot deliver 20 pu (the maximum is ~5 pu).
    let err = solve_ac(&two_bus(0.0, 0.1, 20.0, 0.0), &AcOptions::default()).unwrap_err();
    assert!(
        matches!(
            err,
            PowerFlowError::NotConverged { .. } | PowerFlowError::Diverged { .. }
        ),
        "unexpected {err:?}"
    );
    if let PowerFlowError::NotConverged {
        mismatch_history,
        iterations,
        ..
    } = &err
    {
        assert_eq!(mismatch_history.len(), iterations + 1);
    }
}

#[test]
fn invalid_network_is_refused() {
    let mut net = two_bus(0.0, 0.1, 0.5, 0.0);
    net.branch_mut(BranchId::new(0)).x_pu = 0.0;
    assert!(matches!(
        solve_ac(&net, &AcOptions::default()),
        Err(PowerFlowError::InvalidNetwork { .. })
    ));
    assert!(matches!(
        solve_dc(&net),
        Err(PowerFlowError::InvalidNetwork { .. })
    ));
}

#[test]
fn prepared_solvers_reuse_structure_and_detect_stale_structure() {
    let mut net = meshed();
    let ac = AcPowerFlow::new(&net).unwrap();
    let dc = DcPowerFlow::new(&net).unwrap();
    let first = ac.solve(&net, &tight(), None).unwrap();

    // Set-point change: prepared solvers stay valid and match a fresh solve.
    net.load_mut(LoadId::new(1)).p_pu = 1.3;
    let warm = ac.solve(&net, &tight(), Some(&first.voltages())).unwrap();
    let fresh = solve_ac(&net, &tight()).unwrap();
    for i in 0..3 {
        assert!((warm.vm_pu[i] - fresh.vm_pu[i]).abs() < 1e-12);
        assert!((warm.va_rad[i] - fresh.va_rad[i]).abs() < 1e-12);
    }
    assert!(warm.convergence.iterations <= fresh.convergence.iterations);
    let dc_prepared = dc.solve(&net).unwrap();
    let dc_fresh = solve_dc(&net).unwrap();
    assert_eq!(dc_prepared.va_rad, dc_fresh.va_rad);

    // Structural change: both prepared solvers refuse.
    net.branch_mut(BranchId::new(2)).in_service = false;
    assert!(matches!(
        ac.solve(&net, &tight(), None),
        Err(PowerFlowError::StaleStructure)
    ));
    assert!(matches!(
        dc.solve(&net),
        Err(PowerFlowError::StaleStructure)
    ));
}

#[test]
fn reactive_limit_violations_are_reported() {
    // Rebuild the meshed case with a tight Q limit on the PV generator.
    let net = meshed();
    let mut limited = Network::new("lim", 100.0);
    for b in net.buses() {
        limited.add_bus(b.clone()).unwrap();
    }
    for br in net.branches() {
        limited.add_branch(br.clone()).unwrap();
    }
    for (k, g) in net.generators().iter().enumerate() {
        let mut g = g.clone();
        if k == 1 {
            g.q_min_pu = -0.001;
            g.q_max_pu = 0.001;
        }
        limited.add_generator(g).unwrap();
    }
    for l in net.loads() {
        limited.add_load(l.clone()).unwrap();
    }
    for s in net.shunts() {
        limited.add_shunt(s.clone()).unwrap();
    }
    let sol = solve_ac(&limited, &tight()).unwrap();
    assert!(
        sol.notices
            .iter()
            .any(|n| n.code == "reactive_limit_violation"),
        "{:?}",
        sol.notices
    );
}

fn enforcing(options: AcOptions) -> AcOptions {
    AcOptions {
        enforce_q_limits: true,
        ..options
    }
}

/// The meshed case with reactive limits `[-q, q]` on generator `k`.
fn meshed_limited(limits: &[(usize, f64)]) -> Network {
    let mut net = meshed();
    for &(k, q) in limits {
        let g = net.generator_mut(openflux_core::GenId::new(k));
        g.q_min_pu = -q;
        g.q_max_pu = q;
    }
    net
}

#[test]
fn reactive_limits_are_not_enforced_by_default() {
    assert!(!AcOptions::default().enforce_q_limits);
    let net = meshed_limited(&[(1, 0.001)]);
    let sol = solve_ac(&net, &tight()).unwrap();
    assert_eq!(sol.bus_kinds[1], BusKind::Pv);
    assert!((sol.vm_pu[1] - 1.01).abs() < 1e-12);
}

#[test]
fn enforcing_reactive_limits_switches_pv_to_pq() {
    let net = meshed_limited(&[(1, 0.001)]);
    let sol = solve_ac(&net, &enforcing(tight())).unwrap();
    assert_eq!(sol.bus_kinds[1], BusKind::Pq);
    assert!(
        (sol.gen_q_pu[1].abs() - 0.001).abs() < 1e-12,
        "{}",
        sol.gen_q_pu[1]
    );
    assert!(
        (sol.vm_pu[1] - 1.01).abs() > 1e-4,
        "voltage left its set point"
    );
    assert_eq!(sol.va_rad[0], 0.0);
    assert_power_balance(&net, &sol, 1e-10);
    assert!(
        sol.notices
            .iter()
            .any(|n| n.code == "reactive_limit_enforced"),
        "{:?}",
        sol.notices
    );
    assert!(
        !sol.notices
            .iter()
            .any(|n| n.code == "reactive_limit_violation")
    );

    // Independent check: the same network with bus 2 typed PQ and the
    // generator fixed at the limit has the same solution.
    let mut pq = net.clone();
    pq.update_bus(openflux_core::BusId::new(1), |b| b.kind = BusKind::Pq);
    pq.generator_mut(openflux_core::GenId::new(1)).q_pu = sol.gen_q_pu[1];
    let direct = solve_ac(&pq, &tight()).unwrap();
    for i in 0..3 {
        assert!((direct.vm_pu[i] - sol.vm_pu[i]).abs() < 1e-10);
        assert!((direct.va_rad[i] - sol.va_rad[i]).abs() < 1e-10);
    }
}

/// Three generators hold bus 2 of a two-bus network, with these reactive limits.
fn shared_bus(limits: [(f64, f64); 3]) -> Network {
    let inf = f64::INFINITY;
    let mut net = Network::new("shared", 100.0);
    let b1 = net.add_bus(Bus::new(1, BusKind::Slack, 110.0)).unwrap();
    let b2 = net.add_bus(Bus::new(2, BusKind::Pv, 110.0)).unwrap();
    net.add_branch(Branch::line(b1, b2, 0.01, 0.1, 0.0))
        .unwrap();
    let mut slack = Generator::new(b1, 0.0, 1.0);
    (slack.q_min_pu, slack.q_max_pu) = (-inf, inf);
    net.add_generator(slack).unwrap();
    for (low, high) in limits {
        let mut g = Generator::new(b2, 0.1, 1.0);
        (g.q_min_pu, g.q_max_pu) = (low, high);
        net.add_generator(g).unwrap();
    }
    net.add_load(Load::new(b2, 1.0, 0.8)).unwrap();
    net
}

#[test]
fn a_bus_keeps_its_voltage_while_a_generator_there_has_room() {
    let inf = f64::INFINITY;
    let one_small = [(-0.05, 0.05), (-inf, inf), (0.0, inf)];
    for limits in [one_small, [(0.03, 0.03), (-0.05, 0.05), (-inf, inf)]] {
        let net = shared_bus(limits);
        let sol = solve_ac(&net, &enforcing(tight())).unwrap();
        assert_eq!(sol.bus_kinds[1], BusKind::Pv);
        assert!((sol.vm_pu[1] - 1.0).abs() < 1e-12);
        assert!(sol.notices.is_empty(), "{:?}", sol.notices);
        for (q, (low, high)) in sol.gen_q_pu[1..].iter().zip(limits) {
            assert!((low - 1e-12..=high + 1e-12).contains(q), "{q}");
        }
        let total: f64 = sol.gen_q_pu[1..].iter().sum();
        assert!((total - (sol.q_injection_pu[1] + 0.8)).abs() < 1e-12);
    }
    // MATPOWER's rule: with M = |Q| + 0.1 the ranges are 0.1, 2 M and M.
    let sol = solve_ac(&shared_bus(one_small), &tight()).unwrap();
    let q = &sol.gen_q_pu[1..];
    let total: f64 = q.iter().sum();
    let m = total + 0.1;
    let part = (total + 0.05 + m) / (0.1 + 3.0 * m);
    assert!((q[0] - (-0.05 + 0.1 * part)).abs() < 1e-12);
    assert!((q[1] - (-m + 2.0 * m * part)).abs() < 1e-12);
    assert!((q[2] - m * part).abs() < 1e-12);
    // Without limits they share equally; without ranges they are equally far off.
    let sol = solve_ac(&shared_bus([(-inf, inf); 3]), &tight()).unwrap();
    assert!((sol.gen_q_pu[1] - total / 3.0).abs() < 1e-12);
    let sol = solve_ac(&shared_bus([(0.1, 0.1), (0.2, 0.2), (0.3, 0.3)]), &tight()).unwrap();
    assert!((sol.gen_q_pu[2] - total / 3.0).abs() < 1e-12);
    assert!((sol.gen_q_pu[3] - sol.gen_q_pu[1] - 0.2).abs() < 1e-12);
}

#[test]
fn slack_at_its_limit_hands_over_and_keeps_the_angle_reference() {
    let free = solve_ac(&meshed(), &tight()).unwrap();
    let net = meshed_limited(&[(0, 0.01)]);
    let sol = solve_ac(&net, &enforcing(tight())).unwrap();
    assert_eq!(sol.bus_kinds[0], BusKind::Pq);
    assert_eq!(sol.bus_kinds[1], BusKind::Slack);
    // Angles still refer to the original slack.
    assert!(sol.va_rad[0].abs() < 1e-14, "{}", sol.va_rad[0]);
    // The original slack keeps the active output it had when it was switched.
    assert!((sol.gen_p_pu[0] - free.gen_p_pu[0]).abs() < 1e-10);
    assert!((sol.gen_q_pu[0].abs() - 0.01).abs() < 1e-12);
    assert_power_balance(&net, &sol, 1e-10);
    assert!(sol.notices.iter().any(|n| n.code == "slack_reassigned"));
}

#[test]
fn reactive_limits_that_no_generator_can_meet_are_an_error() {
    let net = meshed_limited(&[(0, 0.001), (1, 0.001)]);
    assert!(matches!(
        solve_ac(&net, &enforcing(tight())),
        Err(PowerFlowError::ReactiveLimitsInfeasible { .. })
    ));
}

#[test]
fn continuation_finds_the_two_bus_nose_in_closed_form() {
    // Lossless line x, constant power factor load P0 + j k P0 growing as
    // (1 + λ): the nose is at P = (sqrt(k² + 1) − k) / (2x), V² = (1 − 2Qx)/2.
    let (x, p0, k) = (0.1, 0.5, 0.4);
    let net = two_bus(0.0, x, p0, k * p0);
    let sol = openflux_solver::solve_cpf(
        &net,
        &openflux_solver::CpfOptions {
            tolerance_pu: 1e-12,
            ..Default::default()
        },
    )
    .unwrap();
    let p_max = ((k * k + 1.0_f64).sqrt() - k) / (2.0 * x);
    assert!(
        (sol.lambda_max - (p_max / p0 - 1.0)).abs() < 1e-8,
        "{} vs {}",
        sol.lambda_max,
        p_max / p0 - 1.0
    );
    let v_nose = ((1.0 - 2.0 * k * p_max * x) / 2.0).sqrt();
    assert!((sol.nose.vm_pu[1] - v_nose).abs() < 1e-5);
    assert!(sol.curve.windows(2).all(|w| w[1].lambda >= w[0].lambda));
    assert_eq!(sol.curve[0].lambda, 0.0);
}

#[test]
fn continuation_names_the_critical_bus_and_scales_the_direction() {
    // One PQ bus: it is the critical bus, and with no generation to scale both
    // directions of growth are the same problem.
    let net = two_bus(0.01, 0.1, 0.5, 0.2);
    let run = |direction| {
        openflux_solver::solve_cpf(
            &net,
            &openflux_solver::CpfOptions {
                direction,
                tolerance_pu: 1e-12,
                ..Default::default()
            },
        )
        .unwrap()
    };
    let both = run(openflux_solver::CpfDirection::LoadAndGeneration);
    let load = run(openflux_solver::CpfDirection::LoadOnly);
    assert_eq!(both.critical_bus.map(|b| b.index()), Some(1));
    assert_eq!(both.nose_dvm, vec![0.0, -1.0]);
    assert!((both.lambda_max - load.lambda_max).abs() < 1e-10);
}

#[test]
fn continuation_without_load_is_an_error() {
    let net = two_bus(0.01, 0.1, 0.0, 0.0);
    assert!(matches!(
        openflux_solver::solve_cpf(&net, &openflux_solver::CpfOptions::default()),
        Err(PowerFlowError::Continuation { .. })
    ));
}

/// Light loads take large steps, so that `λ` still dominates the tangent on the
/// step that crosses the nose. With `λ` as the continuation unknown there, a
/// zero pivot made some of these networks fail.
#[test]
fn cpf_finds_the_nose_of_every_two_bus_network() {
    for r in [0.01, 0.02, 0.05, 0.1] {
        for x in [0.05, 0.1, 0.2] {
            for p in [0.1, 0.2, 0.5, 1.0] {
                for q in [0.0, 0.05, 0.1, 0.2] {
                    let sol = openflux_solver::solve_cpf(
                        &two_bus(r, x, p, q),
                        &openflux_solver::CpfOptions::default(),
                    )
                    .unwrap_or_else(|e| panic!("r = {r}, x = {x}, p = {p}, q = {q}: {e}"));
                    // Where the two roots of the closed form for v² meet.
                    let exact = 0.5 / (p * r + q * x + r.hypot(x) * p.hypot(q));
                    let found = 1.0 + sol.lambda_max;
                    assert!((found / exact - 1.0).abs() < 1e-8, "{found} vs {exact}");
                }
            }
        }
    }
}
