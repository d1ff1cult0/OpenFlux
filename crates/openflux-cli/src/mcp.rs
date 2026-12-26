//! `openflux mcp`: the studies as tools for AI assistants, over the Model Context
//! Protocol on standard input and output (one JSON-RPC message per line).
//!
//! Two generations of the protocol are served. Since 2026-07-28 every request
//! names its version in `_meta` and there is no handshake; before, a session
//! starts with `initialize`. All tools only read.

use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use openflux_core::{Network, missing_ratings, validate};
use openflux_io::json::LoadDoc;
use openflux_io::screening::{self, LostGeneration, OutageSet, Rules};
use openflux_io::series::{Profile, SeriesError, SeriesOptions, run_series};
use openflux_io::{api, balance, capacity, continuation, json as network_json};
use openflux_solver::{AcOptions, CpfDirection, CpfOptions, Method, PowerFlowError, diagnose};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};

use crate::{cases, report};

/// Versions with a request envelope, newest first.
const MODERN: [&str; 1] = ["2026-07-28"];
/// Versions with a handshake, newest first.
const LEGACY: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const VERSION_KEY: &str = "io.modelcontextprotocol/protocolVersion";
const CAPABILITIES_KEY: &str = "io.modelcontextprotocol/clientCapabilities";

/// More pairs than this take minutes, in which no other request is answered.
const MAX_PAIRS: usize = 500_000;
/// More than this (power flows times buses) takes minutes too.
const MAX_CAPACITY_WORK: u64 = 100_000_000;

const INSTRUCTIONS: &str = "Power-flow studies on electricity networks, computed by the OpenFlux \
engine. Start with describe_case. A case is the path of a MATPOWER (.m), PSS/E (.raw) or OpenFlux \
(.json) file, or a built-in example: example:ieee14, example:epri39, example:ieee118. Answer \
what-if questions with the `changes` argument; the file itself is never changed and every call \
starts from it again. If a power flow has no solution, diagnose_power_flow looks for the reason. \
Results are steady-state power flows of the model in the file: report a \
missing solution as such, and do not estimate values the tools did not return.";

struct RpcError {
    code: i64,
    message: String,
    data: Option<Value>,
}

fn rpc_error(code: i64, message: impl Into<String>) -> RpcError {
    RpcError {
        code,
        message: message.into(),
        data: None,
    }
}

/// Answers requests until standard input ends.
pub fn serve() -> ExitCode {
    let mut out = std::io::stdout().lock();
    for line in std::io::stdin().lock().split(b'\n') {
        let Ok(line) = line else { break };
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let answer = match serde_json::from_slice::<Value>(&line) {
            // Batches exist in version 2025-03-26 only.
            Ok(Value::Array(batch)) if !batch.is_empty() => {
                let answers: Vec<Value> = batch.iter().filter_map(respond).collect();
                (!answers.is_empty()).then(|| Value::Array(answers))
            }
            Ok(message) => respond(&message),
            Err(e) => Some(failed(
                &Value::Null,
                rpc_error(-32700, format!("not JSON: {e}")),
            )),
        };
        if let Some(answer) = answer {
            // Serialized JSON has no line breaks. If nobody listens, stop.
            if writeln!(out, "{answer}")
                .and_then(|()| out.flush())
                .is_err()
            {
                break;
            }
        }
    }
    ExitCode::SUCCESS
}

fn failed(id: &Value, e: RpcError) -> Value {
    let mut error = json!({"code": e.code, "message": e.message});
    if let Some(data) = e.data {
        error["data"] = data;
    }
    json!({"jsonrpc": "2.0", "id": id, "error": error})
}

/// The answer to a message; none for notifications and responses.
fn respond(message: &Value) -> Option<Value> {
    let id = message.get("id");
    let Some(method) = message.get("method").and_then(Value::as_str) else {
        let response = message.get("result").or(message.get("error")).is_some();
        let e = rpc_error(-32600, "not a JSON-RPC request");
        return (!response).then(|| failed(id.unwrap_or(&Value::Null), e));
    };
    let id = id?;
    let none = Value::Null;
    let params = message.get("params").unwrap_or(&none);
    Some(match handle(method, params) {
        Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
        Err(e) => failed(id, e),
    })
}

