//! Continuation power flow over JSON: the `openflux.continuation-request` and
//! `openflux.continuation-result` documents, version 0.
//!
//! ```json
//! { "network": { ...openflux.network document... },
//!   "direction": "load_and_generation" | "load_only",
//!   "options": { "tolerance_pu": 1e-8, "max_iterations": 20, "flat_start": false } }
//! ```
//!
//! As with power-flow results, only `status: "converged"` documents carry
//! values; every other status carries an `error` object.

use serde::Deserialize;
use serde_json::{Value, json};

use openflux_core::{Issue, Network, validate};
use openflux_solver::{CpfDirection, CpfOptions, CpfSolution, Initialization, PowerFlowError};

use crate::api::reproducibility_record;
use crate::json::{NetworkDoc, from_doc};
use crate::results::{error_parts, issues_json, kind_str, solution_to_json};

/// Format identifier of the result document.
pub const FORMAT: &str = "openflux.continuation-result";
/// Current format version.
pub const VERSION: u32 = 0;
/// Method name in results and reproducibility records.
pub const METHOD: &str = "cpf-pseudo-arc-length";

/// Request options; every field is optional.
#[derive(Deserialize, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct ContinuationRequestOptions {
    /// Tolerance of the base case and of every corrector (pu). Default 1e-8.
    pub tolerance_pu: Option<f64>,
    /// Newton iteration limit of the base case and of each corrector.
    /// Default 20, capped at 100.
    pub max_iterations: Option<usize>,
    /// Flat start of the base case instead of case data. Default false.
    pub flat_start: Option<bool>,
}

/// A continuation power-flow request.
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct ContinuationRequest {
    /// The network at the base loading.
    pub network: NetworkDoc,
    /// `"load_and_generation"` (default) or `"load_only"`.
    #[serde(default)]
    pub direction: Option<String>,
    /// Solver options.
    #[serde(default)]
    pub options: ContinuationRequestOptions,
}

/// Parses the stable name of a direction ([`CpfDirection::as_str`]).
pub fn parse_direction(name: &str) -> Option<CpfDirection> {
    [CpfDirection::LoadAndGeneration, CpfDirection::LoadOnly]
        .into_iter()
        .find(|d| d.as_str() == name)
}

/// Builds the result document of a converged continuation. `warnings` are the
/// validation warnings of the network.
pub fn continuation_to_json(net: &Network, sol: &CpfSolution, warnings: &[Issue]) -> Value {
    let base_mva = net.base_mva();
    let load_mw = base_mva
        * net
            .loads()
            .iter()
            .filter(|l| l.in_service)
            .map(|l| l.p_pu)
            .sum::<f64>();
    let buses: Vec<Value> = net
        .buses()
        .iter()
        .enumerate()
        .map(|(i, b)| {
            json!({
                "id": b.external_id,
                "kind": kind_str(sol.base.bus_kinds[i]),
                "vm_base_pu": sol.base.vm_pu[i],
                "vm_nose_pu": sol.nose.vm_pu[i],
                "nose_dvm": sol.nose_dvm[i],
            })
        })
        .collect();
    let curve: Vec<Value> = sol
        .curve
        .iter()
        .map(|p| json!({"lambda": p.lambda, "load_mw": load_mw * (1.0 + p.lambda), "vm_pu": p.vm_pu}))
        .collect();
    let at_nose = openflux_solver::cpf::scaled_network(net, sol.direction, sol.lambda_max);
    json!({
        "format": FORMAT,
        "version": VERSION,
        "case": net.name,
        "method": METHOD,
        "direction": sol.direction.as_str(),
        "status": "converged",
        "summary": {
            "lambda_max": sol.lambda_max,
            "base_load_mw": load_mw,
            "max_load_mw": load_mw * (1.0 + sol.lambda_max),
            "margin_mw": load_mw * sol.lambda_max,
            "critical_bus": sol.critical_bus.map(|b| net.bus(b).external_id),
            "steps": sol.steps,
            "corrector_iterations": sol.corrector_iterations,
        },
        "buses": buses,
        "curve": curve,
        "base": solution_to_json(net, &sol.base, &[]),
        "nose": solution_to_json(&at_nose, &sol.nose, &[]),
        "validation": issues_json(warnings),
    })
}

