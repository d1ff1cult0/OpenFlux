//! `openflux capacity` agrees with the request API, and its answers with power flows
//! of networks that contain the addition.

use std::path::PathBuf;
use std::process::{Command, Output};

use openflux_core::{BranchId, Load, Network};
use openflux_io::capacity::handle_capacity_json;
use openflux_io::json::to_json_string;
use openflux_io::results::branch_loading_percent;
use openflux_solver::{AcOptions, solve_ac};
use serde_json::{Value, json};

fn case(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../validation/cases/pglib")
        .join(name)
}

fn capacity(case: &PathBuf, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_openflux"))
        .arg("capacity")
        .arg(case)
        .args(args)
        .output()
        .expect("the openflux binary runs")
}

fn api(net: &Network, rest: &str) -> Value {
    let text = to_json_string(net);
    let request = format!(r#"{{"network":{text}{rest}}}"#);
    serde_json::from_str(&handle_capacity_json(&request, 1)).unwrap()
}

/// The loading of every branch beyond 100 %, and the voltage of every bus (pu) below and above its
/// range, each with a margin for rounding and the growth allowed where it is positive already.
fn state(net: &Network) -> Vec<(f64, f64, f64)> {
    let sol = solve_ac(net, &AcOptions::default()).expect("a solution");
    let loading = |k| branch_loading_percent(net, &sol, k).unwrap_or(0.0) - 100.0;
    let buses = net.buses().iter().zip(&sol.vm_pu);
    let voltages = buses.flat_map(|(b, v)| [b.vm_min_pu - v, v - b.vm_max_pu]);
    (0..net.branches().len())
        .map(|k| (loading(k), 1e-6, 5.0))
        .chain(voltages.map(|v| (v, 2e-9, 0.005)))
        .collect()
}

fn violated(now: &[(f64, f64, f64)], was: &[(f64, f64, f64)]) -> bool {
    now.iter().zip(was).any(|(now, was)| {
        let allowed = if was.0 > was.1 { was.0 + was.2 } else { 0.0 };
        now.0 > allowed + now.1
    })
}

#[test]
fn command_and_api_agree_for_any_number_of_threads() {
    let path = case("pglib_opf_case14_ieee.m");
    let net = openflux_io::load_network(&path).unwrap();
    for (args, rest) in [
        (vec![], ""),
        (
            vec!["--load", "--n-1", "--balance", "share", "--q-per-p", "0.2"],
            r#","direction":"load","outages":"branches","balance":"share","q_per_p":0.2"#,
        ),
    ] {
        let out = capacity(&path, &[&args[..], &["--format", "json"]].concat());
        assert!(out.status.success());
        let cli: Value = serde_json::from_slice(&out.stdout).expect("JSON on standard output");
        assert_eq!(cli, api(&net, rest));
        assert_eq!(cli["status"], "converged");
        assert_eq!(cli["buses"].as_array().unwrap().len(), 14);
    }
}

/// Every answer keeps the limits, and a little more violates the one it names.
#[test]
fn answers_hold_in_separate_power_flows() {
    let net = openflux_io::load_network(&case("pglib_opf_case14_ieee.m")).unwrap();
    for (direction, sign) in [("generation", -1.0), ("load", 1.0)] {
        let doc = api(
            &net,
            &format!(r#","direction":"{direction}","outages":"branches","q_per_p":0.3"#),
        );
        let outages = doc["outages"].as_array().unwrap();
        let mut limited = 0;
        for row in doc["buses"].as_array().unwrap() {
            let kind = row["limit"]["kind"].as_str().unwrap_or("none");
            if !["loading", "voltage"].contains(&kind) {
                continue;
            }
            limited += 1;
            let mut without = net.clone();
            if let Some(k) = row["outage"].as_u64() {
                for b in outages[k as usize - 1]["branches"].as_array().unwrap() {
                    let b = BranchId::new(b.as_u64().unwrap() as usize - 1);
                    without.branch_mut(b).in_service = false;
                }
            }
            let bus = net
                .bus_by_external_id(row["bus"].as_u64().unwrap())
                .unwrap();
            let mw = row["max_mw"].as_f64().unwrap();
            let with = |mw: f64| {
                let mut net = without.clone();
                let p = sign * mw / net.base_mva();
                net.add_load(Load::new(bus, p, 0.3 * p)).unwrap();
                state(&net)
            };
            let before = state(&without);
            assert!(!violated(&with(mw), &before), "{row}");
            assert!(violated(&with(mw * 1.0011 + 0.003), &before), "{row}");
        }
        assert!(limited >= 9, "{direction}: {limited}");
    }
}

/// One line without resistance, where the answers have a closed form.
fn two_buses(rating: Option<f64>) -> Value {
    let doc = json!({
        "format": "openflux.network", "version": 0, "name": "two buses", "base_mva": 100,
        "buses": [
            {"id": 1, "kind": "slack", "base_kv": 110, "vm_min_pu": 0.9, "vm_max_pu": 1.1},
            {"id": 2, "kind": "pq", "base_kv": 110, "vm_min_pu": 0.9, "vm_max_pu": 1.1},
        ],
        "branches": [{"from": 1, "to": 2, "r_pu": 0.0, "x_pu": 0.1, "rate_a_mva": rating}],
        "generators": [{"bus": 1, "p_mw": 0, "p_min_mw": -9999, "p_max_mw": 9999}],
        "loads": [], "shunts": [],
    });
    let request = |extra: Value| {
        let mut r = json!({"network": doc, "buses": [2], "max_mw": 1000});
        r.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        serde_json::from_str::<Value>(&handle_capacity_json(&r.to_string(), 1)).unwrap()
    };
    json!([
        request(json!({"direction": "load"})),
        request(json!({"direction": "load", "outages": "branches"})),
    ])
}

#[test]
fn two_buses_match_the_closed_form() {
    let near = |row: &Value, exact: f64| {
        let mw = row["max_mw"].as_f64().unwrap();
        assert!(mw <= exact && mw > exact * 0.9985, "{mw} for {exact}");
    };
    // Without reactive load, V2 = cos d and P = V2 sin d / x.
    let doc = two_buses(None);
    let row = &doc[0]["buses"][0];
    near(row, 100.0 * 0.9 * 0.19_f64.sqrt() / 0.1);
    assert_eq!(row["limit"]["kind"], "voltage");
    assert_eq!(row["limit"]["bus"], 2);
    // The sending end carries sin d / x.
    let doc = two_buses(Some(200.0));
    let row = &doc[0]["buses"][0];
    near(row, 200.0 * (1.0 - 0.04_f64).sqrt());
    assert_eq!(row["limit"], json!({"kind": "loading", "branch": 1}));
    // The outage of the only line cuts the bus off, which sets no limit.
    assert_eq!(&doc[1]["buses"][0], row);
}

/// A voltage that is too low already may get a little lower, not any lower.
#[test]
fn a_voltage_outside_its_range_does_not_lift_the_limit() {
    let line = |load: f64| {
        json!({
            "direction": "load", "buses": [2], "max_mw": 1000,
            "network": {
                "format": "openflux.network", "version": 0, "name": "low", "base_mva": 100,
                "buses": [
                    {"id": 1, "kind": "slack", "base_kv": 110, "vm_min_pu": 0.9, "vm_max_pu": 1.1},
                    {"id": 2, "kind": "pq", "base_kv": 110, "vm_min_pu": 0.99, "vm_max_pu": 1.1},
                ],
                "branches": [{"from": 1, "to": 2, "r_pu": 0.0, "x_pu": 0.1}],
                "generators": [{"bus": 1, "p_mw": 0, "p_min_mw": -9999, "p_max_mw": 9999}],
                "loads": [{"bus": 2, "p_mw": load, "q_mvar": 0}], "shunts": [],
            },
        })
    };
    // P = V2 sqrt(1 - V2^2) / x, as in the closed form above.
    let load = |vm: f64| 100.0 * vm * (1.0 - vm * vm).sqrt() / 0.1;
    let doc = handle_capacity_json(&line(load(0.98)).to_string(), 1);
    let row = &serde_json::from_str::<Value>(&doc).unwrap()["buses"][0];
    let (mw, exact) = (row["max_mw"].as_f64().unwrap(), load(0.975) - load(0.98));
    assert!(mw <= exact + 1e-6 && mw > exact - 0.2, "{mw} for {exact}");
    assert_eq!(row["limit"]["kind"], "voltage");
}

#[test]
fn bad_requests_are_refused() {
    let net = openflux_io::load_network(&case("pglib_opf_case14_ieee.m")).unwrap();
    for (rest, message) in [
        (r#","direction":"both""#, "unknown direction"),
        (r#","balance":"magic""#, "unknown balance"),
        (r#","buses":[99]"#, "there is no bus 99"),
        (r#","max_mw":0"#, "max_mw must be"),
        (r#","overload_percent":-1"#, "overload_percent must be"),
        (r#","outages":"everything""#, "outages"),
        (r#","typo":1"#, "unknown field"),
    ] {
        let doc = api(&net, rest);
        assert_eq!(doc["status"], "bad_request", "{rest}");
        let text = doc["error"]["message"].as_str().unwrap();
        assert!(text.contains(message), "{text}");
    }
    let path = case("pglib_opf_case14_ieee.m");
    let out = capacity(&path, &["--buses", "3,99"]);
    assert_eq!(out.status.code(), Some(2));
}

#[test]
fn csv_and_summary_name_the_limits() {
    let path = case("pglib_opf_case14_ieee.m");
    let out = capacity(&path, &["--load", "--buses", "14,12", "--format", "csv"]);
    let csv = String::from_utf8(out.stdout).unwrap();
    let lines: Vec<&str> = csv.lines().collect();
    assert_eq!(lines[0], "bus,max_mw,limit,outage");
    assert!(lines[1].starts_with("14,") && lines[1].contains("voltage at 14"));
    assert!(lines[2].starts_with("12,"));
    assert_eq!(lines.len(), 3);
    let out = capacity(&path, &["--load", "--n-1", "--top", "3"]);
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("after 20 outages"), "{text}");
    let row = |l: &str| l.contains("voltage at 4 (0.940 pu)") && l.ends_with("  1-2");
    assert!(text.lines().any(row), "{text}");
}
