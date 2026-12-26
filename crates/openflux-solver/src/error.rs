//! Solver errors. A solver either returns a solution that satisfies its
//! convergence criterion or one of these errors; it never returns a
//! partially converged state as if it were a solution.

use openflux_core::Issue;

use crate::sparse::LinearError;

/// Why a power flow could not produce a solution.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum PowerFlowError {
    /// Validation found errors; the problem is ill-posed.
    #[error("the network has {} validation error(s); first: {}", errors.len(), errors.first().map(|e| e.message.as_str()).unwrap_or(""))]
    InvalidNetwork {
        /// All validation errors.
        errors: Vec<Issue>,
    },
    /// The network's structure (topology, branch parameters, bus kinds,
    /// generator status) changed since the solver was prepared.
    #[error("the network structure changed since the solver was prepared; prepare it again")]
    StaleStructure,
    /// DC power flow requires non-zero series reactance on every in-service branch.
    #[error("DC power flow is undefined: branch {branch} (1-based) has zero series reactance")]
    ZeroReactance {
        /// 1-based branch number in network order.
        branch: usize,
    },
    /// A warm-start voltage vector has the wrong length or non-finite entries.
    #[error("invalid warm-start voltages: {0}")]
    InvalidWarmStart(String),
    /// A specified injection is not finite.
    #[error("non-finite specified power injection at bus {bus}")]
    NonFiniteInjection {
        /// External bus number.
        bus: u64,
    },
    /// Newton–Raphson reached the iteration limit without meeting the tolerance.
    #[error(
        "Newton-Raphson did not converge in {iterations} iterations: largest mismatch {max_mismatch_pu:.3e} pu at bus {worst_bus} (tolerance {tolerance_pu:.1e} pu)"
    )]
    NotConverged {
        /// Iterations performed.
        iterations: usize,
        /// Final infinity norm of the mismatch vector (per unit).
        max_mismatch_pu: f64,
        /// External number of the bus with the largest final mismatch.
        worst_bus: u64,
        /// Requested tolerance (per unit).
        tolerance_pu: f64,
        /// Mismatch norm before each iteration and after the last one.
        mismatch_history: Vec<f64>,
    },
    /// The iterate became non-physical (non-finite values or a non-positive
    /// voltage magnitude).
    #[error("Newton-Raphson diverged at iteration {iteration}: {reason}")]
    Diverged {
        /// Iteration at which divergence was detected.
        iteration: usize,
        /// Description.
        reason: String,
        /// Mismatch norm history up to divergence.
        mismatch_history: Vec<f64>,
    },
    /// A sparse linear solve failed (singular Jacobian or B matrix).
    #[error("linear solve failed ({context}): {source}")]
    Linear {
        /// Where the failure happened, e.g. "Jacobian at iteration 3".
        context: String,
        /// Underlying error.
        source: LinearError,
    },
    /// Reactive-limit enforcement cannot meet the limits (every remaining
    /// voltage-controlling generator violates one, or no bus is left to act
    /// as slack).
    #[error("reactive limits cannot be enforced: {reason}")]
    ReactiveLimitsInfeasible {
        /// Explanation.
        reason: String,
    },
    /// The power flow converges, but not with the reactive limits enforced: the limits are the
    /// reason that there is no result, and not the balance of active power or the start.
    #[error(
        "no solution within the reactive limits was found, and without them the power flow converges ({source})"
    )]
    NoneWithinReactiveLimits {
        /// How the search within the limits ended.
        source: Box<PowerFlowError>,
    },
    /// The generators' active limits leave no balanced dispatch.
    #[error("generation cannot follow the load: {reason}")]
    GenerationLimits {
        /// Explanation.
        reason: String,
    },
    /// The continuation power flow could not trace the curve to its nose.
    #[error("continuation power flow failed: {reason}")]
    Continuation {
        /// Explanation.
        reason: String,
    },
}

impl PowerFlowError {
    /// This error of a search within the reactive limits, for a network whose power flow
    /// converges without them.
    pub(crate) fn within_reactive_limits(self) -> Self {
        match self {
            infeasible @ PowerFlowError::ReactiveLimitsInfeasible { .. } => infeasible,
            other => PowerFlowError::NoneWithinReactiveLimits {
                source: Box::new(other),
            },
        }
    }

    /// Adds `before` iterations from earlier passes to the iteration count of
    /// a convergence failure, so the count covers the whole solve.
    pub(crate) fn after_iterations(self, before: usize) -> Self {
        match self {
            PowerFlowError::NotConverged {
                iterations,
                max_mismatch_pu,
                worst_bus,
                tolerance_pu,
                mismatch_history,
            } => PowerFlowError::NotConverged {
                iterations: iterations + before,
                max_mismatch_pu,
                worst_bus,
                tolerance_pu,
                mismatch_history,
            },
            PowerFlowError::Diverged {
                iteration,
                reason,
                mismatch_history,
            } => PowerFlowError::Diverged {
                iteration: iteration + before,
                reason,
                mismatch_history,
            },
            other => other,
        }
    }
}
