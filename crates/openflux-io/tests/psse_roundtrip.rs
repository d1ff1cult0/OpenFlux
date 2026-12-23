//! A network written as a PSS/E RAW file and read again has the same power flow.

use std::path::{Path, PathBuf};

use openflux_core::{
    Branch, BranchKind, Bus, BusKind, Generator, Load, Network, Shunt, VoltageShares,
};
use openflux_io::psse_writer::to_psse;
use openflux_io::{import_text, load_network};
use openflux_solver::{AcOptions, solve_ac};

/// Writes and reads the network, and compares the solutions bus by bus.
/// Returns the notes, and whether there was a solution to compare.
fn check(net: &Network, name: &str) -> (Vec<String>, bool) {
    let (text, notes) = to_psse(net, "").unwrap();
    let back = import_text(&text, "x.raw").unwrap();
    // Two equal reactive limits are worth a note, in a file from here as well.
    let others: Vec<_> = back
        .notes
        .iter()
        .filter(|n| !n.contains("equal reactive limits"))
        .collect();
    assert_eq!(others, [""; 0], "{name}");
    let back = back.network;
    let places = |net: &Network| {
        let places = net.buses().iter().map(|b| (b.area.max(1), b.zone.max(1)));
        places.collect::<Vec<_>>()
    };
    assert_eq!(places(net), places(&back), "{name}");
    assert_eq!(net.buses().len(), back.buses().len(), "{name}");
    assert_eq!(net.branches().len(), back.branches().len(), "{name}");
    let ratings = |net: &Network| {
        let ratings = net.branches().iter();
        let ratings = ratings.map(|b| [b.rate_a_mva, b.rate_b_mva, b.rate_c_mva]);
        let mut ratings: Vec<_> = ratings.map(|r| r.map(Option::unwrap_or_default)).collect();
        // Lines come before transformers in the file.
        ratings.sort_by(|a, b| a.partial_cmp(b).unwrap());
        ratings
    };
    assert_eq!(ratings(net), ratings(&back), "{name}");
    let solve = |net| solve_ac(net, &AcOptions::default());
    let solved = match (solve(net), solve(&back)) {
        (Ok(a), Ok(b)) => {
            let largest = |a: &[f64], b: &[f64]| {
                let pairs = a.iter().zip(b);
                pairs.map(|(x, y)| (x - y).abs()).fold(0.0, f64::max)
            };
            assert!(largest(&a.vm_pu, &b.vm_pu) < 1e-9, "{name}");
            assert!(largest(&a.va_rad, &b.va_rad) < 1e-9, "{name}");
            true
        }
        (Err(_), Err(_)) => false,
        (a, b) => panic!("{name}: {:?} and {:?}", a.err(), b.err()),
    };
    (notes, solved)
}

#[test]
fn every_corpus_case_has_the_same_power_flow_after_a_psse_round_trip() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation");
    let corpus: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(root.join("corpus.json")).unwrap()).unwrap();
    let mut solved = 0;
    for case in corpus["cases"].as_array().unwrap() {
        let path = root.join(case["path"].as_str().unwrap());
        let net = load_network(&path).unwrap();
        let (notes, ok) = check(&net, &path.display().to_string());
        println!("{} {ok} {notes:?}", path.display());
        solved += usize::from(ok);
    }
    assert!(solved > 20, "{solved}");
}

/// The same file in version 30: the shunts are part of the buses.
fn as_version_30(text: &str) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let at = |name: &str| {
        lines
            .iter()
            .position(|l| l.starts_with("0 / END OF") && l.contains(&format!("END OF {name} DATA")))
            .unwrap()
    };
    let (bus, load, shunt) = (at("BUS"), at("LOAD"), at("FIXED SHUNT"));
    let fields = |l: &str| l.split(", ").map(str::to_owned).collect::<Vec<_>>();
    let mut total = std::collections::HashMap::<String, [f64; 2]>::new();
    for f in lines[load + 1..shunt].iter().map(|l| fields(l)) {
        if f[2] == "1" {
            let sum = total.entry(f[0].clone()).or_default();
            sum[0] += f[3].parse::<f64>().unwrap();
            sum[1] += f[4].parse::<f64>().unwrap();
        }
    }
    let mut out = lines[0].replacen(", 33, 0, 0, 60.0 / Written", " / PSS/E-30.3", 1);
    out += &format!("\n{}\n{}\n", lines[1], lines[2]);
    for l in &lines[3..bus] {
        // A name has blanks but no commas here.
        let f = fields(l);
        let [g, b] = total.get(&f[0]).copied().unwrap_or_default();
        let start = f[..4].join(", ");
        out += &format!(
            "{start}, {g:?}, {b:?}, {}, {}, {}, {}, {}\n",
            f[4], f[5], f[7], f[8], f[6]
        );
    }
    for l in lines[bus..load]
        .iter()
        .chain(["0 / END OF LOAD DATA, BEGIN GENERATOR DATA"].iter())
    {
        out += &format!("{l}\n");
    }
    for l in &lines[shunt + 1..at("TRANSFORMER")] {
        out += &format!("{l}\n");
    }
    // The sections that follow, in the order of this version; all are empty.
    let names = [
        "TRANSFORMER",
        "AREA",
        "TWO-TERMINAL DC",
        "VSC DC LINE",
        "SWITCHED SHUNT",
        "IMPEDANCE CORRECTION",
        "MULTI-TERMINAL DC",
        "MULTI-SECTION LINE",
        "ZONE",
        "INTER-AREA TRANSFER",
        "OWNER",
        "FACTS DEVICE",
    ];
    for (k, name) in names.iter().enumerate() {
        let next = names.get(k + 1).map(|n| format!(", BEGIN {n} DATA"));
        out += &format!("0 / END OF {name} DATA{}\n", next.unwrap_or_default());
    }
    out
}

