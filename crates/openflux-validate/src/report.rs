//! Validation report: aggregation, JSON form, Markdown summary and baseline
//! regression check.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::{CORE_TIER, CaseInfo, CheckResult, Status, Tolerances};

/// Aggregate statistics of one formulation.
#[derive(Serialize, Deserialize, Debug, Clone, Default)]
pub struct FormulationSummary {
    /// Checks run.
    pub checks: usize,
    /// Checks counted in the score.
    pub scored: usize,
    /// Scored checks that passed.
    pub passed: usize,
    /// Scored checks that failed (mismatch, solver failure, harness error).
    pub failed: usize,
    /// Unscored: neither solver converged.
    pub both_nonconvergent: usize,
    /// Unscored: only OpenFlux converged.
    pub reference_nonconvergent: usize,
    /// OpenFlux convergence rate over checks whose reference converged.
    pub convergence_rate: f64,
    /// Largest error per quantity over all compared checks, with its case.
    pub max_errors: BTreeMap<String, (f64, String)>,
    /// Mean solve time over all checks (s).
    pub mean_solve_seconds: f64,
}

/// Checks outside the core tier, which do not count towards the score.
#[derive(Serialize, Debug, Clone)]
pub struct TierSummary {
    /// Scored checks that passed.
    pub passed: usize,
    /// Scored checks.
    pub scored: usize,
    /// Per-formulation statistics.
    pub formulations: BTreeMap<String, FormulationSummary>,
}

/// The full report.
#[derive(Serialize, Debug, Clone)]
pub struct Report {
    /// Format identifier.
    pub format: &'static str,
    /// `100 × passed / scored` over all formulations of the core tier.
    pub score: f64,
    /// Scored checks of the core tier that passed.
    pub passed: usize,
    /// Scored checks of the core tier.
    pub scored: usize,
    /// Per-formulation statistics of the core tier.
    pub formulations: BTreeMap<String, FormulationSummary>,
    /// The other tiers by name.
    pub other_tiers: BTreeMap<String, TierSummary>,
    /// Tolerances used.
    pub tolerances: Tolerances,
    /// Per-case information.
    pub cases: Vec<CaseInfo>,
    /// Every check.
    pub checks: Vec<CheckResult>,
    /// Five scored checks of the core tier with the largest error-to-tolerance ratio.
    pub worst: Vec<(String, String, f64)>,
    /// Five slowest checks of the core tier (case, formulation, seconds).
    pub slowest: Vec<(String, String, f64)>,
}

/// Per-formulation statistics of the given checks.
fn summarize(checks: &[&CheckResult]) -> BTreeMap<String, FormulationSummary> {
    let mut formulations: BTreeMap<String, FormulationSummary> = BTreeMap::new();
    for c in checks {
        let s = formulations.entry(c.formulation.clone()).or_default();
        s.checks += 1;
        s.mean_solve_seconds += c.solve_seconds;
        match c.status {
            Status::Pass => {
                s.scored += 1;
                s.passed += 1;
            }
            Status::Mismatch | Status::SolverFailed | Status::HarnessError => {
                s.scored += 1;
                s.failed += 1;
            }
            Status::BothNonconvergent => s.both_nonconvergent += 1,
            Status::ReferenceNonconvergent => s.reference_nonconvergent += 1,
        }
        for e in &c.errors {
            let entry = s
                .max_errors
                .entry(e.quantity.clone())
                .or_insert((0.0, String::new()));
            if e.max_abs_error > entry.0 || e.max_abs_error.is_nan() {
                *entry = (e.max_abs_error, format!("{} ({})", c.case, e.location));
            }
        }
    }
    for (name, s) in formulations.iter_mut() {
        s.mean_solve_seconds /= s.checks.max(1) as f64;
        let ref_converged = checks
            .iter()
            .filter(|c| {
                &c.formulation == name
                    && matches!(
                        c.status,
                        Status::Pass | Status::Mismatch | Status::SolverFailed
                    )
            })
            .count();
        let ours = checks
            .iter()
            .filter(|c| {
                &c.formulation == name && matches!(c.status, Status::Pass | Status::Mismatch)
            })
            .count();
        s.convergence_rate = if ref_converged == 0 {
            f64::NAN
        } else {
            ours as f64 / ref_converged as f64
        };
    }
    formulations
}

