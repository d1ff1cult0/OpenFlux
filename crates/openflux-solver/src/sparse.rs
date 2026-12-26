//! Sparse matrix storage: compressed rows ([`Csr`]) for the complex bus
//! admittance matrix, and the compressed-column pattern ([`CscPattern`]) of the
//! real matrices that [`crate::lu`] factorizes.

use core::ops::AddAssign;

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
    /// Mutable value at storage position `p`.
    #[inline]
    pub(crate) fn value_mut(&mut self, p: usize) -> &mut T {
        &mut self.values[p]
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
/// the layout [`crate::lu`] factorizes.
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
        // Two stable counting sorts, by row and then by column.
        let mut row_ptr = vec![0usize; n + 1];
        let mut col_ptr = vec![0usize; n + 1];
        for &(r, c) in coords {
            assert!(
                r < n && c < n,
                "coordinate ({r}, {c}) out of bounds for {n}x{n}"
            );
            row_ptr[r + 1] += 1;
            col_ptr[c + 1] += 1;
        }
        for i in 0..n {
            row_ptr[i + 1] += row_ptr[i];
            col_ptr[i + 1] += col_ptr[i];
        }
        let mut by_row = vec![0usize; coords.len()];
        for (k, &(r, _)) in coords.iter().enumerate() {
            by_row[row_ptr[r]] = k;
            row_ptr[r] += 1;
        }
        let mut next = col_ptr.clone();
        let mut row_idx = vec![0usize; coords.len()];
        let mut position = vec![0usize; coords.len()];
        for k in by_row {
            let (r, c) = coords[k];
            let pos = next[c];
            assert!(
                pos == col_ptr[c] || row_idx[pos - 1] != r,
                "duplicate coordinate ({r}, {c})"
            );
            next[c] += 1;
            row_idx[pos] = r;
            position[k] = pos;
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
    /// Start of each column in [`Self::row_idx`], and the end of the last.
    pub fn col_ptr(&self) -> &[usize] {
        &self.col_ptr
    }
    /// Row of every entry, ascending in each column.
    pub fn row_idx(&self) -> &[usize] {
        &self.row_idx
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lu::SparseLu;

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
