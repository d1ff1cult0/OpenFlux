//! Sparse matrix storage and the sparse LU wrapper.
//!
//! OpenFlux keeps its own small compressed-row type ([`Csr`]) for the complex
//! bus admittance matrix (only matrix–vector products and per-entry access are
//! needed) and delegates factorization of real matrices to `faer`'s sparse LU
//! with partial pivoting.
//!
//! The factorization is split into a *symbolic* phase (fill-reducing ordering
//! and elimination structure, which depend only on the sparsity pattern) and a
//! *numeric* phase. [`SparseLu`] computes the symbolic phase once and reuses it
//! for every numeric factorization with the same pattern: across Newton
//! iterations and across repeated solves after set-point changes.

use core::ops::AddAssign;

use faer::linalg::solvers::Solve;
use faer::sparse::linalg::solvers::{Lu, SymbolicLu};
use faer::sparse::{SparseColMatRef, SymbolicSparseColMat};

/// Errors of the sparse linear algebra layer.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum LinearError {
    /// The sparsity pattern is structurally singular (some unknown appears in
    /// no equation, or the bipartite graph has no perfect matching).
    #[error("matrix is structurally singular (pivot {index} has no candidate)")]
    StructurallySingular {
        /// Elimination step at which no pivot was found.
        index: usize,
    },
    /// The factorization or the solution contains non-finite values, which
    /// happens when the matrix is numerically singular.
    #[error("matrix is numerically singular (non-finite values in the solution)")]
    NumericallySingular,
    /// Any other failure reported by the linear algebra backend.
    #[error("sparse factorization failed: {0}")]
    Backend(String),
}

/// A square or rectangular matrix in compressed sparse row format with sorted,
/// unique column indices in each row.
#[derive(Clone, Debug, PartialEq)]
pub struct Csr<T> {
    nrows: usize,
    ncols: usize,
    row_ptr: Vec<usize>,
    col_idx: Vec<usize>,
    values: Vec<T>,
}

impl<T: Copy + Default + AddAssign> Csr<T> {
    /// Builds a matrix from `(row, col, value)` triplets, summing duplicates.
    /// Runs in `O(nnz log nnz)`.
    ///
    /// # Panics
    /// Panics if an index is out of bounds.
    pub fn from_triplets(nrows: usize, ncols: usize, mut triplets: Vec<(usize, usize, T)>) -> Self {
        for &(r, c, _) in &triplets {
            assert!(
                r < nrows && c < ncols,
                "triplet ({r}, {c}) out of bounds for {nrows}x{ncols}"
            );
        }
        triplets.sort_unstable_by_key(|&(r, c, _)| (r, c));
        let mut row_ptr = vec![0usize; nrows + 1];
        let mut col_idx = Vec::with_capacity(triplets.len());
        let mut values: Vec<T> = Vec::with_capacity(triplets.len());
        let mut last: Option<(usize, usize)> = None;
        for (r, c, v) in triplets {
            if last == Some((r, c)) {
                *values.last_mut().expect("duplicate follows an entry") += v;
            } else {
                row_ptr[r + 1] += 1;
                col_idx.push(c);
                values.push(v);
                last = Some((r, c));
            }
        }
        for r in 0..nrows {
            row_ptr[r + 1] += row_ptr[r];
        }
        Self {
            nrows,
            ncols,
            row_ptr,
            col_idx,
            values,
        }
    }
}