fn handle(method: &str, params: &Value) -> Result<Value, RpcError> {
    let server =
        json!({"name": "openflux", "title": "OpenFlux", "version": env!("CARGO_PKG_VERSION")});
    let meta = &params["_meta"];
    if let Some(version) = meta.get(VERSION_KEY) {
        if !MODERN.iter().any(|v| version == v) {
            let mut e = rpc_error(-32022, "Unsupported protocol version");
            let supported = [&MODERN[..], &LEGACY[..]].concat();
            e.data = Some(json!({"supported": supported, "requested": version}));
            return Err(e);
        }
        if !meta[CAPABILITIES_KEY].is_object() {
            return Err(rpc_error(
                -32602,
                format!("_meta has no {CAPABILITIES_KEY}"),
            ));
        }
        let (mut result, fixed) = match method {
            "server/discover" => (
                json!({
                    "supportedVersions": MODERN,
                    "capabilities": {"tools": {}},
                    "instructions": INSTRUCTIONS,
                }),
                true,
            ),
            "tools/list" => (json!({"tools": tools()}), true),
            "tools/call" => (call(params)?, false),
            _ => return Err(rpc_error(-32601, format!("no method {method:?}"))),
        };
        result["resultType"] = json!("complete");
        result["_meta"] = json!({"io.modelcontextprotocol/serverInfo": server});
        if fixed {
            // The same for everybody, until another version of the program runs.
            result["ttlMs"] = json!(3_600_000);
            result["cacheScope"] = json!("public");
        }
        return Ok(result);
    }
    match method {
        "initialize" => {
            let asked = params["protocolVersion"].as_str().unwrap_or("");
            let version = LEGACY.iter().find(|v| **v == asked).unwrap_or(&LEGACY[0]);
            Ok(json!({
                "protocolVersion": version,
                "capabilities": {"tools": {}},
                "serverInfo": server,
                "instructions": INSTRUCTIONS,
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({"tools": tools()})),
        "tools/call" => call(params),
        "server/discover" => Err(rpc_error(-32602, format!("_meta has no {VERSION_KEY}"))),
        _ => Err(rpc_error(-32601, format!("no method {method:?}"))),
    }
}

/// A what-if on the network of the file.
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields, default)]
struct Changes {
    load_factor: Option<f64>,
    branches_out: Vec<BranchRef>,
    branches_in: Vec<BranchRef>,
    add_load: Vec<AddedLoad>,
    generators: Vec<GeneratorChange>,
    balance_generation: bool,
}

/// A branch by its number, or by its end buses if that is not ambiguous.
#[derive(Deserialize)]
#[serde(untagged)]
enum BranchRef {
    Number(usize),
    Ends(String),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AddedLoad {
    bus: u64,
    p_mw: f64,
    #[serde(default)]
    q_mvar: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GeneratorChange {
    number: usize,
    p_mw: Option<f64>,
    in_service: Option<bool>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DescribeArgs {
    case: PathBuf,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SolveArgs {
    case: PathBuf,
    #[serde(default)]
    changes: Changes,
    #[serde(default)]
    method: MethodArg,
    #[serde(default)]
    enforce_q_limits: bool,
    #[serde(default)]
    buses: Vec<u64>,
    #[serde(default = "ten")]
    top: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DiagnoseArgs {
    case: PathBuf,
    #[serde(default)]
    changes: Changes,
    #[serde(default)]
    enforce_q_limits: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ScreenArgs {
    case: PathBuf,
    #[serde(default)]
    changes: Changes,
    #[serde(default)]
    method: MethodArg,
    #[serde(default)]
    pairs: bool,
    /// As in a screening request.
    #[serde(default)]
    outages: Option<Value>,
    #[serde(default)]
    lost_generation: Option<String>,
    #[serde(default)]
    overload_percent: Option<f64>,
    #[serde(default)]
    outage_rating: Option<String>,
    #[serde(default = "ten")]
    top: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CapacityArgs {
    case: PathBuf,
    #[serde(default)]
    changes: Changes,
    #[serde(default)]
    direction: Option<String>,
    #[serde(default)]
    n_1: bool,
    #[serde(default)]
    buses: Option<Vec<u64>>,
    #[serde(default)]
    q_per_p: f64,
    #[serde(default)]
    max_mw: Option<f64>,
    #[serde(default)]
    balance: Option<String>,
    #[serde(default)]
    outage_rating: Option<String>,
    #[serde(default = "ten")]
    top: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LoadingArgs {
    case: PathBuf,
    #[serde(default)]
    changes: Changes,
    #[serde(default)]
    load_only: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProfileArgs {
    case: PathBuf,
    #[serde(default)]
    changes: Changes,
    profile_path: Option<PathBuf>,
    profile_csv: Option<String>,
    #[serde(default)]
    fixed_generation: bool,
    #[serde(default = "ten")]
    top: usize,
}

#[derive(Deserialize, Default, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum MethodArg {
    #[default]
    Ac,
    Dc,
}

impl From<MethodArg> for Method {
    fn from(method: MethodArg) -> Self {
        match method {
            MethodArg::Ac => Self::AcNewtonRaphson,
            MethodArg::Dc => Self::Dc,
        }
    }
}

fn ten() -> usize {
    10
}

fn tools() -> Value {
    let case = json!({
        "type": "string",
        "description": "Path of a .m (MATPOWER), .raw (PSS/E) or .json (OpenFlux or pandapower) file, one in the IEEE Common Data Format, or example:ieee14, example:epri39 or example:ieee118",
    });
    let branches = |what: &str| {
        json!({
            "type": "array",
            "items": {"type": ["integer", "string"]},
            "description": format!("Branches to {what}: numbers (counted from 1, in the order of the file) or end buses such as \"38-65\""),
        })
    };
    let changes = json!({
        "type": "object",
        "additionalProperties": false,
        "description": "What-if changes to the network, for this call only",
        "properties": {
            "load_factor": {"type": "number", "description": "Multiplies every load, active and reactive"},
            "branches_out": branches("take out of service"),
            "branches_in": branches("put in service"),
            "add_load": {
                "type": "array",
                "description": "New loads; a negative p_mw is generation that does not control the voltage",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {"bus": {"type": "integer"}, "p_mw": {"type": "number"}, "q_mvar": {"type": "number", "default": 0}},
                    "required": ["bus", "p_mw"],
                },
            },
            "generators": {
                "type": "array",
                "description": "Other set points, or units in or out of service; describe_case lists the numbers",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {"number": {"type": "integer"}, "p_mw": {"type": "number"}, "in_service": {"type": "boolean"}},
                    "required": ["number"],
                },
            },
            "balance_generation": {
                "type": "boolean",
                "default": false,
                "description": "Share the difference between generation and load over all generators within their limits, instead of leaving it to the slack bus. Applied after the other changes",
            },
        },
    });
    let method = json!({"type": "string", "enum": ["ac", "dc"], "default": "ac", "description": "Full AC power flow, or the linear DC model without voltages and losses"});
    let top = |of: &str| json!({"type": "integer", "minimum": 0, "default": 10, "description": format!("Number of {of} listed")});
    let tool = |name: &str, title: &str, description: &str, properties: Value| {
        json!({
            "name": name,
            "title": title,
            "description": description,
            "inputSchema": {
                "type": "object",
                "properties": properties,
                "required": ["case"],
                "additionalProperties": false,
            },
            "annotations": {"title": title, "readOnlyHint": true, "openWorldHint": false},
        })
    };
    json!([
        tool(
            "describe_case",
            "Describe a network",
            "Size of a network, its load, its generators with their numbers, set points and limits, and problems found in the data. Does not solve anything.",
            json!({"case": case}),
        ),
        tool(
            "solve_power_flow",
            "Solve a power flow",
            "Solve the steady state of a network: losses, voltages, overloads, the most loaded branches and the buses with the lowest and highest voltage. Use `changes` for what-if questions, and `buses` for the voltage at given buses and the flows of the branches there.",
            json!({
                "case": case, "changes": changes, "method": method,
                "enforce_q_limits": {"type": "boolean", "default": false, "description": "Let generators give up voltage control at their reactive limits"},
                "buses": {"type": "array", "items": {"type": "integer"}, "description": "Bus numbers to report in detail"},
                "top": top("branches and buses"),
            }),
        ),
        tool(
            "diagnose_power_flow",
            "Find out why there is no solution",
            "Look for the reason why the AC power flow of a network has no solution: too much load, set points far from the load, reactive limits, a bad start, parts without supply or data that look wrong. Every finding is marked: `shown` is established by a calculation; `suspected` is a value that stands out and without which the power flow converges, which does not prove that it is wrong, so report it as something to check.",
            json!({
                "case": case, "changes": changes,
                "enforce_q_limits": {"type": "boolean", "default": false, "description": "As in the power flow without a solution"},
            }),
        ),
        tool(
            "screen_outages",
            "Screen outages (N-1, N-2)",
            "Take every branch or every generator out of service in turn (N-1), every pair of branches (N-2), or the outages of a list, and solve each case in full: which outages cause overloads, voltages outside their limits, lost load or no solution, worst first.",
            json!({
                "case": case, "changes": changes, "method": method,
                "pairs": {"type": "boolean", "default": false, "description": "Every pair of branches instead of every branch; the same as outages: \"pairs\""},
                "outages": {
                    "description": "What to take out: every branch, every pair of branches, every generator, every branch and every generator, or a list. Branches and generators are numbered from 1.",
                    "default": "branches",
                    "anyOf": [
                        {"enum": ["branches", "pairs", "generators", "all"]},
                        {"type": "array", "items": {
                            "type": "object",
                            "properties": {
                                "name": {"type": "string"},
                                "branches": {"type": "array", "items": {"type": "integer", "minimum": 1}},
                                "generators": {"type": "array", "items": {"type": "integer", "minimum": 1}}
                            },
                            "additionalProperties": false
                        }}
                    ]
                },
                "lost_generation": {"enum": ["share", "slack"], "default": "share", "description": "What covers the output of a lost generator: the other generators up to their limits, or the slack bus"},
                "overload_percent": {"type": "number", "exclusiveMinimum": 0, "default": 100, "description": "Loading in percent of rating A above which a branch counts as overloaded, for example a short-time rating of 120"},
                "outage_rating": {"enum": ["a", "b", "c"], "default": "a", "description": "The rating that applies after an outage; B is often the one for a limited time. The base case has rating A"},
                "top": top("outages"),
            }),
        ),
        tool(
            "connection_capacity",
            "Find the connection capacity",
            "How much generation or load can be connected at every bus, one bus at a time, before it overloads a branch or takes a voltage out of its range that the network keeps without it, and what sets that limit. Least room first. Capacities of different buses cannot be added.",
            json!({
                "case": case, "changes": changes,
                "direction": {"enum": ["generation", "load"], "default": "generation"},
                "n_1": {"type": "boolean", "default": false, "description": "The limits must also hold after the outage of any single branch"},
                "buses": {"type": "array", "items": {"type": "integer", "minimum": 0}, "description": "Only these buses, by number; default all"},
                "q_per_p": {"type": "number", "default": 0, "description": "Mvar per MW, produced by generation or consumed by a load"},
                "max_mw": {"type": "number", "exclusiveMinimum": 0, "description": "Largest power considered; default the load of the whole network"},
                "balance": {"enum": ["slack", "share"], "default": "slack", "description": "What compensates the addition: the slack bus, or all generators in proportion to their room"},
                "outage_rating": {"enum": ["a", "b", "c"], "default": "a", "description": "With n_1: the rating that applies after an outage; B is often the one for a limited time"},
                "top": top("buses"),
            }),
        ),
        tool(
            "maximum_loading",
            "Find the maximum loading",
            "How far the load can grow before the power flow has no solution any more (voltage collapse), with the bus that limits it. Generator reactive limits are not enforced, so the true limit can be lower.",
            json!({
                "case": case, "changes": changes,
                "load_only": {"type": "boolean", "default": false, "description": "Only the loads grow and the slack bus supplies them; otherwise generation grows with the load"},
            }),
        ),
        tool(
            "run_load_profile",
            "Run a load profile",
            "Solve a power flow for every step of a load profile, such as the 8,760 hours of a year: the steps outside the limits and the most loaded branches. The profile is CSV with a line per step and the columns time, load and generation (factors), load_mw and generation_mw (totals), the last four also for one bus as in load_mw@12.",
            json!({
                "case": case, "changes": changes,
                "profile_path": {"type": "string", "description": "Path of the CSV file"},
                "profile_csv": {"type": "string", "description": "The CSV text itself, instead of a path"},
                "fixed_generation": {"type": "boolean", "default": false, "description": "Generators without a column keep their set points and the slack bus follows the load"},
                "top": top("steps and branches"),
            }),
        ),
    ])
}

/// Runs a tool. Mistakes in the arguments and power flows without a solution are
/// results with `isError`, which the model reads and can act on.
fn call(params: &Value) -> Result<Value, RpcError> {
    let name = params["name"]
        .as_str()
        .ok_or_else(|| rpc_error(-32602, "tools/call needs the name of a tool"))?;
    let arguments = match &params["arguments"] {
        Value::Null => Value::Object(Map::new()),
        other => other.clone(),
    };
    let outcome = match name {
        "describe_case" => with(arguments, describe),
        "solve_power_flow" => with(arguments, solve),
        "diagnose_power_flow" => with(arguments, diagnosis),
        "screen_outages" => with(arguments, screen),
        "connection_capacity" => with(arguments, connection_capacity),
        "maximum_loading" => with(arguments, loading),
        "run_load_profile" => with(arguments, profile),
        _ => return Err(rpc_error(-32602, format!("Unknown tool: {name}"))),
    };
    let (text, is_error) = match outcome {
        Ok(text) => (text, false),
        Err(text) => (text, true),
    };
    Ok(json!({"content": [{"type": "text", "text": text}], "isError": is_error}))
}

fn with<A: DeserializeOwned>(
    arguments: Value,
    tool: impl Fn(A) -> Result<String, String>,
) -> Result<String, String> {
    let parsed = serde_json::from_value(arguments).map_err(|e| format!("arguments: {e}"))?;
    tool(parsed)
}

/// Opens a case; the text says what the file holds and the network does not.
fn open(case: &std::path::Path) -> Result<(Network, String), String> {
    let import = cases::open(case)?;
    let notes: String = import
        .notes
        .iter()
        .map(|n| format!("note: {n}\n"))
        .collect();
    Ok((import.network, notes))
}

/// Opens a case and applies the changes; the text lists them.
fn altered(case: &std::path::Path, changes: &Changes) -> Result<(Network, String), String> {
    let (net, mut said) = open(case)?;
    let mut doc = network_json::to_doc(&net);
    if let Some(factor) = changes.load_factor {
        if !factor.is_finite() {
            return Err("load_factor must be a number".into());
        }
        for load in &mut doc.loads {
            load.p_mw *= factor;
            load.q_mvar *= factor;
        }
        said += &format!("changed: loads times {factor}\n");
    }
    for (list, on) in [(&changes.branches_out, false), (&changes.branches_in, true)] {
        for branch in list {
            let k = find_branch(&net, branch)?;
            let state = if on { "in" } else { "out of" };
            let as_before = if doc.branches[k - 1].in_service == on {
                ", as in the file"
            } else {
                ""
            };
            doc.branches[k - 1].in_service = on;
            let ends = screening::ends(&net, k);
            said += &format!("changed: branch {k} ({ends}) {state} service{as_before}\n");
        }
    }
    for change in &changes.generators {
        let count = doc.generators.len();
        let g = change
            .number
            .checked_sub(1)
            .and_then(|k| doc.generators.get_mut(k))
            .ok_or_else(|| {
                let n = change.number;
                format!("no generator {n}: the network has {count}, counted from 1")
            })?;
        if let Some(p) = change.p_mw {
            g.p_mw = p;
        }
        if let Some(on) = change.in_service {
            g.in_service = on;
        }
        said += &format!(
            "changed: generator {} at bus {}, {} MW, {} service\n",
            change.number,
            g.bus,
            g.p_mw,
            if g.in_service { "in" } else { "out of" }
        );
    }
    for l in &changes.add_load {
        doc.loads.push(LoadDoc {
            id: None,
            bus: l.bus,
            p_mw: l.p_mw,
            const_z_p_percent: 0.0,
            const_i_p_percent: 0.0,
            const_z_q_percent: 0.0,
            const_i_q_percent: 0.0,
            q_mvar: l.q_mvar,
            in_service: true,
        });
        said += &format!(
            "changed: {} MW, {} MVAr more load at bus {}\n",
            l.p_mw, l.q_mvar, l.bus
        );
    }
    let mut net = network_json::from_doc(&doc).map_err(|e| e.to_string())?;
    if changes.balance_generation {
        let (_, result) = balance::run_balance(&net, &options(20, false));
        net = match result {
            Ok(b) => b.network,
            Err(e) => return Err(said + &failure(&net, &e)),
        };
        said += "changed: generation shared over all generators to cover load and losses\n";
    }
    Ok((net, said))
}

fn find_branch(net: &Network, branch: &BranchRef) -> Result<usize, String> {
    let count = net.branches().len();
    let ends = match branch {
        BranchRef::Number(k) if (1..=count).contains(k) => return Ok(*k),
        BranchRef::Number(k) => {
            return Err(format!(
                "no branch {k}: the network has {count}, counted from 1"
            ));
        }
        BranchRef::Ends(text) => text.trim(),
    };
    let reversed = |s: &str| s.split_once('-').map(|(a, b)| format!("{b}-{a}"));
    let found: Vec<usize> = (1..=count)
        .filter(|&k| {
            let name = screening::ends(net, k);
            name == ends || reversed(&name).as_deref() == Some(ends)
        })
        .collect();
    match found[..] {
        [k] => Ok(k),
        [] => Err(format!(
            "no branch {ends:?}; give the number of a branch or its end buses, as in \"38-65\""
        )),
        _ => Err(format!(
            "several branches connect {ends}: numbers {found:?}; give one of them, or all"
        )),
    }
}

/// A text of the command line with the names of the tools in place of the commands.
fn for_tools(text: &str) -> String {
    [
        ("`openflux diagnose`", "diagnose_power_flow"),
        ("`openflux balance`", "balance_generation in `changes`"),
        ("openflux balance", "balance_generation in `changes`"),
        ("without --enforce-q-limits", "without enforce_q_limits"),
        (
            "the voltages of the solution are in --format json",
            "these tools cannot start from that solution; `openflux diagnose CASE --format json` in a terminal has its voltages",
        ),
    ]
    .iter()
    .fold(text.to_string(), |t, (command, tool)| t.replace(command, tool))
}

fn failure(net: &Network, err: &PowerFlowError) -> String {
    for_tools(&report::failure(net, err))
}

fn options(max_iterations: usize, enforce_q_limits: bool) -> AcOptions {
    AcOptions {
        max_iterations,
        enforce_q_limits,
        ..AcOptions::default()
    }
}

fn number(v: &Value, decimals: usize) -> String {
    v.as_f64()
        .map_or(String::new(), |x| format!("{x:.decimals$}"))
}

fn describe(args: DescribeArgs) -> Result<String, String> {
    let (net, notes) = open(&args.case)?;
    let mut checked = validate(&net);
    checked.issues.extend(missing_ratings(&net));
    let (generation, load) = balance::set_points_mw(&net);
    let out_of_service = net.branches().iter().filter(|b| !b.in_service).count();
    let mut out = format!(
        "case            {}\n\
         size            {} buses, {} branches ({out_of_service} out of service), {} generators, {} loads, {} shunts, {} island(s)\n\
         load            {load:.1} MW\n\
         set points      {generation:.1} MW of generation, before the slack bus covers the rest\n",
        net.name,
        net.buses().len(),
        net.branches().len(),
        net.generators().len(),
        net.loads().len(),
        net.shunts().len(),
        checked.islands.islands.len(),
    );
    out += &notes;
    const SHOWN: usize = 20;
    for issue in checked.issues.iter().take(SHOWN) {
        out += &format!("{issue}\n");
    }
    if checked.issues.len() > SHOWN {
        out += &format!("and {} more issues\n", checked.issues.len() - SHOWN);
    }
    let doc = network_json::to_doc(&net);
    const UNITS: usize = 60;
    let limit = |v: Option<f64>| v.map_or(String::from("none"), |v| format!("{v:.1}"));
    let rows: Vec<[String; 5]> = doc
        .generators
        .iter()
        .enumerate()
        .take(UNITS)
        .map(|(k, g)| {
            [
                format!("{}", k + 1),
                g.bus.to_string(),
                format!("{:.1}", g.p_mw),
                format!("{} to {}", limit(g.p_min_mw), limit(g.p_max_mw)),
                String::from(if g.in_service { "in" } else { "out" }),
            ]
        })
        .collect();
    let head = ["generator", "bus", "MW", "limits MW", "service"].map(String::from);
    out += &report::aligned(&head, &rows);
    if doc.generators.len() > UNITS {
        out += &format!("and {} more generators\n", doc.generators.len() - UNITS);
    }
    Ok(out)
}

fn solve(args: SolveArgs) -> Result<String, String> {
    let (net, said) = altered(&args.case, &args.changes)?;
    let solver = options(20, args.enforce_q_limits);
    let (doc, result) = api::run_powerflow(&net, args.method.into(), &solver);
    let solution = result.map_err(|e| format!("{said}{}", failure(&net, &e)))?;
    let mut out = said + &report::summary(&net, &solution, &doc);
    let none = Vec::new();
    let table = |name: &str| doc[name].as_array().unwrap_or(&none);

    let flows = |rows: Vec<&Value>| -> Vec<[String; 5]> {
        rows.into_iter()
            .map(|b| {
                [
                    format!("{} ({}-{})", b["index"], b["from"], b["to"]),
                    number(&b["loading_percent"], 1),
                    number(&b["p_from_mw"], 1),
                    number(&b["q_from_mvar"], 1),
                    number(&b["p_loss_mw"], 2),
                ]
            })
            .collect()
    };
    let head =
        |first: &str| [first, "loading %", "MW from", "MVAr from", "loss MW"].map(String::from);
    let voltages = |rows: Vec<&Value>| -> Vec<[String; 6]> {
        rows.into_iter()
            .map(|b| {
                [
                    b["id"].to_string(),
                    b["kind"].as_str().unwrap_or("").to_string(),
                    number(&b["vm_pu"], 4),
                    number(&b["va_deg"], 2),
                    number(&b["p_injection_mw"], 1),
                    number(&b["q_injection_mvar"], 1),
                ]
            })
            .collect()
    };
    let bus_head =
        |first: &str| [first, "kind", "V pu", "angle deg", "net MW", "net MVAr"].map(String::from);

    if !args.buses.is_empty() {
        let mut wanted = Vec::new();
        for id in &args.buses {
            let bus = table("buses").iter().find(|b| b["id"] == *id);
            wanted.push(bus.ok_or_else(|| format!("no bus {id} in this network"))?);
        }
        out += &report::aligned(&bus_head("bus"), &voltages(wanted));
        let there = |b: &&Value| {
            args.buses
                .iter()
                .any(|id| b["from"] == *id || b["to"] == *id)
        };
        let at = table("branches").iter().filter(there).collect();
        out += &report::aligned(&head("branch there"), &flows(at));
    }
    if args.top > 0 {
        let loading = |b: &Value| b["loading_percent"].as_f64();
        let mut loaded: Vec<&Value> = table("branches")
            .iter()
            .filter(|b| loading(b).is_some())
            .collect();
        loaded.sort_by(|a, b| {
            loading(b)
                .unwrap_or(0.0)
                .total_cmp(&loading(a).unwrap_or(0.0))
        });
        loaded.truncate(args.top);
        if !loaded.is_empty() {
            out += &report::aligned(&head("most loaded branches"), &flows(loaded));
        }
        if matches!(args.method, MethodArg::Ac) {
            let vm = |b: &Value| b["vm_pu"].as_f64().unwrap_or(f64::NAN);
            let mut buses: Vec<&Value> = table("buses")
                .iter()
                .filter(|b| b["kind"] != "isolated")
                .collect();
            buses.sort_by(|a, b| vm(a).total_cmp(&vm(b)));
            let few = args.top.div_ceil(2).min(buses.len());
            out += &report::aligned(
                &bus_head("lowest voltages"),
                &voltages(buses[..few].to_vec()),
            );
            let highest = buses.iter().rev().take(few).copied().collect();
            out += &report::aligned(&bus_head("highest voltages"), &voltages(highest));
        }
    }
    Ok(out)
}

fn diagnosis(args: DiagnoseArgs) -> Result<String, String> {
    let (net, said) = altered(&args.case, &args.changes)?;
    let found = diagnose(&net, &options(20, args.enforce_q_limits));
    Ok(said + &for_tools(&report::diagnosis(&found)))
}

fn screen(args: ScreenArgs) -> Result<String, String> {
    let (net, said) = altered(&args.case, &args.changes)?;
    let in_service = net.branches().iter().filter(|b| b.in_service).count();
    let pairs = in_service * in_service.saturating_sub(1) / 2;
    let set = match &args.outages {
        Some(_) if args.pairs => return Err("give either pairs or outages".into()),
        Some(outages) => OutageSet::from_json(outages, &net)?,
        None if args.pairs => OutageSet::Pairs,
        None => OutageSet::Single,
    };
    if set == OutageSet::Pairs && pairs > MAX_PAIRS {
        return Err(format!(
            "this network has {pairs} pairs of branches, more than the {MAX_PAIRS} allowed here; \
             run `openflux screen CASE --pairs` in a terminal"
        ));
    }
    let rules = Rules {
        overload_percent: screening::check_overload_percent(
            args.overload_percent.unwrap_or(screening::OVERLOAD_PERCENT),
        )?,
        lost_generation: match &args.lost_generation {
            Some(name) => LostGeneration::from_name(name)?,
            None => LostGeneration::default(),
        },
        loading: screening::Loading::default(),
        outage_rating: match &args.outage_rating {
            Some(name) => screening::Rating::from_name(name, &net)?,
            None => screening::Rating::default(),
        },
    };
    let (doc, result) = screening::run_screening(
        &net,
        &set,
        rules,
        args.method.into(),
        &options(20, false),
        0,
    );
    match result {
        Ok(s) => Ok(said + &report::screening_summary(&net, &doc, &s, args.top)),
        Err(e) => Err(said + &failure(&net, &e)),
    }
}

fn connection_capacity(args: CapacityArgs) -> Result<String, String> {
    let (net, said) = altered(&args.case, &args.changes)?;
    let study = capacity::Study {
        direction: match &args.direction {
            Some(name) => capacity::Direction::from_name(name)?,
            None => capacity::Direction::default(),
        },
        q_per_p: args.q_per_p,
        max_mw: args.max_mw,
        balance: match &args.balance {
            Some(name) => capacity::Balance::from_name(name)?,
            None => capacity::Balance::default(),
        },
        outages: args.n_1.then_some(OutageSet::Single),
        buses: args.buses,
        outage_rating: match &args.outage_rating {
            Some(name) => screening::Rating::from_name(name, &net)?,
            None => screening::Rating::default(),
        },
        ..capacity::Study::default()
    };
    capacity::check(&study, &net)?;
    // Roughly the power flows of the study, times their size.
    let count = |n: usize| u64::try_from(n).unwrap_or(u64::MAX);
    let buses = count(study.buses.as_ref().map_or(net.buses().len(), Vec::len));
    let outages = if args.n_1 { net.branches().len() } else { 0 };
    let work = buses * (10 + count(outages)) * count(net.buses().len());
    if work > MAX_CAPACITY_WORK {
        return Err(
            "this study would take minutes; name fewer buses, or run `openflux capacity CASE --n-1` in a terminal"
                .into(),
        );
    }
    let (_, result) = capacity::run_capacity(&net, &study, &options(20, false), 0);
    match result {
        Ok(c) => Ok(said + &report::capacity_summary(&net, &study, &c, args.top)),
        Err(e) => Err(said + &failure(&net, &e)),
    }
}

fn loading(args: LoadingArgs) -> Result<String, String> {
    let (net, said) = altered(&args.case, &args.changes)?;
    let solver = CpfOptions {
        direction: if args.load_only {
            CpfDirection::LoadOnly
        } else {
            CpfDirection::LoadAndGeneration
        },
        max_iterations: 20,
        ..CpfOptions::default()
    };
    let (doc, result) = continuation::run_continuation(&net, &solver);
    match result {
        Ok(_) => Ok(said + &report::curve_summary(&doc)),
        Err(e) => Err(said + &failure(&net, &e)),
    }
}

fn profile(args: ProfileArgs) -> Result<String, String> {
    let (net, said) = altered(&args.case, &args.changes)?;
    let text = match (args.profile_path, args.profile_csv) {
        (Some(path), None) => {
            std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?
        }
        (None, Some(text)) => text,
        _ => return Err("give either profile_path or profile_csv".into()),
    };
    let data = Profile::parse(&text).map_err(|e| format!("profile: {e}"))?;
    let solver = SeriesOptions {
        generation_follows_load: !args.fixed_generation,
        range: (0, None),
        solver: options(20, false),
        threads: 0,
    };
    let (doc, result) = run_series(&net, &data, &solver);
    match result {
        Ok(s) => Ok(said + &report::series_summary(&net, &doc, &s, args.top)),
        Err(SeriesError::Profile(e)) => Err(format!("profile: {e}")),
        Err(SeriesError::Network(e)) => Err(said + &failure(&net, &e)),
    }
}
