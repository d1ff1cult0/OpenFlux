//! `openflux-bench`: phase timings on corpus and synthetic networks.
//!
//! Exit codes: 0 ok, 1 usage/I/O error, 6 regression against the baseline.

use std::path::PathBuf;
use std::process::ExitCode;

use clap::Parser;
use num_complex::Complex64;
use openflux_bench::{PhaseStats, measure, synthetic};
use openflux_core::{LoadId, Network, validate};
use openflux_solver::{AcOptions, AcPowerFlow, DcPowerFlow, ybus::Ybus};
use openflux_validate::alloc::CountingAlloc;
use serde::{Deserialize, Serialize};

#[global_allocator]
static ALLOC: CountingAlloc = CountingAlloc;

#[derive(Parser)]
#[command(name = "openflux-bench", about = "Measure OpenFlux phase timings")]
struct Args {
    /// Quick mode: fewer and smaller cases (for CI smoke runs).
    #[arg(long)]
    quick: bool,
    /// Write results here.
    #[arg(long, default_value = "benchmarks/results/latest.json")]
    output: PathBuf,
    /// Compare medians with this baseline.
    #[arg(long)]
    baseline: Option<PathBuf>,
    /// A phase regresses if its median exceeds baseline × this factor.
    #[arg(long, default_value_t = 1.5)]
    threshold: f64,
    /// Write results as the new baseline.
    #[arg(long)]
    write_baseline: Option<PathBuf>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct CaseBench {
    case: String,
    /// "corpus" or "synthetic".
    kind: String,
    buses: usize,
    branches: usize,
    ac_iterations: usize,
    jacobian_dim: usize,
    jacobian_nnz: usize,
    phases: Vec<PhaseStats>,
}

#[derive(Serialize, Deserialize, Debug)]
struct BenchReport {
    format: String,
    machine: Machine,
    profile: String,
    cases: Vec<CaseBench>,
}

#[derive(Serialize, Deserialize, Debug)]
struct Machine {
    os: String,
    arch: String,
    threads: usize,
}

fn bench_network(
    name: &str,
    kind: &str,
    net: &Network,
    parse: Option<PhaseStats>,
    budget: f64,
) -> CaseBench {
    let opts = AcOptions::default();
    let mut phases: Vec<PhaseStats> = parse.into_iter().collect();
    phases.push(measure("validate", 3, 200, budget, || validate(net)));
    phases.push(measure("ybus_assembly", 3, 200, budget, || {
        Ybus::build(net)
    }));
    phases.push(measure("ac_prepare", 3, 200, budget, || {
        AcPowerFlow::new(net).expect("valid")
    }));
    let ac = AcPowerFlow::new(net).expect("valid");
    let cold = ac
        .solve(net, &opts, None)
        .expect("benchmark case converges");
    phases.push(measure("ac_solve_prepared", 3, 200, budget, || {
        ac.solve(net, &opts, None).expect("converges")
    }));
    phases.push(measure("ac_end_to_end", 3, 200, budget, || {
        openflux_solver::solve_ac(net, &opts).expect("converges")
    }));

    // Repeated simulation after a small change: +5 % on the first load,
    // re-solved with the prepared structure and the previous solution as
    // warm start (the incremental path) versus from scratch.
    let mut changed = net.clone();
    if !changed.loads().is_empty() {
        let l = changed.load_mut(LoadId::new(0));
        l.p_pu *= 1.05;
        l.q_pu *= 1.05;
    }
    let v0: Vec<Complex64> = cold.voltages();
    phases.push(measure(
        "ac_resolve_after_load_change_warm",
        3,
        200,
        budget,
        || ac.solve(&changed, &opts, Some(&v0)).expect("converges"),
    ));
    phases.push(measure(
        "ac_resolve_after_load_change_scratch",
        3,
        200,
        budget,
        || openflux_solver::solve_ac(&changed, &opts).expect("converges"),
    ));
    phases.push(measure("dc_prepare", 3, 200, budget, || {
        DcPowerFlow::new(net).expect("valid")
    }));
    let dc = DcPowerFlow::new(net).expect("valid");
    phases.push(measure("dc_solve_prepared", 3, 500, budget, || {
        dc.solve(&changed).expect("solves")
    }));
    CaseBench {
        case: name.into(),
        kind: kind.into(),
        buses: net.buses().len(),
        branches: net.branches().len(),
        ac_iterations: cold.convergence.iterations,
        jacobian_dim: ac.dimension(),
        jacobian_nnz: ac.jacobian_nnz(),
        phases,
    }
}

fn main() -> ExitCode {
    let args = Args::parse();
    let budget = if args.quick { 0.05 } else { 0.5 };
    let corpus_cases: &[&str] = if args.quick {
        &["pglib_opf_case118_ieee"]
    } else {
        &[
            "pglib_opf_case118_ieee",
            "pglib_opf_case1354_pegase",
            "pglib_opf_case2383wp_k",
        ]
    };
    let grids: &[(usize, usize)] = if args.quick {
        &[(32, 32)]
    } else {
        &[(32, 32), (100, 100), (200, 150)]
    };

    let mut cases = Vec::new();
    for name in corpus_cases {
        let path = PathBuf::from(format!("validation/cases/pglib/{name}.m"));
        let net = match openflux_io::load_network(&path) {
            Ok(n) => n,
            Err(e) => {
                eprintln!("error: {}: {e}", path.display());
                return ExitCode::from(1);
            }
        };
        let parse = measure("parse_matpower", 3, 100, budget, || {
            openflux_io::load_network(&path).expect("loads")
        });
        eprintln!("bench {name}");
        cases.push(bench_network(name, "corpus", &net, Some(parse), budget));
    }
    for &(w, h) in grids {
        let build = measure("network_construction", 3, 100, budget, || {
            synthetic::grid(w, h, 42)
        });
        let net = synthetic::grid(w, h, 42);
        eprintln!("bench {}", net.name);
        cases.push(bench_network(
            &net.name.clone(),
            "synthetic",
            &net,
            Some(build),
            budget,
        ));
    }

    let report = BenchReport {
        format: "openflux.bench-report/v0".into(),
        machine: Machine {
            os: std::env::consts::OS.into(),
            arch: std::env::consts::ARCH.into(),
            threads: std::thread::available_parallelism().map_or(1, |n| n.get()),
        },
        profile: if cfg!(debug_assertions) {
            "debug".into()
        } else {
            "release".into()
        },
        cases,
    };

    println!("| case | kind | buses | NR iters | phase | median | min | peak heap |");
    println!("|---|---|---:|---:|---|---:|---:|---:|");
    for c in &report.cases {
        for p in &c.phases {
            println!(
                "| {} | {} | {} | {} | {} | {:.3} ms | {:.3} ms | {:.1} KiB |",
                c.case,
                c.kind,
                c.buses,
                c.ac_iterations,
                p.phase,
                1e3 * p.median_s,
                1e3 * p.min_s,
                p.peak_heap_bytes as f64 / 1024.0
            );
        }
    }
    let text = serde_json::to_string_pretty(&report).expect("serializable") + "\n";
    if let Some(dir) = args.output.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Err(e) = std::fs::write(&args.output, &text) {
        eprintln!("error: {}: {e}", args.output.display());
        return ExitCode::from(1);
    }
    if let Some(p) = &args.write_baseline {
        if let Err(e) = std::fs::write(p, &text) {
            eprintln!("error: {}: {e}", p.display());
            return ExitCode::from(1);
        }
        eprintln!("baseline written to {}", p.display());
    }
    if let Some(p) = &args.baseline {
        let base: BenchReport = match std::fs::read_to_string(p)
            .map_err(|e| e.to_string())
            .and_then(|t| serde_json::from_str(&t).map_err(|e| e.to_string()))
        {
            Ok(b) => b,
            Err(e) => {
                eprintln!("error: {}: {e}", p.display());
                return ExitCode::from(1);
            }
        };
        if base.machine.os != report.machine.os || base.machine.arch != report.machine.arch {
            eprintln!(
                "warning: baseline was recorded on {}/{}; timings are not comparable",
                base.machine.os, base.machine.arch
            );
        }
        let mut regressions = Vec::new();
        for c in &report.cases {
            let Some(bc) = base.cases.iter().find(|b| b.case == c.case) else {
                continue;
            };
            for ph in &c.phases {
                if let Some(bp) = bc.phases.iter().find(|b| b.phase == ph.phase) {
                    let ratio = ph.median_s / bp.median_s;
                    if ratio > args.threshold {
                        regressions.push(format!(
                            "{} / {}: median {:.3} ms vs baseline {:.3} ms ({:.2}x)",
                            c.case,
                            ph.phase,
                            1e3 * ph.median_s,
                            1e3 * bp.median_s,
                            ratio
                        ));
                    }
                }
            }
        }
        if !regressions.is_empty() {
            eprintln!(
                "PERFORMANCE REGRESSIONS (threshold {:.2}x):",
                args.threshold
            );
            for r in &regressions {
                eprintln!("  {r}");
            }
            return ExitCode::from(6);
        }
        eprintln!(
            "no performance regressions against {} (threshold {:.2}x)",
            p.display(),
            args.threshold
        );
    }
    ExitCode::SUCCESS
}
