//! Supernodal LU factorization for matrices whose factors fill in heavily.
//!
//! Columns of the factors with (nearly) the same pattern form a *supernode* and
//! are stored and eliminated together as a dense block, so that almost all the
//! arithmetic is dense matrix multiplication. The method is the multifrontal
//! one (Duff and Reid, ACM TOMS 9(3), 1983; Liu, SIAM Review 34(1), 1992):
//!
//! 1. *Analyze*: the elimination tree of the pattern of `A + Aᵀ`, the supernodes
//!    and their rows. Small supernodes are merged with their parents when that
//!    stores few zeros (Ashcraft and Grimes, ACM TOMS 15(4), 1989).
//! 2. *Factor*: every supernode gathers the entries of `A` in its rows and
//!    columns and what its children in the tree left to subtract, eliminates its
//!    own columns, and leaves the rest to its parent.
//!
//! The pattern is fixed in the analysis, so a pivot can only be taken from the
//! rows of its own supernode. If none of them is large enough, the factorization
//! gives up and [`crate::lu`] uses its column method, which can take any row.

use std::ops::Range;
use std::sync::Arc;

use faer::linalg::matmul::matmul;
use faer::reborrow::{Reborrow, ReborrowMut};
use faer::{Accum, MatMut, MatRef, Par};

use crate::lu::{DIAGONAL_PREFERENCE, Symbolic};

const NONE: u32 = u32::MAX;

/// Columns that are eliminated one by one, without splitting them further.
const NARROW: usize = 8;

/// Products with fewer multiplications than this are computed in place.
const SMALL_PRODUCT: usize = 512;

/// Why a factorization stopped.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Failure {
    /// No row of a supernode has a large enough pivot; another method may work.
    Pivot,
    /// The matrix has values that are not finite.
    NotFinite,
}

/// Supernodes, their rows, and where every entry of `A` goes.
#[derive(Debug)]
pub(crate) struct Analysis {
    /// The matrix in elimination order.
    pub(crate) matrix: Arc<Symbolic>,
    nodes: Vec<Supernode>,
    /// Rows below the diagonal block of each supernode (also the columns to the
    /// right of it), ascending.
    rows: Vec<u32>,
    /// Position of each of [`Self::rows`] in the front of the parent.
    in_parent: Vec<u32>,
    /// `(position in the block of the supernode, position in the values of A)`.
    entries: Vec<(u32, u32)>,
    /// Lengths of all factors, of the largest remainder and of the stack.
    factor_len: usize,
    remainder_len: usize,
    stack_len: usize,
}

#[derive(Debug)]
struct Supernode {
    first: usize,
    width: usize,
    parent: u32,
    /// Its parts of the rows and entries of the analysis.
    rows: Range<usize>,
    entries: Range<usize>,
    /// Its block in the values of the factors.
    values: Range<usize>,
}

/// Numeric factors.
///
/// The block of a supernode with `w` columns and `r` rows below them holds the
/// `(w + r) × w` columns of `L` and `U`, and after them the `w × r` rows of `U` to
/// the right, both by columns.
#[derive(Clone, Debug)]
pub(crate) struct Factors {
    analysis: Arc<Analysis>,
    values: Vec<f64>,
    /// Row of the supernode that was exchanged with each column's own row.
    pivots: Vec<u32>,
}

/// For every column the earlier columns that share an entry with it in `A + Aᵀ`.
fn earlier_neighbours(matrix: &Symbolic) -> (Vec<usize>, Vec<u32>) {
    let pairs = || {
        (0..matrix.n).flat_map(|k| {
            matrix.rows[matrix.col_ptr[k]..matrix.col_ptr[k + 1]]
                .iter()
                .map(move |&i| (i.min(k as u32), i.max(k as u32)))
                .filter(|(a, b)| a < b)
        })
    };
    let mut ptr = vec![0usize; matrix.n + 1];
    for (_, b) in pairs() {
        ptr[b as usize + 1] += 1;
    }
    for i in 0..matrix.n {
        ptr[i + 1] += ptr[i];
    }
    let mut next = ptr.clone();
    let mut list = vec![0u32; ptr[matrix.n]];
    for (a, b) in pairs() {
        list[next[b as usize]] = a;
        next[b as usize] += 1;
    }
    (ptr, list)
}

