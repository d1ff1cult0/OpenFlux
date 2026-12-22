//! `openflux balance` on the whole PGLib corpus.

use std::path::PathBuf;
use std::process::{Command, Output};

use openflux_io::balance::set_points_mw;
use openflux_io::{json, load_network};
use openflux_solver::{AcOptions, balance_generation, solve_ac};

fn cases() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation/cases/pglib")
}

fn openflux(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_openflux"))
        .args(args)
        .output()
        .expect("the openflux binary runs")
}

/// Seven of these have no solution with the set points in the file, which
/// PYPOWER confirms. All have one once the generators share the load.
#[test]
fn every_pglib_case_has_a_solution_once_balanced() {
    let mut rescued = Vec::new();
    for entry in std::fs::read_dir(cases()).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|e| e != "m") {
            continue;
        }
        let net = load_network(&path).unwrap();
        let options = AcOptions {
            max_iterations: 20,
            ..AcOptions::default()
        };
        let b = balance_generation(&net, &options)
            .unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        for (before, after) in net.generators().iter().zip(b.network.generators()) {
            let inside = after.p_pu <= after.p_max_pu + 1e-9 && after.p_pu >= after.p_min_pu - 1e-9;
            assert!(inside || after.p_pu == before.p_pu, "{}", net.name);
        }
        // Only the active set points differ.
        let mut restored = b.network.clone();
        for k in 0..net.generators().len() {
            let id = openflux_core::GenId::new(k);
            restored.generator_mut(id).p_pu = net.generators()[k].p_pu;
        }
        assert!(restored == net, "{}", net.name);
        if solve_ac(&net, &options).is_err() {
            rescued.push(net.name.clone());
        }
    }
    assert_eq!(rescued.len(), 7, "{rescued:?}");
}

#[test]
fn a_failed_solve_points_to_balance_and_its_output_solves() {
    let case = cases().join("pglib_opf_case300_ieee.m");
    let case = case.to_str().unwrap();
    let failed = openflux(&["solve", case]);
    assert_eq!(failed.status.code(), Some(2));
    let hint = String::from_utf8_lossy(&failed.stderr).into_owned();
    assert!(hint.contains("18038 MW for a load of 23526 MW"), "{hint}");

    let out = openflux(&["balance", case]);
    assert!(out.status.success());
    let net = json::from_json_str(&String::from_utf8(out.stdout).unwrap()).unwrap();
    let (generation, load) = set_points_mw(&net);
    // 669.8 MW of branch losses and 1.1 MW in shunts.
    let used = generation - load;
    assert!((used - 670.9).abs() < 0.1, "{used}");
    assert!(solve_ac(&net, &AcOptions::default()).is_ok());
}
