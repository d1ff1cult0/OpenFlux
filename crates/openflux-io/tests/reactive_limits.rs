//! Reactive limits after outages of the 14-bus case, where the slack bus has only 0 to
//! 10 Mvar and holding every generator that reaches a limit misses the solution.

use std::path::PathBuf;

use openflux_core::{BranchId, BusId, BusKind, GenId, Load, LoadId, Network};
use openflux_io::load_network;
use openflux_solver::{AcOptions, PowerFlowError, PowerFlowSolution, solve_ac};

fn case14() -> Network {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../validation/cases/pglib/pglib_opf_case14_ieee.m");
    load_network(&path).unwrap()
}

/// All loads and the generation multiplied, and `q_mvar` more load at bus 14.
fn grown(factor: f64, q_mvar: f64) -> Network {
    let mut net = case14();
    for k in 0..net.loads().len() {
        let l = net.load_mut(LoadId::new(k));
        l.p_pu *= factor;
        l.q_pu *= factor;
    }
    for k in 0..net.generators().len() {
        net.generator_mut(GenId::new(k)).p_pu *= factor;
    }
    net.add_load(Load::new(BusId::new(13), 0.0, q_mvar / 100.0))
        .unwrap();
    net
}

/// Whether every generator is within its limits, and away from its set point only at the
/// limit that explains it.
fn assert_consistent(net: &Network, sol: &PowerFlowSolution, name: &str) {
    for (g, q) in net.generators().iter().zip(&sol.gen_q_pu) {
        let (vm, set) = (sol.vm_pu[g.bus.index()], g.vm_setpoint_pu);
        let within = (g.q_min_pu - 1e-7..=g.q_max_pu + 1e-7).contains(q);
        assert!(within, "{name}: {q}");
        assert!(vm < set + 1e-6 || (q - g.q_min_pu).abs() < 1e-7, "{name}");
        assert!(vm > set - 1e-6 || (q - g.q_max_pu).abs() < 1e-7, "{name}");
    }
}

fn codes(sol: &PowerFlowSolution) -> Vec<&str> {
    sol.notices.iter().map(|n| n.code).collect()
}

fn without(branch: usize) -> Network {
    let mut net = case14();
    net.branch_mut(BranchId::new(branch - 1)).in_service = false;
    net
}

fn options() -> AcOptions {
    AcOptions {
        enforce_q_limits: true,
        ..AcOptions::default()
    }
}

#[test]
fn a_solution_within_the_limits_is_found_after_an_outage() {
    // Branches 2-4, 4-5, 4-7, 5-6 and 7-9.
    for branch in [4, 7, 8, 10, 15] {
        let net = without(branch);
        let sol = solve_ac(&net, &options()).unwrap_or_else(|e| panic!("{branch}: {e}"));
        assert!(
            sol.notices
                .iter()
                .any(|n| n.code == "reactive_limits_released")
        );
        assert_eq!(sol.bus_kinds[0], BusKind::Slack, "the slack does not move");
        assert_consistent(&net, &sol, &format!("branch {branch}"));
    }
}

#[test]
fn the_error_stays_if_there_is_no_solution_within_the_limits() {
    // Without 2-3 no combination of limits has a solution with voltages below 1.3 pu.
    assert!(matches!(
        solve_ac(&without(3), &options()),
        Err(PowerFlowError::ReactiveLimitsInfeasible { .. })
    ));
}

#[test]
fn an_outage_with_a_solution_in_the_usual_order_keeps_it() {
    let sol = solve_ac(&without(5), &options()).unwrap();
    let has = |code| sol.notices.iter().any(|n| n.code == code);
    assert!(has("slack_reassigned") && !has("reactive_limits_released"));
}

