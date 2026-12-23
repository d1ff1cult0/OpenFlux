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
//! * **Tangent.** At a point `y = (x, λ)` the unit tangent `t` spans the null
//!   space of `[J  −s_x]` and is oriented like the previous tangent
//!   (initially like `e_λ`).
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
//! At the nose the tangent is the right null vector of the power-flow Jacobian:
//! it says how the state moves when the voltages collapse. Its voltage part
//! ([`CpfSolution::nose_dvm`]) ranks the buses, and the bus where the voltage
//! falls fastest is the critical bus.
//!
//! # Linear systems
//!
//! The arc-length condition is a dense row, and a sparse LU with a
//! column ordering fills in completely when the matrix has one. The factored
//! matrix is therefore
//!
//! ```text
//! M = [J  −s_x; e_kᵀ],
//! ```
//!
//! whose last row has a single entry, at the unknown `k` that dominates the
//! tangent (local parameterisation, Ajjarapu & Christy). `M` is non-singular
//! where the curve is smooth and `t_k ≠ 0`, the nose included. With
//! `M p = [f; g]` and `M q = [0; 1]`, `q` is parallel to the tangent, and
//!
//! ```text
//! z = p + q (g − tᵀp) / (tᵀq)
//! ```
//!
//! solves `[J  −s_x; tᵀ] z = [f; g]`: one factorization and two solves. The
//! symbolic analysis is redone only when `k` changes, which happens when its
//! share of the tangent has dropped below a tenth of the largest one. While
//! the nose is located, `k` is a voltage, because `t_λ` is zero there.
//!
//! # Voltage-dependent loads
//!
//! `λ` scales the power that a load has at 1 pu voltage, so with constant-current
//! or constant-impedance parts `S_base` and `S_x` depend on `|V|`. `J` then has the
//! terms `−∂(S_base + λ S_x)/∂|V|` on the diagonal, and `s_x` is evaluated at every
//! point. A network of constant impedances alone has no nose.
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
use openflux_core::{BusId, BusKind, Network};

use crate::ac::{AcOptions, AcPowerFlow};
use crate::error::PowerFlowError;
use crate::lu::{LuFactors, SparseLu};
use crate::problem::{Initialization, Injections};
use crate::solution::PowerFlowSolution;
use crate::sparse::CscPattern;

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
    /// Direction in which the voltage magnitudes move at the nose, per bus:
    /// the voltage part of the tangent, scaled so that its largest entry in
    /// magnitude is −1. Zero at PV, slack and isolated buses.
    pub nose_dvm: Vec<f64>,
    /// Bus where the voltage falls fastest at the nose (smallest
    /// [`CpfSolution::nose_dvm`]). `None` if no bus has a free voltage.
    pub critical_bus: Option<BusId>,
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
fn transfer(net: &Network, kinds: &[BusKind], direction: CpfDirection) -> Injections {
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
    Injections::split(net, kinds, sx)
}

/// Prepared continuation problem for one network.
struct Continuation<'a> {
    ac: &'a AcPowerFlow,
    s_base: Injections,
    sx: Injections,
    /// Template voltages: magnitudes at PV and slack buses, slack angles.
    vm0: Vec<f64>,
    va0: Vec<f64>,
    /// Rows where `S_x` can be non-zero, which are the entries of the last column
    /// of `M`, with the bus of each and whether it is a P row.
    b_rows: Vec<(usize, usize, bool)>,
    /// The matrix `M` for the current continuation unknown.
    system: BorderedSystem,
    tol: f64,
    max_iterations: usize,
}

/// Pattern and symbolic analysis of `M = [J  −s_x; e_kᵀ]` for one `k`.
struct BorderedSystem {
    /// Continuation unknown.
    k: usize,
    /// Storage position of every entry of `M`: Jacobian entries first (by
    /// Jacobian CSC position), then the last column, then the last row.
    pos: Vec<usize>,
    lu: SparseLu,
}