/// The elimination tree (Liu, ACM TOMS 12(2), 1986): the parent of each column.
fn elimination_tree(ptr: &[usize], earlier: &[u32]) -> Vec<u32> {
    let n = ptr.len() - 1;
    let mut parent = vec![NONE; n];
    let mut ancestor = vec![NONE; n];
    for k in 0..n {
        for &start in &earlier[ptr[k]..ptr[k + 1]] {
            let mut i = start;
            while i != k as u32 {
                let next = std::mem::replace(&mut ancestor[i as usize], k as u32);
                if next == NONE {
                    parent[i as usize] = k as u32;
                    break;
                }
                i = next;
            }
        }
    }
    parent
}

/// The columns of a forest in an order in which every subtree is contiguous.
fn postorder(parent: &[u32]) -> Vec<u32> {
    let n = parent.len();
    let (mut child, mut sibling) = (vec![NONE; n], vec![NONE; n]);
    let mut roots = Vec::new();
    for k in (0..n).rev() {
        match parent[k] {
            NONE => roots.push(k as u32),
            p => sibling[k] = std::mem::replace(&mut child[p as usize], k as u32),
        }
    }
    let mut order = Vec::with_capacity(n);
    let mut stack = roots;
    while let Some(&k) = stack.last() {
        match std::mem::replace(&mut child[k as usize], NONE) {
            NONE => {
                order.push(k);
                stack.pop();
                if sibling[k as usize] != NONE {
                    stack.push(sibling[k as usize]);
                }
            }
            c => stack.push(c),
        }
    }
    order
}

/// Entries in each column of `L`, with the diagonal.
fn column_counts(ptr: &[usize], earlier: &[u32], parent: &[u32]) -> Vec<usize> {
    let n = parent.len();
    let mut count = vec![1usize; n];
    let mut seen = vec![NONE; n];
    for k in 0..n {
        seen[k] = k as u32;
        for &start in &earlier[ptr[k]..ptr[k + 1]] {
            let mut i = start as usize;
            while seen[i] != k as u32 {
                seen[i] = k as u32;
                count[i] += 1;
                i = parent[i] as usize;
            }
        }
    }
    count
}

/// Whether merging two supernodes is worth `zeros` stored zeros among `entries`
/// in `width` columns (the limits of CHOLMOD).
fn worth_merging(width: usize, zeros: usize, entries: usize) -> bool {
    let share = zeros as f64 / entries as f64;
    zeros == 0
        || width <= 4
        || (width <= 16 && share < 0.8)
        || (width <= 48 && share < 0.1)
        || share < 0.05
}

/// `(first column, width, height)` of the supernodes.
fn supernodes(parent: &[u32], count: &[usize]) -> Vec<(usize, usize, usize)> {
    struct Node {
        first: usize,
        end: usize,
        height: usize,
        zeros: usize,
    }
    let mut nodes: Vec<Node> = Vec::new();
    for k in 0..parent.len() {
        match nodes.last_mut() {
            Some(s) if parent[k - 1] == k as u32 && count[k - 1] == count[k] + 1 => s.end = k + 1,
            _ => nodes.push(Node {
                first: k,
                end: k + 1,
                height: count[k],
                zeros: 0,
            }),
        }
    }
    let mut merged: Vec<Node> = Vec::new();
    for mut s in nodes {
        while let Some(child) = merged.last() {
            if child.end != s.first || parent[child.end - 1] as usize >= s.end {
                break;
            }
            let own = child.end - child.first;
            let width = s.end - child.first;
            let height = own + s.height;
            let zeros = child.zeros + s.zeros + own * (height - child.height);
            let entries = width * height - width * (width - 1) / 2;
            if !worth_merging(width, zeros, entries) {
                break;
            }
            s = Node {
                first: child.first,
                end: s.end,
                height,
                zeros,
            };
            merged.pop();
        }
        merged.push(s);
    }
    merged
        .iter()
        .map(|s| (s.first, s.end - s.first, s.height))
        .collect()
}

