import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Declaration, Visibility, eq, select } from "@graindoc/crawler/aql";
import { sqlite } from "@graindoc/client/sqlite";
import { serveQueries, remote } from "@graindoc/client/remote";
import { createSession } from "@graindoc/client/session";

const spec = "cargo:demo@1.0.0";
const point = { path: "./features", conditions: ["node", "import"] };
const model = (entry = point) => {
  function row(id, parent, extra = {}) {
    return {
      id,
      parent,
      path: parent ? [parent, id] : [id],
      name: id,
      kind: parent ? "method" : "struct",
      visibility: "public",
      release: "public",
      signature: { text: id },
      documentation: { summary: "summary", markdown: "markdown" },
      ...extra,
    };
  }
  const symbols = [
    row("module", undefined, { visibility: "private" }),
    row("Owner", "module"),
    row("first", "Owner", {
      source: { file: "src/lib.rs", start: [12, 1], end: [12, 16] },
      signature: {
        text: "é → Owner",
        excerpt_references: [{ spelling: "Owner", span: [7, 12], reference: { target: "Owner" } }],
        result_type: { text: "Owner" },
      },
    }),
    row("other", "Owner"),
    row("private", "Owner", { visibility: "private" }),
    row("hidden", "Owner", { hidden: true }),
    row("inside", "hidden"),
    row("internal", "Owner", { release: "internal" }),
    row("protected", "Owner", { visibility: "protected" }),
    row("unlisted"),
    row("computed", "unlisted"),
    row("c1", "c2"),
    row("c2", "c1"),
  ];
  const exports = ["Public", "Alias"].map((name) => ({
    path: [name],
    entry_point: entry,
    target: { target: "Owner" },
  }));
  return {
    format_version: 1,
    packages: [
      { id: { ecosystem: "cargo", name: "demo", version: "1.0.0" }, language: "rust", symbols, exports },
    ],
  };
};

test("ID selections preserve slots and linked spelling while aliases remain a set", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  await db.save(model());
  db.pin("release", [spec]);
  const rd = db.snapshot("release");
  const api = rd.package(spec, point);
  const ids = [
    "first",
    "missing",
    "Owner",
    "first",
    "private",
    "hidden",
    "inside",
    "internal",
    "protected",
    "c1",
    "module",
  ];
  const query = api.declarations.where({ ids }).select({
    id: true,
    signature: { text: true, excerpt_references: true, result_type: true },
    source: { start: true },
  });
  ids.reverse();
  const rows = await rd.all(query);
  assert.deepEqual(
    rows.map((row) => row?.id ?? null),
    ["first", null, "Owner", "first", null, null, null, null, null, null, null],
  );
  const { signature, source } = rows[0];
  const [ref] = signature.excerpt_references;
  assert.equal(
    Buffer.from(signature.text)
      .subarray(...ref.span)
      .toString(),
    "Owner",
  );
  assert.deepEqual(signature.result_type, { text: "Owner" });
  assert.deepEqual(source, { start: [12, 1] });
  assert.deepEqual(
    await rd.all(
      api.exports
        .where({ ids: ["Owner", "Owner", "first"] })
        .select({ path: true, conditions: true, declarations: { id: true } }),
    ),
    ["Public", "Alias"].map((name) => ({
      path: [name],
      conditions: ["import", "node"],
      declarations: [{ id: "Owner" }],
    })),
  );
  assert.deepEqual(
    await rd.all(
      api.declarations.where({ parent: ["Owner", "Owner", "unlisted", "hidden"] }).select({ id: true }),
    ),
    [{ id: "first" }, { id: "other" }, { id: "computed" }],
  );
  for (const filter of [{ ids: [] }, { parent: [] }])
    assert.deepEqual(await rd.all(api.declarations.where(filter).select({ id: true })), []);
  assert.deepEqual(await rd.all(api.exports.where({ ids: [] }).select({ path: true })), []);
  assert.deepEqual(
    await rd.all(
      rd
        .package(spec)
        .declarations.where({ ids: ["Owner", "computed"] })
        .select({ id: true }),
    ),
    [null, null],
  );
  const wrong = rd.package(spec, { path: point.path, conditions: [] });
  assert.deepEqual(await rd.all(wrong.declarations.where({ parent: "Owner" }).select({ id: true })), []);
  assert.deepEqual(
    await rd.all(wrong.declarations.where({ ids: ["first", "computed"] }).select({ id: true })),
    [null, null],
  );
  const serve = serveQueries(rd, { preview: query });
  const endpoint = remote("https://test.invalid/", { preview: query }, (url) => serve(new Request(url)));
  const session = createSession(endpoint);
  assert.deepEqual(await session.preload(query), JSON.parse(JSON.stringify(rows)));
  assert.throws(() => api.declarations.where({ ids: ["x"], parent: "y" }), /one declaration filter/);
  assert.throws(() => api.declarations.where({ ids: [1] }), /declaration IDs/);
  assert.throws(() => api.declarations.where({ ids: ["x"] }).select({ body: true }), /Unknown/);
  await assert.rejects(
    rd.all({ ...query, fields: { declarations: { signature: { bad: true } } } }),
    /Unknown/,
  );
});

