//! # openflux-solver
//!
//! Power-flow algorithms operating on an [`openflux_core::Network`]:
//!
//! * [`ybus`]: bus admittance matrix assembly (π-model branches, shunts).
//! * [`dc`]: linearized DC power flow ([`solve_dc`], [`DcPowerFlow`]).
//! * [`ac`]: AC power flow by Newton–Raphson ([`solve_ac`], [`AcPowerFlow`]).
//! * [`balance`]: generation that covers load and losses ([`balance_generation`]).
//! * [`batch`]: many scenarios or outages of one network, in parallel.
//! * [`cpf`]: continuation power flow, maximum loading ([`solve_cpf`]).
//! * [`diagnose`]: why an AC power flow has no solution ([`diagnose()`]).
//! * [`lu`]: sparse LU factorization and refactorization.
//! * [`sensitivity`]: transfer and outage distribution factors (PTDF, LODF).
//! * [`sparse`]: compressed sparse storage.
//!
//! Every solver validates its input, refuses ill-posed problems with a
//! [`PowerFlowError`], and never returns an unconverged state as a solution.
//! The mathematical formulation, assumptions and convergence criteria are
//! documented on each module and in `spec/` at the repository root.
//!
//! Each solver has a *prepare* step (`DcPowerFlow::new`, `AcPowerFlow::new`)
//! that performs all work depending only on the network structure, and a
//! *solve* step for the current set points; see `spec/incremental.md`.

pub mod ac;
pub mod balance;
pub mod batch;
pub mod cpf;
pub mod dc;
pub mod diagnose;
pub mod error;
pub mod interrupt;
pub mod lu;
pub mod problem;
pub mod sensitivity;
pub mod solution;
pub mod sparse;
mod supernodal;
pub mod ybus;

pub use ac::{AcOptions, AcPowerFlow, solve_ac};
pub use balance::{Balance, balance_generation};
pub use cpf::{CpfDirection, CpfOptions, CpfPoint, CpfSolution, solve_cpf};
pub use dc::{DcPowerFlow, solve_dc};
pub use diagnose::{Certainty, Diagnosis, Finding, Remedy, diagnose};
pub use error::PowerFlowError;
pub use problem::Initialization;
pub use sensitivity::{lodf, ptdf};
pub use solution::{BranchFlow, Convergence, Method, Notice, PowerFlowSolution};
