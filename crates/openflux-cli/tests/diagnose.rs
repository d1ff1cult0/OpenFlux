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

#[test]
fn a_solve_that_fails_for_the_reactive_limits_says_so() {
    // 217 MW are set for a load of 285 MW, but that is not the reason.
    let case = include_str!("../../../validation/cases/pglib/pglib_opf_case14_ieee.m");
    let dir = std::env::temp_dir().join(format!("openflux-qlim-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("more_reactive_load.m");
    // 21.5 Mvar more at bus 14.
    let grown = case.replace("\t14\t 1\t 14.9\t 5.0\t", "\t14\t 1\t 14.9\t 26.5\t");
    assert_ne!(case, grown);
    std::fs::write(&path, grown).unwrap();
    let file = path.to_str().unwrap();
    let failed = run(&["solve", file, "--enforce-q-limits"]);
    let free = run(&["solve", file]);
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(free.status.code(), Some(0));
    assert_eq!(failed.status.code(), Some(2));
    let text = String::from_utf8(failed.stderr).unwrap();
    assert!(text.contains("within the reactive limits"), "{text}");
    assert!(text.contains("without --enforce-q-limits"), "{text}");
    assert!(!text.contains("openflux balance"), "{text}");
}
