// Compare the same AQL row selection in JS, the original Wasm bridge and a
// generated SQL subset. SQL identifiers are fixed, all values remain bindings.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { select, symbols as s, membersOf, eq, asc, Visibility, Kind } from "@graindoc/crawler/aql";
import { indexPackage } from "../src/index.mjs";
import { createConnection } from "../src/connection.mjs";
import { createExecutor } from "./wasm.mjs";
import { execute } from "../src/execute.mjs";

const target = "wasm32-unknown-unknown";
assert.equal(process.argv.length, 4, "Pass the discord.js and discord-api-types models in order");
const out = resolve(process.env.CARGO_TARGET_DIR ?? "../../target", target, "release");
const lib = resolve(out, "libgrain_aql.rlib");
const probeFile = resolve(out, "aql_probe.wasm");
execFileSync(
  "cargo",
  [
    "rustc",
    "--locked",
    "-p",
    "grain-aql",
    "--release",
    "--target",
    target,
    "--",
    "-Cstrip=symbols",
    "-Copt-level=z",
    "-Clink-arg=-zstack-size=65536",
  ],
  { stdio: "inherit" },
);
execFileSync("rustc", [
  "--edition=2024",
  "--target",
  target,
  "--crate-type=cdylib",
  "-Copt-level=z",
  "-Cstrip=symbols",
  "-Clink-arg=-zstack-size=65536",
  "--extern",
  "grain_aql=" + lib,
  "bench/sql.rs",
  "-o",
  probeFile,
]);
const probe = new WebAssembly.Module(readFileSync(probeFile));
const original = new WebAssembly.Module(readFileSync(resolve(out, "grain_aql.wasm")));
const columns = ["name", "kind", "visibility", "release", "id"];
const encoder = new TextEncoder();
function compile({ filters, order }) {
  let sql = "SELECT rowid FROM candidates";
  if (filters.length)
    sql +=
      " WHERE " +
      filters.map(({ column, negate }) => column.key + (negate ? " <> ?" : " = ?")).join(" AND ");
  if (order) sql += " ORDER BY " + order.column.key + (order.direction === 1 ? " ASC" : " DESC");
  return sql + " LIMIT ?";
}

