//! Why a power flow has no solution, over JSON: the `openflux.diagnosis`
//! document, version 0. The request is an [`crate::api::PowerFlowRequest`] with
//! the AC method; the tests are in [`openflux_solver::diagnose`](mod@openflux_solver::diagnose).

use serde_json::{Value, json};

use openflux_core::Network;
use openflux_core::units::rad_to_deg;
use openflux_solver::{AcOptions, Diagnosis, Method, diagnose};

use crate::api::{PowerFlowRequest, ac_options, options_json, reproducibility_record};
use crate::json::from_doc;
use crate::results::error_parts;

/// Format identifier of the document.
pub const FORMAT: &str = "openflux.diagnosis";
/// Current format version.
pub const VERSION: u32 = 0;

/// Diagnoses the AC power flow of a network and returns the document next to the
/// solver's own result.
pub fn run_diagnosis(net: &Network, options: &AcOptions) -> (Value, Diagnosis) {
    let found = diagnose(net, options);
    let findings: Vec<Value> = found
        .findings
        .iter()
        .map(|f| {
            json!({
                "code": f.code,
                "certainty": f.certainty.as_str(),
                "message": f.message,
                "buses": f.buses.iter().map(|&b| net.bus(b).external_id).collect::<Vec<_>>(),
                "branches": f.branches.iter().map(|b| b.index() + 1).collect::<Vec<_>>(),
                "remedy": f.remedy.map(|r| r.as_str()),
            })
        })
        .collect();
    let mut doc = json!({
        "format": FORMAT,
        "version": VERSION,
        "case": net.name,
        "status": "converged",
        "findings": findings,
        "loading_factor": found.loading_factor,
        "start": found.start.as_ref().map(|sol| {
            let buses = net.buses().iter().enumerate();
            buses
                .filter(|(i, _)| sol.vm_pu[*i] > 0.0)
                .map(|(i, b)| {
                    json!({"id": b.external_id, "vm_pu": sol.vm_pu[i], "va_deg": rad_to_deg(sol.va_rad[i])})
                })
                .collect::<Vec<_>>()
        }),
        "reproducibility": reproducibility_record(
            net,
            "openflux.powerflow-request/v0",
            Method::AcNewtonRaphson.as_str(),
            options_json(options),
        ),
    });
    if let Err(e) = &found.result {
        let (status, details) = error_parts(e);
        doc["status"] = json!(status);
        doc["error"] = json!({"message": e.to_string(), "details": details});
    }
    (doc, found)
}

/// Handles a request given as JSON text and returns JSON text.
pub fn handle_diagnosis_json(text: &str) -> String {
    let parsed = serde_json::from_str::<PowerFlowRequest>(text)
        .map_err(|e| format!("invalid request: {e}"))
        .and_then(|r| {
            if r.method.as_deref().unwrap_or("ac") != "ac" {
                return Err("only an AC power flow can be diagnosed".into());
            }
            let net = from_doc(&r.network).map_err(|e| e.to_string())?;
            Ok((net, ac_options(&r.options)?))
        });
    match parsed {
        Ok((net, options)) => run_diagnosis(&net, &options).0,
        Err(message) => json!({"format": FORMAT, "version": VERSION, "status": "bad_request",
                               "error": {"message": message}}),
    }
    .to_string()
}
