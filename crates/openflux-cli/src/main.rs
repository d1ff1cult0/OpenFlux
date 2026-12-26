//! `openflux`: load, check and solve power networks from the command line.
//!
//! Exit codes: 0 success, 1 usage or I/O error, 2 solver did not converge or
//! failed numerically, 3 the network is invalid.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

mod cases;
mod mcp;
mod report;

use clap::{Parser, Subcommand, ValueEnum};
use openflux_core::{BranchId, Network, missing_ratings, validate};
use openflux_io::capacity;
use openflux_io::matpower_writer::to_matpower;
use openflux_io::psse_writer::to_psse;
use openflux_io::screening::{self, Loading, LostGeneration, OutageSet, Rating, Rules};
use openflux_io::series::{self, Profile, SeriesError, SeriesOptions};
use openflux_io::{api, balance, continuation, diagnosis, json, results};
use openflux_solver::{AcOptions, CpfDirection, CpfOptions, Initialization, PowerFlowError};
use report::{capacity_summary, curve_summary, screening_summary, series_summary, summary};

#[derive(Parser)]
#[command(
    name = "openflux",
    version,
    about = "OpenFlux power-flow engine",
    after_help = "A case is a MATPOWER case (.m), a PSS/E file (.raw), an OpenFlux network or a pandapower net (.json), a file in the IEEE Common Data Format, \
                  or a built-in example: example:ieee14, example:epri39 or example:ieee118."
)]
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

/// A tolerance that a solution can meet. With an infinite one any start would be a solution.
fn tolerance(text: &str) -> Result<f64, String> {
    match text.parse::<f64>() {
        Ok(tol) if tol > 0.0 && tol.is_finite() => Ok(tol),
        Ok(_) => Err("the tolerance must be positive".into()),
        Err(e) => Err(e.to_string()),
    }
}

