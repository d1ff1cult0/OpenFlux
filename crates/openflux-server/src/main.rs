//! `openflux-server`: a small synchronous HTTP API around the engine.
//!
//! | Method | Path                      | Body / result                                      |
//! |--------|---------------------------|----------------------------------------------------|
//! | GET    | `/health`                 | `{"status":"ok","version":...}`                    |
//! | GET    | `/v0/cases`               | corpus case list (id, size, source, license)       |
//! | GET    | `/v0/cases/{id}`          | the case as an `openflux.network` document         |
//! | POST   | `/v0/powerflow`           | `openflux.powerflow-request` → result document     |
//! | POST   | `/v0/continuation`        | `openflux.continuation-request` → result document  |
//! | POST   | `/v0/balance`             | `openflux.balance-request` → result document       |
//! | POST   | `/v0/diagnosis`           | `openflux.powerflow-request` → diagnosis document  |
//! | POST   | `/v0/validation/run`      | runs the validation corpus, returns the report     |
//! | GET    | `/v0/benchmarks/baseline` | stored benchmark baseline                          |
//!
//! Configuration (environment): `OPENFLUX_BIND` (default `127.0.0.1:8650`),
//! `OPENFLUX_ROOT` (repository root holding `validation/` and `benchmarks/`,
//! default `.`); empty values count as unset. Requests are handled by a fixed pool of worker threads; the
//! solver itself is single-threaded per request. Bodies above 32 MiB are
//! rejected.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{Value, json};
use tiny_http::{Header, Method, Request, Response, Server};

const MAX_BODY: u64 = 32 * 1024 * 1024;

fn respond(req: Request, status: u16, body: String) {
    let header = Header::from_bytes("Content-Type", "application/json").expect("static header");
    let _ = req.respond(
        Response::from_string(body)
            .with_status_code(status)
            .with_header(header),
    );
}

fn error(req: Request, status: u16, message: &str) {
    respond(req, status, json!({"error": message}).to_string());
}

fn read_body(req: &mut Request) -> Result<String, String> {
    if req.body_length().is_some_and(|n| n as u64 > MAX_BODY) {
        return Err("request body too large".into());
    }
    let mut body = String::new();
    req.as_reader()
        .take(MAX_BODY + 1)
        .read_to_string(&mut body)
        .map_err(|e| e.to_string())?;
    if body.len() as u64 > MAX_BODY {
        return Err("request body too large".into());
    }
    Ok(body)
}

fn list_cases(root: &Path) -> Result<Value, String> {
    let corpus = openflux_validate::load_corpus(&root.join("validation/corpus.json"))?;
    let mut out = Vec::new();
    for c in &corpus.cases {
        let reference: Option<Value> =
            std::fs::read_to_string(root.join("validation").join(&c.reference))
                .ok()
                .and_then(|t| serde_json::from_str(&t).ok());
        let ac_converges = reference
            .as_ref()
            .and_then(|r| r["ac"]["converged"].as_bool());
        let buses = reference
            .as_ref()
            .and_then(|r| r["dc"]["bus"]["id"].as_array().map(|a| a.len()));
        out.push(
            json!({"id": c.id, "buses": buses, "source": c.source, "license": c.license,
                        "tier": c.tier, "reason": c.reason, "tags": c.tags, "reference_ac_converges": ac_converges}),
        );
    }
    Ok(Value::Array(out))
}

fn get_case(root: &Path, id: &str) -> Result<Option<String>, String> {
    let corpus = openflux_validate::load_corpus(&root.join("validation/corpus.json"))?;
    let Some(entry) = corpus.cases.iter().find(|c| c.id == id) else {
        return Ok(None);
    };
    let net = openflux_io::load_network(&root.join("validation").join(&entry.path))
        .map_err(|e| e.to_string())?;
    Ok(Some(openflux_io::json::to_json_string(&net)))
}

fn run_validation(root: &Path) -> Result<String, String> {
    let manifest = root.join("validation/corpus.json");
    let corpus = openflux_validate::load_corpus(&manifest)?;
    let dir = manifest.parent().map(PathBuf::from).unwrap_or_default();
    let (mut infos, mut checks) = (Vec::new(), Vec::new());
    for entry in &corpus.cases {
        let (info, mut c) = openflux_validate::run_case(&dir, &corpus, entry);
        infos.extend(info);
        checks.append(&mut c);
    }
    let report = openflux_validate::report::build(infos, checks, corpus.tolerances);
    serde_json::to_string(&report).map_err(|e| e.to_string())
}