/// Trying all 243 combinations of generators at a limit, with a solver of its own, finds the
/// solutions that end at 1.095 times the load and at 21.1 Mvar more at bus 14.
#[test]
fn the_slack_bus_is_held_at_its_limit_when_nothing_else_helps() {
    for (factor, q_mvar, voltage) in [
        (1.09, 0.0, 0.9328),
        (1.095, 0.0, 0.9121),
        (1.0, 21.0, 0.8797),
    ] {
        let net = grown(factor, q_mvar);
        let name = format!("{factor}, {q_mvar}");
        let sol = solve_ac(&net, &options()).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(codes(&sol).contains(&"slack_at_reactive_limit"), "{name}");
        assert_eq!(sol.bus_kinds[0], BusKind::Slack);
        assert_eq!(sol.va_rad[0], net.buses()[0].va_init_rad);
        assert!((sol.gen_q_pu[0] - 0.1).abs() < 1e-8 && sol.vm_pu[0] < 1.0);
        assert_consistent(&net, &sol, &name);
        let lowest = sol.vm_pu.iter().copied().fold(f64::INFINITY, f64::min);
        assert!((lowest - voltage).abs() < 1e-4, "{name}: {lowest}");
        // The active power of all other buses is as given.
        for g in &net.generators()[1..] {
            let load = net.loads().iter().filter(|l| l.bus == g.bus);
            let given = g.p_pu - load.map(|l| l.p_pu).sum::<f64>();
            assert!((sol.p_injection_pu[g.bus.index()] - given).abs() < 1e-7);
        }
    }
    // With the slack bus within its limits nothing is different.
    let sol = solve_ac(&grown(1.08, 0.0), &options()).unwrap();
    assert_eq!(sol.vm_pu[0], 1.0);
    assert!(!codes(&sol).contains(&"slack_at_reactive_limit"));
}

/// At 0.7 times the load every bus is held for a moment on the way, unless one is let go of.
#[test]
fn the_slack_bus_is_held_at_its_lower_limit_too() {
    let net = grown(0.7, 0.0);
    let net = openflux_solver::balance::balance_generation(&net, &AcOptions::default()).unwrap();
    let sol = solve_ac(&net.network, &options()).unwrap();
    assert!(codes(&sol).contains(&"slack_at_reactive_limit"));
    assert!(sol.gen_q_pu[0].abs() < 1e-8 && sol.vm_pu[0] > 1.0);
    assert_consistent(&net.network, &sol, "0.7");
}

/// With all five generators at a limit the equations have solutions as well, with voltages of
/// 1.8 pu for instance, but no bus controls its voltage and more reactive power lowers them.
#[test]
fn a_solution_without_any_voltage_control_does_not_count() {
    for (factor, q_mvar) in [(1.1, 0.0), (1.15, 0.0), (1.0, 21.5)] {
        let error = solve_ac(&grown(factor, q_mvar), &options()).unwrap_err();
        assert!(solve_ac(&grown(factor, q_mvar), &AcOptions::default()).is_ok());
        assert!(error.to_string().contains("reactive limits"), "{error}");
    }
}

/// Two plants in a row: with both held, the first one keeps the voltage of its bus low
/// although it could produce more.
#[test]
fn a_generator_held_on_the_wrong_side_of_its_set_point_is_named() {
    let small = |q_max: f64| {
        let text = format!(
            r#"{{"format": "openflux.network", "version": 0, "name": "small", "base_mva": 100.0,
            "buses": [{{"id": 1, "kind": "slack", "base_kv": 110.0}}, {{"id": 2, "kind": "pv", "base_kv": 110.0}},
                      {{"id": 3, "kind": "pv", "base_kv": 110.0}}],
            "branches": [{{"from": 1, "to": 2, "r_pu": 0.0, "x_pu": 0.1}}, {{"from": 2, "to": 3, "r_pu": 0.0, "x_pu": 0.05}}],
            "generators": [{{"bus": 1, "p_mw": 0, "vm_setpoint_pu": 1.0, "q_min_mvar": -999, "q_max_mvar": 999}},
                           {{"bus": 2, "p_mw": 50, "vm_setpoint_pu": 1.0, "q_min_mvar": -10, "q_max_mvar": 80}},
                           {{"bus": 3, "p_mw": 50, "vm_setpoint_pu": 1.03, "q_min_mvar": -20, "q_max_mvar": {q_max}}}],
            "loads": [{{"bus": 3, "p_mw": 200, "q_mvar": 80}}], "shunts": []}}"#
        );
        openflux_io::json::from_json_str(&text).unwrap()
    };
    let sol = solve_ac(&small(60.0), &options()).unwrap();
    let notice = sol.notices.iter().find(|n| n.code == "held_on_wrong_side");
    let message = &notice.expect("a notice").message;
    assert!(message.contains("bus 2 (0.0510 pu below)"), "{message}");
    assert!(!message.contains("bus 3"), "{message}");
    // Within the limits, or without enforcing them, there is nothing to say.
    let sol = solve_ac(&small(300.0), &options()).unwrap();
    assert!(!codes(&sol).contains(&"held_on_wrong_side"));
    let sol = solve_ac(&small(60.0), &AcOptions::default()).unwrap();
    assert!(!codes(&sol).contains(&"held_on_wrong_side"));
}
