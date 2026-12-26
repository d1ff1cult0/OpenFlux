//! `openflux diagnose` and the hint that leads to it.

use std::process::{Command, Output};

fn run(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_openflux"))
        .args(args)
        .output()
        .unwrap()
}

#[test]
fn a_failed_solve_leads_to_the_diagnosis() {
    let solve = run(&["solve", "example:epri39"]);
    assert_eq!(solve.status.code(), Some(2));
    let hint = String::from_utf8(solve.stderr).unwrap();
    assert!(hint.contains("openflux diagnose"), "{hint}");

    let text = run(&["diagnose", "example:epri39"]);
    assert_eq!(text.status.code(), Some(2));
    let text = String::from_utf8(text.stdout).unwrap();
    assert!(text.contains("shown[generation_far_from_load]"), "{text}");
    assert!(text.contains("try: openflux balance"), "{text}");

    let doc = run(&["diagnose", "example:epri39", "--format", "json"]);
    let doc: serde_json::Value = serde_json::from_slice(&doc.stdout).unwrap();
    assert_eq!(doc["findings"][0]["remedy"], "balance");
}

#[test]
fn a_power_flow_that_converges_needs_no_diagnosis() {
    let out = run(&["diagnose", "example:ieee14"]);
    assert_eq!(out.status.code(), Some(0));
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(
        text.starts_with("ok: the power flow converges in "),
        "{text}"
    );
}
