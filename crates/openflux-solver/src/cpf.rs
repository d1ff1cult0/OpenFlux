//! Continuation power flow: the maximum loading of a network along a
//! direction of load growth, and the PV curve up to that point.
//!
//! # Formulation
//!
//! The specified injections grow linearly with a loading parameter `λ`:
//!
//! ```text
//! S_spec(λ) = S_base + λ · S_x,
//! ```
//!
//! where `S_base` are the injections of the network as given and `S_x` the
//! direction ([`CpfDirection`]). With [`CpfDirection::LoadAndGeneration`]
//! every in-service load (P and Q) and every in-service generator's active
//! power are multiplied by `1 + λ`; the slack supplies the losses. With the
//! unknowns `x = (θ_pvpq, |V|_pq)` of the AC power flow ([`crate::ac`]), the
//! solutions form a curve `F(x, λ) = 0` in `(x, λ)` space. Its point of
//! largest `λ` (the "nose", a saddle-node bifurcation where the power-flow
//! Jacobian is singular) is the maximum loading `λ_max`; `1 + λ_max` is the
//! loadability factor of the direction.
//!
//! # Algorithm
//!
//! Predictor-corrector continuation with pseudo-arc-length parameterisation
//! (Ajjarapu & Christy, 1992; MATPOWER `runcpf`, parameterisation 3):
//!
//! * **Tangent.** At a point `y = (x, λ)` the unit tangent `t` solves
//!   `[J  −s_x; t_prevᵀ] t = [0; 1]`, normalised; the last row keeps the
//!   orientation of the previous tangent (initially `t_prev = e_λ`).
//! * **Predictor.** `y_pred = y + σ t` for the step length `σ`.
//! * **Corrector.** Newton's method on `F(y) = 0` together with the
//!   arc-length condition `tᵀ (y − y_prev) = σ`, whose Jacobian
//!   `[J  −s_x; tᵀ]` stays non-singular at the nose. It stops when both
//!   residuals are below `tolerance_pu`.
//! * **Step control.** `σ ← σ · ε / ‖y − y_pred‖_∞`, clamped to
//!   `[min_step, max_step]` (MATPOWER's adaptive step with `ε =
//!   step_error_tolerance`); a failed corrector halves `σ`.
//! * **Nose.** The `λ` component of the tangent is `dλ/ds`; it changes sign
//!   at the nose. Once a step crosses it, the zero is located on that step by
//!   regula falsi (Illinois variant) in the arc length, each trial being a
//!   corrected point and its tangent. Because `λ(s)` is stationary there, an
//!   error `δ` in the arc length changes `λ_max` only by `O(δ²)`.
//!
//! The augmented matrix has the Jacobian's pattern plus one dense row and
//! column; its symbolic LU analysis is done once.
//!
//! # Assumptions and limitations
//!
//! Generator reactive limits are not enforced along the curve (as in
//! MATPOWER's default); the nose is therefore the limit of the model with
//! unlimited reactive support at PV buses. The curve is traced from `λ = 0`
//! up to the nose only.
//!
//! # References
//!
//! V. Ajjarapu and C. Christy, "The continuation power flow: a tool for
//! steady state voltage stability analysis", IEEE Trans. Power Systems 7(1),
//! 1992. R. D. Zimmerman et al., MATPOWER `runcpf`.

use num_complex::Complex64;
use openflux_core::{BusKind, Network};

use crate::ac::{AcOptions, AcPowerFlow};
use crate::error::PowerFlowError;
use crate::problem::{Initialization, specified_injections};
use crate::solution::PowerFlowSolution;
use crate::sparse::{CscPattern, LuFactors, SparseLu};

/// Which injections grow with the loading parameter `λ`.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum CpfDirection {
    /// Every in-service load (P and Q) and every in-service generator's
    /// active power are multiplied by `1 + λ`. The slack supplies the losses.
    #[default]
    LoadAndGeneration,
    /// Only the loads (P and Q) grow; the slack supplies all of the increase.
    LoadOnly,
}

impl CpfDirection {
    /// Stable name used in machine-readable output.
    pub fn as_str(self) -> &'static str {
        match self {
            CpfDirection::LoadAndGeneration => "load_and_generation",
            CpfDirection::LoadOnly => "load_only",
        }
    }
}

