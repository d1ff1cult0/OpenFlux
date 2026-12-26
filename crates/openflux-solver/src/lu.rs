//! Sparse LU factorization `P A Q = L U` for power-flow matrices.
//!
//! Jacobians and B matrices are very sparse, almost symmetric in structure, and
//! are factorized again and again with the same pattern. The method is the one
//! that circuit simulators and other power-flow programs use for such matrices
//! (Gilbert and Peierls 1988; Davis and Palamadai Natarajan, "KLU", ACM TOMS
//! 37(3), 2010):
//!
//! 1. *Analyze* (pattern only): the fill-reducing ordering `Q` is an
//!    approximate minimum degree ordering of the pattern of `A + Aᵀ`.
//! 2. *Factor*: left-looking, column by column. The nonzeros of a column follow
//!    from a depth-first search in the columns of `L` found so far, so the work
//!    is proportional to the arithmetic. Rows are pivoted, but the diagonal is
//!    taken whenever it is at least [`DIAGONAL_PREFERENCE`] times the largest
//!    candidate, which keeps the fill of the ordering.
//! 3. *Refactor*: the same pivots and patterns with new values, without any
//!    search. A pivot that has become too small compared with its column makes
//!    the refactorization fail, and the caller factors with fresh pivoting.
//!
//! Matrices whose factors fill in heavily, as those of large regular meshes do,
//! are better served by dense blocks. The ordering predicts the arithmetic, and
//! above [`SUPERNODAL_RATIO`] operations per entry of `L` the supernodal method
//! of `supernodal.rs` takes over (CHOLMOD chooses its method by the same ratio).
//!
//! Newton's method checks the power mismatch in full precision after every
//! step, so the pivot tolerances influence speed, never the accuracy that a
//! converged solution is held to.

use std::sync::Arc;

use faer::dyn_stack::{MemBuffer, MemStack};
use faer::sparse::SymbolicSparseColMatRef;
use faer::sparse::linalg::amd;

use crate::sparse::{CscPattern, LinearError};
use crate::supernodal::{self, Failure};

/// The diagonal is the pivot if it is at least this fraction of the largest
/// candidate in its column (KLU's default).
pub(crate) const DIAGONAL_PREFERENCE: f64 = 1e-3;
/// A refactorization is refused if a pivot is smaller than this fraction of its
/// column.
const REFACTOR_PIVOT_MIN: f64 = 1e-6;

/// Predicted multiplications per entry of `L` above which the supernodal
/// method is used. Measured: refactorizations take the same time at about 20;
/// the Jacobians of the validation cases have 4 to 8.
const SUPERNODAL_RATIO: f64 = 25.0;

const NONE: u32 = u32::MAX;

/// Analyzed pattern; [`SparseLu::factor`] factorizes matrices with it.
#[derive(Clone, Debug)]
pub struct SparseLu(Analysis);

#[derive(Clone, Debug)]
enum Analysis {
    Columns(Arc<Symbolic>),
    Supernodal(Arc<supernodal::Analysis>),
}

/// Numeric factors.
#[derive(Clone, Debug)]
pub struct LuFactors(Factors);

#[derive(Clone, Debug)]
enum Factors {
    Columns(ColumnFactors),
    Supernodal(Arc<supernodal::Factors>),
}

impl SparseLu {
    /// Orders the unknowns of `pattern` and chooses the method.
    pub fn analyze(pattern: &CscPattern) -> Result<Self, LinearError> {
        let (symbolic, ratio) = Symbolic::new(pattern)?;
        Ok(Self(if ratio > SUPERNODAL_RATIO {
            Analysis::Supernodal(Arc::new(supernodal::Analysis::new(symbolic)))
        } else {
            Analysis::Columns(Arc::new(symbolic))
        }))
    }

    /// Factorizes a matrix with the analyzed pattern; `values` are in the CSC
    /// storage order of the pattern.
    pub fn factor(&self, values: &[f64]) -> Result<LuFactors, LinearError> {
        Ok(LuFactors(match &self.0 {
            Analysis::Columns(s) => Factors::Columns(ColumnFactors::new(s, values)?),
            Analysis::Supernodal(s) => {
                match supernodal::Factors::new(s, values, DIAGONAL_PREFERENCE) {
                    Ok(factors) => Factors::Supernodal(Arc::new(factors)),
                    Err(Failure::NotFinite) => return Err(LinearError::NumericallySingular),
                    Err(Failure::Pivot) => Factors::Columns(ColumnFactors::new(&s.matrix, values)?),
                }
            }
        }))
    }
}

