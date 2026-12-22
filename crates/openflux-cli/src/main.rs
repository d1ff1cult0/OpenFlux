//! `openflux`: load, check and solve power networks from the command line.
//!
//! Exit codes: 0 success, 1 usage or I/O error, 2 solver did not converge or
//! failed numerically, 3 the network is invalid.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::{Parser, Subcommand, ValueEnum};
use openflux_core::{Network, validate};
use openflux_io::{api, continuation, json, load_network, results};
use openflux_solver::{
    AcOptions, CpfDirection, CpfOptions, Initialization, PowerFlowError, PowerFlowSolution,
    solve_ac, solve_dc,
};

#[derive(Parser)]
#[command(name = "openflux", version, about = "OpenFlux power-flow engine")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Clone, Copy, ValueEnum)]
enum Method {
    /// Full AC power flow (Newton-Raphson).
    Ac,
    /// Linearized DC power flow.
    Dc,
}

#[derive(Clone, Copy, ValueEnum)]
enum Format {
    /// Machine-readable JSON (openflux.powerflow-result v0).
    Json,
    /// Human-readable summary.
    Summary,
}

#[derive(Clone, Copy, ValueEnum)]
enum Direction {
    /// Loads and generator active power grow together.
    LoadAndGeneration,
    /// Only the loads grow; the slack supplies the increase.
    LoadOnly,
}

#[derive(Clone, Copy, ValueEnum)]
enum CurveFormat {
    /// Machine-readable JSON (openflux.continuation-result v0).
    Json,
    /// The PV curve as CSV: lambda, load and the voltage of every bus.
    Csv,
    /// Human-readable summary.
    Summary,
}

