//! Connectivity analysis and power-flow bus classification.
//!
//! An *island* is a maximal set of energized buses connected through
//! in-service branches. Buses of kind [`BusKind::Isolated`] are not energized
//! and belong to no island.
//!
//! The *effective* bus kind used by power-flow solvers can differ from the
//! kind stored in the data, following MATPOWER's `bustypes` rules so that
//! imported cases behave as in the reference implementation:
//!
//! 1. A PV or slack bus without an in-service generator is treated as PQ.
//! 2. An island without any (effective) slack bus promotes its first PV bus
//!    (lowest bus index) to slack.
//!
//! MATPOWER applies rule 2 once for the whole system; OpenFlux applies it per
//! island, which is identical for single-island networks and well-defined for
//! multi-island ones. Every reclassification is reported so that it is never
//! silent.

use crate::ids::BusId;
use crate::network::{BusKind, Network};

/// Island decomposition of a network.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Islands {
    /// Island index of each bus, `None` for isolated buses.
    pub island_of: Vec<Option<usize>>,
    /// Buses of each island, in increasing bus-index order.
    pub islands: Vec<Vec<BusId>>,
}

/// Disjoint-set forest with path halving and union by size.
struct UnionFind {
    parent: Vec<u32>,
    size: Vec<u32>,
}

impl UnionFind {
    fn new(n: usize) -> Self {
        Self {
            parent: (0..n as u32).collect(),
            size: vec![1; n],
        }
    }

    fn find(&mut self, mut x: u32) -> u32 {
        while self.parent[x as usize] != x {
            let grandparent = self.parent[self.parent[x as usize] as usize];
            self.parent[x as usize] = grandparent;
            x = grandparent;
        }
        x
    }

    fn union(&mut self, a: u32, b: u32) {
        let (mut ra, mut rb) = (self.find(a), self.find(b));
        if ra == rb {
            return;
        }
        if self.size[ra as usize] < self.size[rb as usize] {
            core::mem::swap(&mut ra, &mut rb);
        }
        self.parent[rb as usize] = ra;
        self.size[ra as usize] += self.size[rb as usize];
    }
}

/// Computes the energized islands. In-service branches that touch an isolated
/// bus are ignored here (validation reports them as errors). Runs in
/// `O((n + m) α(n))` time.
pub fn islands(net: &Network) -> Islands {
    let n = net.buses().len();
    let energized = |b: BusId| net.bus(b).kind != BusKind::Isolated;
    let mut uf = UnionFind::new(n);
    for br in net.branches() {
        if br.in_service && energized(br.from) && energized(br.to) {
            uf.union(br.from.index() as u32, br.to.index() as u32);
        }
    }
    let mut island_of = vec![None; n];
    let mut root_to_island: Vec<Option<usize>> = vec![None; n];
    let mut islands: Vec<Vec<BusId>> = Vec::new();
    for i in 0..n {
        let id = BusId::new(i);
        if !energized(id) {
            continue;
        }
        let root = uf.find(i as u32) as usize;
        let k = *root_to_island[root].get_or_insert_with(|| {
            islands.push(Vec::new());
            islands.len() - 1
        });
        island_of[i] = Some(k);
        islands[k].push(id);
    }
    Islands { island_of, islands }
}

/// A change from the stored bus kind to the effective power-flow kind.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Reclassification {
    /// The affected bus.
    pub bus: BusId,
    /// Kind stored in the network.
    pub from: BusKind,
    /// Kind used by the power flow.
    pub to: BusKind,
}

/// Effective bus kinds for the power-flow problem.
#[derive(Clone, Debug, PartialEq)]
pub struct BusClassification {
    /// Effective kind per bus (isolated buses stay [`BusKind::Isolated`]).
    pub kinds: Vec<BusKind>,
    /// Every bus whose effective kind differs from its stored kind.
    pub reclassified: Vec<Reclassification>,
    /// Islands that have no slack bus even after promotion (no in-service
    /// generator at any PV or slack bus). The power flow is undefined for them.
    pub islands_without_slack: Vec<usize>,
    /// Islands with more than one slack bus. MATPOWER semantics hold every
    /// slack bus at its voltage set point and angle.
    pub islands_with_multiple_slacks: Vec<usize>,
}

