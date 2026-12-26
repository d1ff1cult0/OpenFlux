//! `openflux mcp` speaks both generations of the protocol, and its tools give the
//! numbers of the engine.

use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use openflux_io::import_network;
use openflux_solver::{AcOptions, solve_ac};
use serde_json::{Value, json};

/// Runs a session: one line in, at most one line out, until the input ends.
fn talk(lines: &[String]) -> Vec<Value> {
    let mut server = Command::new(env!("CARGO_BIN_EXE_openflux"))
        .arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("the openflux binary runs");
    let mut input = server.stdin.take().expect("piped");
    for line in lines {
        writeln!(input, "{line}").expect("the server reads");
    }
    drop(input);
    let out = server.wait_with_output().expect("the server ends");
    assert!(out.status.success());
    let text = String::from_utf8(out.stdout).expect("UTF-8");
    text.lines()
        .map(|l| serde_json::from_str(l).expect("a message per line"))
        .collect()
}

fn request(id: i64, method: &str, params: Value) -> String {
    json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string()
}

fn call(tool: &str, arguments: Value) -> (String, bool) {
    let params = json!({"name": tool, "arguments": arguments});
    let answers = talk(&[request(1, "tools/call", params)]);
    let result = &answers[0]["result"];
    let text = result["content"][0]["text"].as_str().expect("a text");
    (text.into(), result["isError"].as_bool().expect("isError"))
}

fn ok(tool: &str, arguments: Value) -> String {
    let (text, is_error) = call(tool, arguments);
    assert!(!is_error, "{text}");
    text
}

fn fails(tool: &str, arguments: Value, with: &str) {
    let (text, is_error) = call(tool, arguments);
    assert!(is_error && text.contains(with), "{text}");
}

#[test]
fn a_session_with_a_handshake() {
    let hello = json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}});
    let unknown = json!({"protocolVersion": "1999-01-01", "capabilities": {}});
    let answers = talk(&[
        request(1, "initialize", hello),
        json!({"jsonrpc": "2.0", "method": "notifications/initialized"}).to_string(),
        request(2, "ping", json!({})),
        request(3, "tools/list", json!({})),
        String::new(),
        "{oops".into(),
        request(4, "prompts/list", json!({})),
        request(5, "tools/call", json!({"name": "launch"})),
        request(6, "initialize", unknown),
        "[{\"jsonrpc\":\"2.0\",\"id\":\"a\",\"method\":\"ping\"},{\"jsonrpc\":\"2.0\",\"method\":\"x\"}]".into(),
        "7".into(),
    ]);
    assert_eq!(answers.len(), 9);
    assert_eq!(answers[0]["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(answers[0]["result"]["serverInfo"]["name"], "openflux");
    assert!(answers[0]["result"]["capabilities"]["tools"].is_object());
    assert_eq!(answers[1], json!({"jsonrpc": "2.0", "id": 2, "result": {}}));
    let tools = answers[2]["result"]["tools"].as_array().expect("tools");
    assert_eq!(tools.len(), 7);
    for tool in tools {
        assert_eq!(tool["inputSchema"]["type"], "object");
        assert_eq!(tool["annotations"]["readOnlyHint"], true);
        assert!(tool["description"].as_str().expect("described").len() > 50);
    }
    assert!(answers[2]["result"].get("resultType").is_none());
    let codes: Vec<&Value> = answers[3..6].iter().map(|a| &a["error"]["code"]).collect();
    assert_eq!(codes, [-32700, -32601, -32602]);
    assert_eq!(answers[3]["id"], Value::Null);
    assert_eq!(answers[6]["result"]["protocolVersion"], "2025-11-25");
    assert_eq!(
        answers[7],
        json!([{"jsonrpc": "2.0", "id": "a", "result": {}}])
    );
    assert_eq!(answers[8]["error"]["code"], -32600);
}

#[test]
fn requests_that_name_their_version() {
    let meta = |version: &str| json!({"io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientCapabilities": {}});
    let now = meta("2026-07-28");
    let solve =
        json!({"name": "describe_case", "arguments": {"case": "example:ieee14"}, "_meta": now});
    let answers = talk(&[
        request(1, "server/discover", json!({"_meta": now})),
        request(2, "tools/list", json!({"_meta": now})),
        request(3, "tools/call", solve),
        request(4, "tools/list", json!({"_meta": meta("2199-01-01")})),
        request(5, "ping", json!({"_meta": now})),
        request(
            6,
            "tools/list",
            json!({"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28"}}),
        ),
        request(7, "server/discover", json!({})),
    ]);
    assert_eq!(
        answers[0]["result"]["supportedVersions"],
        json!(["2026-07-28"])
    );
    for answer in &answers[..3] {
        assert_eq!(answer["result"]["resultType"], "complete");
        let server = &answer["result"]["_meta"]["io.modelcontextprotocol/serverInfo"];
        assert_eq!(server["name"], "openflux");
    }
    for answer in &answers[..2] {
        assert!(answer["result"]["ttlMs"].is_u64());
        assert_eq!(answer["result"]["cacheScope"], "public");
    }
    assert_eq!(answers[2]["result"]["isError"], false);
    let codes: Vec<&Value> = answers[3..].iter().map(|a| &a["error"]["code"]).collect();
    assert_eq!(codes, [-32022, -32601, -32602, -32602]);
    let supported = answers[3]["error"]["data"]["supported"].as_array();
    assert!(supported.expect("a list").contains(&json!("2026-07-28")));
}