/// Builds the result document of a failed continuation.
pub fn continuation_error_to_json(
    case: &str,
    direction: CpfDirection,
    err: &PowerFlowError,
) -> Value {
    let (status, details) = error_parts(err);
    json!({
        "format": FORMAT,
        "version": VERSION,
        "case": case,
        "method": METHOD,
        "direction": direction.as_str(),
        "status": status,
        "error": {"message": err.to_string(), "details": details},
    })
}

/// Runs a continuation and returns its document, reproducibility record
/// included, next to the solver's own result.
pub fn run_continuation(
    net: &Network,
    options: &CpfOptions,
) -> (Value, Result<CpfSolution, PowerFlowError>) {
    let result = openflux_solver::solve_cpf(net, options);
    let mut doc = match &result {
        Ok(sol) => {
            let warnings: Vec<_> = validate(net).warnings().cloned().collect();
            continuation_to_json(net, sol, &warnings)
        }
        Err(e) => continuation_error_to_json(&net.name, options.direction, e),
    };
    doc["reproducibility"] = reproducibility_record(
        net,
        "openflux.continuation-request/v0",
        METHOD,
        json!({
            "direction": options.direction.as_str(),
            "tolerance_pu": options.tolerance_pu,
            "max_iterations": options.max_iterations,
            "initialization": options.initialization.as_str(),
            "initial_step": options.initial_step,
            "min_step": options.min_step,
            "max_step": options.max_step,
            "step_error_tolerance": options.step_error_tolerance,
            "max_steps": options.max_steps,
            "nose_tolerance": options.nose_tolerance,
        }),
    );
    (doc, result)
}

/// The PV curve as CSV: one row per curve point with `lambda`, `load_mw` and
/// the voltage magnitude (pu) of every bus in a column `vm_<bus number>`.
pub fn curve_csv(doc: &Value) -> String {
    let rows = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let mut out = String::from("lambda,load_mw");
    for b in rows(&doc["buses"]) {
        out += &format!(",vm_{}", b["id"]);
    }
    out.push('\n');
    for p in rows(&doc["curve"]) {
        out += &format!("{},{}", p["lambda"], p["load_mw"]);
        for v in rows(&p["vm_pu"]) {
            out += &format!(",{v}");
        }
        out.push('\n');
    }
    out
}

fn bad_request(message: String) -> Value {
    json!({"format": FORMAT, "version": VERSION, "status": "bad_request", "error": {"message": message}})
}

/// Handles a parsed request.
pub fn handle_continuation(req: &ContinuationRequest) -> Value {
    let net = match from_doc(&req.network) {
        Ok(n) => n,
        Err(e) => return bad_request(e.to_string()),
    };
    let defaults = CpfOptions::default();
    let direction = match req.direction.as_deref() {
        None => defaults.direction,
        Some(name) => match parse_direction(name) {
            Some(d) => d,
            None => {
                return bad_request(format!(
                    "unknown direction {name:?} (expected \"load_and_generation\" or \"load_only\")"
                ));
            }
        },
    };
    let options = CpfOptions {
        direction,
        tolerance_pu: req.options.tolerance_pu.unwrap_or(defaults.tolerance_pu),
        max_iterations: req
            .options
            .max_iterations
            .unwrap_or(defaults.max_iterations)
            .min(100),
        initialization: if req.options.flat_start.unwrap_or(false) {
            Initialization::Flat
        } else {
            Initialization::CaseData
        },
        ..defaults
    };
    if !(options.tolerance_pu > 0.0 && options.tolerance_pu.is_finite()) {
        return bad_request(format!(
            "tolerance_pu must be positive, got {}",
            options.tolerance_pu
        ));
    }
    run_continuation(&net, &options).0
}