impl LuFactors {
    /// Replaces the factors by those of another matrix with the same pattern,
    /// keeping the pivots. Returns `false`, with factors that must not be used
    /// to solve, if a pivot is too small or the method cannot do this; then use
    /// [`SparseLu::factor`].
    pub fn refactor(&mut self, values: &[f64]) -> bool {
        match &mut self.0 {
            Factors::Columns(f) => f.refactor(values),
            Factors::Supernodal(shared) => match Arc::get_mut(shared) {
                Some(factors) => factors.refactor(values, REFACTOR_PIVOT_MIN).is_ok(),
                None => supernodal::Factors::new(shared.analysis(), values, REFACTOR_PIVOT_MIN)
                    .map(|factors| *shared = Arc::new(factors))
                    .is_ok(),
            },
        }
    }

    /// Solves `A x = b` in place (`rhs` holds `b` on entry and `x` on exit).
    /// Fails if the result is not finite, which signals a (numerically)
    /// singular matrix.
    pub fn solve_in_place(&self, rhs: &mut [f64]) -> Result<(), LinearError> {
        match &self.0 {
            Factors::Columns(f) => f.solve_in_place(rhs),
            Factors::Supernodal(f) => f.solve_in_place(rhs),
        }
        if rhs.iter().all(|v| v.is_finite()) {
            Ok(())
        } else {
            Err(LinearError::NumericallySingular)
        }
    }
}

/// The pattern in elimination order: column `k` is column `order[k]` of `A`,
/// with rows renumbered in the same way.
#[derive(Debug)]
pub(crate) struct Symbolic {
    pub(crate) n: usize,
    pub(crate) order: Vec<u32>,
    pub(crate) col_ptr: Vec<usize>,
    pub(crate) rows: Vec<u32>,
    /// Position of each entry in the value array of `A`.
    pub(crate) source: Vec<u32>,
}

/// Columns of a triangular factor without its diagonal. Row indices are
/// elimination positions, ascending in `U`.
#[derive(Clone, Debug, Default)]
struct Triangle {
    ptr: Vec<usize>,
    rows: Vec<u32>,
    values: Vec<f64>,
}

impl Triangle {
    fn column(&self, k: usize) -> impl Iterator<Item = (usize, f64)> + '_ {
        let range = self.ptr[k]..self.ptr[k + 1];
        self.rows[range.clone()]
            .iter()
            .zip(&self.values[range])
            .map(|(&i, &x)| (i as usize, x))
    }
}

/// What a factorization with pivoting decided, shared by its refactorizations.
#[derive(Debug)]
struct Pivots {
    /// Elimination position of every entry of the permuted matrix.
    rows: Vec<u32>,
    /// Row of `A` eliminated at each position.
    row_order: Vec<u32>,
}

#[derive(Clone, Debug)]
struct ColumnFactors {
    symbolic: Arc<Symbolic>,
    pivots: Arc<Pivots>,
    lower: Triangle,
    upper: Triangle,
    diagonal: Vec<f64>,
}

impl Symbolic {
    /// The ordering, and the multiplications it leads to per entry of `L`.
    fn new(pattern: &CscPattern) -> Result<(Self, f64), LinearError> {
        let n = pattern.n();
        let (ptr, row_idx) = (pattern.col_ptr(), pattern.row_idx());
        let index = |i: usize| u32::try_from(i).expect("more than 2^32 entries");
        let _ = index(row_idx.len());

        let (mut order, mut position) = (vec![0usize; n], vec![0usize; n]);
        let mut memory = MemBuffer::new(amd::order_scratch::<usize>(n, row_idx.len()));
        let count = amd::order(
            &mut order,
            &mut position,
            SymbolicSparseColMatRef::new_checked(n, n, ptr, None, row_idx),
            amd::Control::default(),
            MemStack::new(&mut memory),
        )
        .map_err(|e| LinearError::Backend(format!("{e:?}")))?;

        let mut col_ptr = Vec::with_capacity(n + 1);
        col_ptr.push(0);
        let mut rows = Vec::with_capacity(row_idx.len());
        let mut source = Vec::with_capacity(row_idx.len());
        for &c in &order {
            for p in ptr[c]..ptr[c + 1] {
                rows.push(position[row_idx[p]] as u32);
                source.push(p as u32);
            }
            col_ptr.push(rows.len());
        }
        let symbolic = Self {
            n,
            order: order.into_iter().map(index).collect(),
            col_ptr,
            rows,
            source,
        };
        let ratio = count.n_mult_subs_lu / count.n_div.max(1.0);
        Ok((symbolic, ratio))
    }

