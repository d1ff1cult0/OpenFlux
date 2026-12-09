//! Maximum loading against the oracle values (load and generator P scaled by
//! 1 + λ), computed by maximising λ subject to the PYPOWER power-flow
//! equations and confirmed by bisection with PYPOWER newtonpf (agreement
//! better than 1e-9). Temporary home until the `references/cpf/` set exists
//! (backlog `continuation-power-flow`).

use std::path::PathBuf;

#[test]
fn maximum_loading_matches_the_oracle() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation/cases/pglib");
    for (case, reference) in [
        ("pglib_opf_case14_ieee.m", 2.642_559_874_7),
        ("pglib_opf_case30_ieee.m", 1.747_922_767_9),
        ("pglib_opf_case118_ieee.m", 1.043_027_528_0),
    ] {
        let net = openflux_io::load_network(&root.join(case)).unwrap();
        let sol = openflux_solver::solve_cpf(
            &net,
            &openflux_solver::CpfOptions {
                tolerance_pu: 1e-10,
                ..Default::default()
            },
        )
        .unwrap();
        assert!(
            (sol.lambda_max - reference).abs() < 1e-6,
            "{case}: {} vs {reference}",
            sol.lambda_max
        );
    }
}