#[test]
fn a_change_has_the_result_of_the_engine() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../validation/cases/pglib/pglib_opf_case118_ieee.m");
    let net = import_network(&path).expect("reads").network;
    let k = (1..=net.branches().len())
        .find(|&k| openflux_io::screening::ends(&net, k) == "38-65")
        .expect("the line exists");
    let mut doc = openflux_io::json::to_doc(&net);
    doc.branches[k - 1].in_service = false;
    let out = openflux_io::json::from_doc(&doc).expect("valid");
    let vm = |net| {
        let solution = solve_ac(net, &AcOptions::default()).expect("solves");
        let at = net.buses().iter().position(|b| b.external_id == 38);
        solution.voltages()[at.expect("bus 38")].norm()
    };
    let (before, after) = (vm(&net), vm(&out));
    assert!((before - after).abs() > 1e-3);

    let line = |text: &str| {
        let row = text.lines().find(|l| l.starts_with("38 ")).expect("bus 38");
        row.split_whitespace()
            .nth(2)
            .expect("a voltage")
            .to_string()
    };
    let text = ok("solve_power_flow", json!({"case": path, "buses": [38]}));
    assert_eq!(line(&text), format!("{before:.4}"));
    // The built-in example is the same network; the ends may be given in any order.
    for branch in [json!("38-65"), json!("65-38"), json!(k)] {
        let text = ok(
            "solve_power_flow",
            json!({"case": "example:ieee118", "buses": [38], "changes": {"branches_out": [branch]}}),
        );
        assert_eq!(line(&text), format!("{after:.4}"));
        assert!(text.contains(&format!("changed: branch {k} (38-65) out of service\n")));
        assert!(text.contains("overloaded      16 branch(es)"), "{text}");
    }
}