impl BorderedSystem {
    fn new(
        ac: &AcPowerFlow,
        b_rows: &[(usize, usize, bool)],
        k: usize,
    ) -> Result<Self, PowerFlowError> {
        let dim = ac.dim;
        let mut coords = ac.jac_coords.clone();
        coords.extend(b_rows.iter().map(|&(r, ..)| (r, dim)));
        coords.push((dim, k));
        let (pattern, pos) = CscPattern::from_coordinates(dim + 1, &coords);
        let lu = SparseLu::analyze(&pattern).map_err(|source| PowerFlowError::Linear {
            context: "continuation matrix symbolic analysis".into(),
            source,
        })?;
        Ok(Self { k, pos, lu })
    }
}

/// A factorization of `M` with the solution `q` of `M q = [0; 1]`, which is
/// parallel to the tangent of the curve.
struct Factored {
    lu: LuFactors,
    q: Vec<f64>,
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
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
        let s_base = Injections::new(net, kinds)?;
        let sx = transfer(net, kinds, options.direction);
        let dim = ac.dim;
        let mut b_rows = Vec::new();
        for &i in &ac.partition.pvpq {
            let (p, q) = sx.present(i);
            b_rows.extend(ac.theta_idx[i].filter(|_| p).map(|r| (r, i, true)));
            b_rows.extend(ac.vm_idx[i].filter(|_| q).map(|r| (r, i, false)));
        }
        b_rows.sort_unstable();
        if b_rows.is_empty() {
            return Err(PowerFlowError::Continuation {
                reason: "the direction changes no injection at a PV or PQ bus (no in-service load to scale)"
                    .into(),
            });
        }
        // At the base case J is non-singular, so λ itself can be the unknown.
        let system = BorderedSystem::new(ac, &b_rows, dim)?;
        Ok(Self {
            ac,
            s_base,
            sx,
            vm0: base.vm_pu.clone(),
            va0: base.va_rad.clone(),
            b_rows,
            system,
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
        let (s_base, sx) = (self.s_base.at(&vm), self.sx.at(&vm));
        let spec: Vec<Complex64> = s_base
            .iter()
            .zip(sx.iter())
            .map(|(s, x)| s + lambda * x)
            .collect();
        self.ac.mismatch(&v, &currents, &spec, f).0
    }

    /// Makes the unknown that dominates the tangent `t` the continuation
    /// unknown, unless the current one still carries a tenth of its share.
    fn choose_unknown(&mut self, t: &[f64]) -> Result<(), PowerFlowError> {
        let best = (0..t.len()).fold(0, |m, i| if t[i].abs() > t[m].abs() { i } else { m });
        if t[self.system.k].abs() < 0.1 * t[best].abs() {
            self.system = BorderedSystem::new(self.ac, &self.b_rows, best)?;
        }
        Ok(())
    }

    /// Makes a voltage the continuation unknown for the points between `lo`
    /// and `hi`, which lie on either side of the nose. The tangent has no `λ`
    /// component at the nose, so with `λ` as the unknown `M` is singular there.
    fn choose_unknown_at_nose(&mut self, lo: &State, hi: &State) -> Result<(), PowerFlowError> {
        let share = |i: usize| (lo.t[i] + hi.t[i]).abs();
        let best = (0..self.dim()).fold(0, |m, i| if share(i) > share(m) { i } else { m });
        if self.system.k != best {
            self.system = BorderedSystem::new(self.ac, &self.b_rows, best)?;
        }
        Ok(())
    }

    /// Factors `M(y)` and solves for `q`.
    fn factor(&self, y: &[f64], context: &str) -> Result<Factored, PowerFlowError> {
        let dim = self.dim();
        let nnz = self.ac.jac_coords.len();
        let (vm, va) = self.polar(y);
        let v = self.voltages(&vm, &va);
        let currents = self.ac.ybus.currents(&v);
        let mut jac = vec![0.0; nnz];
        self.ac.fill_jacobian(&v, &vm, &currents, &mut jac);
        let growing = self.sx.slopes(&vm).map(|(i, s)| (i, y[dim] * s));
        self.ac
            .add_load_slopes(self.s_base.slopes(&vm).chain(growing), &mut jac);
        let sx = self.sx.at(&vm);
        let pos = &self.system.pos;
        let mut values = vec![0.0; pos.len()];
        for (p, &value) in jac.iter().enumerate() {
            values[pos[p]] = value;
        }
        for (p, &(_, i, active)) in self.b_rows.iter().enumerate() {
            values[pos[nnz + p]] = if active { -sx[i].re } else { -sx[i].im };
        }
        values[pos[nnz + self.b_rows.len()]] = 1.0;
        let linear = |source| PowerFlowError::Linear {
            context: context.into(),
            source,
        };
        let lu = self.system.lu.factor(&values).map_err(linear)?;
        let mut q = vec![0.0; dim + 1];
        q[dim] = 1.0;
        lu.solve_in_place(&mut q).map_err(linear)?;
        Ok(Factored { lu, q })
    }

    /// Unit tangent at `y`, oriented like `previous`.
    fn tangent(&self, y: &[f64], previous: &[f64]) -> Result<Vec<f64>, PowerFlowError> {
        let mut t = self.factor(y, "continuation tangent")?.q;
        let norm = dot(&t, &t).sqrt().copysign(dot(&t, previous));
        if !(norm.is_finite() && norm != 0.0) {
            return Err(PowerFlowError::Continuation {
                reason: "the tangent of the PV curve is not finite".into(),
            });
        }
        t.iter_mut().for_each(|v| *v /= norm);
        Ok(t)
    }

    /// Corrected point at arc length `sigma` from `from` along its tangent,
    /// with its tangent, the predictor error and the Newton iterations.
    /// `None` if the corrector does not converge or the point has no tangent in
    /// the current continuation unknown.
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
            let Ok(Factored { lu, q }) = self.factor(&y, "continuation corrector") else {
                return Ok(None);
            };
            f.iter_mut().for_each(|v| *v = -*v);
            if lu.solve_in_place(&mut f).is_err() {
                return Ok(None);
            }
            // From the row e_k to the arc-length row (module documentation).
            let along = (-arc - dot(&from.t, &f)) / dot(&from.t, &q);
            y.iter_mut()
                .zip(f.iter().zip(&q))
                .for_each(|(a, (d, q))| *a += d + along * q);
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
        let Ok(t) = self.tangent(&y, &from.t) else {
            return Ok(None);
        };
        let error = y
            .iter()
            .zip(&pred)
            .map(|(a, b)| (a - b).abs())
            .fold(0.0, f64::max);
        Ok(Some((State { y, t }, error, iterations)))
    }