test("a public signature keeps its internal reference without making the target public", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  const input = model();
  const pkg = input.packages[0];
  pkg.exports.push({ path: ["Internal"], entry_point: point, target: { target: "internal" } });
  const signature = {
    text: "Internal",
    excerpt_references: [{ spelling: "Internal", span: [0, 8], reference: { target: "internal" } }],
  };
  pkg.symbols.find((row) => row.id === "first").signature = signature;
  await db.save(input);
  const visible = select(Declaration).where(eq(Declaration.visibility, Visibility.Public));
  const rows = await db.all(visible);
  assert.equal(rows.find((row) => row.id === "internal").release, "internal");

  const api = db.package(spec, point);
  const linked = { text: true, excerpt_references: true };
  const ids = ["first", "internal"];
  assert.deepEqual(await db.all(api.declarations.where({ ids }).select({ signature: linked })), [
    { signature },
    null,
  ]);
  assert.deepEqual(await db.all(api.exports.where({ ids }).select({ path: true })), []);
  const children = await db.all(api.declarations.where({ parent: "Owner" }).select({ id: true }));
  assert.deepEqual(children, [{ id: "first" }, { id: "other" }]);
});

test("pins isolate conditional copies, missing slots do not hide ambiguity", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  await db.save(model());
  db.pin("first", [spec]);
  const second = { path: point.path, conditions: ["require"] };
  const variant = model(second);
  variant.packages[0].symbols = variant.packages[0].symbols.filter((row) => row.parent !== "unlisted");
  await db.save(variant);
  await assert.rejects(
    db.all(db.package(spec, point.path).declarations.where({ parent: "unlisted" }).select({ id: true })),
    /Ambiguous/,
  );
  const release = db.package(spec, point.path);
  const byName = release.declarations.where({ name: "Owner" }).select({ children: { id: true } });
  await assert.rejects(db.all(byName), /Ambiguous/);
  assert.deepEqual(await db.snapshot("first").all(byName), [{ children: [{ id: "first" }, { id: "other" }] }]);
  const q = release.declarations.where({ ids: ["first"] }).select({ name: true });
  await assert.rejects(db.all(q), /Ambiguous/);
  await assert.rejects(
    db.all(release.declarations.where({ parent: "Owner" }).select({ id: true })),
    /Ambiguous/,
  );
  assert.deepEqual(await db.snapshot("first").all(q), [{ name: "first" }]);
  assert.deepEqual(
    await db.all(
      db
        .package(spec, second)
        .declarations.where({ ids: ["first"] })
        .select({ name: true }),
    ),
    [{ name: "first" }],
  );
  assert.deepEqual(await db.snapshot("first").all(db.package(spec).select({ entries: true })), [
    { entries: [{ path: point.path, conditions: ["import", "node"] }] },
  ]);
  assert.deepEqual(
    await db.all(db.package(spec, { path: point.path, conditions: [] }).select({ entries: true })),
    [],
  );
});