/// The outages listed in a JSON file.
fn outage_list(path: &Path, net: &Network) -> Result<OutageSet, String> {
    let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let list: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if !list.is_array() {
        return Err("expected a list of outages".into());
    }
    OutageSet::from_json(&list, net)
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
    /// PSS/E RAW file of version 33.
    #[value(name = "raw", alias = "psse")]
    Psse,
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
enum DiagnosisFormat {
    /// Machine-readable JSON (openflux.diagnosis v0).
    Json,
    /// One paragraph per finding.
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
enum OutagesArg {
    Branches,
    Pairs,
    Generators,
    All,
}

impl From<OutagesArg> for OutageSet {
    fn from(arg: OutagesArg) -> Self {
        match arg {
            OutagesArg::Branches => Self::Single,
            OutagesArg::Pairs => Self::Pairs,
            OutagesArg::Generators => Self::Generators,
            OutagesArg::All => Self::All,
        }
    }
}

#[derive(Copy, Clone, Debug, ValueEnum)]
enum LostGenerationArg {
    Slack,
    Share,
}

impl From<LostGenerationArg> for LostGeneration {
    fn from(arg: LostGenerationArg) -> Self {
        match arg {
            LostGenerationArg::Slack => Self::Slack,
            LostGenerationArg::Share => Self::Share,
        }
    }
}

#[derive(Copy, Clone, Debug, ValueEnum)]
enum LoadingArg {
    Power,
    Current,
}

impl From<LoadingArg> for Loading {
    fn from(arg: LoadingArg) -> Self {
        match arg {
            LoadingArg::Power => Self::Power,
            LoadingArg::Current => Self::Current,
        }
    }
}

#[derive(Copy, Clone, Debug, ValueEnum)]
enum RatingArg {
    A,
    B,
    C,
}

impl RatingArg {
    fn name(self) -> &'static str {
        match self {
            Self::A => "a",
            Self::B => "b",
            Self::C => "c",
        }
    }
}

#[derive(Copy, Clone, Debug, ValueEnum)]
enum ScreenFormat {
    /// Machine-readable JSON (openflux.screening-result v0).
    Json,
    /// One line per outage.
    Csv,
    /// Totals and the most severe outages.
    Summary,
}

#[derive(Copy, Clone, Debug, ValueEnum)]
enum CapacityFormat {
    /// Machine-readable JSON (openflux.capacity-result v0).
    Json,
    /// One line per bus.
    Csv,
    /// Totals and the buses with the least room.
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
    /// Solve a power flow (.m MATPOWER case, .raw PSS/E file, .json OpenFlux or pandapower network, or IEEE CDF).
    Solve {
        /// Case file.
        case: PathBuf,
        /// Formulation.
        #[arg(long, value_enum, default_value = "ac")]
        method: Method,
        /// Convergence tolerance on the largest power mismatch, per unit.
        #[arg(long, default_value_t = 1e-8, allow_negative_numbers = true, value_parser = tolerance)]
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
        #[arg(long, default_value_t = 1e-8, allow_negative_numbers = true, value_parser = tolerance)]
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
    /// Take branches or generators out of service in turn (N-1) and report what
    /// each outage overloads, which voltages it breaks and how much load it cuts
    /// off.
    Screen {
        /// Case file.
        case: PathBuf,
        /// What to take out: every branch, every pair of branches (N-2), every
        /// generator, or every branch and every generator.
        #[arg(long, value_enum, default_value = "branches")]
        outages: OutagesArg,
        /// Short for `--outages pairs`.
        #[arg(long, conflicts_with_all = ["outages", "list"])]
        pairs: bool,
        /// Take out what this JSON file lists instead, for example
        /// `[[3], {"name": "Unit 2 and a line", "branches": [7], "generators": [2]}]`.
        /// Branches and generators are numbered from 1 in the order of the case.
        #[arg(long, conflicts_with = "outages")]
        list: Option<PathBuf>,
        /// What covers the output of a lost generator: the other generators up to
        /// their limits, or the slack bus.
        #[arg(long, value_enum, default_value = "share")]
        lost_generation: LostGenerationArg,
        /// Formulation.
        #[arg(long, value_enum, default_value = "ac")]
        method: Method,
        /// Convergence tolerance on the largest power mismatch, per unit.
        #[arg(long, default_value_t = 1e-8, allow_negative_numbers = true, value_parser = tolerance)]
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
        /// Loading, in percent of rating A, above which a branch counts as
        /// overloaded, such as a short-time rating of 120.
        #[arg(long, default_value_t = screening::OVERLOAD_PERCENT)]
        overload_percent: f64,
        /// What the loading of a branch compares with its rating: the apparent
        /// power, or the current (the power divided by the voltage in per unit).
        #[arg(long, value_enum, default_value = "power")]
        loading: LoadingArg,
        /// The rating that applies after an outage: B is often the one for a
        /// limited time. The base case has rating A.
        #[arg(long, value_enum, default_value = "a")]
        outage_rating: RatingArg,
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
    /// Find how much generation or load can be connected at every bus, one at a
    /// time, before it overloads a branch or a voltage leaves its range.
    Capacity {
        /// Case file.
        case: PathBuf,
        /// Connect a load instead of generation.
        #[arg(long)]
        load: bool,
        /// The limits must hold after the outage of any branch too (N-1).
        #[arg(long)]
        n_1: bool,
        /// Only these buses, by number; separated by commas.
        #[arg(long, value_delimiter = ',')]
        buses: Option<Vec<u64>>,
        /// Largest power considered, in MW. Default: the load of the whole network.
        #[arg(long)]
        max_mw: Option<f64>,
        /// Mvar per MW: produced by generation, consumed by a load.
        #[arg(long, default_value_t = 0.0, allow_negative_numbers = true)]
        q_per_p: f64,
        /// What compensates the addition: the slack bus, or all generators in
        /// proportion to the room each has up to its limit.
        #[arg(long, value_enum, default_value = "slack")]
        balance: LostGenerationArg,
        /// Loading, in percent of rating A, above which a branch counts as
        /// overloaded.
        #[arg(long, default_value_t = screening::OVERLOAD_PERCENT)]
        overload_percent: f64,
        /// What the loading of a branch compares with its rating: the apparent
        /// power, or the current (the power divided by the voltage in per unit).
        #[arg(long, value_enum, default_value = "power")]
        loading: LoadingArg,
        /// The rating that applies after an outage: B is often the one for a
        /// limited time. With everything in service it is A.
        #[arg(long, value_enum, default_value = "a")]
        outage_rating: RatingArg,
        /// Convergence tolerance on the largest power mismatch, per unit.
        #[arg(long, default_value_t = 1e-8, allow_negative_numbers = true, value_parser = tolerance)]
        tol: f64,
        /// Maximum Newton iterations.
        #[arg(long, default_value_t = 10)]
        max_iter: usize,
        /// Enforce generator reactive limits.
        #[arg(long)]
        enforce_q_limits: bool,
        /// Processor threads; 0 uses all. Results do not depend on it.
        #[arg(long, default_value_t = 0)]
        threads: usize,
        /// Number of buses in the summary.
        #[arg(long, default_value_t = 15)]
        top: usize,
        /// Output format.
        #[arg(long, value_enum, default_value = "summary")]
        format: CapacityFormat,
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
        #[arg(long, default_value_t = 1e-8, allow_negative_numbers = true, value_parser = tolerance)]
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
    /// Write distribution factors of the DC power flow as a CSV table, with one
    /// row per branch.
    Factors {
        /// Case file.
        case: PathBuf,
        /// Power transfer distribution factors: a column per bus, by number. The
        /// change of the flow on the branch, in MW, for 1 MW that enters at the bus
        /// and leaves at the slack bus.
        #[arg(long, conflicts_with = "lodf", required_unless_present = "lodf")]
        ptdf: bool,
        /// Line outage distribution factors: a column per outage, by the number of
        /// the branch. The share of the flow on the lost branch that moves to the
        /// branch of the row; empty if the outage splits the network.
        #[arg(long)]
        lodf: bool,
        /// Processor threads; 0 uses all. Results do not depend on it.
        #[arg(long, default_value_t = 0)]
        threads: usize,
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
    /// Find out why a power flow has no solution.
    ///
    /// Tries other starts, looks for the largest load that has a solution, and
    /// replaces data that stand out to see whether that helps. Exit codes as for
    /// `solve`, of which this repeats the power flow.
    Diagnose {
        /// Case file.
        case: PathBuf,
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
        /// Output format.
        #[arg(long, value_enum, default_value = "text")]
        format: DiagnosisFormat,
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
        #[arg(long, default_value_t = 1e-8, allow_negative_numbers = true, value_parser = tolerance)]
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
    /// Serve the studies as tools to an AI assistant (Model Context Protocol over
    /// standard input and output).
    ///
    /// The assistant starts this command itself; see the README for the settings.
    /// It reads the case files it is pointed to and writes none.
    Mcp,
    /// Convert a case to a MATPOWER case, a PSS/E RAW file or OpenFlux JSON.
    Convert {
        /// Input case file (.m, .raw or .json; a .json may be a net of pandapower.to_json) or a file in the IEEE Common Data Format.
        case: PathBuf,
        /// Output file; .m gives a MATPOWER case, .raw a PSS/E file of version 33,
        /// anything else JSON (standard output if omitted).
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
    let import = cases::open(path).map_err(|e| {
        eprintln!("error: {e}");
        ExitCode::from(1)
    })?;
    for note in &import.notes {
        eprintln!("note: {}: {note}", path.display());
    }
    Ok(import.network)
}

/// Reports a solver error on standard error and returns its exit code.
fn report_failure(net: &Network, err: &PowerFlowError) -> ExitCode {
    eprint!("{}", report::failure(net, err));
    failure_code(err)
}

fn failure_code(err: &PowerFlowError) -> ExitCode {
    ExitCode::from(match err {
        PowerFlowError::InvalidNetwork { .. } => 3,
        _ => 2,
    })
}

fn main() -> ExitCode {
    let cli = match Cli::try_parse() {
        Ok(cli) => cli,
        Err(e) => {
            // Also for --help and --version. clap would exit with 2, which here means that a
            // power flow has no solution.
            let _ = e.print();
            return ExitCode::from(u8::from(e.use_stderr()));
        }
    };
    match cli.command {
        Command::Mcp => mcp::serve(),
        Command::Factors {
            case,
            ptdf,
            lodf: _,
            threads,
            output,
        } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let branches: Vec<_> = (0..net.branches().len()).map(BranchId::new).collect();
            let table = if ptdf {
                openflux_solver::ptdf(&net, &branches, threads)
            } else {
                openflux_solver::lodf(&net, &branches, threads)
            };
            let columns: Vec<u64> = if ptdf {
                net.buses().iter().map(|b| b.external_id).collect()
            } else {
                (1..=branches.len() as u64).collect()
            };
            match table {
                Ok(table) => {
                    let text = report::factors_csv(&net, &columns, &table);
                    match write_out(output.as_deref(), &text) {
                        Ok(()) => ExitCode::SUCCESS,
                        Err(e) => {
                            eprintln!("error: {e}");
                            ExitCode::from(1)
                        }
                    }
                }
                Err(e) => report_failure(&net, &e),
            }
        }
        Command::Check { case, format } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let mut report = validate(&net);
            report.issues.extend(missing_ratings(&net));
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
        Command::Diagnose {
            case,
            tol,
            max_iter,
            flat_start,
            enforce_q_limits,
            format,
        } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            let options = ac_options(tol, max_iter, flat_start, enforce_q_limits);
            let (doc, found) = diagnosis::run_diagnosis(&net, &options);
            let text = match format {
                DiagnosisFormat::Json => {
                    serde_json::to_string_pretty(&doc).expect("serializable") + "\n"
                }
                DiagnosisFormat::Text => report::diagnosis(&found),
            };
            if let Err(e) = write_out(None, &text) {
                eprintln!("error: {e}");
                return ExitCode::from(1);
            }
            found
                .result
                .map_or_else(|e| failure_code(&e), |_| ExitCode::SUCCESS)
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
                Some(e) if e.eq_ignore_ascii_case("raw") => NetworkFormat::Psse,
                _ => NetworkFormat::Json,
            });
            let written = match format {
                NetworkFormat::Json => Ok((json::to_json_string(&net) + "\n", Vec::new())),
                NetworkFormat::Matpower => Ok(to_matpower(&net, "")),
                NetworkFormat::Psse => to_psse(&net, ""),
            };
            let (text, notes) = match written {
                Ok(written) => written,
                Err(e) => {
                    eprintln!("error: {e}");
                    return ExitCode::from(1);
                }
            };
            for note in notes {
                eprintln!("note: {note}");
            }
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
            outages,
            pairs,
            list,
            lost_generation,
            method,
            tol,
            max_iter,
            flat_start,
            enforce_q_limits,
            threads,
            overload_percent,
            loading,
            outage_rating,
            top,
            format,
            output,
        } => {
            let net = match load(&case) {
                Ok(n) => n,
                Err(c) => return c,
            };
            if let Err(e) = screening::check_overload_percent(overload_percent) {
                eprintln!("error: {e}");
                return ExitCode::from(2);
            }
            let options = ac_options(tol, max_iter, flat_start, enforce_q_limits);
            let outages = match list {
                Some(path) => match outage_list(&path, &net) {
                    Ok(set) => set,
                    Err(e) => {
                        eprintln!("error: {}: {e}", path.display());
                        return ExitCode::from(2);
                    }
                },
                None if pairs => OutageSet::Pairs,
                None => outages.into(),
            };
            let outage_rating = match Rating::from_name(outage_rating.name(), &net) {
                Ok(rating) => rating,
                Err(e) => {
                    eprintln!("error: {e}");
                    return ExitCode::from(2);
                }
            };
            let rules = Rules {
                overload_percent,
                lost_generation: lost_generation.into(),
                loading: loading.into(),
                outage_rating,
            };
            let (doc, result) =
                screening::run_screening(&net, &outages, rules, method.into(), &options, threads);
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
        Command::Capacity {
            case,
            load: consumer,
            n_1,
            buses,
            max_mw,
            q_per_p,
            balance,
            overload_percent,
            loading,
            outage_rating,
            tol,
            max_iter,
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
            let outage_rating = match Rating::from_name(outage_rating.name(), &net) {
                Ok(rating) => rating,
                Err(e) => {
                    eprintln!("error: {e}");
                    return ExitCode::from(2);
                }
            };
            let study = capacity::Study {
                direction: if consumer {
                    capacity::Direction::Load
                } else {
                    capacity::Direction::Generation
                },
                q_per_p,
                max_mw,
                buses,
                balance: match balance {
                    LostGenerationArg::Slack => capacity::Balance::Slack,
                    LostGenerationArg::Share => capacity::Balance::Share,
                },
                outages: n_1.then_some(OutageSet::Single),
                overload_percent,
                loading: loading.into(),
                outage_rating,
            };
            if let Err(e) = capacity::check(&study, &net) {
                eprintln!("error: {e}");
                return ExitCode::from(2);
            }
            let options = ac_options(tol, max_iter, false, enforce_q_limits);
            let (doc, result) = capacity::run_capacity(&net, &study, &options, threads);
            let code = match &result {
                Ok(_) => ExitCode::SUCCESS,
                Err(err) => report_failure(&net, err),
            };
            let text = match (format, &result) {
                (CapacityFormat::Json, _) => {
                    serde_json::to_string_pretty(&doc).expect("serializable") + "\n"
                }
                (CapacityFormat::Csv, Ok(c)) => capacity::capacities_csv(&net, c),
                (CapacityFormat::Summary, Ok(c)) => capacity_summary(&net, &study, c, top),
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