    /// Voltage part of a tangent per bus, scaled to a largest entry of −1.
    fn voltage_direction(&self, t: &[f64]) -> Vec<f64> {
        let mut dvm = vec![0.0; self.vm0.len()];
        let mut largest = 0.0_f64;
        for &i in &self.ac.partition.pq {
            if let Some(r) = self.ac.vm_idx[i] {
                dvm[i] = t[r];
                if t[r].abs() > largest.abs() {
                    largest = t[r];
                }
            }
        }
        if largest != 0.0 {
            dvm.iter_mut()
                .filter(|v| **v != 0.0)
                .for_each(|v| *v /= -largest);
        }
        dvm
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
    let mut cont = Continuation::new(&ac, net, &base, options)?;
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
        cont.choose_unknown(&here.t)?;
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
            cont.choose_unknown_at_nose(&here, &next)?;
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
    let nose_dvm = cont.voltage_direction(&nose.t);
    let critical_bus = (0..nose_dvm.len())
        .filter(|&i| nose_dvm[i] < 0.0)
        .min_by(|&a, &b| nose_dvm[a].total_cmp(&nose_dvm[b]))
        .map(BusId::new);
    Ok(CpfSolution {
        direction: options.direction,
        lambda_max,
        base,
        nose: nose_solution,
        nose_dvm,
        critical_bus,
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
