//! Transport-independent JSON request API, shared by the HTTP server
//! (`openflux-server`) and the WebAssembly binding (`openflux-wasm`).
//!
//! A power-flow request (`openflux.powerflow-request` version 0):
//!
//! ```json
//! { "network": { ...openflux.network document... },
//!   "method": "ac" | "dc",
//!   "options": { "tolerance_pu": 1e-8, "max_iterations": 10, "flat_start": false,
//!                "enforce_q_limits": false } }
//! ```
//!
//! The response is always an `openflux.powerflow-result` document (see
//! [`crate::results`]); malformed requests produce `status: "bad_request"`.

use serde::Deserialize;
use serde_json::{Value, json};

use openflux_core::validate;
use openflux_solver::{
    AcOptions, Initialization, Method, PowerFlowError, PowerFlowSolution, solve_ac, solve_dc,
};

use crate::json::{NetworkDoc, from_doc};
use crate::results::{FORMAT, VERSION, error_to_json, fill_rows, solution_head};

/// Request options; every field is optional.
#[derive(Deserialize, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct RequestOptions {
    /// Newton tolerance (pu). Default 1e-8.
    pub tolerance_pu: Option<f64>,
    /// Newton iteration limit. Default 10.
    pub max_iterations: Option<usize>,
    /// Flat start instead of case data. Default false.
    pub flat_start: Option<bool>,
    /// Enforce generator reactive limits (PV-to-PQ switching). Default false.
    pub enforce_q_limits: Option<bool>,
}

/// A power-flow request.
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct PowerFlowRequest {
    /// The network.
    pub network: NetworkDoc,
    /// `"ac"` (default) or `"dc"`.
    #[serde(default)]
    pub method: Option<String>,
    /// Solver options.
    #[serde(default)]
    pub options: RequestOptions,
}

fn bad_request(message: String) -> Value {
    json!({"format": FORMAT, "version": VERSION, "status": "bad_request", "error": {"message": message}})
}

/// The formulation a request names: `"ac"` or `"dc"`.
pub fn parse_method(name: &str) -> Option<Method> {
    match name {
        "ac" => Some(Method::AcNewtonRaphson),
        "dc" => Some(Method::Dc),
        _ => None,
    }
}

/// Solves a network and returns the result document, reproducibility record
/// included, next to the solver's own result. The request API, the CLI and
/// the Python binding all go through this function.
pub fn run_powerflow(
    net: &openflux_core::Network,
    method: Method,
    options: &AcOptions,
) -> (Value, Result<PowerFlowSolution, PowerFlowError>) {
    let (mut doc, result) = run_powerflow_head(net, method, options);
    if let Ok(sol) = &result {
        fill_rows(&mut doc, net, sol);
    }
    (doc, result)
}

/// [`run_powerflow`] with empty lists of buses, generators and branches in the
/// document; [`crate::results`] has functions for the rows.
pub fn run_powerflow_head(
    net: &openflux_core::Network,
    method: Method,
    options: &AcOptions,
) -> (Value, Result<PowerFlowSolution, PowerFlowError>) {
    let result = match method {
        Method::AcNewtonRaphson => solve_ac(net, options),
        Method::Dc => solve_dc(net),
    };
    let mut doc = match &result {
        Ok(sol) => {
            let warnings: Vec<_> = validate(net).warnings().cloned().collect();
            solution_head(net, sol, &warnings)
        }
        Err(e) => error_to_json(&net.name, method.as_str(), e),
    };
    doc["reproducibility"] = reproducibility(net, method.as_str(), options);
    (doc, result)
}

/// The effective solver options of a request.
pub(crate) fn ac_options(req: &RequestOptions) -> Result<AcOptions, String> {
    let defaults = AcOptions::default();
    let tolerance_pu = req.tolerance_pu.unwrap_or(defaults.tolerance_pu);
    if !(tolerance_pu > 0.0 && tolerance_pu.is_finite()) {
        return Err(format!("tolerance_pu must be positive, got {tolerance_pu}"));
    }
    Ok(AcOptions {
        tolerance_pu,
        max_iterations: req
            .max_iterations
            .unwrap_or(defaults.max_iterations)
            .min(100),
        initialization: if req.flat_start.unwrap_or(false) {
            Initialization::Flat
        } else {
            Initialization::CaseData
        },
        enforce_q_limits: req.enforce_q_limits.unwrap_or(false),
    })
}

/// Handles a parsed request.
pub fn handle_powerflow(req: &PowerFlowRequest) -> Value {
    let net = match from_doc(&req.network) {
        Ok(n) => n,
        Err(e) => return bad_request(e.to_string()),
    };
    let method = req.method.as_deref().unwrap_or("ac");
    let options = match ac_options(&req.options) {
        Ok(options) => options,
        Err(message) => return bad_request(message),
    };
    match parse_method(method) {
        Some(m) => run_powerflow(&net, m, &options).0,
        None => bad_request(format!(
            "unknown method {method:?} (expected \"ac\" or \"dc\")"
        )),
    }
}

/// Machine-readable record of everything that determines a result: engine
/// version, method, effective solver options and a hash of the input network
/// in canonical form. Two results with identical records must be identical.
///
/// Used by the request API (server, WebAssembly) and by `openflux solve
/// --format json`; the CLI's flags are the request options of the same name,
/// so both write the same record for the same network and options. `method`
/// is the result's method name (`"ac-newton-raphson"` or `"dc"`).
pub fn reproducibility(net: &openflux_core::Network, method: &str, options: &AcOptions) -> Value {
    reproducibility_record(
        net,
        "openflux.powerflow-request/v0",
        method,
        options_json(options),
    )
}

