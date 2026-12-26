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

/// Looks for the reason why the `openflux.powerflow-request` given as JSON text has
/// no solution, and returns an `openflux.diagnosis` document as JSON text. Never
/// panics on bad input; errors are reported in the document.
pub fn diagnose_powerflow_json(request: &str) -> String {
    openflux_io::diagnosis::handle_diagnosis_json(request)
}

/// Runs an `openflux.continuation-request` given as JSON text and returns an
/// `openflux.continuation-result` document as JSON text. Never panics on bad
/// input; errors are reported in the result document.
pub fn solve_continuation_json(request: &str) -> String {
    openflux_io::continuation::handle_continuation_json(request)
}

/// Runs an `openflux.balance-request` given as JSON text and returns an
/// `openflux.balance-result` document as JSON text. Never panics on bad
/// input; errors are reported in the result document.
pub fn balance_generation_json(request: &str) -> String {
    openflux_io::balance::handle_balance_json(request)
}

/// Runs an `openflux.screening-request` given as JSON text and returns an
/// `openflux.screening-result` document as JSON text. Never panics on bad
/// input; errors are reported in the result document.
pub fn screen_outages_json(request: &str) -> String {
    openflux_io::screening::handle_screening_json(request, 1)
}

/// Runs an `openflux.capacity-request` given as JSON text and returns an
/// `openflux.capacity-result` document as JSON text. Never panics on bad input;
/// errors are reported in the result document.
pub fn connection_capacity_json(request: &str) -> String {
    openflux_io::capacity::handle_capacity_json(request, 1)
}

/// Runs an `openflux.series-request` given as JSON text and returns an
/// `openflux.series-result` document as JSON text. Never panics on bad input;
/// errors are reported in the result document.
pub fn solve_series_json(request: &str) -> String {
    openflux_io::series::handle_series_json(request, 1)
}

/// The network with the set points of `first_step` of an
/// `openflux.series-request`: `{"ok":true,"network":{...}}` or
/// `{"ok":false,"error":"..."}`.
pub fn series_step_json(request: &str) -> String {
    openflux_io::series::handle_series_step_json(request)
}

/// Converts the text of a network file into an `openflux.network` JSON
/// document. The extension of `file_name` picks the format: `.m` (MATPOWER),
/// `.raw` (PSS/E) or `.json`. Returns `{"ok":true,"network":{...},"notes":[...],"places":null}`,
/// where the notes say what the network could not represent and `places` is `null` or
/// `[x, y]` for every bus, with y upwards, or
/// `{"ok":false,"error":"..."}`; never panics on bad input. This lets the
/// browser import user networks with the same parsers the CLI uses.
pub fn import_network_json(text: &str, file_name: &str) -> String {
    match openflux_io::import_text(text, file_name) {
        Ok(import) => format!(
            "{{\"ok\":true,\"network\":{},\"notes\":{},\"places\":{}}}",
            openflux_io::json::to_json_string(&import.network),
            serde_json::json!(import.notes),
            serde_json::json!(import.places)
        ),
        Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }).to_string(),
    }
}

/// Writes an `openflux.network` document as a MATPOWER case, with the lines of
/// `comment` at the top. Returns
/// `{"ok":true,"text":"...","name":"...","notes":[...]}`, where `name` is the name
/// of the case as a MATLAB function and so of the file without `.m`, and the notes
/// say what the format could not hold, or `{"ok":false,"error":"..."}`.
pub fn export_matpower_json(network: &str, comment: &str) -> String {
    match openflux_io::json::from_json_str(network) {
        Ok(net) => {
            let (text, notes) = openflux_io::matpower_writer::to_matpower(&net, comment);
            let name = openflux_io::matpower_writer::function_name(&net.name);
            serde_json::json!({ "ok": true, "text": text, "name": name, "notes": notes })
                .to_string()
        }
        Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }).to_string(),
    }
}

