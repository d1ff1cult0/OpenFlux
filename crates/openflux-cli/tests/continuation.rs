//! `openflux cpf` writes the document the request API answers with.

use std::path::PathBuf;
use std::process::{Command, Output};

use serde_json::Value;

fn case(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../validation/cases/pglib")
        .join(name)
}

fn cpf(case: &PathBuf, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_openflux"))
        .arg("cpf")
        .arg(case)
        .args(args)
        .output()
        .expect("the openflux binary runs")
}

#[test]
fn cli_and_api_write_the_same_document() {
    let path = case("pglib_opf_case14_ieee.m");
    let out = cpf(&path, &["--direction", "load-only", "--format", "json"]);
    let cli: Value = serde_json::from_slice(&out.stdout).expect("JSON on standard output");
    let net = openflux_io::json::to_json_string(&openflux_io::load_network(&path).unwrap());
    let api: Value = serde_json::from_str(&openflux_io::continuation::handle_continuation_json(
        &format!(r#"{{"network":{net},"direction":"load_only"}}"#),
    ))
    .unwrap();
    assert_eq!(cli["status"], "converged");
    assert_eq!(cli, api);
}

#[test]
fn a_failed_base_case_sets_the_exit_code_and_writes_no_curve() {
    let out = cpf(&case("pglib_opf_case3_lmbd.m"), &["--format", "csv"]);
    assert_eq!(out.status.code(), Some(2));
    assert!(out.stdout.is_empty() && !out.stderr.is_empty());
}
