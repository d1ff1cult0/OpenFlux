//! Reactive limits after outages of the 14-bus case, where the slack bus has only 0 to
//! 10 Mvar and holding every generator that reaches a limit misses the solution.

use std::path::PathBuf;

use openflux_core::{BranchId, BusKind, Network};
use openflux_io::load_network;
use openflux_solver::{AcOptions, PowerFlowError, solve_ac};

fn without(branch: usize) -> Network {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../validation/cases/pglib/pglib_opf_case14_ieee.m");
    let mut net = load_network(&path).unwrap();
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
        for (g, q) in net.generators().iter().zip(&sol.gen_q_pu) {
            let (vm, set) = (sol.vm_pu[g.bus.index()], g.vm_setpoint_pu);
            assert!(
                (g.q_min_pu - 1e-7..=g.q_max_pu + 1e-7).contains(q),
                "{branch}: {q}"
            );
            // Away from its set point only at a limit, and on the side where that explains it.
            assert!(vm < set + 1e-6 || (q - g.q_min_pu).abs() < 1e-7);
            assert!(vm > set - 1e-6 || (q - g.q_max_pu).abs() < 1e-7);
        }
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
