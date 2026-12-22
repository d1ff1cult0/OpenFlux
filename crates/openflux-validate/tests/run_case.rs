//! One corpus case through the harness: every reference set that has a file
//! for the case is checked and passes, the maximum loading included.

use std::path::PathBuf;

use openflux_validate::{Status, load_corpus, run_case};

#[test]
fn every_formulation_of_case14_passes() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation");
    let corpus = load_corpus(&root.join("corpus.json")).unwrap();
    let entry = corpus
        .cases
        .iter()
        .find(|c| c.id == "pglib_case14_ieee")
        .unwrap();
    let (info, checks) = run_case(&root, &corpus, entry);
    assert_eq!(info.unwrap().buses, 14);
    let names: Vec<&str> = checks.iter().map(|c| c.formulation.as_str()).collect();
    assert_eq!(names, ["ac", "dc", "ac-qlim", "cpf", "cpf-load"]);
    for c in &checks {
        assert_eq!(c.status, Status::Pass, "{}: {:?}", c.formulation, c.detail);
        assert!(!c.errors.is_empty(), "{} compares something", c.formulation);
    }
}
