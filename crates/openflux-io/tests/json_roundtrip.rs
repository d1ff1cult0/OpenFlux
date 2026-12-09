//! Writing a network as `openflux.network` JSON and reading it back gives the
//! same network, bit for bit, so `convert` is idempotent and the
//! reproducibility hash does not depend on how a network reached the engine.

use std::path::PathBuf;

use openflux_io::json::{from_json_str, to_json_string};

#[test]
fn every_corpus_case_survives_a_json_round_trip_exactly() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation");
    let corpus: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(root.join("corpus.json")).unwrap()).unwrap();
    let cases = corpus["cases"].as_array().unwrap();
    assert!(cases.len() > 20);
    for case in cases {
        let path = root.join(case["path"].as_str().unwrap());
        let net = openflux_io::load_network(&path).unwrap();
        let text = to_json_string(&net);
        let back = from_json_str(&text).unwrap();
        assert!(
            back == net,
            "{} changes in a JSON round trip",
            path.display()
        );
        assert_eq!(to_json_string(&back), text, "{}", path.display());
    }
}

#[test]
fn engineering_values_are_written_as_in_the_case_file() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation");
    let net = openflux_io::load_network(&root.join("cases/pglib/pglib_opf_case14_ieee.m")).unwrap();
    let text = to_json_string(&net);
    // Bus 11 load in the case file: 3.5 MW, 1.8 MVAr (0.035 * 100 would be 3.5000000000000004).
    assert!(text.contains("\"p_mw\": 3.5,"), "shortest decimal expected");
    assert!(!text.contains("3.5000000000000004"));
}