impl Analysis {
    /// Finds the supernodes of `matrix`, whose order of elimination may only be
    /// changed to an equivalent one.
    pub(crate) fn new(matrix: Symbolic) -> Self {
        let (ptr, earlier) = earlier_neighbours(&matrix);
        let matrix = matrix.reordered(&postorder(&elimination_tree(&ptr, &earlier)));
        let n = matrix.n;
        let (ptr, earlier) = earlier_neighbours(&matrix);
        let parent = elimination_tree(&ptr, &earlier);
        let shapes = supernodes(&parent, &column_counts(&ptr, &earlier, &parent));

        let mut node_of = vec![0u32; n];
        for (s, &(first, width, _)) in shapes.iter().enumerate() {
            node_of[first..first + width].fill(s as u32);
        }
        // The entries of A by supernode, as (row, column, position).
        let mut start = vec![0usize; shapes.len() + 1];
        let node = |i: u32, k: usize| node_of[(i as usize).min(k)] as usize;
        for k in 0..n {
            for &i in &matrix.rows[matrix.col_ptr[k]..matrix.col_ptr[k + 1]] {
                start[node(i, k) + 1] += 1;
            }
        }
        for s in 0..shapes.len() {
            start[s + 1] += start[s];
        }
        let mut next = start.clone();
        let mut placed = vec![(0u32, 0u32, 0u32); matrix.rows.len()];
        for k in 0..n {
            for p in matrix.col_ptr[k]..matrix.col_ptr[k + 1] {
                let i = matrix.rows[p];
                let at = &mut next[node(i, k)];
                placed[*at] = (i, k as u32, matrix.source[p]);
                *at += 1;
            }
        }

        let mut nodes: Vec<Supernode> = Vec::with_capacity(shapes.len());
        let mut rows: Vec<u32> = Vec::new();
        let mut in_parent: Vec<u32> = Vec::new();
        let mut entries = Vec::with_capacity(placed.len());
        // Position of each row in the current front.
        let mut local = vec![NONE; n];
        let mut children: Vec<usize> = Vec::new();
        let (mut factor_len, mut remainder_len) = (0, 0);
        let (mut stack, mut stack_len) = (0, 0);
        for (s, &(first, width, height)) in shapes.iter().enumerate() {
            let end = first + width;
            // The children of a node are the last ones that still wait for a parent.
            let own_children = children
                .iter()
                .rposition(|&c| nodes[c].parent != s as u32)
                .map_or(0, |p| p + 1);
            let from_children = children[own_children..]
                .iter()
                .flat_map(|&c| nodes[c].rows.clone());
            let mut below: Vec<u32> = Vec::with_capacity(height - width);
            let from_matrix = placed[start[s]..start[s + 1]].iter().map(|e| e.0.max(e.1));
            for i in from_children.map(|p| rows[p]).chain(from_matrix) {
                if i as usize >= end && local[i as usize] == NONE {
                    local[i as usize] = 0;
                    below.push(i);
                }
            }
            debug_assert_eq!(below.len(), height - width);
            below.sort_unstable();
            for (p, i) in (first as u32..end as u32)
                .chain(below.iter().copied())
                .enumerate()
            {
                local[i as usize] = p as u32;
            }
            for c in children.drain(own_children..) {
                let range = nodes[c].rows.clone();
                stack -= range.len() * range.len();
                for (p, &i) in in_parent[range.clone()].iter_mut().zip(&rows[range]) {
                    *p = local[i as usize];
                }
            }
            for &(i, k, source) in &placed[start[s]..start[s + 1]] {
                let (i, k) = (local[i as usize] as usize, local[k as usize] as usize);
                let position = if k < width {
                    k * height + i
                } else {
                    width * height + (k - width) * width + i
                };
                entries.push((position as u32, source));
            }
            let from = rows.len();
            rows.extend_from_slice(&below);
            in_parent.resize(rows.len(), NONE);
            nodes.push(Supernode {
                first,
                width,
                parent: below.first().map_or(NONE, |&i| node_of[i as usize]),
                rows: from..rows.len(),
                entries: start[s]..start[s + 1],
                values: factor_len..factor_len + width * (height + below.len()),
            });
            factor_len += width * (height + below.len());
            let remainder = below.len() * below.len();
            remainder_len = remainder_len.max(remainder);
            stack += remainder;
            stack_len = stack_len.max(stack);
            children.push(s);
            for i in (first as u32..end as u32).chain(below) {
                local[i as usize] = NONE;
            }
        }
        Self {
            matrix: Arc::new(matrix),
            nodes,
            rows,
            in_parent,
            entries,
            factor_len,
            remainder_len,
            stack_len,
        }
    }
}