#[derive(Subcommand)]
enum Command {
    /// Solve a power flow (.m MATPOWER case or .json OpenFlux network).
    Solve {
        /// Case file.
        case: PathBuf,
        /// Formulation.
        #[arg(long, value_enum, default_value = "ac")]
        method: Method,
        /// Convergence tolerance on the largest power mismatch, per unit.
        #[arg(long, default_value_t = 1e-8)]
        tol: f64,
        /// Maximum Newton iterations.
        #[arg(long, default_value_t = 10)]
        max_iter: usize,
        /// Start from |V| = 1 pu and zero angles instead of the case data.
        #[arg(long)]
        flat_start: bool,
        /// Enforce generator reactive limits by switching buses from PV to PQ
        /// (MATPOWER ENFORCE_Q_LIMS = 1). AC only.
        #[arg(long)]
        enforce_q_limits: bool,
        /// Output format.
        #[arg(long, value_enum, default_value = "summary")]
        format: Format,
        /// Write output to this file instead of standard output.
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Find the maximum loading of a case and its PV curve (continuation
    /// power flow; generator reactive limits are not enforced).
    Cpf {
        /// Case file.
        case: PathBuf,
        /// What grows with the loading.
        #[arg(long, value_enum, default_value = "load-and-generation")]
        direction: Direction,
        /// Convergence tolerance on the largest power mismatch, per unit.
        #[arg(long, default_value_t = 1e-8)]
        tol: f64,
        /// Maximum Newton iterations of the base case and of each corrector.
        #[arg(long, default_value_t = 20)]
        max_iter: usize,
        /// Start the base case from |V| = 1 pu and zero angles.
        #[arg(long)]
        flat_start: bool,
        /// Output format.
        #[arg(long, value_enum, default_value = "summary")]
        format: CurveFormat,
        /// Write output to this file instead of standard output.
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Validate a case and report all issues.
    Check {
        /// Case file.
        case: PathBuf,
    },
    /// Convert a case to the native OpenFlux JSON network format.
    Convert {
        /// Input case file.
        case: PathBuf,
        /// Output .json file (standard output if omitted).
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
}

fn write_out(output: Option<&Path>, text: &str) -> Result<(), String> {
    match output {
        Some(p) => std::fs::write(p, text).map_err(|e| format!("{}: {e}", p.display())),
        None => {
            let mut out = std::io::stdout().lock();
            out.write_all(text.as_bytes())
                .and_then(|_| out.flush())
                .map_err(|e| e.to_string())
        }
    }
}

fn load(path: &Path) -> Result<Network, ExitCode> {
    load_network(path).map_err(|e| {
        eprintln!("error: {}: {e}", path.display());
        ExitCode::from(1)
    })
}

fn summary(net: &Network, sol: &PowerFlowSolution, doc: &serde_json::Value) -> String {
    let s = &doc["summary"];
    let c = &sol.convergence;
    let mut out = String::new();
    out += &format!("case            {}\n", net.name);
    out += &format!("method          {}\n", sol.method.as_str());
    out += &format!(
        "status          converged in {} iteration(s), max mismatch {:.3e} pu\n",
        c.iterations, c.max_mismatch_pu
    );
    out += &format!("buses/branches  {} / {}\n", s["buses"], s["branches"]);
    out += &format!(
        "generation      {:.3} MW, {:.3} MVAr\n",
        s["generation_mw"].as_f64().unwrap_or(f64::NAN),
        s["generation_mvar"].as_f64().unwrap_or(f64::NAN)
    );
    out += &format!(
        "load            {:.3} MW, {:.3} MVAr\n",
        s["load_mw"].as_f64().unwrap_or(f64::NAN),
        s["load_mvar"].as_f64().unwrap_or(f64::NAN)
    );
    out += &format!(
        "branch losses   {:.3} MW, {:.3} MVAr\n",
        s["branch_losses_mw"].as_f64().unwrap_or(f64::NAN),
        s["branch_losses_mvar"].as_f64().unwrap_or(f64::NAN)
    );
    out += &format!(
        "voltage range   {:.4} .. {:.4} pu\n",
        s["vm_min_pu"].as_f64().unwrap_or(f64::NAN),
        s["vm_max_pu"].as_f64().unwrap_or(f64::NAN)
    );
    out += &format!("overloaded      {} branch(es)\n", s["overloaded_branches"]);
    for n in &sol.notices {
        out += &format!("notice[{}]: {}\n", n.code, n.message);
    }
    out
}

fn curve_summary(doc: &serde_json::Value) -> String {
    let s = &doc["summary"];
    let num = |v: &serde_json::Value| v.as_f64().unwrap_or(f64::NAN);
    let mut out = String::new();
    out += &format!("case            {}\n", doc["case"].as_str().unwrap_or(""));
    out += &format!("method          {}\n", doc["method"].as_str().unwrap_or(""));
    out += &format!(
        "direction       {}\n",
        doc["direction"].as_str().unwrap_or("")
    );
    out += &format!(
        "maximum loading lambda = {:.6} ({:.4} times the base load)\n",
        num(&s["lambda_max"]),
        1.0 + num(&s["lambda_max"])
    );
    out += &format!(
        "load            {:.3} MW base, {:.3} MW at the limit, margin {:.3} MW\n",
        num(&s["base_load_mw"]),
        num(&s["max_load_mw"]),
        num(&s["margin_mw"])
    );
    let critical = &s["critical_bus"];
    let bus = doc["buses"]
        .as_array()
        .and_then(|b| b.iter().find(|b| b["id"] == *critical));
    if let Some(b) = bus {
        out += &format!(
            "critical bus    {critical} ({:.4} pu base, {:.4} pu at the limit)\n",
            num(&b["vm_base_pu"]),
            num(&b["vm_nose_pu"])
        );
    }
    out += &format!(
        "curve           {} points, {} corrector iterations\n",
        doc["curve"].as_array().map_or(0, Vec::len),
        s["corrector_iterations"]
    );
    out += "note            generator reactive limits are not enforced along the curve\n";
    out
}

/// Reports a solver error on standard error and returns its exit code.
fn report_failure(err: &PowerFlowError) -> ExitCode {
    let code = match err {
        PowerFlowError::InvalidNetwork { errors } => {
            for e in errors {
                eprintln!("{e}");
            }
            3
        }
        _ => 2,
    };
    eprintln!("error: {err}");
    ExitCode::from(code)
}

fn main() -> ExitCode {
    match Cli::parse().command {
        Command::Check { case } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let report = validate(&net);
            println!(
                "{}: {} buses, {} branches, {} generators, {} loads, {} shunts, {} island(s)",
                net.name,
                net.buses().len(),
                net.branches().len(),
                net.generators().len(),
                net.loads().len(),
                net.shunts().len(),
                report.islands.islands.len()
            );
            for issue in &report.issues {
                println!("{issue}");
            }
            if report.has_errors() {
                ExitCode::from(3)
            } else {
                println!("ok: no errors ({} warning(s))", report.warnings().count());
                ExitCode::SUCCESS
            }
        }
        Command::Convert { case, output } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            match write_out(output.as_deref(), &(json::to_json_string(&net) + "\n")) {
                Ok(()) => ExitCode::SUCCESS,
                Err(e) => {
                    eprintln!("error: {e}");
                    ExitCode::from(1)
                }
            }
        }
        Command::Cpf {
            case,
            direction,
            tol,
            max_iter,
            flat_start,
            format,
            output,
        } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let options = CpfOptions {
                direction: match direction {
                    Direction::LoadAndGeneration => CpfDirection::LoadAndGeneration,
                    Direction::LoadOnly => CpfDirection::LoadOnly,
                },
                tolerance_pu: tol,
                max_iterations: max_iter,
                initialization: if flat_start {
                    Initialization::Flat
                } else {
                    Initialization::CaseData
                },
                ..CpfOptions::default()
            };
            let (doc, result) = continuation::run_continuation(&net, &options);
            let code = match &result {
                Ok(_) => ExitCode::SUCCESS,
                Err(err) => report_failure(err),
            };
            let text = match (format, result.is_ok()) {
                (CurveFormat::Json, _) => {
                    serde_json::to_string_pretty(&doc).expect("serializable") + "\n"
                }
                (CurveFormat::Csv, true) => continuation::curve_csv(&doc),
                (CurveFormat::Summary, true) => curve_summary(&doc),
                (_, false) => String::new(),
            };
            if let Err(e) = write_out(output.as_deref(), &text) {
                eprintln!("error: {e}");
                return ExitCode::from(1);
            }
            code
        }
        Command::Solve {
            case,
            method,
            tol,
            max_iter,
            flat_start,
            enforce_q_limits,
            format,
            output,
        } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let options = AcOptions {
                tolerance_pu: tol,
                max_iterations: max_iter,
                initialization: if flat_start {
                    Initialization::Flat
                } else {
                    Initialization::CaseData
                },
                enforce_q_limits,
            };
            let (result, method_name) = match method {
                Method::Ac => (solve_ac(&net, &options), "ac-newton-raphson"),
                Method::Dc => (solve_dc(&net), "dc"),
            };
            let warnings: Vec<_> = validate(&net).warnings().cloned().collect();
            let (text, code) = match &result {
                Ok(sol) => {
                    let mut doc = results::solution_to_json(&net, sol, &warnings);
                    doc["reproducibility"] = api::reproducibility(&net, method_name, &options);
                    let text = match format {
                        Format::Json => {
                            serde_json::to_string_pretty(&doc).expect("serializable") + "\n"
                        }
                        Format::Summary => summary(&net, sol, &doc),
                    };
                    (text, ExitCode::SUCCESS)
                }
                Err(err) => {
                    let code = report_failure(err);
                    let text = match format {
                        Format::Json => {
                            let mut doc = results::error_to_json(&net.name, method_name, err);
                            doc["reproducibility"] =
                                api::reproducibility(&net, method_name, &options);
                            serde_json::to_string_pretty(&doc).expect("serializable") + "\n"
                        }
                        Format::Summary => String::new(),
                    };
                    (text, code)
                }
            };
            if let Err(e) = write_out(output.as_deref(), &text) {
                eprintln!("error: {e}");
                return ExitCode::from(1);
            }
            code
        }
    }
}