impl<T> Csr<T> {
    /// Number of rows.
    pub fn nrows(&self) -> usize {
        self.nrows
    }
    /// Number of columns.
    pub fn ncols(&self) -> usize {
        self.ncols
    }
    /// Number of stored entries.
    pub fn nnz(&self) -> usize {
        self.values.len()
    }
    /// Range of storage positions of row `r`.
    #[inline]
    pub fn row_range(&self, r: usize) -> core::ops::Range<usize> {
        self.row_ptr[r]..self.row_ptr[r + 1]
    }
    /// Column index of storage position `p`.
    #[inline]
    pub fn col(&self, p: usize) -> usize {
        self.col_idx[p]
    }
    /// Value at storage position `p`.
    #[inline]
    pub fn value(&self, p: usize) -> &T {
        &self.values[p]
    }
    /// All stored values in storage order.
    pub fn values(&self) -> &[T] {
        &self.values
    }
    /// Storage position of entry `(r, c)`, if stored. `O(log row length)`.
    pub fn position(&self, r: usize, c: usize) -> Option<usize> {
        let range = self.row_range(r);
        self.col_idx[range.clone()]
            .binary_search(&c)
            .ok()
            .map(|k| range.start + k)
    }
    /// Value of entry `(r, c)`, if stored.
    pub fn get(&self, r: usize, c: usize) -> Option<&T> {
        self.position(r, c).map(|p| &self.values[p])
    }
}

/// Sparsity pattern of a square matrix in compressed sparse *column* format,
/// the layout `faer` factorizes.
#[derive(Clone, Debug)]
pub struct CscPattern {
    n: usize,
    col_ptr: Vec<usize>,
    row_idx: Vec<usize>,
}

impl CscPattern {
    /// Builds a pattern from unique `(row, col)` coordinates and returns, for
    /// each input coordinate, its storage position in the CSC value array.
    ///
    /// # Panics
    /// Panics on out-of-bounds or duplicate coordinates.
    pub fn from_coordinates(n: usize, coords: &[(usize, usize)]) -> (Self, Vec<usize>) {
        let mut order: Vec<usize> = (0..coords.len()).collect();
        order.sort_unstable_by_key(|&k| (coords[k].1, coords[k].0));
        let mut col_ptr = vec![0usize; n + 1];
        let mut row_idx = Vec::with_capacity(coords.len());
        let mut position = vec![0usize; coords.len()];
        for (pos, &k) in order.iter().enumerate() {
            let (r, c) = coords[k];
            assert!(
                r < n && c < n,
                "coordinate ({r}, {c}) out of bounds for {n}x{n}"
            );
            if pos > 0 {
                let (pr, pc) = coords[order[pos - 1]];
                assert!((pr, pc) != (r, c), "duplicate coordinate ({r}, {c})");
            }
            col_ptr[c + 1] += 1;
            row_idx.push(r);
            position[k] = pos;
        }
        for c in 0..n {
            col_ptr[c + 1] += col_ptr[c];
        }
        (
            Self {
                n,
                col_ptr,
                row_idx,
            },
            position,
        )
    }

    /// Dimension.
    pub fn n(&self) -> usize {
        self.n
    }
    /// Number of structural nonzeros.
    pub fn nnz(&self) -> usize {
        self.row_idx.len()
    }
}

/// Sparse LU factorization `P A Q = L U` with a reusable symbolic analysis.
#[derive(Clone, Debug)]
pub struct SparseLu {
    pattern: SymbolicSparseColMat<usize>,
    symbolic: SymbolicLu<usize>,
}

/// A numeric LU factorization produced by [`SparseLu::factor`].
pub struct LuFactors {
    lu: Lu<usize, f64>,
    n: usize,
}

impl SparseLu {
    /// Performs the symbolic analysis of `pattern`.
    pub fn analyze(pattern: &CscPattern) -> Result<Self, LinearError> {
        let sym = SymbolicSparseColMat::new_checked(
            pattern.n,
            pattern.n,
            pattern.col_ptr.clone(),
            None,
            pattern.row_idx.clone(),
        );
        let symbolic = SymbolicLu::try_new(sym.as_ref())
            .map_err(|e| LinearError::Backend(format!("{e:?}")))?;
        Ok(Self {
            pattern: sym,
            symbolic,
        })
    }