/// Builds the report from case infos and checks.
pub fn build(cases: Vec<CaseInfo>, checks: Vec<CheckResult>, tolerances: Tolerances) -> Report {
    let mut tiers: BTreeMap<&str, Vec<&CheckResult>> = BTreeMap::new();
    for c in &checks {
        tiers.entry(&c.tier).or_default().push(c);
    }
    let core = tiers.remove(CORE_TIER).unwrap_or_default();
    let formulations = summarize(&core);
    let other_tiers = tiers
        .into_iter()
        .map(|(tier, checks)| {
            let formulations = summarize(&checks);
            let summary = TierSummary {
                passed: formulations.values().map(|s| s.passed).sum(),
                scored: formulations.values().map(|s| s.scored).sum(),
                formulations,
            };
            (tier.to_string(), summary)
        })
        .collect();
    let scored: usize = formulations.values().map(|s| s.scored).sum();
    let passed: usize = formulations.values().map(|s| s.passed).sum();
    let mut worst: Vec<(String, String, f64)> = core
        .iter()
        .filter(|c| c.status.scored())
        .map(|c| {
            let r = if matches!(c.status, Status::SolverFailed | Status::HarnessError) {
                f64::INFINITY
            } else {
                c.errors.iter().map(|e| e.ratio()).fold(0.0, f64::max)
            };
            (c.case.clone(), c.formulation.clone(), r)
        })
        .collect();
    worst.sort_by(|a, b| b.2.total_cmp(&a.2));
    worst.truncate(5);
    let mut slowest: Vec<(String, String, f64)> = core
        .iter()
        .map(|c| (c.case.clone(), c.formulation.clone(), c.solve_seconds))
        .collect();
    slowest.sort_by(|a, b| b.2.total_cmp(&a.2));
    slowest.truncate(5);
    Report {
        format: "openflux.validation-report/v0",
        score: if scored == 0 {
            0.0
        } else {
            100.0 * passed as f64 / scored as f64
        },
        passed,
        scored,
        formulations,
        other_tiers,
        tolerances,
        cases,
        checks,
        worst,
        slowest,
    }
}

fn status_str(s: Status) -> &'static str {
    match s {
        Status::Pass => "pass",
        Status::Mismatch => "MISMATCH",
        Status::SolverFailed => "SOLVER FAILED",
        Status::BothNonconvergent => "both non-convergent (unscored)",
        Status::ReferenceNonconvergent => "reference non-convergent (unscored)",
        Status::HarnessError => "HARNESS ERROR",
    }
}

/// Markdown table of the statistics per formulation.
fn formulation_table(formulations: &BTreeMap<String, FormulationSummary>) -> String {
    let mut s = String::from(
        "| formulation | checks | scored | passed | failed | unscored | convergence | mean solve |\n|---|---:|---:|---:|---:|---:|---:|---:|\n",
    );
    for (name, f) in formulations {
        s += &format!(
            "| {name} | {} | {} | {} | {} | {} | {:.1}% | {:.2} ms |\n",
            f.checks,
            f.scored,
            f.passed,
            f.failed,
            f.both_nonconvergent + f.reference_nonconvergent,
            100.0 * f.convergence_rate,
            1e3 * f.mean_solve_seconds
        );
    }
    s
}

/// Markdown table of the largest error per quantity.
fn error_table(formulations: &BTreeMap<String, FormulationSummary>) -> String {
    let mut s =
        String::from("| formulation | quantity | max abs error | where |\n|---|---|---:|---|\n");
    for (name, f) in formulations {
        for (q, (e, loc)) in &f.max_errors {
            s += &format!("| {name} | {q} | {e:.3e} | {loc} |\n");
        }
    }
    s
}

