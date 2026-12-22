//! AQL row selection. The host owns the index and projects the returned row IDs.
//! Columns can intern values for equality and supply their own text collation.
use std::cmp::Ordering;

#[derive(Clone, Copy)]
pub enum Direction {
    Ascending,
    Descending,
}

#[derive(Clone, Copy)]
pub enum Predicate {
    Equal(u32),
    NotEqual(u32),
}

pub struct Query {
    pub predicates: Vec<Predicate>,
    pub order: Option<Direction>,
    pub limit: usize,
}

impl Query {
    /// Column positions follow predicate order. A scan without ordering can stop
    /// at the limit without reading the remainder of the source.
    pub fn execute(
        &self,
        rows: u32,
        mut value: impl FnMut(u32, usize) -> u32,
        mut compare: impl FnMut(u32, u32) -> Ordering,
        mut emit: impl FnMut(u32),
    ) {
        if self.limit == 0 {
            return;
        }
        let matches = (0..rows).filter(|&row| {
            self.predicates.iter().enumerate().all(|(col, test)| {
                let actual = value(row, col);
                match test {
                    Predicate::Equal(expected) => actual == *expected,
                    Predicate::NotEqual(expected) => actual != *expected,
                }
            })
        });
        let Some(order) = self.order else {
            matches.take(self.limit).for_each(emit);
            return;
        };
        let mut ids: Vec<_> = matches.collect();
        // Preserve source order on ties, including descending scans.
        ids.sort_unstable_by(|&a, &b| {
            let key = match order {
                Direction::Ascending => compare(a, b),
                Direction::Descending => compare(b, a),
            };
            key.then(a.cmp(&b))
        });
        for row in ids.into_iter().take(self.limit) {
            emit(row);
        }
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_before_sorting_and_limiting() {
        let table = [[1, 2], [1, 0], [0, 2], [1, 3], [1, 2]];
        let q = Query {
            predicates: vec![Predicate::Equal(1), Predicate::NotEqual(0)],
            order: Some(Direction::Descending),
            limit: 2,
        };
        let mut result = vec![];
        q.execute(
            5,
            |r, c| table[r as usize][c],
            |a, b| table[a as usize][1].cmp(&table[b as usize][1]),
            |r| result.push(r),
        );
        assert_eq!(result, [3, 0]);
    }

    #[test]
    fn unordered_limit_stops_reading() {
        let q = Query {
            predicates: vec![Predicate::Equal(1)],
            order: None,
            limit: 1,
        };
        q.execute(
            100,
            |r, _| {
                assert!(r <= 1);
                r
            },
            |_, _| unreachable!(),
            |r| assert_eq!(r, 1),
        );
    }
}
