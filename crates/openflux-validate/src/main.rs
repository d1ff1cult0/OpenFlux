//! `openflux-validate`: run the validation corpus and report.
//!
//! Exit codes: 0 all scored checks pass and no regression; 1 usage/I/O error;
//! 4 at least one scored check fails; 5 regression against the baseline.

use std::path::PathBuf;
use std::process::ExitCode;

use clap::Parser;
use openflux_validate::{alloc::CountingAlloc, load_corpus, report, run_case};

#[global_allocator]
static ALLOC: CountingAlloc = CountingAlloc;

#[derive(Parser)]
#[command(
    name = "openflux-validate",
    about = "Compare OpenFlux with reference solutions"
)]
struct Args {
    /// Corpus manifest.
    #[arg(long, default_value = "validation/corpus.json")]
    corpus: PathBuf,
    /// Only run cases whose id contains this string (repeatable).
    #[arg(long = "case")]
    cases: Vec<String>,
    /// Write the JSON report here.
    #[arg(long, default_value = "validation/reports/latest.json")]
    report: PathBuf,
    /// Compare with this baseline and fail on regressions.
    #[arg(long)]
    baseline: Option<PathBuf>,
    /// Write the current results as the new baseline.
    #[arg(long)]
    write_baseline: Option<PathBuf>,
    /// Print the Markdown summary (default) or only one line.
    #[arg(long)]
    quiet: bool,
}

fn main() -> ExitCode {
    let args = Args::parse();
    let corpus = match load_corpus(&args.corpus) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("error: {e}");
            return ExitCode::from(1);
        }
    };
    let root = args.corpus.parent().map(PathBuf::from).unwrap_or_default();
    let mut infos = Vec::new();
    let mut checks = Vec::new();
    for entry in &corpus.cases {
        if !args.cases.is_empty() && !args.cases.iter().any(|c| entry.id.contains(c.as_str())) {
            continue;
        }
        let (info, mut c) = run_case(&root, &corpus, entry);
        infos.extend(info);
        checks.append(&mut c);
    }
    let rep = report::build(infos, checks, corpus.tolerances);
    if let Some(dir) = args.report.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Err(e) = std::fs::write(
        &args.report,
        serde_json::to_string_pretty(&rep).expect("serializable") + "\n",
    ) {
        eprintln!("error: {}: {e}", args.report.display());
        return ExitCode::from(1);
    }
    if args.quiet {
        println!(
            "validation score {:.1}% ({} / {} scored checks pass)",
            rep.score, rep.passed, rep.scored
        );
    } else {
        print!("{}", report::markdown(&rep));
        println!("\nJSON report: {}", args.report.display());
    }
    if let Some(path) = &args.write_baseline {
        let text =
            serde_json::to_string_pretty(&report::to_baseline(&rep)).expect("serializable") + "\n";
        if let Err(e) = std::fs::write(path, text) {
            eprintln!("error: {}: {e}", path.display());
            return ExitCode::from(1);
        }
        println!("baseline written to {}", path.display());
    }
    if let Some(path) = &args.baseline {
        let baseline: report::Baseline = match std::fs::read_to_string(path)
            .map_err(|e| e.to_string())
            .and_then(|t| serde_json::from_str(&t).map_err(|e| e.to_string()))
        {
            Ok(b) => b,
            Err(e) => {
                eprintln!("error: {}: {e}", path.display());
                return ExitCode::from(1);
            }
        };
        let regs = report::regressions(&baseline, &rep);
        if !regs.is_empty() {
            eprintln!("REGRESSIONS against {}:", path.display());
            for r in regs {
                eprintln!("  {r}");
            }
            return ExitCode::from(5);
        }
        println!("no regressions against {}", path.display());
    }
    if rep.passed < rep.scored {
        ExitCode::from(4)
    } else {
        ExitCode::SUCCESS
    }
}