#[test]
fn every_study_answers() {
    let case = "example:ieee14";
    let text = ok("describe_case", json!({"case": case}));
    assert!(
        text.contains("14 buses, 20 branches (0 out of service), 5 generators"),
        "{text}"
    );
    let changes = json!({
        "load_factor": 1.1,
        "add_load": [{"bus": 9, "p_mw": 20}],
        "generators": [{"number": 2, "p_mw": 40}],
        "balance_generation": true,
    });
    let text = ok(
        "solve_power_flow",
        json!({"case": case, "changes": changes}),
    );
    // 259 MW times 1.1, and 20 MW.
    assert!(text.contains("load            304.900 MW"), "{text}");
    assert!(text.contains("generation shared"), "{text}");
    let text = ok(
        "screen_outages",
        json!({"case": case, "pairs": true, "top": 3}),
    );
    assert!(text.contains("outages         190:"), "{text}");
    let text = ok(
        "connection_capacity",
        json!({"case": case, "direction": "load", "n_1": true, "buses": [14, 3]}),
    );
    assert!(text.contains("buses           2: 2 with a limit"), "{text}");
    assert!(text.contains("voltage at 14 (0.9"), "{text}");
    let text = ok("maximum_loading", json!({"case": case, "load_only": true}));
    assert!(text.contains("critical bus"), "{text}");
    let text = ok(
        "run_load_profile",
        json!({"case": case, "profile_csv": "time,load\nnight,0.6\nday,1.2\n"}),
    );
    assert!(text.contains("steps           2 (night to day)"), "{text}");
    let text = ok("solve_power_flow", json!({"case": case, "method": "dc"}));
    assert!(!text.contains("lowest voltages"), "{text}");
}

#[test]
fn a_missing_solution_is_diagnosed() {
    let case = "example:epri39";
    fails(
        "solve_power_flow",
        json!({"case": case}),
        "diagnose_power_flow looks for the reason",
    );
    let text = ok("diagnose_power_flow", json!({"case": case}));
    assert!(text.contains("shown[generation_far_from_load]"), "{text}");
    assert!(
        text.contains("try: balance_generation in `changes`"),
        "{text}"
    );
    // The advice works, and a case with a solution says so.
    let balanced = json!({"case": case, "changes": {"balance_generation": true}});
    ok("solve_power_flow", balanced.clone());
    let text = ok("diagnose_power_flow", balanced);
    assert!(text.contains("ok: the power flow converges"), "{text}");

    // A load in kW: the data stand out, which is no proof.
    let changes = json!({"add_load": [{"bus": 9, "p_mw": 90000, "q_mvar": 0}]});
    let text = ok(
        "diagnose_power_flow",
        json!({"case": "example:ieee14", "changes": changes}),
    );
    assert!(text.contains("shown[too_much_load]"), "{text}");
    assert!(text.contains("suspected[large_load]"), "{text}");
}

#[test]
fn mistakes_are_explained() {
    let with = |changes: Value| json!({"case": "example:ieee118", "changes": changes});
    fails("solve_power_flow", json!({}), "missing field `case`");
    fails(
        "solve_power_flow",
        json!({"case": "nowhere.m"}),
        "nowhere.m",
    );
    fails(
        "describe_case",
        json!({"case": "example:mars"}),
        "example:ieee14",
    );
    fails(
        "solve_power_flow",
        with(json!({"load_scale": 2})),
        "unknown field `load_scale`",
    );
    fails(
        "solve_power_flow",
        with(json!({"load_factor": 9})),
        "error: ",
    );
    fails(
        "solve_power_flow",
        with(json!({"branches_out": [999]})),
        "no branch 999",
    );
    fails(
        "solve_power_flow",
        with(json!({"branches_out": ["1-99"]})),
        "no branch",
    );
    // Two circuits between these buses.
    fails(
        "solve_power_flow",
        with(json!({"branches_out": ["42-49"]})),
        "several branches",
    );
    fails(
        "solve_power_flow",
        with(json!({"generators": [{"number": 0}]})),
        "no generator 0",
    );
    fails(
        "solve_power_flow",
        with(json!({"add_load": [{"bus": 500, "p_mw": 1}]})),
        "500",
    );
    fails(
        "solve_power_flow",
        json!({"case": "example:ieee14", "buses": [77]}),
        "no bus 77",
    );
    fails(
        "run_load_profile",
        json!({"case": "example:ieee14"}),
        "either profile_path",
    );
    fails(
        "run_load_profile",
        json!({"case": "example:ieee14", "profile_csv": "time,wind\n1,2\n"}),
        "wind",
    );
}
