//! Balancing generation over JSON: the `openflux.balance-request` and
//! `openflux.balance-result` documents, version 0.
//!
//! ```json
//! { "network": { ...openflux.network document... },
//!   "options": { ...as in a power-flow request... } }
//! ```
//!
//! The result holds the network with new active set points. As elsewhere, only
//! `status: "converged"` documents carry it; the others carry an `error` object.

use serde::Deserialize;
use serde_json::{Value, json};

use openflux_core::{BusKind, Network};
use openflux_solver::{AcOptions, Balance, PowerFlowError, balance_generation};

use crate::api::{RequestOptions, ac_options, options_json, reproducibility_record};
use crate::json::{NetworkDoc, from_doc, to_doc};
use crate::results::{error_parts, solution_to_json};

/// Format identifier of the result document.
pub const FORMAT: &str = "openflux.balance-result";
/// Current format version.
pub const VERSION: u32 = 0;
/// Method name in results and reproducibility records.
pub const METHOD: &str = "headroom-proportional";

/// A request to balance the generation of a network.
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct BalanceRequest {
    /// The network.
    pub network: NetworkDoc,
    /// Options of the AC power flows.
    #[serde(default)]
    pub options: RequestOptions,
}

/// Active set points of the in-service generators and the in-service load, in MW.
pub fn set_points_mw(net: &Network) -> (f64, f64) {
    let on = |bus| net.bus(bus).kind != BusKind::Isolated;
    let generators = net.generators().iter();
    let loads = net.loads().iter();
    let generation: f64 = generators
        .filter(|g| g.in_service && on(g.bus))
        .map(|g| g.p_pu)
        .sum();
    let load: f64 = loads
        .filter(|l| l.in_service && on(l.bus))
        .map(|l| l.p_pu)
        .sum();
    (generation * net.base_mva(), load * net.base_mva())
}

/// Balances a network and returns the result document next to the solver's own
/// result.
pub fn run_balance(net: &Network, options: &AcOptions) -> (Value, Result<Balance, PowerFlowError>) {
    let result = balance_generation(net, options);
    let mut doc = json!({
        "format": FORMAT,
        "version": VERSION,
        "case": net.name,
        "method": METHOD,
        "reproducibility":
            reproducibility_record(net, "openflux.balance-request/v0", METHOD, options_json(options)),
    });
    match &result {
        Ok(b) => {
            let solved = solution_to_json(&b.network, &b.solution, &[]);
            doc["status"] = json!("converged");
            doc["summary"] = json!({
                "generation_before_mw": set_points_mw(net).0,
                "generation_mw": set_points_mw(&b.network).0,
                "load_mw": solved["summary"]["load_mw"],
                "branch_losses_mw": solved["summary"]["branch_losses_mw"],
                "power_flows": b.passes,
            });
            doc["network"] = json!(to_doc(&b.network));
        }
        Err(e) => {
            let (status, details) = error_parts(e);
            doc["status"] = json!(status);
            doc["error"] = json!({"message": e.to_string(), "details": details});
        }
    }
    (doc, result)
}

/// Handles a request given as JSON text and returns JSON text.
pub fn handle_balance_json(text: &str) -> String {
    let parsed = serde_json::from_str::<BalanceRequest>(text)
        .map_err(|e| format!("invalid request: {e}"))
        .and_then(|r| {
            let net = from_doc(&r.network).map_err(|e| e.to_string())?;
            Ok((net, ac_options(&r.options)?))
        });
    match parsed {
        Ok((net, options)) => run_balance(&net, &options).0,
        Err(message) => json!({"format": FORMAT, "version": VERSION, "status": "bad_request",
                               "error": {"message": message}}),
    }
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NET: &str = r#"{"format":"openflux.network","version":0,"base_mva":100,
      "buses":[{"id":10,"kind":"slack","base_kv":110},{"id":20,"kind":"pv","base_kv":110}],
      "branches":[{"from":10,"to":20,"r_pu":0.01,"x_pu":0.1}],
      "generators":[{"bus":10,"p_mw":0,"p_min_mw":0,"p_max_mw":100},
                    {"bus":20,"p_mw":0,"p_min_mw":0,"p_max_mw":MAX}],
      "loads":[{"bus":20,"p_mw":120}]}"#;

    fn run(p_max: &str) -> Value {
        let text = format!(r#"{{"network":{}}}"#, NET.replace("MAX", p_max));
        serde_json::from_str(&handle_balance_json(&text)).unwrap()
    }

    #[test]
    fn the_result_is_a_network_that_covers_its_load() {
        let doc = run("100");
        assert_eq!(doc["status"], "converged", "{doc}");
        let s = |key: &str| doc["summary"][key].as_f64().unwrap();
        assert!(s("branch_losses_mw") > 0.0);
        assert!((s("generation_mw") - s("load_mw") - s("branch_losses_mw")).abs() < 1e-3);
        assert_eq!(s("generation_before_mw"), 0.0);
        // Equal limits, so equal shares; the document can be solved as it is.
        let g = &doc["network"]["generators"];
        assert_eq!(g[0]["p_mw"], g[1]["p_mw"]);
        let solved = crate::api::handle_powerflow_json(
            &json!({"network": doc["network"], "method": "ac"}).to_string(),
        );
        assert!(solved.contains(r#""status":"converged""#));
    }

    #[test]
    fn failures_carry_no_network() {
        let doc = run("10");
        assert_eq!(doc["status"], "generation_limits", "{doc}");
        assert!(doc.get("network").is_none());
        assert_eq!(run("true")["status"], "bad_request");
    }
}
