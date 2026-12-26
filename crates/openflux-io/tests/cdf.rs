//! Import of the IEEE Common Data Format, with an invented network.

use openflux_core::{BranchKind, BusKind, Network};
use openflux_io::{Import, IoError, import_text};

/// Columns as in the format: a remote bus, numbers that touch, an empty field, and a wrong count of items.
const CASE: &str = "\
TAPE
 26/12/26 OPENFLUX TESTS         50.0 2026 W FOUR INVENTED BUSES
BUS DATA FOLLOWS                            99 ITEMS
   1 North  HV     1  1  3 1.0400   0.00     0.00     0.00    61.00    5.00  110.00 1.0400    0.00    0.00  0.0000  0.0000    0    1
   2 West   HV     1  2  2 1.0100  -1.00    20.00    10.00    30.00    7.00  110.00 1.0200   40.00  -10.00  0.0000  0.0000    3    2
   3               1  2  0 0.9900  -3.00    60.00    20.00     0.00    0.00  110.00 0.0000    0.00    0.00  0.0100  0.0500    0    3
9004 South  LV     1  2  1 0.9800  -4.00-10000.00-10000.00     0.00   -2.00   20.00 0.0000    1.05    0.95  0.0000  0.0000    0    4
-999
BRANCH DATA FOLLOWS                         99 ITEMS
   1    2  1  1 1 0  0.010000  0.100000   0.02000   100   110   120    0 0  0.0000    0.00 0.0000 0.0000 .00000  0.0000 0.0000     1
   1    3  1  1 1 0  0.010000  0.100000   0.02000     0     0     0    0 0  0.0000    0.00 0.0000 0.0000 .00000  0.0000 0.0000     2
   1    3  1  1 2 0  0.000000  0.000000   0.00000     0     0     0    0 0  0.0000    0.00 0.0000 0.0000 .00000  0.0000 0.0000     3
   3 9004  1  1 1 2  0.000000  0.200000   0.00000     0     0     0    3    0.9800    0.00 0.90431.10435 .00400  0.9900 1.0100     4
   2 9004  1  1 1 4  0.000000  0.200000   0.00000     0     0     0    0 0  1.0000  -11.40 -15.00   0.00   0.30    80.0   85.0     5
-999
END OF DATA
";

fn read(text: &str) -> Import {
    import_text(text, "folder/ieee4cdf.txt").unwrap()
}

fn error(text: &str) -> (usize, String) {
    match import_text(text, "x.cdf").unwrap_err() {
        IoError::Parse { line, message } => (line, message),
        other => panic!("{other}"),
    }
}

fn branch_values(net: &Network) -> Vec<(f64, f64, BranchKind)> {
    let branches = net.branches().iter();
    branches
        .map(|b| (b.tap_ratio, b.phase_shift_rad.to_degrees(), b.kind))
        .collect()
}

#[test]
fn every_field_comes_from_its_columns() {
    let net = read(CASE).network;
    assert_eq!(
        (net.name.as_str(), net.base_mva()),
        ("FOUR INVENTED BUSES", 50.0)
    );
    let kinds: Vec<_> = net
        .buses()
        .iter()
        .map(|b| (b.external_id, b.kind))
        .collect();
    use BusKind::{Pq, Pv, Slack};
    assert_eq!(kinds, [(1, Slack), (2, Pv), (3, Pq), (9004, Pq)]);
    let west = &net.buses()[1];
    assert_eq!(
        (west.name.as_deref(), west.base_kv),
        (Some("West   HV"), 110.0)
    );
    assert_eq!((west.area, west.zone, west.vm_init_pu), (1, 2, 1.01));
    assert_eq!(net.buses()[2].name, None);
    // Demand is in MW, shunts are per unit on the base of the case.
    assert_eq!((net.loads()[1].p_pu, net.loads()[1].q_pu), (1.2, 0.4));
    assert_eq!((net.loads()[2].p_pu, net.loads()[2].q_pu), (-200.0, -200.0));
    assert_eq!((net.shunts()[0].g_pu, net.shunts()[0].b_pu), (0.01, 0.05));

    let g = net.generators();
    assert_eq!(g.len(), 3);
    assert_eq!(
        (g[1].vm_setpoint_pu, g[1].q_max_pu, g[1].q_min_pu),
        (1.02, 0.8, -0.2)
    );
    // No limits are given for the first, and the last only injects.
    assert_eq!((g[0].q_max_pu, g[2].q_pu), (9999.0 / 50.0, -0.04));

    use BranchKind::{Line, Transformer};
    let expected = [
        (1.0, 0.0, Line),
        (1.0, 0.0, Line),
        (1.0, 0.0, Line),
        (0.98, 0.0, Transformer),
        (1.0, -11.4, Transformer),
    ];
    assert_eq!(branch_values(&net), expected);
    let first = &net.branches()[0];
    assert_eq!(
        (first.rate_a_mva, first.rate_b_mva, first.rate_c_mva),
        (Some(100.0), Some(110.0), Some(120.0))
    );
    assert_eq!(net.branches()[2].id.unwrap().as_str(), "2");
}