/// Writes an `openflux.network` document as a PSS/E RAW file of version 33. The first line
/// of `comment` becomes its second title line. Returns what [`export_matpower_json`] does,
/// without the name.
pub fn export_psse_json(network: &str, comment: &str) -> String {
    let written = openflux_io::json::from_json_str(network)
        .and_then(|net| openflux_io::psse_writer::to_psse(&net, comment));
    match written {
        Ok((text, notes)) => {
            serde_json::json!({ "ok": true, "text": text, "notes": notes }).to_string()
        }
        Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }).to_string(),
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

    /// JavaScript: `diagnosePowerflow(requestJson: string): string`.
    #[wasm_bindgen(js_name = diagnosePowerflow)]
    pub fn diagnose_powerflow(request: &str) -> String {
        super::diagnose_powerflow_json(request)
    }

    /// JavaScript: `solveContinuation(requestJson: string): string`.
    #[wasm_bindgen(js_name = solveContinuation)]
    pub fn solve_continuation(request: &str) -> String {
        super::solve_continuation_json(request)
    }

    /// JavaScript: `balanceGeneration(requestJson: string): string`.
    #[wasm_bindgen(js_name = balanceGeneration)]
    pub fn balance_generation(request: &str) -> String {
        super::balance_generation_json(request)
    }

    /// JavaScript: `screenOutages(requestJson: string): string`.
    #[wasm_bindgen(js_name = screenOutages)]
    pub fn screen_outages(request: &str) -> String {
        super::screen_outages_json(request)
    }

    /// JavaScript: `connectionCapacity(requestJson: string): string`.
    #[wasm_bindgen(js_name = connectionCapacity)]
    pub fn connection_capacity(request: &str) -> String {
        super::connection_capacity_json(request)
    }

    /// JavaScript: `solveSeries(requestJson: string): string`.
    #[wasm_bindgen(js_name = solveSeries)]
    pub fn solve_series(request: &str) -> String {
        super::solve_series_json(request)
    }

    /// JavaScript: `seriesStep(requestJson: string): string`.
    #[wasm_bindgen(js_name = seriesStep)]
    pub fn series_step(request: &str) -> String {
        super::series_step_json(request)
    }

    /// JavaScript: `importNetwork(text: string, fileName: string): string`.
    #[wasm_bindgen(js_name = importNetwork)]
    pub fn import_network(text: &str, file_name: &str) -> String {
        super::import_network_json(text, file_name)
    }

    /// JavaScript: `exportMatpower(networkJson: string, comment: string): string`.
    #[wasm_bindgen(js_name = exportMatpower)]
    pub fn export_matpower(network: &str, comment: &str) -> String {
        super::export_matpower_json(network, comment)
    }

    /// JavaScript: `exportPsse(networkJson: string, comment: string): string`.
    #[wasm_bindgen(js_name = exportPsse)]
    pub fn export_psse(network: &str, comment: &str) -> String {
        super::export_psse_json(network, comment)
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
    fn a_matpower_case_comes_with_its_name_and_notes() {
        let net = r#"{"format":"openflux.network","version":0,"name":"my grid","base_mva":100,
          "buses":[{"id":1,"kind":"slack","base_kv":110}],
          "loads":[{"bus":1,"p_mw":1,"in_service":false}]}"#;
        let out = super::export_matpower_json(net, "Source: a test");
        let doc: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(doc["name"], "my_grid");
        assert_eq!(doc["notes"].as_array().unwrap().len(), 1);
        assert!(doc["text"].as_str().unwrap().contains("% Source: a test"));
        assert!(super::export_matpower_json("{", "").contains("\"ok\":false"));

        let doc: serde_json::Value =
            serde_json::from_str(&super::export_psse_json(net, "Source: a test")).unwrap();
        assert_eq!(doc["notes"], serde_json::json!([]));
        assert!(doc["text"].as_str().unwrap().contains("\nSource: a test\n"));
        assert!(super::export_psse_json("{", "").contains("\"ok\":false"));
    }

    #[test]
    fn bad_input_is_reported_not_panicking() {
        let out = super::solve_powerflow_json("not json");
        assert!(out.contains("bad_request"));
        let out = super::diagnose_powerflow_json("not json");
        assert!(out.contains("bad_request"));
        let out = super::screen_outages_json("not json");
        assert!(out.contains("bad_request"));
        let out = super::solve_continuation_json("not json");
        assert!(out.contains("bad_request"));
        let out = super::balance_generation_json("not json");
        assert!(out.contains("bad_request"));
        let out = super::solve_series_json("not json");
        assert!(out.contains("bad_request"));
        let out = super::series_step_json("not json");
        assert!(out.contains("\"ok\":false"));
    }

    #[test]
    fn network_files_are_imported_by_extension() {
        let text = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../validation/cases/openflux/of_2bus.m"
        ))
        .unwrap();
        let out: serde_json::Value =
            serde_json::from_str(&super::import_network_json(&text, "of_2bus.m")).unwrap();
        assert_eq!(out["ok"], true);
        assert_eq!(out["network"]["buses"].as_array().unwrap().len(), 2);
        let bad: serde_json::Value =
            serde_json::from_str(&super::import_network_json("mpc = [", "x.m")).unwrap();
        assert_eq!(bad["ok"], false);
        let raw = "0,100,33\n\n\n1,'A',400,3\n0\n0\n0\n0\n0\n0\n0\n0\n0\n0\n0\n0\n0\n0\n0\n'S',1,0,1\n0\nQ\n";
        let raw: serde_json::Value =
            serde_json::from_str(&super::import_network_json(raw, "Grid.RAW")).unwrap();
        assert_eq!(raw["network"]["name"], "Grid");
        assert_eq!(raw["notes"].as_array().unwrap().len(), 1, "{raw}");
    }
}