/// Handles a request given as JSON text and returns JSON text.
pub fn handle_continuation_json(text: &str) -> String {
    match serde_json::from_str::<ContinuationRequest>(text) {
        Ok(req) => handle_continuation(&req),
        Err(e) => bad_request(format!("invalid request: {e}")),
    }
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NET: &str = r#"{"format":"openflux.network","version":0,"base_mva":100,
      "buses":[{"id":10,"kind":"slack","base_kv":110},{"id":20,"kind":"pq","base_kv":110}],
      "branches":[{"from":10,"to":20,"r_pu":0.0,"x_pu":0.1}],
      "generators":[{"bus":10,"p_mw":0}],"loads":[{"bus":20,"p_mw":50,"q_mvar":20}]}"#;

    fn run(extra: &str) -> Value {
        let text = format!(r#"{{"network":{NET}{extra}}}"#);
        serde_json::from_str(&handle_continuation_json(&text)).unwrap()
    }

    #[test]
    fn result_document_holds_the_nose_and_the_curve() {
        let doc = run("");
        assert_eq!(doc["status"], "converged", "{doc}");
        assert_eq!(doc["direction"], "load_and_generation");
        // Closed form: P_max = (sqrt(k² + 1) − k) / (2x) with k = Q/P = 0.4.
        let p_max = 100.0 * ((0.16_f64 + 1.0).sqrt() - 0.4) / 0.2;
        let s = &doc["summary"];
        assert!((s["max_load_mw"].as_f64().unwrap() - p_max).abs() < 1e-5);
        assert_eq!(s["base_load_mw"], 50.0);
        assert_eq!(s["critical_bus"], 20);
        let curve = doc["curve"].as_array().unwrap();
        assert_eq!(curve[0]["lambda"], 0.0);
        let last = curve.last().unwrap();
        assert_eq!(last["lambda"], s["lambda_max"]);
        assert_eq!(last["vm_pu"][1], doc["buses"][1]["vm_nose_pu"]);
        assert_eq!(doc["nose"]["format"], "openflux.powerflow-result");
        let nose_load = doc["nose"]["summary"]["load_mw"].as_f64().unwrap();
        assert!((nose_load - p_max).abs() < 1e-5);
        assert_eq!(
            doc["reproducibility"]["request_format"],
            "openflux.continuation-request/v0"
        );
        let csv = curve_csv(&doc);
        assert!(
            csv.starts_with("lambda,load_mw,vm_10,vm_20\n0.0,50.0,1.0,"),
            "{csv}"
        );
        assert_eq!(csv.lines().count(), curve.len() + 1);
    }

    #[test]
    fn direction_and_options_are_checked() {
        assert_eq!(run(r#","direction":"load_only""#)["direction"], "load_only");
        for bad in [
            r#","direction":"sideways""#,
            r#","options":{"tolerance_pu":-1}"#,
            r#","options":{"enforce_q_limits":true}"#,
        ] {
            let doc = run(bad);
            assert_eq!(doc["status"], "bad_request", "{bad}");
            assert_eq!(doc["format"], FORMAT);
        }
    }

    #[test]
    fn failures_carry_no_curve() {
        let text = format!(r#"{{"network":{NET}}}"#);
        let heavy = text.replace(r#""p_mw":50"#, r#""p_mw":5000"#);
        let doc: Value = serde_json::from_str(&handle_continuation_json(&heavy)).unwrap();
        assert_ne!(doc["status"], "converged");
        assert!(doc.get("curve").is_none() && doc["error"]["message"].is_string());
        let empty = text.replace(r#""p_mw":50,"q_mvar":20"#, r#""p_mw":0"#);
        let doc: Value = serde_json::from_str(&handle_continuation_json(&empty)).unwrap();
        assert_eq!(doc["status"], "continuation_failed");
    }
}