#[test]
fn the_notes_say_what_differs() {
    let notes = read(CASE).notes;
    for (part, item) in [
        ("hold their desired voltage", "bus 2 (1.02 and 1.01 pu)"),
        ("regulate another bus", "bus 2 for bus 3"),
        ("change their tap", ": 3-9004"),
        ("control a flow", ": 2-9004"),
        ("without impedance", ": 1-3"),
    ] {
        assert!(
            notes.iter().any(|n| n.contains(part) && n.ends_with(item)),
            "{part}: {notes:?}"
        );
    }
    assert_eq!(notes.len(), 5);
}

#[test]
fn numbers_out_of_their_columns_are_taken_in_order_if_none_is_missing() {
    let line = "   1    2  1  1 1 0  0.010000  0.100000   0.02000   100   110   120    0 0  0.0000    0.00 0.0000 0.0000 .00000  0.0000 0.0000     1";
    let moved = CASE.replace(
        line,
        "1 2 1 1 1 0 0.01 0.1 0.02 100 110 120 0 0 0.95 -11.4 0 0 0 0 0",
    );
    assert_ne!(moved, CASE);
    assert_eq!(
        branch_values(&read(&moved).network)[0],
        (0.95, -11.4, BranchKind::Transformer)
    );

    let (line, message) = error(&CASE.replace(
        line,
        "1 2 1 1 1 0 0.01 0.1 0.02 100 110 120 0 0.95 3 0 0 0 0 0",
    ));
    assert!(
        line == 10 && message.contains("20 of the 21 fields"),
        "{line}: {message}"
    );
}

#[test]
fn errors_name_the_line() {
    let (line, message) = error(&CASE.replace("   2 9004", "   2 9005"));
    assert_eq!(
        (line, message.as_str()),
        (14, "Z bus number is 9005, and there is no such bus")
    );
    let (line, message) = error(&CASE.replace("9004 South", "9O04 South"));
    assert!(line == 7 && message.contains("bus number"), "{message}");
    let (line, message) = error(&CASE.replace(" 50.0 2026", "      2026"));
    assert!(line == 2 && message.contains("MVA base"), "{message}");
    let (_, message) = error(&CASE.replace("BRANCH DATA", "LINE DATA"));
    assert!(message.contains("BRANCH DATA FOLLOW"), "{message}");
    // Other text files are not mistaken for one.
    assert!(matches!(
        import_text("BUS DATA", "x.txt"),
        Err(IoError::Unsupported(_))
    ));
}

#[test]
fn a_file_that_is_cut_off_has_a_note() {
    let cut = "stops before its last section";
    let noted = |text: &str| read(text).notes.iter().any(|n| n.contains(cut));
    assert!(!noted(CASE));
    let line = CASE.find("   3 9004  1  1 1 2").unwrap();
    assert_eq!(read(&CASE[..line]).network.branches().len(), 3);
    assert!(noted(&CASE[..line]) && noted(&CASE[..line + 40]));
}
