//! Strongly typed element identifiers.
//!
//! Every identifier is a dense, zero-based index into the corresponding element
//! list of one [`Network`](crate::Network). Distinct types make it a compile
//! error to index the bus list with a branch identifier, which is an easy
//! mistake when all indices are plain `usize`.
//!
//! These indices are *internal*. The user-facing bus number from a case file is
//! [`Bus::external_id`](crate::Bus::external_id), which need not be dense or
//! ordered (MATPOWER case300, for example, numbers its buses up to 9533).

use core::fmt;

macro_rules! define_id {
    ($(#[$meta:meta])* $name:ident, $prefix:literal) => {
        $(#[$meta])*
        #[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub struct $name(u32);

        impl $name {
            /// Creates an identifier from a dense zero-based index.
            ///
            /// # Panics
            /// Panics if `index` does not fit in `u32` (more than ~4·10⁹ elements).
            #[inline]
            pub fn new(index: usize) -> Self {
                Self(u32::try_from(index).expect(concat!($prefix, " index overflows u32")))
            }

            /// Returns the dense zero-based index.
            #[inline]
            pub fn index(self) -> usize {
                self.0 as usize
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, concat!($prefix, "#{}"), self.0)
            }
        }
    };
}

define_id!(
    /// Index of a [`Bus`](crate::Bus) in a [`Network`](crate::Network).
    BusId,
    "bus"
);
define_id!(
    /// Index of a [`Branch`](crate::Branch) in a [`Network`](crate::Network).
    BranchId,
    "branch"
);
define_id!(
    /// Index of a [`Generator`](crate::Generator) in a [`Network`](crate::Network).
    GenId,
    "gen"
);
define_id!(
    /// Index of a [`Load`](crate::Load) in a [`Network`](crate::Network).
    LoadId,
    "load"
);
define_id!(
    /// Index of a [`Shunt`](crate::Shunt) in a [`Network`](crate::Network).
    ShuntId,
    "shunt"
);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_display() {
        let id = BusId::new(42);
        assert_eq!(id.index(), 42);
        assert_eq!(id.to_string(), "bus#42");
        assert_eq!(BranchId::new(3).to_string(), "branch#3");
    }
}
