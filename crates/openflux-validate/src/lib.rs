//! # openflux-validate
//!
//! The validation harness ("oracle comparison"). For every case in
//! `validation/corpus.json` it loads the case, solves it with OpenFlux (AC and
//! DC), and compares the result with the stored reference solution produced
//! by an independent implementation (see `validation/oracle/`).
//!
//! A *check* is one (case, formulation) pair. A check is **scored** when the
//! reference solver converged for it. A scored check **passes** when OpenFlux
//! converges and every compared quantity is within its tolerance. Checks whose
//! reference did not converge are reported but not scored: agreement on
//! non-convergence is not evidence of correctness.
//!
//! Formulations: `ac` and `dc` for every case, and `ac-qlim` (AC with
//! generator reactive limits enforced) for every case that has a reference
//! in the `references/qlim/` set, found by the file name of its main
//! reference. Cases with a file in `references/cpf/` also get `cpf` and
//! `cpf-load`: the maximum loading (nose of the PV curve) when loads and
//! generation, or loads only, grow together.
//!
//! The validation score is `100 × passed / scored`. It is deliberately simple
//! so that it cannot be improved by anything other than fixing real
//! discrepancies (or by adding cases that pass).
//!
//! Only the `core` tier of the corpus counts towards the score. The
//! `difficult` tier (heavily loaded, ill-conditioned, several islands) is
//! checked in the same way and against the same tolerances, but summarized on
//! its own, so adding a hard case never changes what the score means.

pub mod alloc;
pub mod report;

use std::path::{Path, PathBuf};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use openflux_core::{BusKind, Network};
use openflux_solver::{
    AcOptions, CpfDirection, CpfOptions, CpfSolution, Initialization, PowerFlowError,
    PowerFlowSolution, solve_ac, solve_cpf, solve_dc,
};

/// The tier that makes up the validation score. Other tiers are reported
/// separately.
pub const CORE_TIER: &str = "core";

/// The corpus manifest (`validation/corpus.json`).
#[derive(Deserialize, Debug, Clone)]
pub struct Corpus {
    /// Solver options for validation runs.
    pub solver_options: SolverOptions,
    /// Comparison tolerances.
    pub tolerances: Tolerances,
    /// Cases.
    pub cases: Vec<CaseEntry>,
}

/// Solver options stored in the manifest.
#[derive(Deserialize, Debug, Clone)]
pub struct SolverOptions {
    /// Newton tolerance (pu).
    pub tolerance_pu: f64,
    /// Newton iteration limit.
    pub max_iterations: usize,
}

/// AC comparison tolerances (absolute).
#[derive(Deserialize, Serialize, Debug, Clone, Copy)]
pub struct AcTolerances {
    /// Voltage magnitude (pu).
    pub vm_pu: f64,
    /// Voltage angle (degrees).
    pub va_deg: f64,
    /// Active power (MW).
    pub p_mw: f64,
    /// Reactive power (MVAr).
    pub q_mvar: f64,
}

/// DC comparison tolerances (absolute).
#[derive(Deserialize, Serialize, Debug, Clone, Copy)]
pub struct DcTolerances {
    /// Voltage angle (degrees).
    pub va_deg: f64,
    /// Active power (MW).
    pub p_mw: f64,
}

/// Comparison tolerances of the maximum loading (absolute).
#[derive(Deserialize, Serialize, Debug, Clone, Copy)]
pub struct CpfTolerances {
    /// Maximum loading parameter.
    pub lambda: f64,
    /// Voltage magnitude at the nose (pu).
    pub vm_pu: f64,
    /// Voltage angle at the nose (degrees).
    pub va_deg: f64,
    /// Voltage direction at the nose (largest entry scaled to 1).
    pub dvm: f64,
}

/// All tolerances.
#[derive(Deserialize, Serialize, Debug, Clone, Copy)]
pub struct Tolerances {
    /// AC.
    pub ac: AcTolerances,
    /// DC.
    pub dc: DcTolerances,
    /// Maximum loading (continuation power flow).
    pub cpf: CpfTolerances,
}