    /// The same matrix with column `order[k]` of this one as column `k`.
    pub(crate) fn reordered(&self, order: &[u32]) -> Self {
        let mut position = vec![0u32; self.n];
        for (k, &c) in order.iter().enumerate() {
            position[c as usize] = k as u32;
        }
        let mut col_ptr = Vec::with_capacity(self.n + 1);
        col_ptr.push(0);
        let mut rows = Vec::with_capacity(self.rows.len());
        let mut source = Vec::with_capacity(self.rows.len());
        for &c in order {
            let range = self.col_ptr[c as usize]..self.col_ptr[c as usize + 1];
            rows.extend(
                self.rows[range.clone()]
                    .iter()
                    .map(|&i| position[i as usize]),
            );
            source.extend_from_slice(&self.source[range]);
            col_ptr.push(rows.len());
        }
        Self {
            n: self.n,
            order: order.iter().map(|&c| self.order[c as usize]).collect(),
            col_ptr,
            rows,
            source,
        }
    }
}

impl ColumnFactors {
    /// Factorizes with pivoting.
    fn new(symbolic: &Arc<Symbolic>, values: &[f64]) -> Result<Self, LinearError> {
        let s = &**symbolic;
        let n = s.n;
        assert_eq!(values.len(), s.rows.len(), "number of values");
        // Until the end, rows are numbered as in the permuted matrix.
        // position[i] is the elimination position of row i once it is a pivot.
        let mut position = vec![NONE; n];
        let mut pivot_row = vec![0u32; n];
        let mut lower = Triangle::default();
        let mut upper = Triangle::default();
        lower.ptr.push(0);
        upper.ptr.push(0);
        let mut diagonal = Vec::with_capacity(n);
        let mut x = vec![0.0; n];
        let mut mark = vec![NONE; n];
        // Rows of the column in topological order (reversed), and the search stack.
        let mut reach: Vec<u32> = Vec::new();
        let mut stack: Vec<(u32, usize)> = Vec::new();

        for k in 0..n {
            reach.clear();
            for p in s.col_ptr[k]..s.col_ptr[k + 1] {
                let i = s.rows[p];
                x[i as usize] = values[s.source[p] as usize];
                if mark[i as usize] == k as u32 {
                    continue;
                }
                mark[i as usize] = k as u32;
                stack.push((i, 0));
                while let Some(&mut (row, ref mut next)) = stack.last_mut() {
                    let children: &[u32] = match position[row as usize] {
                        NONE => &[],
                        j => &lower.rows[lower.ptr[j as usize]..lower.ptr[j as usize + 1]],
                    };
                    let child = children[*next..]
                        .iter()
                        .position(|&c| mark[c as usize] != k as u32);
                    match child {
                        Some(offset) => {
                            let c = children[*next + offset];
                            *next += offset + 1;
                            mark[c as usize] = k as u32;
                            stack.push((c, 0));
                        }
                        None => {
                            reach.push(row);
                            stack.pop();
                        }
                    }
                }
            }

            // x = L \ A(:, k) on the pattern found.
            let mut largest = (0.0_f64, NONE);
            for &i in reach.iter().rev() {
                let xi = x[i as usize];
                match position[i as usize] {
                    NONE => {
                        // NaN must not be skipped, or it would vanish.
                        if xi.abs() > largest.0 || xi.is_nan() {
                            largest = (xi.abs(), i);
                        }
                    }
                    j => {
                        upper.rows.push(j);
                        upper.values.push(xi);
                        for (r, l) in lower.column(j as usize) {
                            x[r] -= l * xi;
                        }
                    }
                }
            }
            let (max, mut row) = largest;
            if row == NONE {
                return Err(if reach.iter().all(|&i| position[i as usize] != NONE) {
                    LinearError::StructurallySingular { index: k }
                } else {
                    LinearError::NumericallySingular
                });
            }
            if position[k] == NONE && mark[k] == k as u32 && x[k].abs() >= DIAGONAL_PREFERENCE * max
            {
                row = k as u32;
            }
            let pivot = x[row as usize];
            if !pivot.is_finite() {
                return Err(LinearError::NumericallySingular);
            }
            position[row as usize] = k as u32;
            pivot_row[k] = row;
            diagonal.push(pivot);
            for &i in &reach {
                if position[i as usize] == NONE {
                    lower.rows.push(i);
                    lower.values.push(x[i as usize] / pivot);
                }
                x[i as usize] = 0.0;
            }
            lower.ptr.push(lower.rows.len());
            upper.ptr.push(upper.rows.len());
        }

        for i in &mut lower.rows {
            *i = position[*i as usize];
        }
        // A refactorization must meet the columns of L in elimination order.
        let mut column: Vec<(u32, f64)> = Vec::new();
        for k in 0..n {
            let range = upper.ptr[k]..upper.ptr[k + 1];
            column.clear();
            column.extend(
                upper.rows[range.clone()]
                    .iter()
                    .copied()
                    .zip(upper.values[range.clone()].iter().copied()),
            );
            column.sort_unstable_by_key(|e| e.0);
            for (p, &(i, v)) in range.zip(&column) {
                (upper.rows[p], upper.values[p]) = (i, v);
            }
        }
        let pivots = Pivots {
            rows: s.rows.iter().map(|&i| position[i as usize]).collect(),
            row_order: pivot_row.iter().map(|&i| s.order[i as usize]).collect(),
        };
        Ok(Self {
            symbolic: Arc::clone(symbolic),
            pivots: Arc::new(pivots),
            lower,
            upper,
            diagonal,
        })
    }

