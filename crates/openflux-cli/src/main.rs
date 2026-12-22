//! `openflux`: load, check and solve power networks from the command line.
//!
//! Exit codes: 0 success, 1 usage or I/O error, 2 solver did not converge or
//! failed numerically, 3 the network is invalid.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::{Parser, Subcommand, ValueEnum};
use openflux_core::{Network, validate};
use openflux_io::matpower_writer::to_matpower;
use openflux_io::screening::{self, OutageRow, OutageSet, Screening};
use openflux_io::series::{self, Profile, Series, SeriesError, SeriesOptions};
use openflux_io::{api, balance, continuation, import_network, json, results};
use openflux_solver::{
    AcOptions, CpfDirection, CpfOptions, Initialization, PowerFlowError, PowerFlowSolution,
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

impl From<Method> for openflux_solver::Method {
    fn from(method: Method) -> Self {
        match method {
            Method::Ac => Self::AcNewtonRaphson,
            Method::Dc => Self::Dc,
        }
    }
}

fn ac_options(tol: f64, max_iter: usize, flat_start: bool, enforce_q_limits: bool) -> AcOptions {
    AcOptions {
        tolerance_pu: tol,
        max_iterations: max_iter,
        initialization: if flat_start {
            Initialization::Flat
        } else {
            Initialization::CaseData
        },
        enforce_q_limits,
    }
}

#[derive(Clone, Copy, ValueEnum)]
enum Format {
    /// Machine-readable JSON (openflux.powerflow-result v0).
    Json,
    /// Human-readable summary.
    Summary,
    /// One table for a spreadsheet; --table picks it.
    Csv,
}

#[derive(Clone, Copy, ValueEnum)]
enum NetworkFormat {
    /// The openflux.network document.
    Json,
    /// MATPOWER case format version 2.
    Matpower,
}

/// Table of a CSV result.
#[derive(Clone, Copy, ValueEnum)]
enum Table {
    Buses,
    Branches,
    Generators,
}

#[derive(Clone, Copy, ValueEnum)]
enum CheckFormat {
    /// Machine-readable JSON (openflux.check-report v0).
    Json,
    /// One line per issue.
    Text,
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

#[derive(Clone, Copy, ValueEnum)]
enum ScreenFormat {
    /// Machine-readable JSON (openflux.screening-result v0).
    Json,
    /// One line per outage.
    Csv,
    /// Totals and the most severe outages.
    Summary,
}

#[derive(Clone, Copy, ValueEnum)]
enum SeriesFormat {
    /// Machine-readable JSON (openflux.series-result v0).
    Json,
    /// One table for a spreadsheet; --table picks it.
    Csv,
    /// Totals, the most severe steps and the most loaded branches.
    Summary,
}

/// Table of a CSV series.
#[derive(Clone, Copy, ValueEnum)]
enum SeriesTable {
    /// One line per step.
    Steps,
    /// The highest loading of every branch.
    Branches,
    /// The lowest and highest voltage of every bus.
    Buses,
}

#[derive(Subcommand)]
enum Command {
    /// Solve a power flow (.m MATPOWER case, .raw PSS/E file or .json OpenFlux network).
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
        /// Table to write with --format csv.
        #[arg(long, value_enum, default_value = "buses")]
        table: Table,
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
    /// Take branches out of service in turn (N-1) and report what each outage
    /// overloads, which voltages it breaks and how much load it cuts off.
    Screen {
        /// Case file.
        case: PathBuf,
        /// Take out every pair of branches instead (N-2).
        #[arg(long)]
        pairs: bool,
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
        /// Enforce generator reactive limits. AC only.
        #[arg(long)]
        enforce_q_limits: bool,
        /// Processor threads; 0 uses all. Results do not depend on it.
        #[arg(long, default_value_t = 0)]
        threads: usize,
        /// Number of outages in the summary.
        #[arg(long, default_value_t = 15)]
        top: usize,
        /// Output format.
        #[arg(long, value_enum, default_value = "summary")]
        format: ScreenFormat,
        /// Write output to this file instead of standard output.
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Solve a power flow for every step of a load profile, such as the hours of
    /// a year.
    ///
    /// The profile is a CSV file with one line per step. Its columns are `time`
    /// (a label), `load` and `generation` (factors on the values in the case),
    /// `load_mw` and `generation_mw` (totals in MW), and the last four for one bus,
    /// as in `load@12`. Generators without a column share the change in load.
    Series {
        /// Case file.
        case: PathBuf,
        /// Profile (.csv).
        profile: PathBuf,
        /// Generators without a column keep their set points; the slack bus
        /// supplies the change in load.
        #[arg(long)]
        fixed_generation: bool,
        /// Write the network at this step (from 1) as OpenFlux JSON instead of
        /// solving the series.
        #[arg(long, value_name = "STEP", conflicts_with_all = ["format", "table"])]
        network_at: Option<usize>,
        /// Convergence tolerance on the largest power mismatch, per unit.
        #[arg(long, default_value_t = 1e-8)]
        tol: f64,
        /// Maximum Newton iterations.
        #[arg(long, default_value_t = 10)]
        max_iter: usize,
        /// Start from |V| = 1 pu and zero angles instead of the case data.
        #[arg(long)]
        flat_start: bool,
        /// Enforce generator reactive limits.
        #[arg(long)]
        enforce_q_limits: bool,
        /// Processor threads; 0 uses all. Results do not depend on it.
        #[arg(long, default_value_t = 0)]
        threads: usize,
        /// Number of steps and branches in the summary.
        #[arg(long, default_value_t = 10)]
        top: usize,
        /// Output format.
        #[arg(long, value_enum, default_value = "summary")]
        format: SeriesFormat,
        /// Table to write with --format csv.
        #[arg(long, value_enum, default_value = "steps")]
        table: SeriesTable,
        /// Write output to this file instead of standard output.
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Validate a case and report all issues.
    Check {
        /// Case file.
        case: PathBuf,
        /// Output format.
        #[arg(long, value_enum, default_value = "text")]
        format: CheckFormat,
    },
    /// Share the difference between generation and load over all generators.
    ///
    /// Writes the network with new active set points as OpenFlux JSON. Use it
    /// when a power flow has no solution because the set points in the file do
    /// not cover the load, which leaves the whole difference to the slack bus.
    Balance {
        /// Input case file.
        case: PathBuf,
        /// Convergence tolerance on the largest power mismatch, per unit.
        #[arg(long, default_value_t = 1e-8)]
        tol: f64,
        /// Maximum Newton iterations of each power flow.
        #[arg(long, default_value_t = 20)]
        max_iter: usize,
        /// Start from 1 pu and zero angles instead of the voltages in the case.
        #[arg(long)]
        flat_start: bool,
        /// Enforce generator reactive limits.
        #[arg(long)]
        enforce_q_limits: bool,
        /// Output .json file (standard output if omitted).
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Convert a case to a MATPOWER case or the native OpenFlux JSON format.
    Convert {
        /// Input case file (.m, .raw or .json).
        case: PathBuf,
        /// Output file; .m gives a MATPOWER case, anything else JSON (standard
        /// output if omitted).
        #[arg(short, long)]
        output: Option<PathBuf>,
        /// Output format, whatever the extension of the output file.
        #[arg(long, value_enum)]
        to: Option<NetworkFormat>,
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
    let import = import_network(path).map_err(|e| {
        eprintln!("error: {}: {e}", path.display());
        ExitCode::from(1)
    })?;
    for note in &import.notes {
        eprintln!("note: {}: {note}", path.display());
    }
    Ok(import.network)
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
    // A few of each kind; a large network can have hundreds.
    const SHOWN: usize = 3;
    let mut kinds: Vec<(&str, usize)> = Vec::new();
    for n in &sol.notices {
        let at = kinds.iter().position(|k| k.0 == n.code).unwrap_or_else(|| {
            kinds.push((n.code, 0));
            kinds.len() - 1
        });
        kinds[at].1 += 1;
        if kinds[at].1 <= SHOWN {
            out += &format!("notice[{}]: {}\n", n.code, n.message);
        }
    }
    for (code, count) in kinds {
        if count > SHOWN {
            let more = count - SHOWN;
            out += &format!("notice[{code}]: {more} more; --format json lists them all\n");
        }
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

fn screening_summary(net: &Network, doc: &serde_json::Value, s: &Screening, top: usize) -> String {
    let t = &doc["summary"];
    let mut out = String::new();
    out += &format!("case            {}\n", net.name);
    out += &format!("method          {}\n", doc["method"].as_str().unwrap_or(""));
    out += &format!(
        "base case       {} overload(s), highest loading {}\n",
        s.base.overloads,
        percent(s.base.max_loading_percent)
    );
    out += &format!(
        "outages         {}: {} secure, {} with new violations, {} cutting off load, {} without solution\n",
        t["outages"],
        t["secure"],
        t["with_new_violations"],
        t["with_lost_load"],
        t["without_solution"]
    );
    let worst: Vec<&OutageRow> = s
        .by_severity()
        .into_iter()
        .map(|i| &s.outages[i])
        .filter(|r| !r.secure)
        .take(top)
        .collect();
    if worst.is_empty() {
        return out;
    }
    let ends = |k: usize| screening::ends(net, k);
    let table: Vec<[String; 7]> = worst
        .iter()
        .map(|r| {
            let l = &r.limits;
            [
                r.branches
                    .iter()
                    .map(|&k| ends(k))
                    .collect::<Vec<_>>()
                    .join(" + "),
                r.status.replace('_', " "),
                match l.max_loading_percent {
                    None if r.status != "converged" => String::new(),
                    loading => percent(loading),
                },
                l.max_loading_branch.map_or(String::new(), ends),
                if r.status == "converged" {
                    r.new_overloads.to_string()
                } else {
                    String::new()
                },
                l.vm_min_pu.map_or(String::new(), |v| {
                    format!("{v:.3} at {}", l.vm_min_bus.unwrap_or_default())
                }),
                if r.lost_load_mw == 0.0 {
                    String::new()
                } else {
                    format!("{:.1} MW", r.lost_load_mw)
                },
            ]
        })
        .collect();
    let head = [
        "outage",
        "status",
        "max loading",
        "on branch",
        "new overloads",
        "lowest voltage",
        "load lost",
    ]
    .map(String::from);
    out + &aligned(&head, &table)
}

/// A table in columns that line up, with an empty line before it.
fn aligned<const N: usize>(head: &[String; N], rows: &[[String; N]]) -> String {
    let all = || std::iter::once(head).chain(rows);
    let width = |c: usize| all().map(|r| r[c].chars().count()).max().unwrap_or(0);
    let widths: Vec<usize> = (0..N).map(width).collect();
    let mut out = String::from("\n");
    for r in all() {
        let line: Vec<String> = r
            .iter()
            .zip(&widths)
            .map(|(cell, w)| format!("{cell:<w$}"))
            .collect();
        out += line.join("  ").trim_end();
        out.push('\n');
    }
    out
}

fn series_summary(net: &Network, doc: &serde_json::Value, s: &Series, top: usize) -> String {
    let t = &doc["summary"];
    let num = |k: &str| t[k].as_f64().unwrap_or(f64::NAN);
    let mut out = format!("case            {}\n", net.name);
    let label = |r: Option<&series::StepRow>| r.map_or(String::new(), |r| r.time.clone());
    out += &format!(
        "steps           {} ({} to {})\n",
        t["steps"],
        label(s.steps.first()),
        label(s.steps.last())
    );
    out += &format!(
        "load            {:.1} to {:.1} MW\n",
        num("load_min_mw"),
        num("load_max_mw")
    );
    out += &format!(
        "branch losses   {:.2} % of the load\n",
        num("losses_percent_of_load")
    );
    out += &format!(
        "within limits   {} step(s); {} with overloads, {} with voltage violations, {} without solution\n",
        t["within_limits"],
        t["with_overloads"],
        t["with_voltage_violations"],
        t["without_solution"]
    );
    let ends = |k: usize| screening::ends(net, k);
    let worst: Vec<[String; 7]> = s
        .by_severity()
        .into_iter()
        .map(|i| &s.steps[i])
        .filter(|r| !r.within_limits())
        .take(top)
        .map(|r| {
            let l = &r.limits;
            let highest = match (l.max_loading_percent, l.max_loading_branch) {
                (Some(p), Some(k)) => format!("{p:.1} % on {}", ends(k)),
                _ => String::new(),
            };
            let voltages = match (l.vm_min_pu, l.vm_max_pu) {
                (Some(low), Some(high)) => format!("{low:.3} to {high:.3} pu"),
                _ => String::new(),
            };
            let outside = l
                .voltage_violations
                .map_or(String::new(), |n| n.to_string());
            [
                format!("{} ({})", r.time, r.step),
                r.status.replace('_', " "),
                format!("{:.1} MW", r.load_mw),
                highest,
                l.overloads.to_string(),
                outside,
                voltages,
            ]
        })
        .collect();
    if !worst.is_empty() {
        let head = [
            "worst steps",
            "status",
            "load",
            "highest loading",
            "overloads",
            "buses outside limits",
            "voltages",
        ];
        out += &aligned(&head.map(String::from), &worst);
    }
    let mut loaded: Vec<_> = s
        .branches
        .iter()
        .filter_map(|b| Some((b, b.max_loading_percent?, b.max_loading_step?)))
        .collect();
    loaded.sort_by(|a, b| b.1.total_cmp(&a.1));
    let loaded: Vec<[String; 4]> = loaded
        .into_iter()
        .take(top)
        .map(|(b, loading, step)| {
            // Steps count from 1 in the profile; a series here always starts there.
            let time = &s.steps[step - 1].time;
            [
                format!("{} ({})", ends(b.index), b.index),
                format!("{loading:.1} %"),
                format!("{time} ({step})"),
                b.steps_overloaded.to_string(),
            ]
        })
        .collect();
    if !loaded.is_empty() {
        let head = [
            "most loaded branches",
            "highest loading",
            "at step",
            "steps overloaded",
        ];
        out += &aligned(&head.map(String::from), &loaded);
    }
    out
}

fn percent(v: Option<f64>) -> String {
    v.map_or(String::from("no ratings"), |v| format!("{v:.1} %"))
}

/// Reports a solver error on standard error and returns its exit code.
fn report_failure(net: &Network, err: &PowerFlowError) -> ExitCode {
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
    let unsolved = matches!(
        err,
        PowerFlowError::NotConverged { .. } | PowerFlowError::Diverged { .. }
    );
    let (generation, load) = balance::set_points_mw(net);
    if unsolved && (generation - load).abs() > 0.1 * load.abs() {
        eprintln!(
            "hint: the generators' set points add up to {generation:.0} MW for a load of {load:.0} MW, \
             and the slack bus has to make up the difference; `openflux balance` shares it over \
             all generators"
        );
    }
    ExitCode::from(code)
}

fn main() -> ExitCode {
    match Cli::parse().command {
        Command::Check { case, format } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let report = validate(&net);
            if let CheckFormat::Json = format {
                let doc = results::check_to_json(&net);
                println!(
                    "{}",
                    serde_json::to_string_pretty(&doc).expect("serializable")
                );
                return ExitCode::from(if report.has_errors() { 3 } else { 0 });
            }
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
        Command::Balance {
            case,
            tol,
            max_iter,
            flat_start,
            enforce_q_limits,
            output,
        } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let options = ac_options(tol, max_iter, flat_start, enforce_q_limits);
            let (doc, result) = balance::run_balance(&net, &options);
            let balanced = match result {
                Ok(b) => b.network,
                Err(e) => return report_failure(&net, &e),
            };
            let mw = |key: &str| doc["summary"][key].as_f64().unwrap_or(f64::NAN);
            eprintln!(
                "generation {:.1} MW, was {:.1} MW: load {:.1} MW, branch losses {:.1} MW, shunts {:.1} MW",
                mw("generation_mw"),
                mw("generation_before_mw"),
                mw("load_mw"),
                mw("branch_losses_mw"),
                mw("generation_mw") - mw("load_mw") - mw("branch_losses_mw")
            );
            match write_out(output.as_deref(), &(json::to_json_string(&balanced) + "\n")) {
                Ok(()) => ExitCode::SUCCESS,
                Err(e) => {
                    eprintln!("error: {e}");
                    ExitCode::from(1)
                }
            }
        }
        Command::Convert { case, output, to } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let extension = output.as_deref().and_then(Path::extension);
            let format = to.unwrap_or(match extension {
                Some(e) if e.eq_ignore_ascii_case("m") => NetworkFormat::Matpower,
                _ => NetworkFormat::Json,
            });
            let text = match format {
                NetworkFormat::Json => json::to_json_string(&net) + "\n",
                NetworkFormat::Matpower => {
                    let (text, notes) = to_matpower(&net, "");
                    for note in notes {
                        eprintln!("note: {note}");
                    }
                    text
                }
            };
            match write_out(output.as_deref(), &text) {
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
                Err(err) => report_failure(&net, err),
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
        Command::Screen {
            case,
            pairs,
            method,
            tol,
            max_iter,
            flat_start,
            enforce_q_limits,
            threads,
            top,
            format,
            output,
        } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let options = ac_options(tol, max_iter, flat_start, enforce_q_limits);
            let outages = if pairs {
                OutageSet::Pairs
            } else {
                OutageSet::Single
            };
            let (doc, result) =
                screening::run_screening(&net, &outages, method.into(), &options, threads);
            let code = match &result {
                Ok(_) => ExitCode::SUCCESS,
                Err(err) => report_failure(&net, err),
            };
            let text = match (format, &result) {
                (ScreenFormat::Json, _) => {
                    serde_json::to_string_pretty(&doc).expect("serializable") + "\n"
                }
                (ScreenFormat::Csv, Ok(s)) => screening::outages_csv(&net, s),
                (ScreenFormat::Summary, Ok(s)) => screening_summary(&net, &doc, s, top),
                (_, Err(_)) => String::new(),
            };
            if let Err(e) = write_out(output.as_deref(), &text) {
                eprintln!("error: {e}");
                return ExitCode::from(1);
            }
            code
        }
        Command::Series {
            case,
            profile,
            fixed_generation,
            network_at,
            tol,
            max_iter,
            flat_start,
            enforce_q_limits,
            threads,
            top,
            format,
            table,
            output,
        } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let failed = |message: String| {
                eprintln!("error: {message}");
                ExitCode::from(1)
            };
            let name = profile.display();
            let read = std::fs::read_to_string(&profile)
                .map_err(|e| e.to_string())
                .and_then(|text| Profile::parse(&text).map_err(|e| e.to_string()));
            let data = match read {
                Ok(p) => p,
                Err(e) => return failed(format!("{name}: {e}")),
            };
            if let Some(step) = network_at {
                let Some(step) = step.checked_sub(1) else {
                    return failed("steps count from 1".into());
                };
                let text = match series::network_at(&net, &data, step, !fixed_generation) {
                    Ok(n) => json::to_json_string(&n) + "\n",
                    Err(e) => return failed(format!("{name}: {e}")),
                };
                return match write_out(output.as_deref(), &text) {
                    Ok(()) => ExitCode::SUCCESS,
                    Err(e) => failed(e),
                };
            }
            let options = SeriesOptions {
                generation_follows_load: !fixed_generation,
                range: (0, None),
                solver: ac_options(tol, max_iter, flat_start, enforce_q_limits),
                threads,
            };
            let (doc, result) = series::run_series(&net, &data, &options);
            let code = match &result {
                Ok(s) if s.steps.iter().any(|r| r.status == "converged") => ExitCode::SUCCESS,
                Ok(_) => {
                    eprintln!("error: no step has a solution");
                    ExitCode::from(2)
                }
                Err(SeriesError::Profile(e)) => return failed(format!("{name}: {e}")),
                Err(SeriesError::Network(e)) => report_failure(&net, e),
            };
            let text = match (format, &result) {
                (SeriesFormat::Json, _) => {
                    serde_json::to_string_pretty(&doc).expect("serializable") + "\n"
                }
                (SeriesFormat::Csv, Ok(_)) => {
                    let table = match table {
                        SeriesTable::Steps => "steps",
                        SeriesTable::Branches => "branches",
                        SeriesTable::Buses => "buses",
                    };
                    series::series_csv(&doc, table)
                }
                (SeriesFormat::Summary, Ok(s)) => series_summary(&net, &doc, s, top),
                (_, Err(_)) => String::new(),
            };
            if let Err(e) = write_out(output.as_deref(), &text) {
                return failed(e);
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
            table,
            output,
        } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let options = ac_options(tol, max_iter, flat_start, enforce_q_limits);
            let (doc, result) = api::run_powerflow(&net, method.into(), &options);
            let code = match &result {
                Ok(_) => ExitCode::SUCCESS,
                Err(err) => report_failure(&net, err),
            };
            let text = match (format, &result) {
                (Format::Json, _) => {
                    serde_json::to_string_pretty(&doc).expect("serializable") + "\n"
                }
                (Format::Summary, Ok(sol)) => summary(&net, sol, &doc),
                (Format::Csv, Ok(_)) => {
                    let name = match table {
                        Table::Buses => "buses",
                        Table::Branches => "branches",
                        Table::Generators => "generators",
                    };
                    results::table_csv(&doc, name)
                }
                (Format::Summary | Format::Csv, Err(_)) => String::new(),
            };
            if let Err(e) = write_out(output.as_deref(), &text) {
                eprintln!("error: {e}");
                return ExitCode::from(1);
            }
            code
        }
    }
}