/// Options of the continuation power flow.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct CpfOptions {
    /// Direction of load growth.
    pub direction: CpfDirection,
    /// Tolerance of the base-case solve and of every corrector, on the
    /// infinity norm of the mismatch (per unit). Default `1e-8`.
    pub tolerance_pu: f64,
    /// Newton iteration limit of the base case and of each corrector.
    /// Default 20.
    pub max_iterations: usize,
    /// First arc-length step. Default 0.1.
    pub initial_step: f64,
    /// Smallest arc-length step before giving up. Default 1e-6.
    pub min_step: f64,
    /// Largest arc-length step. Default 0.5.
    pub max_step: f64,
    /// Target predictor error of the step control. Default 1e-3.
    pub step_error_tolerance: f64,
    /// Limit on accepted continuation steps. Default 1000.
    pub max_steps: usize,
    /// The nose is located when `|dλ/ds|` falls below this. Default 1e-10.
    pub nose_tolerance: f64,
    /// Starting point of the base-case solve.
    pub initialization: Initialization,
}

impl Default for CpfOptions {
    fn default() -> Self {
        Self {
            direction: CpfDirection::LoadAndGeneration,
            tolerance_pu: 1e-8,
            max_iterations: 20,
            initial_step: 0.1,
            min_step: 1e-6,
            max_step: 0.5,
            step_error_tolerance: 1e-3,
            max_steps: 1000,
            nose_tolerance: 1e-10,
            initialization: Initialization::CaseData,
        }
    }
}

/// One point of the PV curve.
#[derive(Clone, Debug, PartialEq)]
pub struct CpfPoint {
    /// Loading parameter.
    pub lambda: f64,
    /// Voltage magnitude per bus (per unit; 0 at isolated buses).
    pub vm_pu: Vec<f64>,
    /// Voltage angle per bus (radians; 0 at isolated buses).
    pub va_rad: Vec<f64>,
}

/// Result of a continuation power flow.
#[derive(Clone, Debug, PartialEq)]
pub struct CpfSolution {
    /// Direction of load growth.
    pub direction: CpfDirection,
    /// Maximum loading parameter (the nose).
    pub lambda_max: f64,
    /// Power-flow solution at `λ = 0`.
    pub base: PowerFlowSolution,
    /// Power-flow solution at the nose, with the set points scaled by
    /// `1 + λ_max` as the direction prescribes.
    pub nose: PowerFlowSolution,
    /// The PV curve from `λ = 0` to the nose (inclusive).
    pub curve: Vec<CpfPoint>,
    /// Accepted continuation steps, not counting the nose refinement.
    pub steps: usize,
    /// Newton iterations of all correctors, the refinement included.
    pub corrector_iterations: usize,
}

/// Scales a network's set points to the loading `λ` along `direction`.
pub fn scaled_network(net: &Network, direction: CpfDirection, lambda: f64) -> Network {
    let mut out = net.clone();
    let factor = 1.0 + lambda;
    for k in 0..out.loads().len() {
        let l = out.load_mut(openflux_core::LoadId::new(k));
        l.p_pu *= factor;
        l.q_pu *= factor;
    }
    if direction == CpfDirection::LoadAndGeneration {
        for k in 0..out.generators().len() {
            out.generator_mut(openflux_core::GenId::new(k)).p_pu *= factor;
        }
    }
    out
}

/// The transfer `S_x` per bus.
fn transfer(net: &Network, kinds: &[BusKind], direction: CpfDirection) -> Vec<Complex64> {
    let mut sx = vec![Complex64::new(0.0, 0.0); kinds.len()];
    for l in net.loads() {
        if l.in_service && kinds[l.bus.index()] != BusKind::Isolated {
            sx[l.bus.index()] -= Complex64::new(l.p_pu, l.q_pu);
        }
    }
    if direction == CpfDirection::LoadAndGeneration {
        for g in net.generators() {
            if g.in_service && kinds[g.bus.index()] != BusKind::Isolated {
                sx[g.bus.index()] += Complex64::new(g.p_pu, 0.0);
            }
        }
    }
    sx
}

/// Prepared continuation problem for one network.
struct Continuation<'a> {
    ac: &'a AcPowerFlow,
    s_base: Vec<Complex64>,
    sx: Vec<Complex64>,
    /// `S_x` in equation order (`Re` at P rows, `Im` at Q rows).
    b: Vec<f64>,
    /// Template voltages: magnitudes at PV and slack buses, slack angles.
    vm0: Vec<f64>,
    va0: Vec<f64>,
    /// Storage position of every augmented-matrix entry: Jacobian entries
    /// first (by Jacobian CSC position), then the last column, the last row
    /// and the corner.
    pos: Vec<usize>,
    lu: SparseLu,
    nnz: usize,
    tol: f64,
    max_iterations: usize,
}