    /// See [`LuFactors::refactor`]. The pivot order stays valid for further
    /// refactorizations if this one fails.
    fn refactor(&mut self, values: &[f64]) -> bool {
        let s = &*self.symbolic;
        assert_eq!(values.len(), s.rows.len(), "number of values");
        let mut x = vec![0.0; s.n];
        for k in 0..s.n {
            for p in s.col_ptr[k]..s.col_ptr[k + 1] {
                x[self.pivots.rows[p] as usize] = values[s.source[p] as usize];
            }
            for p in self.upper.ptr[k]..self.upper.ptr[k + 1] {
                let j = self.upper.rows[p] as usize;
                let u = std::mem::take(&mut x[j]);
                self.upper.values[p] = u;
                if u != 0.0 {
                    for (r, l) in self.lower.column(j) {
                        x[r] -= l * u;
                    }
                }
            }
            let pivot = std::mem::take(&mut x[k]);
            let range = self.lower.ptr[k]..self.lower.ptr[k + 1];
            let mut max = pivot.abs();
            for (&i, v) in self.lower.rows[range.clone()]
                .iter()
                .zip(&mut self.lower.values[range])
            {
                let xi = std::mem::take(&mut x[i as usize]);
                max = max.max(xi.abs());
                *v = xi / pivot;
            }
            if !(pivot.abs() > REFACTOR_PIVOT_MIN * max) || !pivot.is_finite() {
                return false;
            }
            self.diagonal[k] = pivot;
        }
        true
    }