/// One corpus entry.
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct CaseEntry {
    /// Stable identifier.
    pub id: String,
    /// Case file, relative to the manifest directory.
    pub path: String,
    /// Reference file, relative to the manifest directory.
    pub reference: String,
    /// Provenance.
    pub source: String,
    /// SPDX license expression of the case data.
    pub license: String,
    /// Corpus tier: only [`CORE_TIER`] counts towards the score.
    pub tier: String,
    /// Why the case is in the corpus (required outside the core tier).
    #[serde(default)]
    pub reason: Option<String>,
    /// Free-form tags.
    #[serde(default)]
    pub tags: Vec<String>,
}

/// A reference solution file.
#[derive(Deserialize, Debug, Clone)]
pub struct Reference {
    /// SHA-256 of the case file the reference was computed from.
    pub case_sha256: String,
    /// Oracle description (name, version, options).
    pub oracle: serde_json::Value,
    /// AC solution.
    pub ac: RefSolution,
    /// DC solution.
    pub dc: RefSolution,
    /// Second-oracle cross-check, informational.
    #[serde(default)]
    pub cross_check: serde_json::Value,
}

/// A reference file of the `references/qlim/` set: the AC solution with
/// generator reactive limits enforced (MATPOWER `ENFORCE_Q_LIMS = 1`).
#[derive(Deserialize, Debug, Clone)]
pub struct QLimitReference {
    /// SHA-256 of the case file the reference was computed from.
    pub case_sha256: String,
    /// Oracle description (name, version, options).
    pub oracle: serde_json::Value,
    /// AC solution with limits enforced.
    pub ac: RefSolution,
}

/// A reference file of the `references/cpf/` set: the maximum loading in both
/// directions of growth.
#[derive(Deserialize, Debug, Clone)]
pub struct CpfReference {
    /// SHA-256 of the case file the reference was computed from.
    pub case_sha256: String,
    /// Oracle description (name, version, options).
    pub oracle: serde_json::Value,
    /// Loads and generator active power grow together.
    pub load_and_generation: RefNose,
    /// Only the loads grow.
    pub load_only: RefNose,
}

/// Reference nose point of one direction of growth.
#[derive(Deserialize, Debug, Clone)]
pub struct RefNose {
    /// Whether the oracle found the nose.
    pub converged: bool,
    /// Maximum loading parameter (present if converged).
    pub lambda_max: Option<f64>,
    /// State at the nose (present if converged).
    pub bus: Option<RefNoseBus>,
}

/// Reference state at the nose in case-file order.
#[derive(Deserialize, Debug, Clone)]
pub struct RefNoseBus {
    /// External bus numbers.
    pub id: Vec<u64>,
    /// Voltage magnitudes.
    pub vm_pu: Vec<f64>,
    /// Voltage angles (degrees).
    pub va_deg: Vec<f64>,
    /// Voltage part of the null vector of the Jacobian, largest entry −1.
    pub dvm: Vec<f64>,
}

/// Path of the file in the reference set `set` that belongs to a main
/// reference path: `references/x.json` gives `references/<set>/x.json`.
pub fn reference_set_path(reference: &Path, set: &str) -> Option<PathBuf> {
    let name = reference.file_name()?;
    Some(reference.parent()?.join(set).join(name))
}

/// One formulation's reference solution.
#[derive(Deserialize, Debug, Clone)]
pub struct RefSolution {
    /// Whether the oracle converged.
    pub converged: bool,
    /// Bus quantities (present if converged).
    pub bus: Option<RefBus>,
    /// Branch quantities (present if converged).
    pub branch: Option<RefBranch>,
}

