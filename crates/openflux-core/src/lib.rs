//! # openflux-core
//!
//! The format-independent electrical network model used by every other OpenFlux
//! crate. It contains no numerical algorithms, no file formats and no I/O.
//!
//! * [`network`]: buses, branches (lines and transformers), generators, loads and
//!   shunts, stored as a graph with buses as nodes and branches as edges.
//! * [`units`]: the per-unit system and the unit conventions used everywhere.
//! * [`ids`]: strongly typed element identifiers.
//! * [`topology`]: connectivity analysis (energized islands).
//! * [`validation`]: structural and physical sanity checks with actionable messages.
//!
//! ## Unit conventions (summary)
//!
//! All electrical quantities stored in a [`Network`] are **per unit on the
//! system base** `base_mva` (and the bus nominal voltage `base_kv` for
//! impedances). Angles are stored in **radians**. Field names carry a unit
//! suffix (`_pu`, `_rad`, `_kv`, `_mva`) so that every stored number states
//! its unit at the point of use. See [`units`] for the full definition.

pub mod ids;
pub mod network;
pub mod topology;
pub mod units;
pub mod validation;

pub use ids::{BranchId, BusId, GenId, LoadId, ShuntId};
pub use network::{
    Branch, BranchKind, Bus, BusKind, ElementId, Generator, Load, Network, Shunt, VoltageShares,
};
pub use validation::{Issue, IssueCode, Severity, ValidationReport, missing_ratings, validate};
