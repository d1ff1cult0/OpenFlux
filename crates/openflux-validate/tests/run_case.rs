//! One corpus case through the harness: every reference set that has a file
//! for the case is checked and passes, the maximum loading included.

use std::path::PathBuf;

use openflux_validate::{Status, load_corpus, report, run_case};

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

#[test]
fn the_difficult_tier_is_summarized_apart_from_the_score() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation");
    let corpus = load_corpus(&root.join("corpus.json")).unwrap();
    let (mut infos, mut checks) = (Vec::new(), Vec::new());
    for id in ["of_2bus", "ofd_two_islands"] {
        let entry = corpus.cases.iter().find(|c| c.id == id).unwrap();
        let (info, mut c) = run_case(&root, &corpus, entry);
        infos.extend(info);
        checks.append(&mut c);
    }
    for c in &mut checks {
        if c.case == "ofd_two_islands" && c.formulation == "ac" {
            assert_eq!(c.status, Status::Pass, "isolated bus: {:?}", c.detail);
            c.status = Status::Mismatch;
        }
    }
    let r = report::build(infos, checks, corpus.tolerances);
    assert_eq!((r.passed, r.scored, r.score), (5, 5, 100.0));
    let difficult = &r.other_tiers["difficult"];
    assert_eq!((difficult.passed, difficult.scored), (4, 5));
    assert!(report::markdown(&r).contains("4 / 5 scored checks pass."));
    // The baseline still covers every tier, so a failure there is a regression.
    let mut before = report::to_baseline(&r);
    before
        .checks
        .insert("ofd_two_islands/ac".into(), "pass".into());
    assert_eq!(report::regressions(&before, &r).len(), 1);
}
