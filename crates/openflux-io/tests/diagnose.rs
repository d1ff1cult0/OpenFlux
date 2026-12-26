//! The 14-bus network broken in several ways, and what the diagnosis says.

use openflux_core::{BranchId, BusId, BusKind, GenId, Generator, LoadId, Network};
use openflux_io::diagnosis::{handle_diagnosis_json, run_diagnosis};
use openflux_io::examples;
use openflux_solver::{
    AcOptions, CpfOptions, Initialization, Remedy, diagnose, solve_ac, solve_cpf,
};
use serde_json::{Value, json};

fn example(name: &str) -> Network {
    examples::open(std::path::Path::new(name)).unwrap().network
}

/// The 14-bus network after `change`, and the codes of what is found.
fn broken(change: impl FnOnce(&mut Network)) -> (Value, Vec<String>) {
    let mut net = example("example:ieee14");
    change(&mut net);
    let doc = run_diagnosis(&net, &AcOptions::default()).0;
    let codes = |v: &Value| v["code"].as_str().unwrap().to_owned();
    let found = doc["findings"].as_array().unwrap().iter().map(codes);
    let found = found.collect();
    (doc, found)
}

fn scale_loads(net: &mut Network, factor: f64) {
    for k in 0..net.loads().len() {
        let l = net.load_mut(LoadId::new(k));
        l.p_pu *= factor;
        l.q_pu *= factor;
    }
}

#[test]
fn nothing_is_said_about_a_network_that_converges() {
    let (doc, found) = broken(|_| ());
    assert_eq!(doc["status"], "converged");
    assert!(found.is_empty() && doc.get("error").is_none(), "{doc}");
}

#[test]
fn a_load_beyond_the_maximum_is_that_of_the_continuation() {
    let net = example("example:ieee14");
    let max = 1.0 + solve_cpf(&net, &CpfOptions::default()).unwrap().lambda_max;
    // Load and generation alike, so that the path is that of the continuation.
    let heavy = openflux_solver::cpf::scaled_network(&net, Default::default(), 2.0 * max - 1.0);
    let found = diagnose(&heavy, &AcOptions::default());
    assert!((found.loading_factor.unwrap() - 0.5).abs() < 1e-6);
    let codes: Vec<_> = found.findings.iter().map(|f| f.code).collect();
    assert_eq!(codes, ["too_much_load", "load_above_capacity"]);
    // Just below it there is nothing to find.
    let light = openflux_solver::cpf::scaled_network(&net, Default::default(), 0.99 * max - 1.0);
    let found = diagnose(&light, &AcOptions::default());
    assert!(found.result.is_ok() || found.findings[0].remedy == Some(Remedy::Start));
}

#[test]
fn one_load_in_the_wrong_unit_is_suspected() {
    let (doc, found) = broken(|n| n.load_mut(LoadId::new(3)).p_pu *= 1000.0);
    assert_eq!(
        found,
        ["too_much_load", "load_above_capacity", "large_load"]
    );
    let last = &doc["findings"][2];
    assert_eq!(last["certainty"], "suspected");
    assert_eq!(last["buses"], json!([5]));
}

#[test]
fn an_overload_is_not_ruled_out_because_it_is_enormous() {
    for name in ["example:ieee14", "example:epri39", "example:ieee118"] {
        let mut net = example(name);
        scale_loads(&mut net, 1000.0);
        let found = diagnose(&net, &AcOptions::default());
        assert_eq!(found.findings[0].code, "too_much_load", "{name}");
    }
}

#[test]
fn two_faults_are_found_together() {
    let (doc, found) = broken(|n| {
        n.load_mut(LoadId::new(3)).p_pu *= 1000.0;
        n.generator_mut(GenId::new(1)).vm_setpoint_pu = 132.0;
    });
    assert!(
        found.ends_with(&["large_load".into(), "voltage_set_point".into()]),
        "{found:?}"
    );
    assert!(
        doc.to_string()
            .contains("and the other changes in this list")
    );
}

#[test]
fn a_bus_without_supply_comes_with_its_load_and_open_branches() {
    let (doc, found) = broken(|n| {
        for k in 0..n.branches().len() {
            let b = &n.branches()[k];
            if [b.from, b.to].contains(&BusId::new(13)) {
                n.branch_mut(BranchId::new(k)).in_service = false;
            }
        }
    });
    assert_eq!(
        (doc["status"].as_str(), found),
        (Some("invalid_network"), vec!["no_supply".into()])
    );
    let f = &doc["findings"][0];
    assert_eq!(
        (&f["buses"], &f["branches"]),
        (&json!([14]), &json!([17, 20]))
    );
    assert!(f["message"].as_str().unwrap().contains("14.9 MW"));
}