/// A corrected point `y = (x, λ)` with its unit tangent.
#[derive(Clone)]
struct State {
    y: Vec<f64>,
    t: Vec<f64>,
}

impl<'a> Continuation<'a> {
    fn new(
        ac: &'a AcPowerFlow,
        net: &Network,
        base: &PowerFlowSolution,
        options: &CpfOptions,
    ) -> Result<Self, PowerFlowError> {
        let kinds = &ac.partition.kinds;
        let s_base = specified_injections(net, kinds)?;
        let sx = transfer(net, kinds, options.direction);
        let dim = ac.dim;
        let mut b = vec![0.0; dim];
        for &i in &ac.partition.pvpq {
            if let Some(r) = ac.theta_idx[i] {
                b[r] = sx[i].re;
            }
            if let Some(r) = ac.vm_idx[i] {
                b[r] = sx[i].im;
            }
        }
        if b.iter().all(|&v| v == 0.0) {
            return Err(PowerFlowError::Continuation {
                reason: "the direction changes no injection at a PV or PQ bus (no in-service load to scale)"
                    .into(),
            });
        }
        let n = dim + 1;
        let mut coords = ac.jac_coords.clone();
        coords.extend((0..dim).map(|r| (r, dim)));
        coords.extend((0..dim).map(|c| (dim, c)));
        coords.push((dim, dim));
        let (pattern, pos) = CscPattern::from_coordinates(n, &coords);
        let lu = SparseLu::analyze(&pattern).map_err(|source| PowerFlowError::Linear {
            context: "continuation matrix symbolic analysis".into(),
            source,
        })?;
        Ok(Self {
            ac,
            s_base,
            sx,
            b,
            vm0: base.vm_pu.clone(),
            va0: base.va_rad.clone(),
            pos,
            lu,
            nnz: ac.jac_coords.len(),
            tol: options.tolerance_pu,
            max_iterations: options.max_iterations,
        })
    }

    fn dim(&self) -> usize {
        self.ac.dim
    }

    /// Bus voltage magnitudes and angles of `y`.
    fn polar(&self, y: &[f64]) -> (Vec<f64>, Vec<f64>) {
        let (mut vm, mut va) = (self.vm0.clone(), self.va0.clone());
        for &i in &self.ac.partition.pvpq {
            if let Some(r) = self.ac.theta_idx[i] {
                va[i] = y[r];
            }
            if let Some(r) = self.ac.vm_idx[i] {
                vm[i] = y[r];
            }
        }
        (vm, va)
    }

    fn voltages(&self, vm: &[f64], va: &[f64]) -> Vec<Complex64> {
        let kinds = &self.ac.partition.kinds;
        (0..vm.len())
            .map(|i| {
                if kinds[i] == BusKind::Isolated {
                    Complex64::new(0.0, 0.0)
                } else {
                    Complex64::from_polar(vm[i], va[i])
                }
            })
            .collect()
    }

    /// Fills `f` with `F(y)` and returns `‖F‖_∞`.
    fn residual(&self, y: &[f64], f: &mut [f64]) -> f64 {
        let lambda = y[self.dim()];
        let (vm, va) = self.polar(y);
        let v = self.voltages(&vm, &va);
        let currents = self.ac.ybus.currents(&v);
        let spec: Vec<Complex64> = self
            .s_base
            .iter()
            .zip(&self.sx)
            .map(|(s, x)| s + lambda * x)
            .collect();
        self.ac.mismatch(&v, &currents, &spec, f).0
    }

    /// Factors `[J(y)  −s_x; rowᵀ]`.
    fn factor(&self, y: &[f64], row: &[f64], context: &str) -> Result<LuFactors, PowerFlowError> {
        let dim = self.dim();
        let (vm, va) = self.polar(y);
        let v = self.voltages(&vm, &va);
        let currents = self.ac.ybus.currents(&v);
        let mut jac = vec![0.0; self.nnz];
        self.ac.fill_jacobian(&v, &vm, &currents, &mut jac);
        let mut values = vec![0.0; self.pos.len()];
        for (p, &value) in jac.iter().enumerate() {
            values[self.pos[p]] = value;
        }
        for r in 0..dim {
            values[self.pos[self.nnz + r]] = -self.b[r];
            values[self.pos[self.nnz + dim + r]] = row[r];
        }
        values[self.pos[self.nnz + 2 * dim]] = row[dim];
        self.lu
            .factor(&values)
            .map_err(|source| PowerFlowError::Linear {
                context: context.into(),
                source,
            })
    }

