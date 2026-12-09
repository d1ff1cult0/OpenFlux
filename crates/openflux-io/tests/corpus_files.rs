//! Every corpus case file must load, validate and survive a JSON round trip.

use std::path::PathBuf;

use openflux_io::{json, load_network};

fn corpus_files() -> Vec<PathBuf> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation/cases");
    let mut files = Vec::new();
    for dir in ["openflux", "pglib"] {
        for entry in std::fs::read_dir(root.join(dir)).unwrap() {
            let p = entry.unwrap().path();
            if p.extension().is_some_and(|e| e == "m") {
                files.push(p);
            }
        }
    }
    files.sort();
    assert!(files.len() >= 20, "corpus not found");
    files
}

#[test]
fn all_cases_load_validate_and_round_trip() {
    for path in corpus_files() {
        let net = load_network(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        let report = openflux_core::validate(&net);
        assert!(
            !report.has_errors(),
            "{}: {:?}",
            path.display(),
            report.errors().collect::<Vec<_>>()
        );
        let back = json::from_json_str(&json::to_json_string(&net)).unwrap();
        assert_eq!(back.buses().len(), net.buses().len());
        assert!(
            back.structural_fingerprint() == net.structural_fingerprint()
                || angles_differ_by_roundoff(&net, &back),
            "{}: structure changed in JSON round trip",
            path.display()
        );
        for (a, b) in net.loads().iter().zip(back.loads()) {
            assert!((a.p_pu - b.p_pu).abs() <= 1e-15 * a.p_pu.abs().max(1.0));
        }
    }
}

/// Degree/radian conversion may change the last bit of a phase shift.
fn angles_differ_by_roundoff(a: &openflux_core::Network, b: &openflux_core::Network) -> bool {
    a.branches().iter().zip(b.branches()).all(|(x, y)| {
        (x.phase_shift_rad - y.phase_shift_rad).abs() <= 1e-15
            && x.r_pu == y.r_pu
            && x.x_pu == y.x_pu
            && x.tap_ratio == y.tap_ratio
    })
}