fn handle(root: &Path, mut req: Request) {
    let url = req.url().split('?').next().unwrap_or("").to_string();
    match (req.method().clone(), url.as_str()) {
        (Method::Get, "/health") => respond(
            req,
            200,
            json!({"status": "ok", "version": env!("CARGO_PKG_VERSION")}).to_string(),
        ),
        (Method::Get, "/v0/cases") => match list_cases(root) {
            Ok(v) => respond(req, 200, v.to_string()),
            Err(e) => error(req, 500, &e),
        },
        (Method::Get, path) if path.starts_with("/v0/cases/") => {
            let id = &path["/v0/cases/".len()..];
            match get_case(root, id) {
                Ok(Some(text)) => respond(req, 200, text),
                Ok(None) => error(req, 404, "unknown case"),
                Err(e) => error(req, 500, &e),
            }
        }
        (Method::Post, "/v0/powerflow") => match read_body(&mut req) {
            Ok(body) => respond(req, 200, openflux_io::api::handle_powerflow_json(&body)),
            Err(e) => error(req, 413, &e),
        },
        (Method::Post, "/v0/continuation") => match read_body(&mut req) {
            Ok(body) => respond(
                req,
                200,
                openflux_io::continuation::handle_continuation_json(&body),
            ),
            Err(e) => error(req, 413, &e),
        },
        (Method::Post, "/v0/balance") => match read_body(&mut req) {
            Ok(body) => respond(req, 200, openflux_io::balance::handle_balance_json(&body)),
            Err(e) => error(req, 413, &e),
        },
        (Method::Post, "/v0/diagnosis") => match read_body(&mut req) {
            Ok(body) => respond(
                req,
                200,
                openflux_io::diagnosis::handle_diagnosis_json(&body),
            ),
            Err(e) => error(req, 413, &e),
        },
        (Method::Post, "/v0/validation/run") => match run_validation(root) {
            Ok(text) => respond(req, 200, text),
            Err(e) => error(req, 500, &e),
        },
        (Method::Get, "/v0/benchmarks/baseline") => {
            let dir = root.join("benchmarks");
            let file = std::fs::read_dir(&dir).ok().and_then(|it| {
                it.filter_map(|e| e.ok().map(|e| e.path())).find(|p| {
                    p.file_name()
                        .is_some_and(|n| n.to_string_lossy().starts_with("baseline"))
                })
            });
            match file.and_then(|p| std::fs::read_to_string(p).ok()) {
                Some(text) => respond(req, 200, text),
                None => error(req, 404, "no benchmark baseline found"),
            }
        }
        _ => error(req, 404, "not found"),
    }
}

/// A configuration value, or its default when unset or blank (as in a copied
/// `.env` file).
fn setting(value: Option<String>, default: &str) -> String {
    match value.as_deref().map(str::trim) {
        None | Some("") => default.to_string(),
        Some(v) => v.to_string(),
    }
}

const HELP: &str = "\
OpenFlux engine over HTTP: power flow, maximum loading, balancing, the
reason why there is no solution, and the case library, as JSON.

Usage: openflux-server [--help | --version]

It takes its settings from the environment:
  OPENFLUX_BIND  address and port to listen on [default: 127.0.0.1:8650]
  OPENFLUX_ROOT  directory with validation/ and benchmarks/ [default: .]

Try it: curl http://127.0.0.1:8650/health
";

/// What the arguments ask for instead of serving: text for standard output, or
/// a message about an argument that does not exist.
fn answer(mut args: impl Iterator<Item = String>) -> Option<Result<String, String>> {
    Some(match args.next()?.as_str() {
        "-h" | "--help" => Ok(HELP.into()),
        "-V" | "--version" => Ok(format!("openflux-server {}\n", env!("CARGO_PKG_VERSION"))),
        other => Err(format!("unexpected argument '{other}'\n\n{HELP}")),
    })
}

fn main() {
    match answer(std::env::args().skip(1)) {
        None => {}
        Some(Ok(text)) => return print!("{text}"),
        Some(Err(message)) => {
            eprint!("error: {message}");
            std::process::exit(2);
        }
    }
    let bind = setting(std::env::var("OPENFLUX_BIND").ok(), "127.0.0.1:8650");
    let root = Arc::new(PathBuf::from(setting(
        std::env::var("OPENFLUX_ROOT").ok(),
        ".",
    )));
    let server = match Server::http(&bind) {
        Ok(s) => Arc::new(s),
        Err(e) => {
            eprintln!("error: cannot bind {bind}: {e}");
            std::process::exit(1);
        }
    };
    eprintln!(
        "openflux-server {} listening on http://{bind} (root {})",
        env!("CARGO_PKG_VERSION"),
        root.display()
    );
    let workers = std::thread::available_parallelism()
        .map_or(2, |n| n.get())
        .clamp(2, 8);
    let handles: Vec<_> = (0..workers)
        .map(|_| {
            let (server, root) = (Arc::clone(&server), Arc::clone(&root));
            std::thread::spawn(move || {
                for req in server.incoming_requests() {
                    handle(&root, req);
                }
            })
        })
        .collect();
    for h in handles {
        let _ = h.join();
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::path::Path;

    use super::{Server, answer, handle, setting};

    #[test]
    fn a_missing_solution_is_diagnosed() {
        let server = Server::http("127.0.0.1:0").unwrap();
        let address = server.server_addr().to_ip().unwrap();
        let case = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../validation/cases/pglib/pglib_opf_case39_epri.m");
        let net = openflux_io::load_network(&case).unwrap();
        let network = openflux_io::json::to_json_string(&net);
        let ask = |body: String| {
            let mut stream = TcpStream::connect(address).unwrap();
            write!(
                stream,
                "POST /v0/diagnosis HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            handle(Path::new("."), server.recv().unwrap());
            let mut text = String::new();
            stream.read_to_string(&mut text).unwrap();
            text
        };
        let text = ask(format!("{{\"network\": {network}}}"));
        assert!(text.starts_with("HTTP/1.1 200"), "{text}");
        assert!(text.contains("generation_far_from_load") && text.contains("\"shown\""));
        assert!(ask("{".into()).contains("bad_request"));
    }

    #[test]
    fn arguments_get_an_answer_instead_of_a_server() {
        let ask = |args: &[&str]| answer(args.iter().map(|a| (*a).to_string()));
        assert!(ask(&[]).is_none());
        assert!(ask(&["--help"]).unwrap().unwrap().contains("OPENFLUX_BIND"));
        assert!(ask(&["--version"]).unwrap().is_ok());
        assert!(ask(&["--port"]).unwrap().unwrap_err().contains("'--port'"));
    }

    #[test]
    fn blank_settings_count_as_unset() {
        for unset in [None, Some(""), Some("  ")] {
            assert_eq!(setting(unset.map(String::from), "x"), "x");
        }
        assert_eq!(setting(Some(" 0.0.0.0:80 ".into()), "x"), "0.0.0.0:80");
    }
}
