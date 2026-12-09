//! # openflux-bench
//!
//! Phase-level performance measurement. See `benchmarks/README.md`.
//!
//! * [`synthetic`]: deterministic synthetic networks for scaling studies,
//!   always labelled as synthetic in reports.
//! * [`measure`]: repeated timing with median/min statistics.

pub mod synthetic;

use std::time::Instant;

use serde::{Deserialize, Serialize};

/// Timing statistics of one phase.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct PhaseStats {
    /// Phase name.
    pub phase: String,
    /// Number of timed repetitions.
    pub reps: usize,
    /// Median wall time (s).
    pub median_s: f64,
    /// Fastest repetition (s).
    pub min_s: f64,
    /// Peak heap bytes during one repetition.
    pub peak_heap_bytes: usize,
}

/// Times `f` repeatedly: at least `min_reps` times and until `budget_s` of
/// total time has been spent (capped at `max_reps`). One untimed warm-up run
/// precedes the measurements.
pub fn measure<T>(
    phase: &str,
    min_reps: usize,
    max_reps: usize,
    budget_s: f64,
    mut f: impl FnMut() -> T,
) -> PhaseStats {
    std::hint::black_box(f());
    openflux_validate::alloc::reset_peak();
    std::hint::black_box(f());
    let peak = openflux_validate::alloc::peak_bytes();
    let mut times = Vec::new();
    let start = Instant::now();
    while times.len() < min_reps
        || (start.elapsed().as_secs_f64() < budget_s && times.len() < max_reps)
    {
        let t = Instant::now();
        std::hint::black_box(f());
        times.push(t.elapsed().as_secs_f64());
    }
    times.sort_by(f64::total_cmp);
    PhaseStats {
        phase: phase.into(),
        reps: times.len(),
        median_s: times[times.len() / 2],
        min_s: times[0],
        peak_heap_bytes: peak,
    }
}
