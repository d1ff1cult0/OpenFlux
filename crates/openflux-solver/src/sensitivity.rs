//! Linear sensitivity factors of the DC power flow.
//!
//! # Formulation
//!
//! With the notation of [`crate::dc`], the flow on branch `k` from bus `f` to
//! bus `t` is `b_k (θ_f − θ_t − φ_k)`, linear in the injections.
//!
//! *Power transfer distribution factors.* `PTDF[k, i]` is the change of the flow
//! on branch `k` when 1 MW more enters at bus `i` and leaves at the slack bus:
//!
//! ```text
//! PTDF[k, :] = b_k (e_f − e_t)ᵀ B⁻¹ = b_k (B⁻¹ (e_f − e_t))ᵀ
//! ```
//!
//! since `B` is symmetric, so a row costs one sparse solve. The columns of slack
//! and isolated buses are zero, and so are the rows of branches out of service.
//!
//! *Line outage distribution factors.* `LODF[k, o]` is the share of the flow
//! that branch `o` carried before its outage that moves to branch `k`:
//!
//! ```text
//! LODF[k, o] = T[k, o] / (1 − T[o, o]),   T[k, o] = PTDF[k, f_o] − PTDF[k, t_o]
//! LODF[o, o] = −1
//! ```
//!
//! # Outages without factors
//!
//! If the outage of `o` cuts buses off from every slack bus, all power of `o`
//! has no other path, `T[o, o] = 1` and the factors do not exist: the column is
//! NaN. These branches are found from the topology (the bridges of the network
//! with all slack buses taken as one node), not by comparing a rounded number
//! with 1. Negative reactances can make the network without `o` singular as
//! well; then `|1 − T[o, o]| < 1e-9` and the column is NaN too.

use openflux_core::{BranchId, BusKind, Network};

use crate::batch::run;
use crate::dc::DcPowerFlow;
use crate::error::PowerFlowError;

/// Power transfer distribution factors of `branches`, row-major with one row per
/// entry of `branches` and one column per bus. `threads` 0 uses all processors.
pub fn ptdf(
    net: &Network,
    branches: &[BranchId],
    threads: usize,
) -> Result<Vec<f64>, PowerFlowError> {
    let dc = DcPowerFlow::new(net)?;
    let n = net.buses().len();
    let mut table = vec![0.0; branches.len() * n];
    let mut failure = None;
    run(
        branches.len(),
        threads,
        || (),
        |(), row| {
            let k = branches[row].index();
            let b = dc.branch_b[k];
            if b == 0.0 {
                return Ok(None);
            }
            let branch = &net.branches()[k];
            let mut x = dc.transfer_angles(branch.from.index(), branch.to.index())?;
            x.iter_mut().for_each(|x| *x *= b);
            Ok(Some(x))
        },
        |row, result| match result {
            Ok(Some(x)) => table[row * n..][..n].copy_from_slice(&x),
            Ok(None) => {}
            Err(e) => failure = Some(e),
        },
    );
    failure.map_or(Ok(table), Err)
}

/// Line outage distribution factors, row-major with one row per branch of the
/// network and one column per entry of `outages`. A column is NaN if the outage
/// cuts buses off, and zero if the branch is out of service already.
pub fn lodf(
    net: &Network,
    outages: &[BranchId],
    threads: usize,
) -> Result<Vec<f64>, PowerFlowError> {
    let dc = DcPowerFlow::new(net)?;
    let bridges = bridges(net, &dc.partition.kinds);
    let branches = net.branches();
    let width = outages.len();
    let mut table = vec![0.0; branches.len() * width];
    let mut failure = None;
    run(
        width,
        threads,
        || (),
        |(), column| {
            let o = outages[column].index();
            if dc.branch_b[o] == 0.0 {
                return Ok(vec![0.0; branches.len()]);
            }
            if bridges[o] {
                return Ok(vec![f64::NAN; branches.len()]);
            }
            let x = dc.transfer_angles(branches[o].from.index(), branches[o].to.index())?;
            let mut factors: Vec<f64> = branches
                .iter()
                .zip(&dc.branch_b)
                .map(|(br, b)| b * (x[br.from.index()] - x[br.to.index()]))
                .collect();
            let rest = 1.0 - factors[o];
            let rest = if rest.abs() < 1e-9 { f64::NAN } else { rest };
            factors.iter_mut().for_each(|t| *t /= rest);
            factors[o] = if rest.is_nan() { f64::NAN } else { -1.0 };
            Ok(factors)
        },
        |column, result| match result {
            Ok(factors) => {
                for (k, value) in factors.into_iter().enumerate() {
                    table[k * width + column] = value;
                }
            }
            Err(e) => failure = Some(e),
        },
    );
    failure.map_or(Ok(table), Err)
}

/// Whether taking out each branch cuts buses off from every slack bus: the
/// bridges of the in-service network, with all slack buses as one node.
fn bridges(net: &Network, kinds: &[BusKind]) -> Vec<bool> {
    let n = net.buses().len();
    // Node 0 is the slack; bus i is node i + 1.
    let node = |i: usize| if kinds[i] == BusKind::Slack { 0 } else { i + 1 };
    let mut adjacent = vec![Vec::new(); n + 1];
    for (k, br) in net.branches().iter().enumerate() {
        let (f, t) = (node(br.from.index()), node(br.to.index()));
        if br.in_service && f != t {
            adjacent[f].push((t, k));
            adjacent[t].push((f, k));
        }
    }
    let mut bridge = vec![false; net.branches().len()];
    // Depth-first search without recursion. `low[v]` is the smallest order that
    // can be reached from the subtree of `v` without the branch into `v`.
    let mut order = vec![0usize; n + 1];
    let mut low = vec![0usize; n + 1];
    let mut count = 1;
    order[0] = 1;
    low[0] = 1;
    let mut stack = vec![(0usize, usize::MAX, 0usize)];
    while let Some(top) = stack.last_mut() {
        let (v, via, next) = *top;
        if let Some(&(w, k)) = adjacent[v].get(next) {
            top.2 += 1;
            if k == via {
                continue;
            }
            if order[w] == 0 {
                count += 1;
                order[w] = count;
                low[w] = count;
                stack.push((w, k, 0));
            } else {
                low[v] = low[v].min(order[w]);
            }
        } else {
            stack.pop();
            if let Some(&(parent, _, _)) = stack.last() {
                low[parent] = low[parent].min(low[v]);
                bridge[via] = low[v] > order[parent];
            }
        }
    }
    bridge
}