test("an explicit child route cannot borrow its owner's conditions", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  const input = model();
  input.packages[0].exports.push({
    path: ["Second"],
    entry_point: { path: "." },
    target: { target: "other" },
  });
  await db.save(input);
  const api = db.package(spec, point);
  assert.deepEqual(await db.all(api.declarations.where({ parent: "Owner" }).select({ id: true })), [
    { id: "first" },
  ]);
  assert.deepEqual(
    await db.all(api.declarations.where({ ids: ["other", "first", "computed"] }).select({ id: true })),
    [null, { id: "first" }, null],
  );
  assert.deepEqual(
    await db.all(
      db
        .package(spec)
        .declarations.where({ ids: ["other"] })
        .select({ id: true }),
    ),
    [{ id: "other" }],
  );
});

test("indexed reads avoid navigation, handle large ID sets and accept old read-only files", async (t) => {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  const plans = [];
  const db = await sqlite({
    exec: (text) => sql.exec(text),
    prepare(text) {
      const stmt = sql.prepare(text);
      return {
        run: stmt.run.bind(stmt),
        get: stmt.get.bind(stmt),
        all(...args) {
          plans.push(
            sql
              .prepare("EXPLAIN QUERY PLAN " + text)
              .all(...args)
              .map((row) => row.detail)
              .join("\n"),
          );
          return stmt.all(...args);
        },
      };
    },
  });
  const input = model();
  input.packages[0].extensions = {
    "grain.npm": { entry: "./features", points: [{ path: "." }], dependencies: {}, details: {} },
  };
  await db.save(input);
  const info = await db.all(db.package(spec).select({ id: true, entries: true, metadata: true }));
  assert.deepEqual(info[0].id, input.packages[0].id);
  assert.deepEqual(info[0].entries, [{ path: point.path, conditions: ["import", "node"] }]);
  assert.deepEqual(info[0].metadata, input.packages[0].extensions["grain.npm"]);
  assert.match(plans.at(-1), /grain_v1_package_info/);
  // The projection must still work when no navigation is available to the crawler.
  sql.exec("UPDATE grain_v1_packages SET navigation='{}'");
  const api = db.package(spec, point);
  const byParent = api.declarations.where({ parent: "Owner" }).select({ id: true });
  const rows = await db.all(byParent);
  assert.equal(rows.length, 2);
  assert.match(plans.at(-1), /grain_v1_owners.*<expr>=/);
  const ids = Array.from({ length: 2048 }, (_, i) => (i === 2 ? "Owner" : "missing" + i));
  const result = await db.all(api.declarations.where({ ids }).select({ id: true }));
  assert.equal(result.length, 2048);
  assert.equal(result[2].id, "Owner");
  assert.match(plans.at(-1), /grain_v1_declaration_routes/);
  const routes = api.exports
    .where({ ids })
    .select({ path: true, declarations: { path: true, parent: true } });
  assert.equal((await db.all(routes)).length, 2);
  assert.match(plans.at(-1), /grain_v1_summaries/);
  assert.match(plans.at(-1), /grain_v1_declaration_routes.*declaration=/);
  assert.deepEqual(await db.all(api.select({ entries: true, language: true })), [
    { entries: [{ path: point.path, conditions: ["import", "node"] }], language: "rust" },
  ]);
  assert.match(plans.at(-1), /grain_v1_package_info/);
  db.close();
  sql.exec(
    "DROP INDEX grain_v1_names; DROP INDEX grain_v1_owners; DROP INDEX grain_v1_declaration_routes; DROP INDEX grain_v1_summaries; DROP INDEX grain_v1_package_info",
  );
  const legacy = await sqlite(sql, { readOnly: true });
  assert.deepEqual(await legacy.all(byParent), rows);
  const byName = api.declarations.where({ name: "Owner" }).select({ children: { id: true } });
  assert.deepEqual(await legacy.all(byName), [{ children: rows }]);
  assert.equal((await legacy.all(routes)).length, 2);
  legacy.close();
});