#[test]
fn a_file_of_version_30_has_the_same_power_flow() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation/cases/pglib");
    for name in [
        "case14_ieee",
        "case24_ieee_rts",
        "case73_ieee_rts",
        "case118_ieee",
    ] {
        let net = load_network(&root.join(format!("pglib_opf_{name}.m"))).unwrap();
        let old = as_version_30(&to_psse(&net, "").unwrap().0);
        let back = import_text(&old, "x.raw").unwrap().network;
        let [a, b] = [&net, &back].map(|n| solve_ac(n, &AcOptions::default()).unwrap());
        for (x, y) in a.vm_pu.iter().zip(&b.vm_pu) {
            assert!((x - y).abs() < 1e-9, "{name}: {x} and {y}");
        }
        assert!((a.va_rad[1] - b.va_rad[1]).abs() < 1e-9);
        if let Ok(folder) = std::env::var("OPENFLUX_OLD_RAW") {
            std::fs::write(Path::new(&folder).join(format!("{name}.raw")), &old).unwrap();
        }
    }
}

#[test]
fn a_psse_file_survives_its_own_format() {
    let data = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/data/powermodels");
    let mut solved = 0;
    for name in ["case24.raw", "case30.raw", "three_winding_test.raw"] {
        let net = load_network(&data.join(name)).unwrap();
        solved += usize::from(check(&net, name).1);
    }
    assert!(solved > 1);
}

#[test]
fn everything_the_model_holds_is_written_or_reported() {
    let mut net = Network::new("all kinds\nof things", 50.0);
    let mut bus = |id, kind, name: &str| {
        let bus = Bus {
            name: Some(name.into()),
            ..Bus::new(id, kind, 110.0)
        };
        net.add_bus(bus).unwrap()
    };
    let a = bus(0, BusKind::Slack, "O'Brien");
    let b = bus(1, BusKind::Pq, "a name of more than twelve");
    let c = bus(2_000_000, BusKind::Pv, "Gen");
    net.add_branch(Branch::line(a, b, 0.01, 0.05, 0.02))
        .unwrap();
    net.add_branch(Branch {
        tap_ratio: 0.95,
        phase_shift_rad: 0.05,
        rate_a_mva: Some(80.0),
        rate_b_mva: Some(90.0),
        rate_c_mva: Some(95.0),
        ..Branch::line(b, a, 0.0, 0.08, 0.03)
    })
    .unwrap();
    net.add_branch(Branch {
        kind: BranchKind::Transformer,
        ..Branch::line(b, c, 0.0, 0.1, 0.0)
    })
    .unwrap();
    net.add_generator(Generator::new(a, 0.0, 1.02)).unwrap();
    // One that cannot hold its voltage, and one at a bus where it should.
    net.add_generator(Generator {
        q_pu: 0.05,
        ..Generator::new(b, 0.1, 1.0)
    })
    .unwrap();
    net.add_generator(Generator::new(c, 0.3, 1.01)).unwrap();
    net.add_load(Load {
        voltage: VoltageShares {
            z_p_percent: 40.0,
            i_p_percent: 30.0,
            z_q_percent: 100.0,
            i_q_percent: 0.0,
        },
        ..Load::new(b, 0.8, 0.4)
    })
    .unwrap();
    net.add_load(Load {
        in_service: false,
        ..Load::new(b, 9.0, 9.0)
    })
    .unwrap();
    net.add_shunt(Shunt::new(b, 0.01, 0.2)).unwrap();

    let (notes, solved) = check(&net, "all kinds");
    assert!(solved);
    assert_eq!(
        notes,
        [
            "gave other numbers to buses, as PSS/E allows 1 to 999997: 0 is now 2, 2000000 is now 3",
            "changed 2 bus names to at most 12 characters without accents and quotes",
            "wrote 1 generator at buses that do not hold their voltage as negative loads",
            "wrote the charging of 1 transformer as shunts at both buses, which stay when the transformer is taken out",
            "wrote 8 infinite limits of generators as 9999 MW or Mvar, which PSS/E takes for no limit",
        ]
    );
    let (text, _) = to_psse(&net, "Source: a test\nmore").unwrap();
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines[1..3], ["all kindsof things", "Source: a test"]);
    // Parallel branches have identifiers of their own, also between a line and a transformer.
    assert!(text.contains("\n2, 1, '1 ', 0.01, 0.05, 0.02, "));
    assert!(text.contains("\n1, 2, 0, '2 ', 1, 1, 1, "));
}