#[test]
fn a_bad_start_comes_with_voltages_that_work() {
    let mut net = example("example:ieee14");
    let good = solve_ac(&net, &AcOptions::default()).unwrap();
    for i in 0..14 {
        net.update_bus(BusId::new(i), |b| {
            b.vm_init_pu = 0.5;
            b.va_init_rad = (i * 97) as f64;
        });
    }
    let found = diagnose(&net, &AcOptions::default());
    assert_eq!(found.findings.len(), 1);
    assert_eq!(found.findings[0].remedy, Some(Remedy::Start));
    let start = found.start.unwrap();
    for (a, b) in start.vm_pu.iter().zip(&good.vm_pu) {
        assert!((a - b).abs() < 1e-7);
    }
    for i in 0..14 {
        net.update_bus(BusId::new(i), |b| {
            (b.vm_init_pu, b.va_init_rad) = (start.vm_pu[i], start.va_rad[i]);
        });
    }
    let again = solve_ac(&net, &AcOptions::default()).unwrap();
    assert_eq!(again.convergence.iterations, 0);
}

#[test]
fn too_few_iterations_are_named() {
    let net = example("example:ieee14");
    let options = AcOptions {
        max_iterations: 1,
        initialization: Initialization::Flat,
        ..AcOptions::default()
    };
    assert_eq!(diagnose(&net, &options).findings[0].code, "iterations");
}

#[test]
fn a_tiny_impedance_is_found() {
    let (doc, found) = broken(|n| {
        let b = n.branch_mut(BranchId::new(6));
        (b.r_pu, b.x_pu) = (0.0, 1e-13);
    });
    assert_eq!(found, ["near_zero_impedance"], "{doc}");
    assert_eq!(doc["findings"][0]["branches"], json!([7]));
}

#[test]
fn reactive_limits_that_cannot_be_kept_are_the_reason() {
    let mut net = example("example:ieee14");
    scale_loads(&mut net, 2.5);
    let limits = AcOptions {
        enforce_q_limits: true,
        ..AcOptions::default()
    };
    assert!(solve_ac(&net, &AcOptions::default()).is_ok());
    let found = diagnose(&net, &limits);
    assert_eq!(found.findings.len(), 1);
    assert_eq!(found.findings[0].remedy, Some(Remedy::IgnoreReactiveLimits));
    assert!(found.findings[0].buses.contains(&BusId::new(1)));
}

#[test]
fn a_dispatch_that_leaves_all_to_the_slack_bus_is_the_reason() {
    let found = diagnose(&example("example:epri39"), &AcOptions::default());
    let codes: Vec<_> = found.findings.iter().map(|f| f.code).collect();
    assert_eq!(codes, ["generation_far_from_load"]);
    assert_eq!(found.findings[0].remedy, Some(Remedy::Balance));
}

#[test]
fn a_generator_in_the_wrong_unit_is_suspected() {
    let (doc, found) = broken(|n| {
        n.add_generator(Generator::new(BusId::new(13), 100.0, 1.0))
            .unwrap();
        assert_eq!(n.buses()[13].kind, BusKind::Pq);
    });
    assert!(found.contains(&"large_generation".into()), "{doc}");
}

#[test]
fn impedances_in_percent_are_suspected_only_with_real_voltages() {
    let mut net = example("example:epri39");
    for k in 0..net.branches().len() {
        let b = net.branch_mut(BranchId::new(k));
        (b.r_pu, b.x_pu) = (100.0 * b.r_pu, 100.0 * b.x_pu);
    }
    let codes = |net: &Network| -> Vec<&str> {
        let found = diagnose(net, &AcOptions::default()).findings;
        found.iter().map(|f| f.code).collect()
    };
    assert!(codes(&net).contains(&"all_impedances"));
    // The PGLib file of 14 buses says 1 kV everywhere, which says nothing about lengths.
    let mut net = example("example:ieee14");
    for k in 0..net.branches().len() {
        let b = net.branch_mut(BranchId::new(k));
        (b.r_pu, b.x_pu) = (100.0 * b.r_pu, 100.0 * b.x_pu);
    }
    assert_eq!(codes(&net), ["too_much_load"]);
}

#[test]
fn requests_are_checked_and_carry_their_options() {
    let net = openflux_io::json::to_json_string(&example("example:ieee14"));
    let run = |rest: &str| -> Value {
        serde_json::from_str(&handle_diagnosis_json(&format!(
            "{{\"network\":{net}{rest}}}"
        )))
        .unwrap()
    };
    let doc = run(r#","options":{"max_iterations":1,"flat_start":true}"#);
    assert_eq!(doc["format"], "openflux.diagnosis");
    assert_eq!(doc["status"], "not_converged");
    assert_eq!(doc["start"].as_array().unwrap().len(), 14);
    assert_eq!(doc["reproducibility"]["options"]["max_iterations"], 1);
    assert_eq!(run(r#","method":"dc""#)["status"], "bad_request");
    assert_eq!(
        run(r#","options":{"tolerance_pu":0}"#)["status"],
        "bad_request"
    );
}