/// The effective options of the AC power flow in a reproducibility record.
pub(crate) fn options_json(options: &AcOptions) -> Value {
    json!({
        "tolerance_pu": options.tolerance_pu,
        "max_iterations": options.max_iterations,
        "initialization": options.initialization.as_str(),
        "enforce_q_limits": options.enforce_q_limits,
    })
}

/// The record with its engine version and network hash, shared by every
/// request format.
pub(crate) fn reproducibility_record(
    net: &openflux_core::Network,
    request_format: &str,
    method: &str,
    options: Value,
) -> Value {
    let canonical = crate::json::to_json_string(net);
    json!({
        "engine": "openflux",
        "engine_version": env!("CARGO_PKG_VERSION"),
        "request_format": request_format,
        "method": method,
        "options": options,
        "network_hash": format!("fnv1a64:{:016x}", fnv1a64(canonical.as_bytes())),
    })
}

/// 64-bit FNV-1a; identifies inputs, not a security measure.
pub(crate) fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

/// Handles a request given as JSON text and returns JSON text.
pub fn handle_powerflow_json(text: &str) -> String {
    let value = match serde_json::from_str::<PowerFlowRequest>(text) {
        Ok(req) => handle_powerflow(&req),
        Err(e) => bad_request(format!("invalid request: {e}")),
    };
    value.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NET: &str = r#"{"format":"openflux.network","version":0,"base_mva":100,
      "buses":[{"id":1,"kind":"slack","base_kv":110},{"id":2,"kind":"pq","base_kv":110}],
      "branches":[{"from":1,"to":2,"r_pu":0.01,"x_pu":0.1}],
      "generators":[{"bus":1,"p_mw":0}],"loads":[{"bus":2,"p_mw":50,"q_mvar":20}]}"#;

    #[test]
    fn results_carry_a_reproducibility_record() {
        let a: Value =
            serde_json::from_str(&handle_powerflow_json(&format!(r#"{{"network":{NET}}}"#)))
                .unwrap();
        let b: Value = serde_json::from_str(&handle_powerflow_json(&format!(
            r#"{{"network":{NET},"options":{{"tolerance_pu":1e-10}}}}"#
        )))
        .unwrap();
        let ra = &a["reproducibility"];
        assert_eq!(ra["engine_version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(ra["options"]["tolerance_pu"], 1e-8);
        assert_eq!(ra["network_hash"], b["reproducibility"]["network_hash"]);
        assert_eq!(b["reproducibility"]["options"]["tolerance_pu"], 1e-10);
        assert_eq!(ra["options"]["enforce_q_limits"], false);
    }

    #[test]
    fn reactive_limits_are_enforced_on_request() {
        // A PV generator at bus 2 that cannot supply the reactive load.
        let net = r#"{"format":"openflux.network","version":0,"base_mva":100,
          "buses":[{"id":1,"kind":"slack","base_kv":110},{"id":2,"kind":"pv","base_kv":110}],
          "branches":[{"from":1,"to":2,"r_pu":0.01,"x_pu":0.1}],
          "generators":[{"bus":1,"p_mw":0},{"bus":2,"p_mw":20,"vm_setpoint_pu":1.0,"q_min_mvar":-5,"q_max_mvar":5}],
          "loads":[{"bus":2,"p_mw":50,"q_mvar":20}]}"#;
        let off: Value =
            serde_json::from_str(&handle_powerflow_json(&format!(r#"{{"network":{net}}}"#)))
                .unwrap();
        assert_eq!(off["buses"][1]["kind"], "pv");
        let on: Value = serde_json::from_str(&handle_powerflow_json(&format!(
            r#"{{"network":{net},"options":{{"enforce_q_limits":true}}}}"#
        )))
        .unwrap();
        assert_eq!(on["status"], "converged", "{on}");
        assert_eq!(on["buses"][1]["kind"], "pq");
        assert!((on["generators"][1]["q_mvar"].as_f64().unwrap() - 5.0).abs() < 1e-9);
        assert_eq!(on["reproducibility"]["options"]["enforce_q_limits"], true);
        assert_eq!(on["notices"][0]["code"], "reactive_limit_enforced");
    }

    #[test]
    fn solves_ac_and_dc_and_rejects_bad_requests() {
        let ac: Value =
            serde_json::from_str(&handle_powerflow_json(&format!(r#"{{"network":{NET}}}"#)))
                .unwrap();
        assert_eq!(ac["status"], "converged");
        assert!((ac["buses"][1]["vm_pu"].as_f64().unwrap() - 0.973091).abs() < 1e-6);
        let dc: Value = serde_json::from_str(&handle_powerflow_json(&format!(
            r#"{{"network":{NET},"method":"dc"}}"#
        )))
        .unwrap();
        assert_eq!(dc["method"], "dc");
        let bad: Value = serde_json::from_str(&handle_powerflow_json("{\"nope\":1}")).unwrap();
        assert_eq!(bad["status"], "bad_request");
        let heavy = NET.replace("\"p_mw\":50", "\"p_mw\":5000");
        let nc: Value =
            serde_json::from_str(&handle_powerflow_json(&format!(r#"{{"network":{heavy}}}"#)))
                .unwrap();
        assert!(
            nc["status"] == "not_converged" || nc["status"] == "diverged",
            "{nc}"
        );
        assert!(nc.get("buses").is_none(), "failed solves carry no voltages");
    }
}