#[test]
fn many_elements_at_a_bus_have_different_identifiers() {
    let mut net = Network::new("many", 100.0);
    let a = net.add_bus(Bus::new(1, BusKind::Slack, 10.0)).unwrap();
    for _ in 0..1035 {
        net.add_load(Load::new(a, 0.1, 0.0)).unwrap();
    }
    let (text, _) = to_psse(&net, "").unwrap();
    let ids: std::collections::HashSet<&str> = text
        .lines()
        .filter(|l| l.ends_with(", 1, 1, 0"))
        .map(|l| l.split(", ").nth(1).unwrap())
        .collect();
    assert_eq!(ids.len(), 1035);
    assert!(ids.contains("'99'") && ids.contains("'A0'") && ids.contains("'ZZ'"));
    net.add_load(Load::new(a, 0.1, 0.0)).unwrap();
    assert!(to_psse(&net, "").is_err());
}

/// What contingency, monitor and dynamics files refer to stays as it is.
#[test]
fn a_raw_file_keeps_its_areas_and_identifiers() {
    let text = "0, 100.0, 33, 0, 0, 50.0\ntitle\n\n\
        1,'SLACK',220,3,7,12,1,1.0,0\n2,'B',220,1,7,3,1,1.0,0\n3,'C',220,2,4,3,1,1.0,0\n0\n\
        2,'AB',1,7,3,30,10,5,2\n2,'2',1,7,3,10,0\n2,'1',0,7,3,10,0\n0\n0\n\
        1,'G',0,0,99,-99\n3,'2',10,0,99,-99\n3,'1',20,0,99,-99\n0\n\
        1,2,'2',0.01,0.1,0\n1,2,'N',0.01,0.1,0\n2,1,'1',0.01,0.1,0\n0\n\
        2,3,0,'T1',1,1,1\n0,0.1,100\n1,0\n1,0\n0\nQ\n";
    let net = import_text(text, "x.raw").unwrap().network;
    assert_eq!(net.frequency_hz, Some(50.0));
    let (written, notes) = to_psse(&net, "").unwrap();
    assert!(notes.is_empty(), "{notes:?}");
    assert!(written.starts_with("0, 100.0, 33, 0, 0, 50.0 "));
    // One record for the load that is read as constant power and constant current.
    assert!(
        written.contains("\n2, 'AB', 1, 7, 3, 30.0, 10.0, 5.0, 2.0, 0.0, 0.0,"),
        "{written}"
    );
    let back = import_text(&written, "x.raw").unwrap().network;
    let ids = |net: &Network| {
        let text = |id: Option<openflux_core::ElementId>| id.unwrap().as_str().to_owned();
        let loads = net.loads().iter().map(|l| (l.bus, text(l.id)));
        let generators = net.generators().iter().map(|g| (g.bus, text(g.id)));
        let branches = net.branches().iter().map(|b| (b.from, text(b.id)));
        loads.chain(generators).chain(branches).collect::<Vec<_>>()
    };
    assert_eq!(ids(&net), ids(&back));
    check(&net, "x");

    // A new line gets a free number, and a repeated one another number.
    let mut more = net.clone();
    let added = more.branches()[0].clone();
    more.add_branch(added).unwrap();
    more.add_branch(Branch {
        id: None,
        ..more.branches()[0].clone()
    })
    .unwrap();
    let (written, notes) = to_psse(&more, "").unwrap();
    assert!(
        notes[0].starts_with("gave another identifier to 1 element"),
        "{notes:?}"
    );
    let back = import_text(&written, "x.raw").unwrap().network;
    let lines = back
        .branches()
        .iter()
        .filter(|b| b.kind == BranchKind::Line);
    let lines: Vec<_> = lines.map(|b| b.id.unwrap().as_str().to_owned()).collect();
    assert_eq!(lines, ["2", "N", "1", "3", "4"]);
}
