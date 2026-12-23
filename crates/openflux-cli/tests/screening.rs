//! `openflux screen` agrees with the request API and with single solves.

use std::path::PathBuf;
use std::process::{Command, Output};

use openflux_core::BranchId;
use openflux_io::screening::handle_screening_json;
use openflux_solver::{AcOptions, PowerFlowError, solve_ac};
use serde_json::Value;

fn case(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../validation/cases/pglib")
        .join(name)
}

fn screen(case: &PathBuf, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_openflux"))
        .arg("screen")
        .arg(case)
        .args(args)
        .output()
        .expect("the openflux binary runs")
}

#[test]
fn cli_api_and_single_solves_agree() {
    let path = case("pglib_opf_case118_ieee.m");
    let out = screen(&path, &["--format", "json"]);
    assert!(out.status.success());
    let cli: Value = serde_json::from_slice(&out.stdout).expect("JSON on standard output");
    let net = openflux_io::load_network(&path).unwrap();
    let text = openflux_io::json::to_json_string(&net);
    let request = format!(r#"{{"network":{text}}}"#);
    let api: Value = serde_json::from_str(&handle_screening_json(&request, 1)).unwrap();
    assert_eq!(cli, api, "any number of threads gives the same document");

    let rows = cli["outages"].as_array().unwrap();
    assert_eq!(rows.len(), net.branches().len());
    let mut split = 0;
    for (k, row) in rows.iter().enumerate() {
        let mut single = net.clone();
        single.branch_mut(BranchId::new(k)).in_service = false;
        let sol = match solve_ac(&single, &AcOptions::default()) {
            Ok(sol) => sol,
            Err(PowerFlowError::InvalidNetwork { .. }) => {
                assert!(!row["lost_buses"].as_array().unwrap().is_empty(), "{row}");
                split += 1;
                continue;
            }
            Err(e) => {
                assert_eq!(row["status"], openflux_io::results::error_status(&e));
                continue;
            }
        };
        let lowest = sol.vm_pu.iter().copied().fold(f64::INFINITY, f64::min);
        assert!((row["vm_min_pu"].as_f64().unwrap() - lowest).abs() < 1e-8);
        let highest = (0..rows.len())
            .filter_map(|j| openflux_io::results::branch_loading_percent(&single, &sol, j))
            .fold(0.0, f64::max);
        assert!((row["max_loading_percent"].as_f64().unwrap() - highest).abs() < 1e-5);
    }
    assert_eq!(split, 1, "only bus 117 is fed by a single branch");
}

#[test]
fn pairs_and_text_formats() {
    let path = case("pglib_opf_case14_ieee.m");
    let out = screen(&path, &["--pairs", "--format", "csv"]);
    let text = String::from_utf8(out.stdout).unwrap();
    assert_eq!(text.lines().count(), 1 + 20 * 19 / 2);
    let out = screen(&path, &["--top", "3"]);
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("outages         20:"), "{text}");
}

#[test]
fn generators_and_lists() {
    let path = case("pglib_opf_case118_ieee.m");
    let text = |args: &[&str]| String::from_utf8(screen(&path, args).stdout).unwrap();
    // The slack bus is 69. Alone, the first generator bus could not replace it.
    let shared = text(&["--outages", "generators"]);
    assert!(shared.contains("outages         54:"), "{shared}");
    assert!(shared.contains(", 0 without solution"), "{shared}");
    let slack = text(&["--outages", "generators", "--lost-generation", "slack"]);
    let worst = slack.lines().find(|l| l.starts_with("generator at 69"));
    assert!(worst.unwrap().contains("diverged"), "{slack}");
    assert!(text(&["--outages", "all"]).contains("outages         240:"));

    let list = std::env::temp_dir().join(format!("openflux-outages-{}.json", std::process::id()));
    let listed = |content: &str| {
        std::fs::write(&list, content).unwrap();
        screen(&path, &["--list", list.to_str().unwrap()])
    };
    let out = listed(r#"[{"name": "Unit and line", "branches": [3], "generators": [5]}]"#);
    let said = String::from_utf8(out.stdout).unwrap();
    assert!(
        said.contains("Unit and line (4-5 + generator at 10)"),
        "{said}"
    );
    let out = listed("[[187]]");
    assert_eq!(out.status.code(), Some(2));
    let said = String::from_utf8(out.stderr).unwrap();
    assert!(said.contains("outage 1: there is no branch 187"), "{said}");
    std::fs::remove_file(&list).unwrap();
}

#[test]
fn a_failed_base_case_sets_the_exit_code() {
    let out = screen(&case("pglib_opf_case3_lmbd.m"), &["--format", "csv"]);
    assert_eq!(out.status.code(), Some(2));
    assert!(out.stdout.is_empty() && !out.stderr.is_empty());
}

#[test]
fn outages_judged_by_rating_b() {
    let secure = |rating: &str| {
        let args = ["--format", "json", "--outage-rating", rating];
        let out = screen(&case("pglib_opf_case24_ieee_rts.m"), &args);
        assert!(out.status.success());
        let doc: Value = serde_json::from_slice(&out.stdout).unwrap();
        doc["summary"]["secure"].as_u64().unwrap()
    };
    assert!(secure("b") > secure("a"));
}