test("selecting children by name returns only requested fields across snapshots and remote reads", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  const input = model();
  const symbols = input.packages[0].symbols;
  symbols.find((row) => row.id === "Owner").signature.references = [{ target: "first" }];
  for (const row of symbols) {
    if (["first", "other", "internal", "hidden"].includes(row.id)) row.name = "repeat";
  }
  await db.save(input);
  db.pin("release", [spec]);
  const reader = db.snapshot("release");
  const api = reader.package(spec, point);
  const query = api.declarations.where({ name: "Owner" }).select({
    name: true,
    signature: { text: true, references: true },
    children: { id: true, children: { kind: true } },
  });
  const expected = [
    {
      name: "Owner",
      signature: { text: "Owner", references: [{ target: "first" }] },
      children: [
        { id: "first", children: [] },
        { id: "other", children: [] },
      ],
    },
  ];
  assert.deepEqual(await reader.all(query), expected);
  const server = serveQueries(reader, { query });
  let calls = 0;
  const endpoint = remote("https://test.invalid/", { query }, (url) => {
    calls++;
    return server(new Request(url));
  });
  const session = createSession(endpoint);
  assert.deepEqual(await session.preload(query), expected);
  assert.deepEqual(createSession(endpoint, session.dehydrate()).read(query), expected);
  const wider = api.declarations.where({ name: "Owner" }).select({ children: { signature: { text: true } } });
  await assert.rejects(endpoint.all(wider), /Unregistered/);
  assert.equal(calls, 1);

  for (const name of ["Alias", "owner", "missing", "inside", "c1"])
    assert.deepEqual(await reader.all(api.declarations.where({ name }).select({ id: true })), []);
  assert.deepEqual(await reader.all(api.declarations.where({ name: "repeat" }).select({ id: true })), [
    { id: "first" },
    { id: "other" },
  ]);
  const roots = api.declarations.where({ ids: ["unlisted", "missing", "unlisted"] });
  const tree = { children: [{ name: "computed" }] };
  assert.deepEqual(await reader.all(roots.select({ children: { name: true } })), [tree, null, tree]);
  const named = api.declarations.where({ name: "Owner" });
  assert.throws(() => named.select({ children: true }), /Select at least/);
  assert.throws(() => named.select({ children: { invalid: true } }), /Unknown field/);
  assert.throws(() => api.declarations.where({ name: "" }), /declaration name/);
  assert.throws(() => api.declarations.where({ name: "Owner", ids: [] }), /Expected/);
  const cycle = {};
  cycle.children = cycle;
  assert.throws(() => named.select(cycle), /Cyclic/);
});

test("nested children follow their export's branch, including explicit empty conditions", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  const input = model();
  const routes = input.packages[0].exports;
  const bare = { path: point.path, conditions: [] };
  routes.push(
    { path: ["Public"], entry_point: bare, target: { target: "Owner" } },
    { path: ["Other"], entry_point: bare, target: { target: "other" } },
    { path: ["First"], entry_point: point, target: { target: "first" } },
  );
  await db.save(input);
  const api = db.package(spec, point.path);
  const children = { id: true };
  const rows = await db.all(
    api.exports.where({ path: ["Public"] }).select({
      conditions: true,
      declarations: { children },
    }),
  );
  assert.deepEqual(rows, [
    { conditions: ["import", "node"], declarations: [{ children: [{ id: "first" }] }] },
    { conditions: [], declarations: [{ children: [{ id: "other" }] }] },
  ]);
  const byName = (entry) =>
    db.all(db.package(spec, entry).declarations.where({ name: "Owner" }).select({ children }));
  assert.deepEqual(await byName(bare), rows[1].declarations);
  assert.deepEqual(await byName(point), rows[0].declarations);
  assert.deepEqual(await byName("."), []);
});

