//! `openflux factors` against a triangle solved by hand, and an outage that
//! splits the network.

use std::process::{Command, Output};

/// Three equal lines in a triangle, and a radial line to bus 40.
const CASE: &str = "function mpc = triangle
mpc.version = '2';
mpc.baseMVA = 100;
mpc.bus = [
 10 3 0 0 0 0 1 1 0 110 1 1.1 0.9;
 20 1 50 0 0 0 1 1 0 110 1 1.1 0.9;
 30 1 0 0 0 0 1 1 0 110 1 1.1 0.9;
 40 1 10 0 0 0 1 1 0 110 1 1.1 0.9;
];
mpc.gen = [
 10 60 0 100 -100 1 100 1 200 0;
];
mpc.branch = [
 10 20 0 0.1 0 0 0 0 0 0 1 -360 360;
 20 30 0 0.1 0 0 0 0 0 0 1 -360 360;
 10 30 0 0.1 0 0 0 0 0 0 1 -360 360;
 30 40 0 0.1 0 0 0 0 0 0 1 -360 360;
];
";

fn factors(name: &str, args: &[&str]) -> Output {
    let path =
        std::env::temp_dir().join(format!("openflux-factors-{}-{name}.m", std::process::id()));
    std::fs::write(&path, CASE).unwrap();
    let out = Command::new(env!("CARGO_BIN_EXE_openflux"))
        .arg("factors")
        .arg(&path)
        .args(args)
        .output()
        .expect("the openflux binary runs");
    std::fs::remove_file(&path).unwrap();
    out
}

/// The header, and the cells of every row; `None` is an empty cell.
fn table(name: &str, args: &[&str]) -> (String, Vec<Vec<Option<f64>>>) {
    let out = factors(name, args);
    assert!(out.status.success());
    let text = String::from_utf8(out.stdout).unwrap();
    let mut lines = text.lines();
    let header = lines.next().unwrap().to_owned();
    let cell = |c: &str| (!c.is_empty()).then(|| c.parse().unwrap());
    (
        header,
        lines.map(|l| l.split(',').map(cell).collect()).collect(),
    )
}

fn check(got: &[Vec<Option<f64>>], want: &[[Option<f64>; 7]]) {
    assert_eq!(got.len(), want.len());
    for (got, want) in got.iter().zip(want) {
        assert_eq!(got.len(), want.len());
        for (g, w) in got.iter().zip(want) {
            match (g, w) {
                (Some(g), Some(w)) => assert!((g - w).abs() < 1e-12, "{got:?}"),
                _ => assert_eq!(g, w, "{got:?}"),
            }
        }
    }
}

#[test]
fn transfer_factors_have_a_column_per_bus_number() {
    let (header, rows) = table("ptdf", &["--ptdf"]);
    assert_eq!(header, "branch,from,to,10,20,30,40");
    let t = |n: f64| Some(n / 3.0);
    let n = Some;
    check(
        &rows,
        &[
            [n(1.0), n(10.0), n(20.0), t(0.0), t(-2.0), t(-1.0), t(-1.0)],
            [n(2.0), n(20.0), n(30.0), t(0.0), t(1.0), t(-1.0), t(-1.0)],
            [n(3.0), n(10.0), n(30.0), t(0.0), t(-1.0), t(-2.0), t(-2.0)],
            [n(4.0), n(30.0), n(40.0), t(0.0), t(0.0), t(0.0), t(-3.0)],
        ],
    );
}

#[test]
fn outage_factors_are_empty_where_the_network_splits() {
    let (header, rows) = table("lodf", &["--lodf"]);
    assert_eq!(header, "branch,from,to,1,2,3,4");
    let n = Some;
    check(
        &rows,
        &[
            [n(1.0), n(10.0), n(20.0), n(-1.0), n(-1.0), n(1.0), None],
            [n(2.0), n(20.0), n(30.0), n(-1.0), n(-1.0), n(1.0), None],
            [n(3.0), n(10.0), n(30.0), n(1.0), n(1.0), n(-1.0), None],
            [n(4.0), n(30.0), n(40.0), n(0.0), n(0.0), n(0.0), None],
        ],
    );
}

#[test]
fn one_table_at_a_time() {
    assert!(!factors("none", &[]).status.success());
    assert!(!factors("both", &["--ptdf", "--lodf"]).status.success());
}