impl Factors {
    /// Factorizes a matrix. Pivots must be at least `threshold` times the
    /// largest entry of their column.
    pub(crate) fn new(
        analysis: &Arc<Analysis>,
        values: &[f64],
        threshold: f64,
    ) -> Result<Self, Failure> {
        let mut factors = Self {
            analysis: Arc::clone(analysis),
            values: vec![0.0; analysis.factor_len],
            pivots: vec![0; analysis.matrix.n],
        };
        factors.compute(values, threshold)?;
        Ok(factors)
    }

    /// Replaces the factors by those of another matrix with the same pattern.
    pub(crate) fn refactor(&mut self, values: &[f64], threshold: f64) -> Result<(), Failure> {
        self.values.fill(0.0);
        self.compute(values, threshold)
    }

    pub(crate) fn analysis(&self) -> &Arc<Analysis> {
        &self.analysis
    }

    fn compute(&mut self, a: &[f64], threshold: f64) -> Result<(), Failure> {
        let analysis = &*self.analysis;
        assert_eq!(a.len(), analysis.entries.len(), "number of values");
        // What finished supernodes leave to subtract from their parents.
        let mut stack = vec![0.0; analysis.stack_len];
        let mut top = 0;
        let mut pending: Vec<usize> = Vec::new();
        let mut remainder = vec![0.0; analysis.remainder_len];
        for (s, node) in analysis.nodes.iter().enumerate() {
            let (w, r) = (node.width, node.rows.len());
            let h = w + r;
            let (left, right) = self.values[node.values.clone()].split_at_mut(w * h);
            let remainder = &mut remainder[..r * r];
            remainder.fill(0.0);
            for &(position, source) in &analysis.entries[node.entries.clone()] {
                let position = position as usize;
                let v = a[source as usize];
                match position.checked_sub(w * h) {
                    None => left[position] = v,
                    Some(p) => right[p] = v,
                }
            }
            while let Some(&c) = pending.last() {
                if analysis.nodes[c].parent != s as u32 {
                    break;
                }
                pending.pop();
                let at = &analysis.in_parent[analysis.nodes[c].rows.clone()];
                let own = at.partition_point(|&i| (i as usize) < w);
                let (at_own, at_rest) = at.split_at(own);
                top -= at.len() * at.len();
                let left_over = &stack[top..top + at.len() * at.len()];
                for (&k, column) in at.iter().zip(left_over.chunks_exact(at.len())) {
                    let k = k as usize;
                    if k < w {
                        let target = &mut left[k * h..(k + 1) * h];
                        for (&i, v) in at.iter().zip(column) {
                            target[i as usize] += v;
                        }
                    } else {
                        let (own, rest) = column.split_at(own);
                        let target = &mut right[(k - w) * w..(k - w + 1) * w];
                        for (&i, v) in at_own.iter().zip(own) {
                            target[i as usize] += v;
                        }
                        let target = &mut remainder[(k - w) * r..(k - w + 1) * r];
                        for (&i, v) in at_rest.iter().zip(rest) {
                            target[i as usize - w] += v;
                        }
                    }
                }
            }

            let pivots = &mut self.pivots[node.first..node.first + w];
            let mut left = MatMut::from_column_major_slice_mut(left, h, w);
            eliminate(left.rb_mut(), pivots, w, threshold)?;
            if r > 0 {
                let mut right = MatMut::from_column_major_slice_mut(right, w, r);
                exchange(right.rb_mut(), pivots);
                let (diagonal, lower) = left.rb().split_at_row(w);
                solve_lower(diagonal, right.rb_mut());
                let rest = MatMut::from_column_major_slice_mut(remainder, r, r);
                subtract_product(rest, lower, right.rb());
                stack[top..top + r * r].copy_from_slice(remainder);
                top += r * r;
                pending.push(s);
            }
        }
        Ok(())
    }

