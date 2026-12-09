//! The CLI's JSON output carries the same reproducibility record as the
//! request API for the same network and options.

use std::path::PathBuf;
use std::process::Command;

use serde_json::Value;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn cli_solve(case: &PathBuf, extra: &[&str]) -> Value {
    let out = Command::new(env!("CARGO_BIN_EXE_openflux"))
        .arg("solve")
        .arg(case)
        .args(["--format", "json"])
        .args(extra)
        .output()
        .expect("the openflux binary runs");
    serde_json::from_slice(&out.stdout).expect("JSON on standard output")
}

#[test]
fn cli_and_api_write_the_same_reproducibility_record() {
    let case = repo_root().join("validation/cases/pglib/pglib_opf_case14_ieee.m");
    let net = openflux_io::load_network(&case).expect("case loads");
    let doc = openflux_io::json::to_json_string(&net);

    for (flags, request) in [
        (vec![], r#"{}"#.to_string()),
        (
            vec!["--tol", "1e-10", "--max-iter", "20", "--flat-start"],
            r#"{"tolerance_pu":1e-10,"max_iterations":20,"flat_start":true}"#.to_string(),
        ),
        (
            vec!["--enforce-q-limits"],
            r#"{"enforce_q_limits":true}"#.to_string(),
        ),
    ] {
        let cli = cli_solve(&case, &flags);
        let api: Value = serde_json::from_str(&openflux_io::api::handle_powerflow_json(&format!(
            r#"{{"network":{doc},"options":{request}}}"#
        )))
        .expect("API answers JSON");
        assert_eq!(cli["status"], "converged", "{flags:?}");
        let (c, a) = (&cli["reproducibility"], &api["reproducibility"]);
        assert!(
            c["network_hash"]
                .as_str()
                .is_some_and(|h| h.starts_with("fnv1a64:"))
        );
        assert_eq!(c["network_hash"], a["network_hash"], "{flags:?}");
        assert_eq!(c, a, "{flags:?}");
    }
}

#[test]
fn failed_solves_also_carry_the_record() {
    let case = repo_root().join("validation/cases/pglib/pglib_opf_case3_lmbd.m");
    let cli = cli_solve(&case, &[]);
    assert_ne!(cli["status"], "converged");
    assert_eq!(cli["reproducibility"]["method"], "ac-newton-raphson");
}