/// Markdown table of the checks of one tier.
fn check_table(r: &Report, tier: &str) -> String {
    let mut s = String::from(
        "| case | buses | ac | dc | ac-qlim | cpf | cpf-load | ac solve (ms) | ac iters |\n|---|---:|---|---|---|---|---|---:|---:|\n",
    );
    for c in r.cases.iter().filter(|c| c.tier == tier) {
        let find = |f: &str| {
            r.checks
                .iter()
                .find(|k| k.case == c.id && k.formulation == f)
        };
        let status = |f: &str| find(f).map_or("-", |k| status_str(k.status));
        let ac = find("ac");
        s += &format!(
            "| {} | {} | {} | {} | {} | {} | {} | {:.2} | {} |\n",
            c.id,
            c.buses,
            status("ac"),
            status("dc"),
            status("ac-qlim"),
            status("cpf"),
            status("cpf-load"),
            ac.map_or(0.0, |k| 1e3 * k.solve_seconds),
            ac.and_then(|k| k.iterations)
                .map_or("-".into(), |i| i.to_string()),
        );
    }
    s
}

/// Human-readable Markdown summary.
pub fn markdown(r: &Report) -> String {
    let mut s = format!(
        "# OpenFlux validation report\n\nScore: **{:.1}%** ({} / {} scored checks pass)\n\n",
        r.score, r.passed, r.scored
    );
    s += &formulation_table(&r.formulations);
    s += &format!("\n## Largest errors\n\n{}", error_table(&r.formulations));
    s += &format!("\n## Checks\n\n{}", check_table(r, CORE_TIER));
    for (tier, t) in &r.other_tiers {
        s += &format!(
            "\n## Tier `{tier}` (not in the score)\n\n{} / {} scored checks pass.\n\n{}\n{}\n{}",
            t.passed,
            t.scored,
            formulation_table(&t.formulations),
            error_table(&t.formulations),
            check_table(r, tier),
        );
    }
    let problems: Vec<&CheckResult> = r
        .checks
        .iter()
        .filter(|c| c.status != Status::Pass)
        .collect();
    if !problems.is_empty() {
        s += "\n## Details of non-passing checks\n\n";
        for c in problems {
            s += &format!(
                "- `{}` {}: {} ({})\n",
                c.case,
                c.formulation,
                status_str(c.status),
                c.detail.as_deref().unwrap_or("")
            );
        }
    }
    s
}

/// Stored baseline: the status of every check at a known-good revision.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Baseline {
    /// Format identifier.
    pub format: String,
    /// Score at the baseline.
    pub score: f64,
    /// `"<case>/<formulation>"` → status name.
    pub checks: BTreeMap<String, String>,
}

/// Creates a baseline from a report.
pub fn to_baseline(r: &Report) -> Baseline {
    Baseline {
        format: "openflux.validation-baseline/v0".into(),
        score: r.score,
        checks: r
            .checks
            .iter()
            .map(|c| {
                let status = serde_json::to_value(c.status)
                    .ok()
                    .and_then(|v| v.as_str().map(String::from))
                    .unwrap_or_default();
                (format!("{}/{}", c.case, c.formulation), status)
            })
            .collect(),
    }
}

/// Regressions relative to a baseline: checks that passed before and do not
/// now, plus checks that disappeared.
pub fn regressions(baseline: &Baseline, r: &Report) -> Vec<String> {
    let now = to_baseline(r).checks;
    let mut out = Vec::new();
    for (key, before) in &baseline.checks {
        match now.get(key) {
            None => out.push(format!("{key}: check missing (was {before})")),
            Some(after) if before == "pass" && after != "pass" => {
                out.push(format!("{key}: was pass, now {after}"))
            }
            _ => {}
        }
    }
    if r.score + 1e-9 < baseline.score {
        out.push(format!(
            "score dropped from {:.2}% to {:.2}%",
            baseline.score, r.score
        ));
    }
    out
}
