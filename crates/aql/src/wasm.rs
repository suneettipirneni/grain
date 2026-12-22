use super::*;

// Scalar imports keep strings and declaration payloads in the host. No pointers
// or borrowed Rust memory cross the ABI.
#[link(wasm_import_module = "aql")]
unsafe extern "C" {
    fn expected(col: usize) -> u32;
    fn negated(col: usize) -> i32;
    fn value(row: u32, col: usize) -> u32;
    fn compare(a: u32, b: u32) -> i32;
    fn emit(row: u32);
}

#[unsafe(no_mangle)]
pub extern "C" fn execute(rows: u32, columns: usize, order: i32, limit: usize) {
    let query = Query {
        predicates: (0..columns)
            .map(|col| {
                // SAFETY: the host provides scalar imports for each plan column.
                unsafe {
                    if negated(col) == 0 {
                        Predicate::Equal(expected(col))
                    } else {
                        Predicate::NotEqual(expected(col))
                    }
                }
            })
            .collect(),
        order: match order {
            1 => Some(Direction::Ascending),
            -1 => Some(Direction::Descending),
            _ => None,
        },
        limit,
    };
    // SAFETY: execute visits only source row and predicate indices in range.
    unsafe {
        query.execute(
            rows,
            |r, c| value(r, c),
            |a, b| compare(a, b).cmp(&0),
            |r| emit(r),
        );
    }
}