    /// Unit tangent at `y`, oriented like `previous`.
    fn tangent(&self, y: &[f64], previous: &[f64]) -> Result<Vec<f64>, PowerFlowError> {
        let dim = self.dim();
        let lu = self.factor(y, previous, "continuation tangent")?;
        let mut t = vec![0.0; dim + 1];
        t[dim] = 1.0;
        lu.solve_in_place(&mut t)
            .map_err(|source| PowerFlowError::Linear {
                context: "continuation tangent".into(),
                source,
            })?;
        let norm = t.iter().map(|v| v * v).sum::<f64>().sqrt();
        if !(norm.is_finite() && norm > 0.0) {
            return Err(PowerFlowError::Continuation {
                reason: "the tangent of the PV curve is not finite".into(),
            });
        }
        t.iter_mut().for_each(|v| *v /= norm);
        Ok(t)
    }

    /// Corrected point at arc length `sigma` from `from` along its tangent,
    /// with its tangent, the predictor error and the Newton iterations.
    /// `None` if the corrector does not converge.
    fn step(
        &self,
        from: &State,
        sigma: f64,
    ) -> Result<Option<(State, f64, usize)>, PowerFlowError> {
        let dim = self.dim();
        let pred: Vec<f64> = from
            .y
            .iter()
            .zip(&from.t)
            .map(|(y, t)| y + sigma * t)
            .collect();
        let mut y = pred.clone();
        let mut f = vec![0.0; dim + 1];
        let mut iterations = 0;
        loop {
            let norm_f = self.residual(&y, &mut f[..dim]);
            let arc: f64 = from
                .t
                .iter()
                .zip(y.iter().zip(&from.y))
                .map(|(t, (a, b))| t * (a - b))
                .sum::<f64>()
                - sigma;
            f[dim] = arc;
            let norm = norm_f.max(arc.abs());
            if norm < self.tol {
                break;
            }
            if !norm.is_finite() || iterations >= self.max_iterations {
                return Ok(None);
            }
            iterations += 1;
            let lu = match self.factor(&y, &from.t, "continuation corrector") {
                Ok(lu) => lu,
                Err(_) => return Ok(None),
            };
            f.iter_mut().for_each(|v| *v = -*v);
            if lu.solve_in_place(&mut f).is_err() {
                return Ok(None);
            }
            y.iter_mut().zip(&f).for_each(|(a, d)| *a += d);
            if self
                .ac
                .partition
                .pq
                .iter()
                .any(|&i| !(y[self.ac.vm_idx[i].expect("pq has a magnitude")] > 0.0))
            {
                return Ok(None);
            }
        }
        let t = self.tangent(&y, &from.t)?;
        let error = y
            .iter()
            .zip(&pred)
            .map(|(a, b)| (a - b).abs())
            .fold(0.0, f64::max);
        Ok(Some((State { y, t }, error, iterations)))
    }

    fn point(&self, y: &[f64]) -> CpfPoint {
        let (vm, va) = self.polar(y);
        let kinds = &self.ac.partition.kinds;
        let iso = |i: usize| kinds[i] == BusKind::Isolated;
        CpfPoint {
            lambda: y[self.dim()],
            vm_pu: (0..vm.len())
                .map(|i| if iso(i) { 0.0 } else { vm[i] })
                .collect(),
            va_rad: (0..va.len())
                .map(|i| if iso(i) { 0.0 } else { va[i] })
                .collect(),
        }
    }
}