test("each selected level uses one indexed statement for every owner together", async (t) => {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  const db = await sqlite(sql);
  const input = model();
  const symbols = input.packages[0].symbols;
  for (let i = 0; i < 48; i++) {
    const id = "group-" + i;
    symbols.push(
      { ...symbols[2], id, name: "group", parent: "Owner" },
      { ...symbols[2], id: "child-" + i, parent: id },
      { ...symbols[2], id: "leaf-" + i, parent: "child-" + i },
    );
  }
  await db.save(input);
  sql.exec("UPDATE grain_v1_packages SET navigation='{}'");
  const plans = [];
  const prepare = sql.prepare.bind(sql);
  t.mock.method(sql, "prepare", (text) => {
    const stmt = prepare(text);
    return {
      all(...params) {
        plans.push(
          prepare("EXPLAIN QUERY PLAN " + text)
            .all(...params)
            .map((row) => row.detail)
            .join("\n"),
        );
        return stmt.all(...params);
      },
    };
  });
  const named = db.package(spec, point).declarations.where({ name: "group" });
  const rows = await db.all(named.select({ children: { children: { id: true } } }));
  assert.deepEqual(
    rows,
    Array.from({ length: 48 }, (_, i) => ({
      children: [{ children: [{ id: "leaf-" + i }] }],
    })),
  );
  assert.equal(plans.length, 3);
  assert.match(plans[0], /grain_v1_names/);
  for (const plan of plans.slice(1)) assert.match(plan, /grain_v1_owners.*<expr>=/);
  await db.all(named.select({ name: true }));
  assert.equal(plans.length, 4);
  db.close();
});

test("release filters apply to individual selections, never hidden or inaccessible owners", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  const input = model();
  const pkg = input.packages[0];
  const sample = pkg.symbols.find((s) => s.id === "internal");
  for (const release of ["alpha", "beta"]) {
    pkg.symbols.push({ ...sample, id: release, name: release, path: ["Owner", release], release });
  }
  for (const target of ["internal", "alpha", "beta"]) {
    pkg.exports.push({ path: [target], entry_point: point, target: { target } });
  }
  await db.save(input);
  db.pin("snapshot", [spec]);
  const reader = db.snapshot("snapshot");
  const api = reader.package(spec, point);
  const ids = ["internal", "inside", "protected", "private", "hidden", "internal"];
  const minimumRelease = "internal";
  const narrow = api.declarations.where({ ids }).select({ id: true });
  const wider = api.declarations.where({ ids, minimumRelease }).select({ id: true });
  const full = api.declarations.where({ ids, minimumRelease }).select();
  assert.deepEqual(
    await reader.all(narrow),
    ids.map(() => null),
  );
  assert.deepEqual(await reader.all(structuredClone(full)), [sample, null, null, null, null, sample]);
  assert.deepEqual(await reader.all(wider), [{ id: "internal" }, null, null, null, null, { id: "internal" }]);
  const all = reader.package(spec, { allEntries: true });
  for (const [level, extras] of [
    ["public", []],
    ["beta", ["beta"]],
    ["alpha", ["alpha", "beta"]],
    ["internal", ["internal", "alpha", "beta"]],
  ]) {
    const policy = { minimumRelease: level };
    const routes = await reader.all(all.exports.where(policy).select({ path: true, release: true }));
    assert.deepEqual(
      routes.slice(2),
      extras.map((release) => ({ path: [release], release })),
    );
    const [owner] = await reader.all(
      api.exports
        .where({ ...policy, path: ["Alias"] })
        .select({ declarations: { symbolId: true, children: { id: true } } }),
    );
    const children = ["first", "other", ...extras].map((id) => ({ id }));
    assert.deepEqual(owner.declarations, [{ symbolId: "Owner", children }]);
    assert.deepEqual(
      await reader.all(api.declarations.where({ ...policy, parent: "Owner" }).select({ id: true })),
      children,
    );
  }
  assert.equal((await reader.all(api.exports.select({ release: true }))).length, 2);
  assert.deepEqual(
    await reader.all(api.declarations.where({ parent: "Owner", minimumRelease, limit: 1 }).select()),
    [pkg.symbols[2]],
  );
  assert.deepEqual(await reader.all(api.declarations.where({ limit: 0 }).select()), []);
  assert.throws(() => api.declarations.where({ ids, limit: 1 }), /limit/);
  assert.throws(() => api.declarations.where({ minimumRelease: "private" }), /minimumRelease/);
  assert.throws(() => api.exports.where({ minimumRelease: null }), /minimumRelease/);
  await assert.rejects(
    reader.all({ ...wider, declarations: { ids, minimumRelease: "invalid" } }),
    /minimumRelease/,
  );
  const serve = serveQueries(reader, { preview: narrow });
  const endpoint = remote("https://test.invalid/", { preview: narrow }, (url) => serve(new Request(url)));
  await assert.rejects(endpoint.all(wider), /Unregistered/);
  assert.deepEqual(
    await (await serve(new Request("https://test.invalid/?query=preview&minimumRelease=internal"))).json(),
    ids.map(() => null),
  );
});

