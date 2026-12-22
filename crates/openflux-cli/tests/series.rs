//! `openflux series` on a case of the corpus.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use serde_json::Value;

const PROFILE: &str =
    "time;load_mw;generation_mw@2\nnight;130;20,5\npeak, winter;300;0\nabsurd;30000;0\n";

fn case() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../validation/cases/pglib/pglib_opf_case14_ieee.m")
}

fn openflux(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_openflux"))
        .args(args)
        .output()
        .expect("the openflux binary runs")
}

#[test]
fn a_profile_gives_a_row_per_step_and_the_network_of_each() {
    let dir = std::env::temp_dir().join(format!("openflux-series-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = |name: &str| dir.join(name).to_str().unwrap().to_string();
    let (profile, network) = (file("p.csv"), file("n.json"));
    std::fs::write(&profile, PROFILE).unwrap();
    let case = case();
    let case = case.to_str().unwrap();
    let run = |args: &[&str]| {
        let out = openflux(&[&["series", case, &profile], args].concat());
        (out.status.code(), String::from_utf8(out.stdout).unwrap())
    };

    let (code, text) = run(&["--format", "json"]);
    assert_eq!(code, Some(0));
    let doc: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(doc["summary"]["without_solution"], 1);
    let (_, csv) = run(&["--format", "csv"]);
    let lines: Vec<&str> = csv.lines().collect();
    assert_eq!(lines.len(), 4);
    assert!(lines[2].starts_with("2,\"peak, winter\",converged,"));
    for (table, rows) in [("branches", 21), ("buses", 15)] {
        assert_eq!(
            run(&["--format", "csv", "--table", table])
                .1
                .lines()
                .count(),
            rows
        );
    }
    let (_, summary) = run(&[]);
    assert!(
        summary.contains("steps           3 (night to absurd)"),
        "{summary}"
    );
    assert!(summary.contains("absurd (3)"), "{summary}");

    // The network of a step, solved on its own, gives the row of that step.
    assert_eq!(run(&["--network-at", "2", "-o", &network]).0, Some(0));
    let solved = openflux(&["solve", &network, "--format", "json"]);
    let solved: Value = serde_json::from_slice(&solved.stdout).unwrap();
    let pairs = [
        ("load_mw", "load_mw"),
        ("vm_min_pu", "vm_min_pu"),
        ("branch_losses_mw", "branch_losses_mw"),
    ];
    for (row, field) in pairs {
        let (a, b) = (&doc["steps"][1][row], &solved["summary"][field]);
        assert!(
            (a.as_f64().unwrap() - b.as_f64().unwrap()).abs() < 1e-5,
            "{row}: {a} {b}"
        );
    }
    assert_eq!(run(&["--network-at", "4"]).0, Some(1));
    std::fs::write(&profile, "load\n1\nx\n").unwrap();
    let out = openflux(&["series", case, &profile]);
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&out.stderr).contains("line 3"));
    std::fs::remove_dir_all(&dir).unwrap();
}