function sqlExecutor(plan, reuse) {
  return createExecutor(({ aql }, scan) => {
    const wasm = new WebAssembly.Instance(probe, {
      aql: {
        ...aql,
        cell(row, col) {
          const state = scan();
          return state.token(state.rows[row][columns[col]]);
        },
        cmp(a, b, col) {
          const rows = scan().rows,
            key = columns[col];
          const x = rows[a][key],
            y = rows[b][key];
          return x === y ? 0 : x < y ? -1 : 1;
        },
        probe: (x, y) => x + y,
      },
    }).exports;
    const offset = wasm.buffer();
    function prepare() {
      const bytes = encoder.encode(compile(plan));
      if (bytes.length > 1024) throw Error("SQL exceeds benchmark buffer");
      new Uint8Array(wasm.memory.buffer, offset, bytes.length).set(bytes);
      wasm.prepare(bytes.length);
    }
    if (reuse) prepare();
    return {
      exports: {
        execute(rows, _filters, _order, limit) {
          if (!reuse) prepare();
          wasm.run_sql(rows, limit);
        },
      },
    };
  });
}
const now = () => performance.now();
const median = (values) => +values.sort((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(3);
function ffiCost() {
  const noop = () => 0;
  const wasm = new WebAssembly.Instance(probe, {
    aql: {
      probe: (a, b) => a + b,
      expected: noop,
      negated: noop,
      cell: noop,
      cmp: noop,
      value: noop,
      compare: noop,
      emit: noop,
    },
  }).exports;
  const delta = [],
    n = 500000;
  for (let i = -3; i < 11; i++) {
    const t = now(),
      a = wasm.loop_cost(n, false),
      t1 = now(),
      b = wasm.loop_cost(n, true),
      t2 = now();
    assert.equal(a, b);
    if (i >= 0) delta.push(((t2 - t1 - (t1 - t)) * 1e6) / n);
  }
  console.log("incremental ns / two-integer Wasm-to-JS callback", median(delta));
}

// Keep all host callbacks and per-scan dictionary work but drive the same
// unordered loop from JS. This control does not include Wasm transitions.
function tokensOnly() {
  return createExecutor(({ aql }) => ({
    exports: {
      execute(rows, columns, order, limit) {
        assert.equal(order, 0);
        const expected = Array.from({ length: columns }, (_, i) => aql.expected(i));
        const negate = expected.map((_, i) => Boolean(aql.negated(i)));
        outer: for (let row = 0; row < rows && limit > 0; row++) {
          for (let c = 0; c < columns; c++) {
            if ((aql.value(row, c) === expected[c]) === negate[c]) continue outer;
          }
          aql.emit(row);
          limit--;
        }
      },
    },
  }));
}

function counts(run) {
  const calls = {};
  const counted = createExecutor(
    ({ aql }) =>
      new WebAssembly.Instance(original, {
        aql: Object.fromEntries(
          Object.entries(aql).map(([key, fn]) => [
            key,
            (...args) => {
              calls[key] = (calls[key] ?? 0) + 1;
              return fn(...args);
            },
          ]),
        ),
      }),
  );
  run(counted);
  return calls;
}
async function measure(view, label, q, iterations) {
  const { plan } = q;
  const source = plan.owner
    ? view.membersOf(view.resolve(plan.owner.path, plan.owner.options).id)
    : view.meta.symbols;
  const run = (fn) => fn(source, plan, plan.count ?? Infinity);
  const factories = {
    js: () => execute,
    wasm: () => createExecutor((imports) => new WebAssembly.Instance(original, imports)),
    sql: () => sqlExecutor(plan, false),
    prepared: () => sqlExecutor(plan, true),
  };
  if (!plan.order) factories.tokens = tokensOnly;
  const cases = [];
  let expected;
  for (const [key, make] of Object.entries(factories)) {
    const fn = make(),
      db = createConnection(make());
    db.attach(view);
    const result = await db.all(q);
    expected ??= result;
    assert.deepEqual(result, expected);
    assert.deepEqual(
      run(fn).map((r) => r.id),
      run(execute).map((r) => r.id),
    );
    cases.push({ key, fn, db, raw: [], total: [] });
  }
  let sink = 0;
  for (let i = -4; i < 11; i++) {
    cases.push(cases.shift());
    for (const { fn, db, raw, total } of cases) {
      const a = now();
      for (let j = 0; j < iterations; j++) sink += run(fn).length;
      const b = now();
      for (let j = 0; j < iterations; j++) sink += (await db.all(q)).length;
      const c = now();
      if (i >= 0) {
        raw.push(((b - a) * 1e3) / iterations);
        total.push(((c - b) * 1e3) / iterations);
      }
    }
  }
  assert.ok(sink);
  console.log(label, source.length, expected.length, counts(run));
  for (const { key, db, raw, total } of cases) {
    console.log(key, median(raw), median(total));
    db.close();
  }
}
console.log(process.version, process.platform, process.arch, "median microseconds: selection, db.all");
ffiCost();
for (const [i, path] of process.argv.slice(2).entries()) {
  const [pkg] = JSON.parse(readFileSync(path, "utf8")).packages;
  const rows = new Map(pkg.symbols.map(row => [row.id, row]));
  const view = indexPackage(pkg, id => rows.get(id));
  const name = i ? "APIUser" : "Client";
  const kind = i ? Kind.Property : Kind.Method;
  console.log(view.meta.id);
  const members = select({ name: s.name, signature: s.signature })
    .from(membersOf(name, i ? { entryPoint: { path: "./v10" } } : undefined))
    .where(eq(s.visibility, Visibility.Public), eq(s.kind, kind));
  await measure(view, "members", members, 500);
  await measure(view, "by name", select({ id: s.id }).from(s).where(eq(s.name, name)), 12);
  await measure(
    view,
    "sorted",
    select({ id: s.id }).from(s).where(eq(s.kind, kind)).orderBy(asc(s.name)).limit(10),
    8,
  );
}