test("allEntries preserves ID-only models and ambiguity checks precede limits", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  const empty = model();
  empty.packages[0].exports = [];
  await db.save(empty);
  const all = db.package(spec, { allEntries: true });
  assert.deepEqual(await db.get(all.select({ entries: true })), { entries: [] });
  assert.deepEqual(
    await db.all(all.declarations.where({ ids: ["computed", "inside"] }).select({ symbolId: true })),
    [{ symbolId: "computed" }, null],
  );
  assert.deepEqual(await db.all(db.package(spec).declarations.select({ id: true })), []);
  await db.save(model());
  assert.equal(
    (await db.all(all.declarations.select({ id: true }))).filter((r) => r.id === "computed").length,
    2,
  );
  await assert.rejects(
    db.all(all.declarations.where({ parent: "unlisted", limit: 1 }).select()),
    /Ambiguous/,
  );
});

test("read-only older saves recover supplemental routes in order without changing the public index", async (t) => {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  const db = await sqlite(sql);
  const input = model();
  input.packages[0].exports.splice(1, 0, {
    path: ["Preview"],
    target: { target: "internal" },
    entry_point: point,
  });
  await db.save(input);
  const api = db.package(spec, point);
  const policy = { minimumRelease: "internal" };
  const paths = api.exports.where(policy).select({ path: true, release: true });
  const actual = await db.all(paths);
  assert.equal(actual.length, 3);
  db.close();
  sql.exec(
    "DROP TABLE grain_v1_surface; DROP TABLE grain_v1_bindings; DROP TABLE grain_v1_additional_exports; UPDATE grain_v1_exports SET pos=1 WHERE pos=2; PRAGMA query_only=ON",
  );
  const legacy = await sqlite(sql, { readOnly: true });
  assert.deepEqual(await legacy.all(paths), actual);
  assert.equal((await legacy.all(api.exports.select({ path: true }))).length, 2);
  assert.deepEqual(
    await legacy.all(api.declarations.where({ ...policy, ids: ["internal"] }).select({ symbolId: true })),
    [{ symbolId: "internal" }],
  );
  assert.deepEqual(await legacy.all(api.declarations.where({ ids: ["internal"] }).select()), [null]);
  legacy.close();
});
