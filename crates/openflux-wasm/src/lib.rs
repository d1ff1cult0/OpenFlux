//! # openflux-wasm
//!
//! WebAssembly entry points. The binding is deliberately thin: it exposes the
//! transport-independent JSON API of [`openflux_io::api`], so the browser,
//! the HTTP server and native callers share one request/response format and
//! one code path. Browser-specific code stays out of the numerical crates.
//!
//! Build (requires the `wasm32-unknown-unknown` target and `wasm-bindgen-cli`
//! matching the `wasm-bindgen` crate version):
//!
//! ```text
//! cargo build -p openflux-wasm --release --target wasm32-unknown-unknown
//! wasm-bindgen --target web --no-typescript --out-dir web/public/engine \
//!     target/wasm32-unknown-unknown/release/openflux_wasm.wasm
//! ```
//!
//! The solver core uses no threads, no clocks and no file system, which is
//! what makes it portable to `wasm32-unknown-unknown`.

/// Solves an `openflux.powerflow-request` given as JSON text and returns an
/// `openflux.powerflow-result` document as JSON text. Never panics on bad
/// input; errors are reported in the result document.
pub fn solve_powerflow_json(request: &str) -> String {
    openflux_io::api::handle_powerflow_json(request)
}

/// Runs an `openflux.continuation-request` given as JSON text and returns an
/// `openflux.continuation-result` document as JSON text. Never panics on bad
/// input; errors are reported in the result document.
pub fn solve_continuation_json(request: &str) -> String {
    openflux_io::continuation::handle_continuation_json(request)
}

/// Runs an `openflux.screening-request` given as JSON text and returns an
/// `openflux.screening-result` document as JSON text. Never panics on bad
/// input; errors are reported in the result document.
pub fn screen_outages_json(request: &str) -> String {
    openflux_io::screening::handle_screening_json(request, 1)
}

/// Converts a MATPOWER case file (text) into an `openflux.network` JSON
/// document. Returns `{"ok":true,"network":{...}}` or
/// `{"ok":false,"error":"..."}`; never panics on bad input. This lets the
/// browser import user networks with the same parser the CLI uses.
pub fn matpower_to_network_json(text: &str, fallback_name: &str) -> String {
    let result = openflux_io::matpower::parse(text).and_then(|case| case.to_network(fallback_name));
    match result {
        Ok(net) => format!(
            "{{\"ok\":true,\"network\":{}}}",
            openflux_io::json::to_json_string(&net)
        ),
        Err(e) => {
            let msg = serde_json::to_string(&e.to_string()).unwrap_or_else(|_| "\"error\"".into());
            format!("{{\"ok\":false,\"error\":{msg}}}")
        }
    }
}

/// Version of the OpenFlux engine.
pub fn engine_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(target_arch = "wasm32")]
mod bindings {
    use wasm_bindgen::prelude::*;

    /// JavaScript: `solvePowerflow(requestJson: string): string`.
    #[wasm_bindgen(js_name = solvePowerflow)]
    pub fn solve_powerflow(request: &str) -> String {
        super::solve_powerflow_json(request)
    }

    /// JavaScript: `solveContinuation(requestJson: string): string`.
    #[wasm_bindgen(js_name = solveContinuation)]
    pub fn solve_continuation(request: &str) -> String {
        super::solve_continuation_json(request)
    }

    /// JavaScript: `screenOutages(requestJson: string): string`.
    #[wasm_bindgen(js_name = screenOutages)]
    pub fn screen_outages(request: &str) -> String {
        super::screen_outages_json(request)
    }

    /// JavaScript: `matpowerToNetwork(text: string, name: string): string`.
    #[wasm_bindgen(js_name = matpowerToNetwork)]
    pub fn matpower_to_network(text: &str, name: &str) -> String {
        super::matpower_to_network_json(text, name)
    }

    /// JavaScript: `engineVersion(): string`.
    #[wasm_bindgen(js_name = engineVersion)]
    pub fn engine_version() -> String {
        super::engine_version().to_string()
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn bad_input_is_reported_not_panicking() {
        let out = super::solve_powerflow_json("not json");
        assert!(out.contains("bad_request"));
        let out = super::screen_outages_json("not json");
        assert!(out.contains("bad_request"));
        let out = super::solve_continuation_json("not json");
        assert!(out.contains("bad_request"));
    }

    #[test]
    fn matpower_import_round_trips() {
        let text = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../validation/cases/openflux/of_2bus.m"
        ))
        .unwrap();
        let out: serde_json::Value =
            serde_json::from_str(&super::matpower_to_network_json(&text, "x")).unwrap();
        assert_eq!(out["ok"], true);
        assert_eq!(out["network"]["buses"].as_array().unwrap().len(), 2);
        let bad: serde_json::Value =
            serde_json::from_str(&super::matpower_to_network_json("mpc = [", "x")).unwrap();
        assert_eq!(bad["ok"], false);
    }
}