    fn solve_in_place(&self, rhs: &mut [f64]) {
        let n = self.symbolic.n;
        assert_eq!(rhs.len(), n, "right-hand side has wrong length");
        let mut x: Vec<f64> = self
            .pivots
            .row_order
            .iter()
            .map(|&i| rhs[i as usize])
            .collect();
        for k in 0..n {
            let xk = x[k];
            if xk != 0.0 {
                for (i, l) in self.lower.column(k) {
                    x[i] -= l * xk;
                }
            }
        }
        for k in (0..n).rev() {
            x[k] /= self.diagonal[k];
            let xk = x[k];
            if xk != 0.0 {
                for (i, u) in self.upper.column(k) {
                    x[i] -= u * xk;
                }
            }
        }
        for (&c, &v) in self.symbolic.order.iter().zip(&x) {
            rhs[c as usize] = v;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The five-point stencil on a `w` by `w` grid, made nonsymmetric.
    fn mesh(w: usize, diagonal: impl Fn(usize) -> f64) -> (CscPattern, Vec<f64>) {
        let mut entries = Vec::new();
        for i in 0..w * w {
            entries.push((i, i, diagonal(i)));
            let s = 1.0 + 0.1 * (i % 11) as f64;
            if i % w > 0 {
                entries.extend([(i, i - 1, -0.6 * s), (i - 1, i, -0.4 * s)]);
            }
            if i >= w {
                entries.extend([(i, i - w, -0.5 * s), (i - w, i, -0.45 * s)]);
            }
        }
        let coords: Vec<_> = entries.iter().map(|e| (e.0, e.1)).collect();
        let (pattern, position) = CscPattern::from_coordinates(w * w, &coords);
        let mut values = vec![0.0; coords.len()];
        for (e, &p) in entries.iter().zip(&position) {
            values[p] = e.2;
        }
        (pattern, values)
    }

    #[test]
    fn a_supernode_without_a_pivot_is_left_to_the_column_method() {
        let w = 60;
        let (pattern, good) = mesh(w, |_| 4.1);
        let analyzed = SparseLu::analyze(&pattern).unwrap();
        assert!(matches!(analyzed.0, Analysis::Supernodal(_)));
        let b: Vec<f64> = (0..w * w).map(|i| (i % 5) as f64 - 2.0).collect();
        let mut lu = analyzed.factor(&good).unwrap();
        assert!(matches!(lu.0, Factors::Supernodal(_)));
        let shared = lu.clone();

        let (_, poor) = mesh(w, |i| if i % 3 == 0 { 0.0 } else { 4.1 });
        assert!(!lu.refactor(&poor));
        let fresh = analyzed.factor(&poor).unwrap();
        assert!(matches!(fresh.0, Factors::Columns(_)));
        assert!(backward_error(&pattern, &poor, &fresh, &b) < 1e-9);

        // Neither the failure nor a copy of the factors changes the original.
        assert!(lu.refactor(&good));
        for lu in [&lu, &shared] {
            assert!(backward_error(&pattern, &good, lu, &b) < 1e-13);
        }

        let mut bad = good.clone();
        bad[pattern.nnz() / 2] = f64::NAN;
        assert_eq!(
            analyzed.factor(&bad).unwrap_err(),
            LinearError::NumericallySingular
        );
        let zero = vec![0.0; good.len()];
        assert_eq!(
            analyzed.factor(&zero).unwrap_err(),
            LinearError::NumericallySingular
        );
    }

    #[test]
    fn both_methods_solve_a_mesh_that_fills_in() {
        let mut ratios = Vec::new();
        for w in [12, 60] {
            let (pattern, values) = mesh(w, |_| 4.1);
            let (_, ratio) = Symbolic::new(&pattern).unwrap();
            ratios.push(ratio);
            let mut lu = SparseLu::analyze(&pattern)
                .unwrap()
                .factor(&values)
                .unwrap();
            let b: Vec<f64> = (0..w * w).map(|i| (i % 5) as f64 - 2.0).collect();
            assert!(backward_error(&pattern, &values, &lu, &b) < 1e-13);
            assert!(lu.refactor(&values));
            assert!(backward_error(&pattern, &values, &lu, &b) < 1e-13);
        }
        assert!(
            ratios[0] < SUPERNODAL_RATIO && ratios[1] > SUPERNODAL_RATIO,
            "{ratios:?}"
        );
    }

    /// Deterministic pseudo-random numbers in [0, 1).
    struct Random(u64);
    impl Random {
        fn next(&mut self) -> f64 {
            self.0 = self
                .0
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            (self.0 >> 33) as f64 / (1u64 << 31) as f64
        }
        fn below(&mut self, n: usize) -> usize {
            (self.next() * n as f64) as usize
        }
    }

    /// A random sparse matrix that needs pivoting: some diagonals are zero.
    fn random(n: usize, random: &mut Random) -> (CscPattern, Vec<f64>) {
        let mut entries = std::collections::BTreeMap::new();
        for i in 0..n {
            entries.insert((i, i), if i % 7 == 3 { 0.0 } else { 1.0 });
            entries.insert((i, (i + 1) % n), 2.0);
            for _ in 0..3 {
                entries.insert((i, random.below(n)), 1.0);
            }
        }
        let coords: Vec<_> = entries.keys().copied().collect();
        let (pattern, position) = CscPattern::from_coordinates(n, &coords);
        let mut values = vec![0.0; coords.len()];
        for (scale, &p) in entries.values().zip(&position) {
            values[p] = scale * (random.next() - 0.5) * 10f64.powf(4.0 * random.next());
        }
        (pattern, values)
    }

    fn multiply(pattern: &CscPattern, values: &[f64], x: &[f64]) -> Vec<f64> {
        let mut b = vec![0.0; x.len()];
        for c in 0..x.len() {
            for p in pattern.col_ptr()[c]..pattern.col_ptr()[c + 1] {
                b[pattern.row_idx()[p]] += values[p] * x[c];
            }
        }
        b
    }

    /// Largest residual relative to the size of the terms in each row.
    fn backward_error(pattern: &CscPattern, values: &[f64], lu: &LuFactors, b: &[f64]) -> f64 {
        let mut x = b.to_vec();
        lu.solve_in_place(&mut x).unwrap();
        let ax = multiply(pattern, values, &x);
        let abs = |v: &[f64]| v.iter().map(|a| a.abs()).collect::<Vec<_>>();
        let scale = multiply(pattern, &abs(values), &abs(&x));
        (0..b.len())
            .map(|i| (ax[i] - b[i]).abs() / (scale[i] + b[i].abs()))
            .fold(0.0, f64::max)
    }

    #[test]
    fn solves_random_systems_that_need_pivoting() {
        let mut r = Random(7);
        for n in [1, 2, 3, 10, 60, 300] {
            let (pattern, values) = random(n, &mut r);
            let (symbolic, _) = Symbolic::new(&pattern).unwrap();
            let analyzed = SparseLu(Analysis::Columns(Arc::new(symbolic)));
            let mut lu = analyzed.factor(&values).unwrap();
            let b: Vec<f64> = (0..n).map(|_| r.next() - 0.5).collect();
            assert!(backward_error(&pattern, &values, &lu, &b) < 1e-9, "n = {n}");
            let (symbolic, _) = Symbolic::new(&pattern).unwrap();
            let dense = SparseLu(Analysis::Supernodal(Arc::new(supernodal::Analysis::new(
                symbolic,
            ))));
            let dense = dense.factor(&values).unwrap();
            assert!(backward_error(&pattern, &values, &dense, &b) < 1e-9);

            // Nearby values keep the pivots good; the result must be the same matrix.
            let near: Vec<f64> = values.iter().map(|v| v * (1.0 + 0.1 * r.next())).collect();
            assert!(lu.refactor(&near));
            assert!(backward_error(&pattern, &near, &lu, &b) < 1e-9, "n = {n}");
            assert!(lu.refactor(&values));
            assert!(backward_error(&pattern, &values, &lu, &b) < 1e-9);
        }
    }

    #[test]
    fn refactorization_refuses_a_vanishing_pivot_and_recovers() {
        // [[a, 1], [1, 1]]: with a = 0 the pivots of a = 4 do not work.
        let (pattern, pos) = CscPattern::from_coordinates(2, &[(0, 0), (0, 1), (1, 0), (1, 1)]);
        let matrix = |a: f64, d: f64| {
            let mut v = vec![0.0; 4];
            for (p, x) in pos.iter().zip([a, 1.0, 1.0, d]) {
                v[*p] = x;
            }
            v
        };
        let analyzed = SparseLu::analyze(&pattern).unwrap();
        let mut lu = analyzed.factor(&matrix(4.0, 4.0)).unwrap();
        assert!(!lu.refactor(&matrix(0.0, 0.0)));
        let fresh = analyzed.factor(&matrix(0.0, 0.0)).unwrap();
        let mut b = [2.0, 3.0];
        fresh.solve_in_place(&mut b).unwrap();
        assert_eq!(b, [3.0, 2.0]);
        assert!(lu.refactor(&matrix(2.0, 2.0)));
        let mut b = [3.0, 3.0];
        lu.solve_in_place(&mut b).unwrap();
        assert!((b[0] - 1.0).abs() < 1e-15 && (b[1] - 1.0).abs() < 1e-15);
    }

    #[test]
    fn structural_and_numerical_singularity_are_told_apart() {
        // Column 1 has no entry outside row 0, which column 0 needs as well.
        let (pattern, _) = CscPattern::from_coordinates(2, &[(0, 0), (0, 1)]);
        let error = SparseLu::analyze(&pattern).unwrap().factor(&[1.0, 1.0]);
        assert!(matches!(
            error,
            Err(LinearError::StructurallySingular { index: 1 })
        ));
        let (pattern, _) = CscPattern::from_coordinates(2, &[(0, 0), (0, 1), (1, 0), (1, 1)]);
        let analyzed = SparseLu::analyze(&pattern).unwrap();
        for values in [[1.0; 4], [f64::NAN, 1.0, 1.0, 1.0]] {
            assert_eq!(
                analyzed.factor(&values).unwrap_err(),
                LinearError::NumericallySingular
            );
        }
    }
}