/// Traces the PV curve of `net` along `options.direction` up to the nose and
/// returns the maximum loading (see the module documentation).
pub fn solve_cpf(net: &Network, options: &CpfOptions) -> Result<CpfSolution, PowerFlowError> {
    if !(options.initial_step > 0.0
        && options.min_step > 0.0
        && options.max_step >= options.min_step
        && options.tolerance_pu > 0.0
        && options.nose_tolerance > 0.0)
    {
        return Err(PowerFlowError::Continuation {
            reason: "step sizes and tolerances must be positive, with max_step >= min_step".into(),
        });
    }
    let ac = AcPowerFlow::new(net)?;
    let base = ac.solve(
        net,
        &AcOptions {
            tolerance_pu: options.tolerance_pu,
            max_iterations: options.max_iterations,
            initialization: options.initialization,
            enforce_q_limits: false,
        },
        None,
    )?;
    let cont = Continuation::new(&ac, net, &base, options)?;
    let dim = cont.dim();

    let mut y0 = vec![0.0; dim + 1];
    for &i in &ac.partition.pvpq {
        if let Some(r) = ac.theta_idx[i] {
            y0[r] = base.va_rad[i];
        }
        if let Some(r) = ac.vm_idx[i] {
            y0[r] = base.vm_pu[i];
        }
    }
    let mut e_lambda = vec![0.0; dim + 1];
    e_lambda[dim] = 1.0;
    let t0 = cont.tangent(&y0, &e_lambda)?;
    let mut here = State { y: y0, t: t0 };
    let mut curve = vec![cont.point(&here.y)];
    let mut sigma = options.initial_step.min(options.max_step);
    let mut steps = 0;
    let mut corrector_iterations = 0;

    let nose = loop {
        if steps >= options.max_steps {
            return Err(PowerFlowError::Continuation {
                reason: format!(
                    "no nose point within {} continuation steps (lambda reached {:.6})",
                    options.max_steps, here.y[dim]
                ),
            });
        }
        let Some((next, error, its)) = cont.step(&here, sigma)? else {
            sigma /= 2.0;
            if sigma < options.min_step {
                return Err(PowerFlowError::Continuation {
                    reason: format!(
                        "the corrector does not converge even with the smallest step (lambda = {:.6})",
                        here.y[dim]
                    ),
                });
            }
            continue;
        };
        corrector_iterations += its;
        if next.t[dim] < 0.0 {
            // The nose lies on this step: find the zero of dλ/ds.
            let (nose, its) = refine_nose(&cont, &here, &next, sigma, options)?;
            corrector_iterations += its;
            break nose;
        }
        steps += 1;
        sigma = if error > 0.0 {
            sigma * options.step_error_tolerance / error
        } else {
            options.max_step
        }
        .clamp(options.min_step, options.max_step);
        here = next;
        curve.push(cont.point(&here.y));
    };

    let lambda_max = nose.y[dim];
    curve.push(cont.point(&nose.y));
    let scaled = scaled_network(net, options.direction, lambda_max);
    let (vm, va) = cont.polar(&nose.y);
    let v = cont.voltages(&vm, &va);
    let currents = ac.ybus.currents(&v);
    let mut f = vec![0.0; dim];
    let mismatch = cont.residual(&nose.y, &mut f);
    let nose_solution = ac.finish(
        &scaled,
        &v,
        &vm,
        &va,
        &currents,
        corrector_iterations,
        mismatch,
        options.tolerance_pu,
        vec![mismatch],
    );
    Ok(CpfSolution {
        direction: options.direction,
        lambda_max,
        base,
        nose: nose_solution,
        curve,
        steps,
        corrector_iterations,
    })
}

/// Locates the nose between `lo` (where `dλ/ds > 0`) and the point at arc
/// length `sigma` from it (where `dλ/ds < 0`) by the Illinois variant of
/// regula falsi on `dλ/ds` as a function of the arc length. Returns the
/// trial point with the largest `λ` and the corrector iterations used.
fn refine_nose(
    cont: &Continuation<'_>,
    lo: &State,
    hi: &State,
    sigma: f64,
    options: &CpfOptions,
) -> Result<(State, usize), PowerFlowError> {
    let dim = cont.dim();
    let (mut a, mut ga) = (0.0, lo.t[dim]);
    let (mut b, mut gb) = (sigma, hi.t[dim]);
    let mut best = if lo.y[dim] >= hi.y[dim] {
        lo.clone()
    } else {
        hi.clone()
    };
    let mut iterations = 0;
    let mut side = 0i8;
    for _ in 0..100 {
        if (b - a) <= 1e-14 * sigma.max(1.0) {
            break;
        }
        let s = (a * gb - b * ga) / (gb - ga);
        let s = if s > a && s < b { s } else { 0.5 * (a + b) };
        let Some((trial, _, its)) = cont.step(lo, s)? else {
            return Err(PowerFlowError::Continuation {
                reason: "the corrector does not converge while locating the nose".into(),
            });
        };
        iterations += its;
        let g = trial.t[dim];
        if trial.y[dim] > best.y[dim] {
            best = trial.clone();
        }
        if g.abs() < options.nose_tolerance {
            best = trial;
            break;
        }
        if g > 0.0 {
            a = s;
            ga = g;
            if side == 1 {
                gb /= 2.0;
            }
            side = 1;
        } else {
            b = s;
            gb = g;
            if side == -1 {
                ga /= 2.0;
            }
            side = -1;
        }
    }
    Ok((best, iterations))
}