    /// Solves `A x = b` in place.
    pub(crate) fn solve_in_place(&self, rhs: &mut [f64]) {
        let analysis = &*self.analysis;
        let order = &analysis.matrix.order;
        assert_eq!(rhs.len(), order.len(), "right-hand side has wrong length");
        let mut x: Vec<f64> = order.iter().map(|&i| rhs[i as usize]).collect();
        for node in &analysis.nodes {
            let (w, h) = (node.width, node.width + node.rows.len());
            let rows = &analysis.rows[node.rows.clone()];
            let (own, later) = x[node.first..].split_at_mut(w);
            let later_first = node.first + w;
            for (k, &p) in self.pivots[node.first..node.first + w].iter().enumerate() {
                own.swap(k, p as usize);
            }
            let columns = &self.values[node.values.clone()][..w * h];
            for (k, column) in columns.chunks_exact(h).enumerate() {
                let xk = own[k];
                for (xi, l) in own[k + 1..].iter_mut().zip(&column[k + 1..w]) {
                    *xi -= l * xk;
                }
                for (&i, l) in rows.iter().zip(&column[w..]) {
                    later[i as usize - later_first] -= l * xk;
                }
            }
        }
        for node in analysis.nodes.iter().rev() {
            let (w, h) = (node.width, node.width + node.rows.len());
            let rows = &analysis.rows[node.rows.clone()];
            let (own, later) = x[node.first..].split_at_mut(w);
            let later_first = node.first + w;
            let (left, right) = self.values[node.values.clone()].split_at(w * h);
            for (&i, column) in rows.iter().zip(right.chunks_exact(w)) {
                let xi = later[i as usize - later_first];
                for (x, u) in own.iter_mut().zip(column) {
                    *x -= u * xi;
                }
            }
            for (k, column) in left.chunks_exact(h).enumerate().rev() {
                own[k] /= column[k];
                let xk = own[k];
                for (xi, u) in own[..k].iter_mut().zip(column) {
                    *xi -= u * xk;
                }
            }
        }
        for (&i, v) in order.iter().zip(x) {
            rhs[i as usize] = v;
        }
    }
}

fn column<'a>(a: MatRef<'a, f64>, k: usize) -> &'a [f64] {
    let column = a.col(k).try_as_col_major();
    column.expect("columns are stored contiguously").as_slice()
}

fn column_mut<'a>(a: MatMut<'a, f64>, k: usize) -> &'a mut [f64] {
    let column = a.col_mut(k).try_as_col_major_mut();
    column
        .expect("columns are stored contiguously")
        .as_slice_mut()
}

/// Exchanges row `k` with row `pivots[k]`, one after the other.
fn exchange(mut a: MatMut<'_, f64>, pivots: &[u32]) {
    for k in 0..a.ncols() {
        let column = column_mut(a.rb_mut(), k);
        for (i, &p) in pivots.iter().enumerate() {
            column.swap(i, p as usize);
        }
    }
}

/// `c -= a b`.
fn subtract_product(mut c: MatMut<'_, f64>, a: MatRef<'_, f64>, b: MatRef<'_, f64>) {
    if c.nrows() * c.ncols() * a.ncols() >= SMALL_PRODUCT {
        matmul(c, Accum::Add, a, b, -1.0, Par::Seq);
        return;
    }
    if c.nrows() == 0 {
        return;
    }
    for k in 0..c.ncols() {
        let target = column_mut(c.rb_mut(), k);
        for (j, &x) in column(b, k).iter().enumerate() {
            for (t, l) in target.iter_mut().zip(column(a, j)) {
                *t -= l * x;
            }
        }
    }
}

