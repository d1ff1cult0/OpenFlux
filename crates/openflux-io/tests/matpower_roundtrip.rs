//! Writing a network as a MATPOWER case and reading it back gives the same
//! network, bit for bit.

use std::path::PathBuf;

use openflux_io::matpower_writer::to_matpower;
use openflux_io::{import_text, load_network};

#[test]
fn every_corpus_case_survives_a_matpower_round_trip_exactly() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation");
    let corpus: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(root.join("corpus.json")).unwrap()).unwrap();
    let cases = corpus["cases"].as_array().unwrap();
    assert!(cases.len() > 20);
    for case in cases {
        let path = root.join(case["path"].as_str().unwrap());
        let net = load_network(&path).unwrap();
        let (text, notes) = to_matpower(&net, "");
        assert!(notes.is_empty(), "{}: {notes:?}", path.display());
        let back = import_text(&text, "x.m").unwrap().network;
        assert!(back == net, "{} changes", path.display());
    }
}

#[test]
fn a_psse_file_becomes_a_case_with_the_same_power_flow() {
    let data = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/data/powermodels");
    let mut files = 0;
    for entry in std::fs::read_dir(data).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|e| e != "raw") {
            continue;
        }
        let net = load_network(&path).unwrap();
        let (text, _) = to_matpower(&net, "");
        let back = import_text(&text, "x.m").unwrap().network;
        assert!(net.buses().iter().any(|b| b.name.is_some()));
        assert_eq!(net.buses(), back.buses(), "{}", path.display());
        let solve = |net| openflux_solver::solve_ac(net, &Default::default());
        match (solve(&net), solve(&back)) {
            (Ok(a), Ok(b)) => {
                for (x, y) in a.vm_pu.iter().zip(&b.vm_pu) {
                    assert!((x - y).abs() < 1e-9, "{}", path.display());
                }
                for (x, y) in a.va_rad.iter().zip(&b.va_rad) {
                    assert!((x - y).abs() < 1e-9, "{}", path.display());
                }
                files += 1;
            }
            (Err(_), Err(_)) => {}
            _ => panic!("{}: only one of the two solves", path.display()),
        }
    }
    assert!(files > 1);
}
