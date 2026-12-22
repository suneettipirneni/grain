// Benchmark only. Parse exactly the parameterized row-selection SQL emitted
// by ffi.mjs. Columns stay in the JS host for a fair transport comparison.
use grain_aql::{Direction, Predicate, Query};
use std::cell::RefCell;

#[link(wasm_import_module = "aql")]
unsafe extern "C" {
    fn expected(col: usize) -> u32;
    fn cell(row: u32, field: u32) -> u32;
    fn cmp(a: u32, b: u32, field: u32) -> i32;
    fn emit(row: u32);
    fn probe(a: u32, b: u32) -> u32;
}

fn field(s: &str) -> u32 {
    match s {
        "name" => 0,
        "kind" => 1,
        "visibility" => 2,
        "release" => 3,
        "id" => 4,
        _ => panic!("unknown column"),
    }
}

#[derive(Default)]
struct Plan {
    filters: Vec<(u32, bool)>,
    order: Option<(u32, Direction)>,
}

fn parse(sql: &str) -> Plan {
    let sql = sql
        .strip_prefix("SELECT rowid FROM candidates")
        .unwrap()
        .strip_suffix(" LIMIT ?")
        .unwrap();
    let mut plan = Plan::default();
    let filters = if let Some((rest, order)) = sql.split_once(" ORDER BY ") {
        let (col, dir) = order.split_once(' ').unwrap();
        plan.order = Some((
            field(col),
            match dir {
                "ASC" => Direction::Ascending,
                "DESC" => Direction::Descending,
                _ => panic!(),
            },
        ));
        rest
    } else {
        sql
    };
    if !filters.is_empty() {
        for clause in filters.strip_prefix(" WHERE ").unwrap().split(" AND ") {
            let (col, op) = clause.split_once(' ').unwrap();
            plan.filters.push((
                field(col),
                match op {
                    "= ?" => false,
                    "<> ?" => true,
                    _ => panic!(),
                },
            ));
        }
    }
    plan
}

thread_local! {
    static INPUT: RefCell<[u8;1024]> = const {RefCell::new([0;1024])};
    static PLAN: RefCell<Plan> = RefCell::default();
}

#[unsafe(no_mangle)]
pub extern "C" fn buffer() -> *mut u8 {
    INPUT.with(|input| input.borrow_mut().as_mut_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn prepare(len: usize) {
    let plan = INPUT.with(|bytes| parse(std::str::from_utf8(&bytes.borrow()[..len]).unwrap()));
    PLAN.with(|current| current.replace(plan));
}

#[unsafe(no_mangle)]
pub extern "C" fn run_sql(rows: u32, limit: usize) {
    PLAN.with_borrow(|plan| {
        // SAFETY: all imports use scalar values bounded by the generated plan.
        unsafe {
            let predicates = plan
                .filters
                .iter()
                .enumerate()
                .map(|(c, (_, negated))| {
                    if *negated {
                        Predicate::NotEqual(expected(c))
                    } else {
                        Predicate::Equal(expected(c))
                    }
                })
                .collect();
            Query {
                predicates,
                order: plan.order.map(|(_, d)| d),
                limit,
            }
            .execute(
                rows,
                |r, c| cell(r, plan.filters[c].0),
                |a, b| cmp(a, b, plan.order.unwrap().0).cmp(&0),
                |r| emit(r),
            );
        }
    });
}

// One dependent two-integer callback per iteration versus a local add.
#[unsafe(no_mangle)]
pub extern "C" fn loop_cost(n: u32, host: bool) -> u32 {
    let mut sum = 0u32;
    for i in 0..n {
        sum = if host {
            // SAFETY: scalar-only callback.
            unsafe { probe(sum, i) }
        } else {
            std::hint::black_box(sum.wrapping_add(i))
        };
    }
    sum
}