/// Reference bus quantities in case-file order.
#[derive(Deserialize, Debug, Clone)]
pub struct RefBus {
    /// External bus numbers.
    pub id: Vec<u64>,
    /// Voltage magnitudes (AC only).
    pub vm_pu: Option<Vec<f64>>,
    /// Voltage angles (degrees).
    pub va_deg: Vec<f64>,
    /// Bus-total generator active power.
    pub pg_mw: Vec<f64>,
    /// Bus-total generator reactive power (AC only).
    pub qg_mvar: Option<Vec<f64>>,
}

/// Reference branch flows in case-file order.
#[derive(Deserialize, Debug, Clone)]
pub struct RefBranch {
    /// From-end active power.
    pub pf_mw: Vec<f64>,
    /// From-end reactive power (AC only).
    pub qf_mvar: Option<Vec<f64>>,
    /// To-end active power (AC only).
    pub pt_mw: Option<Vec<f64>>,
    /// To-end reactive power (AC only).
    pub qt_mvar: Option<Vec<f64>>,
}

/// Largest error of one compared quantity.
#[derive(Serialize, Debug, Clone)]
pub struct QuantityError {
    /// Quantity name, e.g. `"vm_pu"`.
    pub quantity: String,
    /// Largest absolute error.
    pub max_abs_error: f64,
    /// Tolerance it is compared with.
    pub tolerance: f64,
    /// Where it occurs (e.g. `"bus 14"`, `"branch 7"`).
    pub location: String,
}

impl QuantityError {
    /// `max_abs_error / tolerance` (≤ 1 passes).
    pub fn ratio(&self) -> f64 {
        self.max_abs_error / self.tolerance
    }
}

/// Outcome of one check.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    /// Scored, within tolerance.
    Pass,
    /// Scored, OpenFlux converged but some quantity is out of tolerance.
    Mismatch,
    /// Scored, OpenFlux failed where the reference converged.
    SolverFailed,
    /// Not scored: neither the reference nor OpenFlux converged.
    BothNonconvergent,
    /// Not scored: OpenFlux converged where the reference did not.
    ReferenceNonconvergent,
    /// Scored as a failure: the case could not be loaded, or the reference is
    /// stale or inconsistent with the case.
    HarnessError,
}

impl Status {
    /// Whether the check counts towards the score.
    pub fn scored(self) -> bool {
        !matches!(
            self,
            Status::BothNonconvergent | Status::ReferenceNonconvergent
        )
    }
}

/// Result of one check.
#[derive(Serialize, Debug, Clone)]
pub struct CheckResult {
    /// Case id.
    pub case: String,
    /// Corpus tier of the case.
    pub tier: String,
    /// `"ac"`, `"dc"`, `"ac-qlim"`, `"cpf"` or `"cpf-load"`.
    pub formulation: String,
    /// Outcome.
    pub status: Status,
    /// Explanation for anything but a pass.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Per-quantity errors (if both converged).
    pub errors: Vec<QuantityError>,
    /// OpenFlux Newton iterations (all correctors for `cpf`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub iterations: Option<usize>,
    /// Wall time of the OpenFlux solve, including validation and assembly (s).
    pub solve_seconds: f64,
    /// Peak heap bytes allocated during the solve (0 if the counting
    /// allocator is not installed).
    pub peak_heap_bytes: usize,
}

/// Per-case information shared by its checks.
#[derive(Serialize, Debug, Clone)]
pub struct CaseInfo {
    /// Case id.
    pub id: String,
    /// Number of buses.
    pub buses: usize,
    /// Number of branches.
    pub branches: usize,
    /// Time to read and convert the case file (s).
    pub load_seconds: f64,
    /// License of the case data.
    pub license: String,
    /// Corpus tier.
    pub tier: String,
    /// Why the case is in the corpus.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// Informational second-oracle cross-check.
    pub cross_check: serde_json::Value,
}