/// `b = L⁻¹ b`, with the unit lower triangle `L` of `l`.
fn solve_lower(l: MatRef<'_, f64>, mut b: MatMut<'_, f64>) {
    let n = l.ncols();
    if n <= NARROW {
        for k in 0..b.ncols() {
            let x = column_mut(b.rb_mut(), k);
            for j in 0..n {
                let (done, rest) = x.split_at_mut(j + 1);
                for (t, l) in rest.iter_mut().zip(&column(l, j)[j + 1..]) {
                    *t -= l * done[j];
                }
            }
        }
        return;
    }
    let half = n / 2;
    let (l11, _, l21, l22) = l.split_at(half, half);
    let (mut b1, mut b2) = b.split_at_row_mut(half);
    solve_lower(l11, b1.rb_mut());
    subtract_product(b2.rb_mut(), l21, b1.rb());
    solve_lower(l22, b2);
}

/// LU factorization of the columns `a` of a supernode, of which the first `own`
/// rows may be exchanged. `pivots[k]` becomes the row exchanged with row `k`.
fn eliminate(
    mut a: MatMut<'_, f64>,
    pivots: &mut [u32],
    own: usize,
    threshold: f64,
) -> Result<(), Failure> {
    let n = a.ncols();
    if n > NARROW {
        let half = n / 2;
        let (first, second) = pivots.split_at_mut(half);
        let (mut left, mut right) = a.rb_mut().split_at_col_mut(half);
        eliminate(left.rb_mut(), first, own, threshold)?;
        exchange(right.rb_mut(), first);
        let (l11, l21) = left.rb().split_at_row(half);
        let (mut upper, mut lower) = right.split_at_row_mut(half);
        solve_lower(l11, upper.rb_mut());
        subtract_product(lower.rb_mut(), l21, upper.rb());
        eliminate(lower, second, own - half, threshold)?;
        exchange(left.split_at_row_mut(half).1, second);
        for p in second {
            *p += half as u32;
        }
        return Ok(());
    }
    for k in 0..n {
        let current = column_mut(a.rb_mut(), k);
        let mut row = k;
        let (mut largest, mut any) = (0.0_f64, 0.0_f64);
        for (i, x) in current[k..].iter().enumerate() {
            let x = x.abs();
            // A NaN stays, because nothing is larger.
            if x > any || x.is_nan() {
                any = x;
            }
            if i + k < own && x > largest {
                (largest, row) = (x, i + k);
            }
        }
        if !any.is_finite() {
            return Err(Failure::NotFinite);
        }
        if current[k].abs() >= DIAGONAL_PREFERENCE * any {
            row = k;
        }
        let pivot = current[row];
        if pivot == 0.0 || !(pivot.abs() >= threshold * any) {
            return Err(Failure::Pivot);
        }
        pivots[k] = row as u32;
        if row != k {
            for j in 0..n {
                column_mut(a.rb_mut(), j).swap(k, row);
            }
        }
        for x in &mut column_mut(a.rb_mut(), k)[k + 1..] {
            *x /= pivot;
        }
        let (left, mut right) = a.rb_mut().split_at_col_mut(k + 1);
        let l = &column(left.rb(), k)[k + 1..];
        for j in 0..right.ncols() {
            let target = column_mut(right.rb_mut(), j);
            let u = target[k];
            if u != 0.0 {
                for (t, l) in target[k + 1..].iter_mut().zip(l) {
                    *t -= l * u;
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_value_that_is_not_finite_is_found_wherever_it_is() {
        for bad in [f64::NAN, f64::INFINITY] {
            for at in 0..3 {
                let mut a = [4.0, 1.0, 2.0];
                a[at] = bad;
                let a = MatMut::from_column_major_slice_mut(&mut a, 3, 1);
                assert_eq!(eliminate(a, &mut [0], 1, 1e-3), Err(Failure::NotFinite));
            }
        }
    }
}