/// Applies the classification rules described in the module documentation.
pub fn classify_buses(net: &Network, islands: &Islands) -> BusClassification {
    let n = net.buses().len();
    let mut has_gen = vec![false; n];
    for g in net.generators() {
        if g.in_service {
            has_gen[g.bus.index()] = true;
        }
    }
    let mut kinds: Vec<BusKind> = net.buses().iter().map(|b| b.kind).collect();
    let mut reclassified = Vec::new();
    for (i, kind) in kinds.iter_mut().enumerate() {
        if matches!(*kind, BusKind::Pv | BusKind::Slack) && !has_gen[i] {
            reclassified.push(Reclassification {
                bus: BusId::new(i),
                from: *kind,
                to: BusKind::Pq,
            });
            *kind = BusKind::Pq;
        }
    }
    let mut islands_without_slack = Vec::new();
    let mut islands_with_multiple_slacks = Vec::new();
    for (k, members) in islands.islands.iter().enumerate() {
        let slacks = members
            .iter()
            .filter(|b| kinds[b.index()] == BusKind::Slack)
            .count();
        if slacks > 1 {
            islands_with_multiple_slacks.push(k);
        }
        if slacks == 0 {
            match members.iter().find(|b| kinds[b.index()] == BusKind::Pv) {
                Some(&b) => {
                    reclassified.push(Reclassification {
                        bus: b,
                        from: BusKind::Pv,
                        to: BusKind::Slack,
                    });
                    kinds[b.index()] = BusKind::Slack;
                }
                None => islands_without_slack.push(k),
            }
        }
    }
    BusClassification {
        kinds,
        reclassified,
        islands_without_slack,
        islands_with_multiple_slacks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::network::{Branch, Bus, Generator};

    fn bus(net: &mut Network, id: u64, kind: BusKind) -> BusId {
        net.add_bus(Bus::new(id, kind, 1.0)).unwrap()
    }

    #[test]
    fn islands_follow_in_service_branches() {
        let mut net = Network::new("t", 100.0);
        let b: Vec<_> = (1..=5).map(|i| bus(&mut net, i, BusKind::Pq)).collect();
        net.add_branch(Branch::line(b[0], b[1], 0.0, 0.1, 0.0))
            .unwrap();
        net.add_branch(Branch::line(b[2], b[3], 0.0, 0.1, 0.0))
            .unwrap();
        let mut off = Branch::line(b[1], b[2], 0.0, 0.1, 0.0);
        off.in_service = false;
        net.add_branch(off).unwrap();
        let isl = islands(&net);
        assert_eq!(
            isl.islands,
            vec![vec![b[0], b[1]], vec![b[2], b[3]], vec![b[4]]]
        );
        assert_eq!(isl.island_of[3], Some(1));
    }

    #[test]
    fn isolated_buses_belong_to_no_island() {
        let mut net = Network::new("t", 100.0);
        let a = bus(&mut net, 1, BusKind::Slack);
        let z = bus(&mut net, 2, BusKind::Isolated);
        net.add_branch(Branch::line(a, z, 0.0, 0.1, 0.0)).unwrap();
        let isl = islands(&net);
        assert_eq!(isl.island_of, vec![Some(0), None]);
        assert_eq!(isl.islands, vec![vec![a]]);
    }

    #[test]
    fn matpower_bustype_rules() {
        let mut net = Network::new("t", 100.0);
        let s = bus(&mut net, 1, BusKind::Slack); // no generator -> PQ
        let p1 = bus(&mut net, 2, BusKind::Pv); // generator -> promoted to slack
        let p2 = bus(&mut net, 3, BusKind::Pv); // generator out of service -> PQ
        net.add_branch(Branch::line(s, p1, 0.0, 0.1, 0.0)).unwrap();
        net.add_branch(Branch::line(p1, p2, 0.0, 0.1, 0.0)).unwrap();
        net.add_generator(Generator::new(p1, 0.1, 1.0)).unwrap();
        let mut g = Generator::new(p2, 0.1, 1.0);
        g.in_service = false;
        net.add_generator(g).unwrap();
        let c = classify_buses(&net, &islands(&net));
        assert_eq!(c.kinds, vec![BusKind::Pq, BusKind::Slack, BusKind::Pq]);
        assert_eq!(c.reclassified.len(), 3);
        assert!(c.islands_without_slack.is_empty());
    }

    #[test]
    fn island_without_generators_is_reported() {
        let mut net = Network::new("t", 100.0);
        let a = bus(&mut net, 1, BusKind::Pq);
        let b = bus(&mut net, 2, BusKind::Pq);
        net.add_branch(Branch::line(a, b, 0.0, 0.1, 0.0)).unwrap();
        let c = classify_buses(&net, &islands(&net));
        assert_eq!(c.islands_without_slack, vec![0]);
    }
}