/// Hex SHA-256 of a file.
pub fn sha256_file(path: &Path) -> std::io::Result<String> {
    let bytes = std::fs::read(path)?;
    Ok(Sha256::digest(&bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

/// Loads the corpus manifest. A case outside the core tier must say why it is
/// there.
pub fn load_corpus(path: &Path) -> Result<Corpus, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let corpus: Corpus =
        serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    match corpus
        .cases
        .iter()
        .find(|c| c.tier != CORE_TIER && c.reason.as_ref().is_none_or(|r| r.trim().is_empty()))
    {
        Some(c) => Err(format!(
            "{}: case {} of tier {} has no reason",
            path.display(),
            c.id,
            c.tier
        )),
        None => Ok(corpus),
    }
}

/// Angle difference wrapped to (−180°, 180°].
pub fn angle_diff_deg(a: f64, b: f64) -> f64 {
    let d = (a - b).rem_euclid(360.0);
    if d > 180.0 { d - 360.0 } else { d }
}

struct Comparator {
    errors: Vec<QuantityError>,
}

impl Comparator {
    fn compare(
        &mut self,
        quantity: &str,
        ours: &[f64],
        theirs: &[f64],
        tol: f64,
        loc: impl Fn(usize) -> String,
        angle: bool,
    ) {
        let mut worst = (0.0_f64, 0usize);
        for (k, (a, b)) in ours.iter().zip(theirs).enumerate() {
            let e = if angle {
                angle_diff_deg(*a, *b).abs()
            } else {
                (a - b).abs()
            };
            if e > worst.0 || e.is_nan() {
                worst = (e, k);
                if e.is_nan() {
                    break;
                }
            }
        }
        let max = if ours.len() != theirs.len() {
            f64::INFINITY
        } else {
            worst.0
        };
        self.errors.push(QuantityError {
            quantity: quantity.into(),
            max_abs_error: max,
            tolerance: tol,
            location: if ours.len() != theirs.len() {
                format!("length {} vs {}", ours.len(), theirs.len())
            } else {
                loc(worst.1)
            },
        });
    }
}

fn bus_gen_totals(net: &Network, sol: &PowerFlowSolution, base: f64) -> (Vec<f64>, Vec<f64>) {
    let n = net.buses().len();
    let (mut p, mut q) = (vec![0.0; n], vec![0.0; n]);
    for (k, g) in net.generators().iter().enumerate() {
        if g.in_service && net.bus(g.bus).kind != BusKind::Isolated {
            p[g.bus.index()] += sol.gen_p_pu[k] * base;
            q[g.bus.index()] += sol.gen_q_pu[k] * base;
        }
    }
    (p, q)
}

/// Reference voltages with 0 at isolated buses. Such a bus has no voltage:
/// OpenFlux reports 0, MATPOWER and PYPOWER repeat the starting value of the
/// case file, which is no result to compare with.
fn dead_at_isolated(net: &Network, reference: &[f64]) -> Vec<f64> {
    let mut v = reference.to_vec();
    for (v, bus) in v.iter_mut().zip(net.buses()) {
        if bus.kind == BusKind::Isolated {
            *v = 0.0;
        }
    }
    v
}

fn compare_solution(
    net: &Network,
    sol: &PowerFlowSolution,
    r: &RefSolution,
    tol: &Tolerances,
    ac: bool,
) -> Result<Vec<QuantityError>, String> {
    let (rb, rbr) = match (&r.bus, &r.branch) {
        (Some(b), Some(br)) => (b, br),
        _ => return Err("reference marked converged but has no data".into()),
    };
    let ids: Vec<u64> = net.buses().iter().map(|b| b.external_id).collect();
    if ids != rb.id {
        return Err("bus order or numbering differs between case and reference".into());
    }
    let base = net.base_mva();
    let bus_loc = |k: usize| format!("bus {}", ids[k]);
    let br_loc = |k: usize| format!("branch {}", k + 1);
    let va: Vec<f64> = sol.va_rad.iter().map(|a| a.to_degrees()).collect();
    let (pg, qg) = bus_gen_totals(net, sol, base);
    let flows = &sol.branch_flows;
    let pf: Vec<f64> = flows.iter().map(|f| f.p_from_pu * base).collect();
    let mut c = Comparator { errors: Vec::new() };
    let missing = || "reference lacks an AC quantity".to_string();
    let ref_va = dead_at_isolated(net, &rb.va_deg);
    if ac {
        let t = tol.ac;
        c.compare(
            "vm_pu",
            &sol.vm_pu,
            &dead_at_isolated(net, rb.vm_pu.as_ref().ok_or_else(missing)?),
            t.vm_pu,
            bus_loc,
            false,
        );
        c.compare("va_deg", &va, &ref_va, t.va_deg, bus_loc, true);
        c.compare("pg_mw", &pg, &rb.pg_mw, t.p_mw, bus_loc, false);
        c.compare(
            "qg_mvar",
            &qg,
            rb.qg_mvar.as_ref().ok_or_else(missing)?,
            t.q_mvar,
            bus_loc,
            false,
        );
        let qf: Vec<f64> = flows.iter().map(|f| f.q_from_pu * base).collect();
        let pt: Vec<f64> = flows.iter().map(|f| f.p_to_pu * base).collect();
        let qt: Vec<f64> = flows.iter().map(|f| f.q_to_pu * base).collect();
        c.compare("pf_mw", &pf, &rbr.pf_mw, t.p_mw, br_loc, false);
        c.compare(
            "qf_mvar",
            &qf,
            rbr.qf_mvar.as_ref().ok_or_else(missing)?,
            t.q_mvar,
            br_loc,
            false,
        );
        c.compare(
            "pt_mw",
            &pt,
            rbr.pt_mw.as_ref().ok_or_else(missing)?,
            t.p_mw,
            br_loc,
            false,
        );
        c.compare(
            "qt_mvar",
            &qt,
            rbr.qt_mvar.as_ref().ok_or_else(missing)?,
            t.q_mvar,
            br_loc,
            false,
        );
    } else {
        let t = tol.dc;
        c.compare("va_deg", &va, &ref_va, t.va_deg, bus_loc, true);
        c.compare("pg_mw", &pg, &rb.pg_mw, t.p_mw, bus_loc, false);
        c.compare("pf_mw", &pf, &rbr.pf_mw, t.p_mw, br_loc, false);
    }
    Ok(c.errors)
}

fn compare_nose(
    net: &Network,
    sol: &CpfSolution,
    r: &RefNose,
    tol: &CpfTolerances,
) -> Result<Vec<QuantityError>, String> {
    let (Some(lambda_max), Some(rb)) = (r.lambda_max, &r.bus) else {
        return Err("reference marked converged but has no data".into());
    };
    let ids: Vec<u64> = net.buses().iter().map(|b| b.external_id).collect();
    if ids != rb.id {
        return Err("bus order or numbering differs between case and reference".into());
    }
    let bus_loc = |k: usize| format!("bus {}", ids[k]);
    let va: Vec<f64> = sol.nose.va_rad.iter().map(|a| a.to_degrees()).collect();
    let mut c = Comparator { errors: Vec::new() };
    c.compare(
        "lambda_max",
        &[sol.lambda_max],
        &[lambda_max],
        tol.lambda,
        |_| "nose".into(),
        false,
    );
    c.compare(
        "nose_vm_pu",
        &sol.nose.vm_pu,
        &rb.vm_pu,
        tol.vm_pu,
        bus_loc,
        false,
    );
    c.compare("nose_va_deg", &va, &rb.va_deg, tol.va_deg, bus_loc, true);
    c.compare("nose_dvm", &sol.nose_dvm, &rb.dvm, tol.dvm, bus_loc, false);
    Ok(c.errors)
}

/// Status, explanation and errors of a check from the OpenFlux result, the
/// reference's convergence and the comparison of the two.
fn judge<T>(
    result: &Result<T, PowerFlowError>,
    reference_converged: bool,
    compare: impl FnOnce(&T) -> Result<Vec<QuantityError>, String>,
) -> (Status, Option<String>, Vec<QuantityError>) {
    match (result, reference_converged) {
        (Ok(sol), true) => match compare(sol) {
            Ok(errors) => {
                let bad: Vec<String> = errors
                    .iter()
                    .filter(|e| !(e.max_abs_error <= e.tolerance))
                    .map(|e| {
                        format!(
                            "{} error {:.3e} > {:.1e} at {}",
                            e.quantity, e.max_abs_error, e.tolerance, e.location
                        )
                    })
                    .collect();
                if bad.is_empty() {
                    (Status::Pass, None, errors)
                } else {
                    (Status::Mismatch, Some(bad.join("; ")), errors)
                }
            }
            Err(e) => (Status::HarnessError, Some(e), vec![]),
        },
        (Err(e), true) => (Status::SolverFailed, Some(e.to_string()), vec![]),
        (Err(e), false) => (
            Status::BothNonconvergent,
            Some(format!("reference did not converge; OpenFlux: {e}")),
            vec![],
        ),
        (Ok(_), false) => (
            Status::ReferenceNonconvergent,
            Some("OpenFlux converged but the reference did not; result is unverified".into()),
            vec![],
        ),
    }
}

fn read_reference<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    std::fs::read_to_string(path)
        .map_err(|e| e.to_string())
        .and_then(|t| serde_json::from_str(&t).map_err(|e| e.to_string()))
        .map_err(|e| format!("cannot read reference {}: {e}", path.display()))
}

/// The references of one case.
struct References {
    main: Reference,
    q_limits: Option<QLimitReference>,
    cpf: Option<CpfReference>,
}

/// Reads the references of a case and checks that they belong to its file.
fn read_references(
    main: &Path,
    q_limits: Option<&Path>,
    cpf: Option<&Path>,
    case_path: &Path,
) -> Result<References, String> {
    let refs = References {
        main: read_reference(main)?,
        q_limits: q_limits.map(read_reference).transpose()?,
        cpf: cpf.map(read_reference).transpose()?,
    };
    let hash = sha256_file(case_path)
        .map_err(|e| format!("cannot read case {}: {e}", case_path.display()))?;
    let fresh = refs.main.case_sha256 == hash
        && refs.q_limits.as_ref().is_none_or(|r| r.case_sha256 == hash)
        && refs.cpf.as_ref().is_none_or(|r| r.case_sha256 == hash);
    if fresh {
        Ok(refs)
    } else {
        Err("stale reference: case file changed since the reference was generated".into())
    }
}

/// Runs all checks of one case. `root` is the manifest directory.
pub fn run_case(
    root: &Path,
    corpus: &Corpus,
    entry: &CaseEntry,
) -> (Option<CaseInfo>, Vec<CheckResult>) {
    let ref_path: PathBuf = root.join(&entry.reference);
    let qlim_path = reference_set_path(&ref_path, "qlim").filter(|p| p.exists());
    let cpf_path = reference_set_path(&ref_path, "cpf").filter(|p| p.exists());
    let mut formulations = vec!["ac", "dc"];
    if qlim_path.is_some() {
        formulations.push("ac-qlim");
    }
    if cpf_path.is_some() {
        formulations.extend(["cpf", "cpf-load"]);
    }
    let harness_error = |msg: String| {
        formulations
            .iter()
            .map(|f| CheckResult {
                case: entry.id.clone(),
                tier: entry.tier.clone(),
                formulation: (*f).into(),
                status: Status::HarnessError,
                detail: Some(msg.clone()),
                errors: vec![],
                iterations: None,
                solve_seconds: 0.0,
                peak_heap_bytes: 0,
            })
            .collect::<Vec<_>>()
    };
    let case_path: PathBuf = root.join(&entry.path);
    let references = match read_references(
        &ref_path,
        qlim_path.as_deref(),
        cpf_path.as_deref(),
        &case_path,
    ) {
        Ok(r) => r,
        Err(e) => return (None, harness_error(e)),
    };
    let reference = &references.main;
    let t0 = Instant::now();
    let net = match openflux_io::load_network(&case_path) {
        Ok(n) => n,
        Err(e) => return (None, harness_error(format!("cannot load case: {e}"))),
    };
    let info = CaseInfo {
        id: entry.id.clone(),
        buses: net.buses().len(),
        branches: net.branches().len(),
        load_seconds: t0.elapsed().as_secs_f64(),
        license: entry.license.clone(),
        tier: entry.tier.clone(),
        reason: entry.reason.clone(),
        cross_check: reference.cross_check.clone(),
    };
    let options = AcOptions {
        tolerance_pu: corpus.solver_options.tolerance_pu,
        max_iterations: corpus.solver_options.max_iterations,
        initialization: Initialization::CaseData,
        enforce_q_limits: false,
    };
    let qlim_options = AcOptions {
        enforce_q_limits: true,
        ..options
    };
    let mut runs = vec![
        ("ac", &reference.ac, Some(&options)),
        ("dc", &reference.dc, None),
    ];
    if let Some(q) = &references.q_limits {
        runs.push(("ac-qlim", &q.ac, Some(&qlim_options)));
    }
    let mut checks = Vec::new();
    for (name, r, ac_options) in runs {
        let is_ac = ac_options.is_some();
        alloc::reset_peak();
        let t = Instant::now();
        let result = match ac_options {
            Some(o) => solve_ac(&net, o),
            None => solve_dc(&net),
        };
        let solve_seconds = t.elapsed().as_secs_f64();
        let peak_heap_bytes = alloc::peak_bytes();
        let (status, detail, errors) = judge(&result, r.converged, |sol| {
            compare_solution(&net, sol, r, &corpus.tolerances, is_ac)
        });
        checks.push(CheckResult {
            case: entry.id.clone(),
            tier: entry.tier.clone(),
            formulation: name.into(),
            status,
            detail,
            errors,
            iterations: result.as_ref().ok().map(|s| s.convergence.iterations),
            solve_seconds,
            peak_heap_bytes,
        });
    }
    let noses = references.cpf.iter().flat_map(|r| {
        [
            (
                "cpf",
                CpfDirection::LoadAndGeneration,
                &r.load_and_generation,
            ),
            ("cpf-load", CpfDirection::LoadOnly, &r.load_only),
        ]
    });
    for (name, direction, r) in noses {
        let cpf_options = CpfOptions {
            direction,
            tolerance_pu: corpus.solver_options.tolerance_pu,
            max_iterations: corpus.solver_options.max_iterations,
            ..CpfOptions::default()
        };
        alloc::reset_peak();
        let t = Instant::now();
        let result = solve_cpf(&net, &cpf_options);
        let solve_seconds = t.elapsed().as_secs_f64();
        let peak_heap_bytes = alloc::peak_bytes();
        let (status, detail, errors) = judge(&result, r.converged, |sol| {
            compare_nose(&net, sol, r, &corpus.tolerances.cpf)
        });
        checks.push(CheckResult {
            case: entry.id.clone(),
            tier: entry.tier.clone(),
            formulation: name.into(),
            status,
            detail,
            errors,
            iterations: result.as_ref().ok().map(|s| s.corrector_iterations),
            solve_seconds,
            peak_heap_bytes,
        });
    }
    (Some(info), checks)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn angle_difference_wraps() {
        assert!((angle_diff_deg(179.0, -179.0) - (-2.0)).abs() < 1e-12);
        assert!((angle_diff_deg(-179.0, 179.0) - 2.0).abs() < 1e-12);
        assert!((angle_diff_deg(10.0, 9.5) - 0.5).abs() < 1e-12);
        assert!((angle_diff_deg(370.0, 10.0)).abs() < 1e-12);
    }
}