    /// Numerically factorizes a matrix with the analyzed pattern; `values` are
    /// in CSC storage order.
    pub fn factor(&self, values: &[f64]) -> Result<LuFactors, LinearError> {
        let mat = SparseColMatRef::new(self.pattern.as_ref(), values);
        let lu = Lu::try_new_with_symbolic(self.symbolic.clone(), mat).map_err(|e| match e {
            faer::sparse::linalg::LuError::SymbolicSingular { index } => {
                LinearError::StructurallySingular { index }
            }
            other => LinearError::Backend(format!("{other:?}")),
        })?;
        Ok(LuFactors {
            lu,
            n: self.pattern.nrows(),
        })
    }
}

impl LuFactors {
    /// Solves `A x = b` in place (`rhs` holds `b` on entry and `x` on exit).
    /// Fails if the result is not finite, which signals a (numerically)
    /// singular matrix: faer's sparse LU does not report zero pivots itself.
    pub fn solve_in_place(&self, rhs: &mut [f64]) -> Result<(), LinearError> {
        assert_eq!(rhs.len(), self.n, "right-hand side has wrong length");
        let mat = faer::MatMut::from_column_major_slice_mut(rhs, self.n, 1);
        self.lu.solve_in_place(mat);
        if rhs.iter().all(|v| v.is_finite()) {
            Ok(())
        } else {
            Err(LinearError::NumericallySingular)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csr_sums_duplicates_and_sorts() {
        let m = Csr::from_triplets(
            2,
            3,
            vec![(1, 2, 1.0), (0, 1, 2.0), (1, 2, 3.0), (1, 0, -1.0)],
        );
        assert_eq!(m.nnz(), 3);
        assert_eq!(m.get(1, 2), Some(&4.0));
        assert_eq!(m.get(0, 1), Some(&2.0));
        assert_eq!(m.get(0, 0), None);
        assert_eq!(m.col(m.row_range(1).start), 0);
    }

    #[test]
    fn lu_solves_small_nonsymmetric_system_and_reuses_symbolic() {
        // A = [[4, 1, 0], [2, 5, 1], [0, 3, 6]]
        let coords = [(0, 0), (0, 1), (1, 0), (1, 1), (1, 2), (2, 1), (2, 2)];
        let vals_by_coord = [4.0, 1.0, 2.0, 5.0, 1.0, 3.0, 6.0];
        let (pattern, pos) = CscPattern::from_coordinates(3, &coords);
        let mut values = vec![0.0; pattern.nnz()];
        for (k, v) in vals_by_coord.iter().enumerate() {
            values[pos[k]] = *v;
        }
        let lu = SparseLu::analyze(&pattern).unwrap();
        let f = lu.factor(&values).unwrap();
        // x = [1, 2, 3] => b = A x = [6, 15, 24]
        let mut b = vec![6.0, 15.0, 24.0];
        f.solve_in_place(&mut b).unwrap();
        for (x, e) in b.iter().zip([1.0, 2.0, 3.0]) {
            assert!((x - e).abs() < 1e-13, "{b:?}");
        }
        // Same pattern, different values (2A): reuse the symbolic analysis.
        let doubled: Vec<f64> = values.iter().map(|v| 2.0 * v).collect();
        let f2 = lu.factor(&doubled).unwrap();
        let mut b2 = vec![6.0, 15.0, 24.0];
        f2.solve_in_place(&mut b2).unwrap();
        for (x, e) in b2.iter().zip([0.5, 1.0, 1.5]) {
            assert!((x - e).abs() < 1e-13);
        }
    }

    #[test]
    fn singular_matrix_is_reported() {
        // [[1, 1], [1, 1]] is numerically singular.
        let (pattern, _) = CscPattern::from_coordinates(2, &[(0, 0), (0, 1), (1, 0), (1, 1)]);
        let lu = SparseLu::analyze(&pattern).unwrap();
        let result = lu
            .factor(&[1.0, 1.0, 1.0, 1.0])
            .and_then(|f| f.solve_in_place(&mut [1.0, 2.0]));
        assert!(result.is_err(), "{result:?}");
    }
}
