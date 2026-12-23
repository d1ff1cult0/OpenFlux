//! PSS/E files of another project against its MATPOWER files and its solutions.

use std::path::PathBuf;

use openflux_core::Network;
use openflux_io::{Import, import_network};
use openflux_solver::{AcOptions, solve_ac};

fn read(file: &str) -> Import {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/data/powermodels");
    import_network(&dir.join(file)).unwrap()
}

/// Bus number, voltage magnitude (pu) and angle (degrees).
fn solve(net: &Network) -> Vec<(u64, f64, f64)> {
    let solution = solve_ac(net, &AcOptions::default()).unwrap();
    net.buses()
        .iter()
        .zip(solution.vm_pu.iter().zip(&solution.va_rad))
        .map(|(b, (vm, va))| (b.external_id, *vm, va.to_degrees()))
        .collect()
}

#[test]
fn raw_and_matpower_files_of_a_network_have_the_same_solution() {
    for case in ["case24", "case30"] {
        let raw = read(&format!("{case}.raw"));
        assert!(raw.notes.is_empty(), "{:?}", raw.notes);
        // Only case24 has different ratings A, B and C.
        let more = raw.network.branches().iter();
        let more = more.filter(|b| b.rate_b_mva > b.rate_a_mva).count();
        assert_eq!(more > 0, case == "case24");
        let (a, b) = (
            solve(&raw.network),
            solve(&read(&format!("{case}.m")).network),
        );
        assert_eq!(a.len(), b.len());
        for ((id, vm, va), (id_m, vm_m, va_m)) in a.into_iter().zip(b) {
            assert_eq!(id, id_m);
            // The files give their numbers with five or more digits.
            assert!((vm - vm_m).abs() < 1e-6, "{case} bus {id}: {vm} {vm_m}");
            assert!((va - va_m).abs() < 1e-4, "{case} bus {id}: {va} {va_m}");
        }
    }
}

/// Voltages from PowerModels' tests, `test/psse.jl`, which round to about four digits.
#[test]
fn three_winding_transformers_match_powermodels() {
    let expected = [
        (
            "three_winding_test.raw",
            vec![
                (1001, 1.0980, 0.0135f64.to_degrees()),
                (1002, 1.0, 0.0),
                (1003, 1.0, 0.0382f64.to_degrees()),
            ],
        ),
        (
            "three_winding_mag_test.raw",
            vec![
                (1001, 1.0965, 2.2347),
                (1002, 1.0, 0.0),
                (1003, 1.0, 5.9858),
            ],
        ),
    ];
    for (file, buses) in expected {
        let solved = solve(&read(file).network);
        for (id, vm, va) in buses {
            let got = solved.iter().find(|b| b.0 == id).unwrap();
            assert!((got.1 - vm).abs() < 5e-4, "{file}: {got:?}, {vm}");
            assert!((got.2 - va).abs() < 6e-3, "{file}: {got:?}, {va}");
        }
    }
}
