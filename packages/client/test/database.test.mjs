import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { sqlite } from "@graindoc/client/sqlite";
import { createSession } from "@graindoc/client/session";
import { remote, serveQueries } from "@graindoc/client/remote";
import { checkReferences, references } from "@graindoc/client/check";
import { select, Package, Declaration } from "@graindoc/crawler/aql";

const spec = "@demo/pkg@1.0.0";
function fixture(version = "1.0.0") {
  const symbols = ["login", "on", "on", "on", "secret", "gone", "X.Y"].map((name, i) => ({
    id: version + "#" + i,
    name,
    kind: "method",
    path: ["Client", name],
    hidden: i === 4,
    visibility: i === 5 ? "private" : "public",
    release: "public",
    signature: { text: name + i, parameters: [{ name: "token", type_text: "string" }] },
    documentation: { summary: "Doc", markdown: "Doc" },
    ...(i === 2 || i === 3 ? { overload: i - 1 } : {}),
  }));
  const exports = symbols.map((s) => ({ path: s.path, target: { target: s.id } }));
  exports.push({
    path: ["use"],
    entry_point: { path: "./v10", conditions: ["node", "import"] },
    target: { target: symbols[0].id },
  });
  return {
    format_version: 1,
    packages: [
      { id: { ecosystem: "npm", name: "@demo/pkg", version }, language: "typescript", symbols, exports },
    ],
  };
}

function find(db, name = "login") {
  return db
    .package(spec)
    .exports.where({ path: ["Client", name] })
    .select({
      symbolId: true,
      declarations: { signature: { text: true, parameters: { name: true } } },
    });
}

test("publication and queries are explicit, atomic, idempotent and caller owned", async (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected network access"));
  const sql = new DatabaseSync(":memory:");
  sql.exec("CREATE TABLE app(value TEXT); INSERT INTO app VALUES ('original')");
  const db = await sqlite(sql);
  assert.deepEqual(await db.all(find(db)), []);
  await db.save(fixture());
  await db.save(fixture());
  assert.equal((await db.all(select(Package))).length, 1);
  assert.equal((await db.all(select(Declaration))).length, 7);
  const rows = await db.all(find(db));
  assert.deepEqual(rows, [
    {
      symbolId: "1.0.0#0",
      declarations: [{ signature: { text: "login0", parameters: [{ name: "token" }] } }],
    },
  ]);
  for (const name of ["secret", "gone", "missing"]) assert.deepEqual(await db.all(find(db, name)), []);
  assert.equal((await db.all(find(db, "X.Y"))).length, 1);
  assert.deepEqual(
    (await db.all(find(db, "on"))).map((r) => r.declarations.length),
    [1, 2],
  );
  const query = db
    .package(spec, { path: "./v10", conditions: ["import", "node"] })
    .exports.select({ path: true });
  assert.deepEqual(await db.all(query), [{ path: ["use"] }]);
  assert.deepEqual(
    await db.all(db.package(spec, { path: "./v10", conditions: [] }).exports.select({ path: true })),
    [],
  );
  assert.throws(() => db.package(spec).exports.select({ bogus: true }), /Unknown/);
  const bad = fixture();
  bad.packages[0].symbols[0].signature.text = "conflict";
  bad.packages.unshift(fixture("2.0.0").packages[0]);
  await assert.rejects(db.save(bad), /Different content/);
  assert.equal((await db.all(select(Package))).length, 1);
  sql.exec("BEGIN");
  await db.save(fixture("3.0.0"));
  sql.exec("ROLLBACK");
  assert.equal((await db.all(select(Package))).length, 1);
  db.close();
  await assert.rejects(db.all(query), /closed/);
  assert.equal(sql.prepare("SELECT value FROM app").get().value, "original");
  sql.close();
});

test("snapshot pins share storage, isolate later writes and cannot be evicted", async () => {
  const db = await sqlite(":memory:");
  await db.save(fixture());
  assert.throws(() => db.pin("bad", [spec, "missing@1"]), /Unknown/);
  assert.throws(() => db.snapshot("bad"), /Unknown/);
  db.pin("first", [spec]);
  db.pin("second", [spec]);
  await db.save(fixture("2.0.0"));
  assert.equal((await db.snapshot("first").all(select(Package))).length, 1);
  assert.equal((await db.all(select(Package))).length, 2);
  db.unpin("first");
  assert.throws(() => db.remove(spec), /pinned/);
  db.unpin("second");
  db.remove(spec);
  assert.deepEqual(await db.all(find(db)), []);
  db.close();
});

test("only registered operations cross the remote boundary, hydrated requests reuse rows", async () => {
  const db = await sqlite(":memory:");
  await db.save(fixture());
  const query = find(db),
    ops = { login: query };
  const serve = serveQueries(db, ops);
  let calls = 0;
  const client = remote("https://test.invalid/aql", ops, (url) => {
    calls++;
    return serve(new Request(url));
  });
  const session = createSession(client);
  const [rows] = await Promise.all([session.preload(query), session.preload(find(db))]);
  assert.equal(calls, 1);
  assert.deepEqual(rows, await db.all(query));
  const hydrated = createSession(client, JSON.parse(JSON.stringify(session.dehydrate())));
  assert.deepEqual(hydrated.read(query), rows);
  assert.equal(calls, 1);
  await assert.rejects(client.all(find(db, "secret")), /Unregistered/);
  assert.equal((await serve(new Request("https://test.invalid/?query=secret"))).status, 404);
  db.close();
});

test("guide checks report the authored line and distinguish missing and ambiguous paths", async () => {
  const db = await sqlite(":memory:");
  await db.save(fixture());
  const refs = references(
    "guide.mdx",
    [
      '<ApiLink to="pkg:Client.login" />',
      '<ApiSignature to="pkg:Client.on" />',
      '<ApiLink to="pkg:Client.signIn" />',
      "~~~",
      '<ApiLink to="pkg:Client.missing" />',
      "~~~",
    ].join("\n"),
  );
  assert.equal(references("guide.mdx", '<ApiLink package="pkg" symbol="Client.login" />').length, 1);
  assert.deepEqual(
    (await checkReferences(db, refs, { pkg: spec })).map((r) => [r.line, r.status]),
    [
      [2, "ambiguous"],
      [3, "missing"],
    ],
  );
  db.close();
});

test("a session propagates read errors until cleared and keeps retries scoped", async () => {
  let count = 0;
  const session = createSession({
    async all() {
      if (++count === 1) throw Error("offline");
      return [];
    },
  });
  const db = await sqlite(":memory:");
  const query = find(db);
  await assert.rejects(session.preload(query), /offline/);
  assert.throws(() => session.read(query), /offline/);
  const retry = session.retry(query);
  assert.equal(session.retry(query), retry);
  await retry;
  assert.equal(session.retry(query), retry);
  assert.equal(count, 2);
  assert.deepEqual(session.read(query), []);
  db.close();
});

test("SQLite returns only the requested signature leaf and skips declarations for paths", async () => {
  const sql = new DatabaseSync(":memory:");
  const statements = [];
  const db = await sqlite({
    exec: (text) => sql.exec(text),
    prepare(text) {
      statements.push(text);
      return sql.prepare(text);
    },
  });
  try {
    await db.save(fixture());
    const login = db.package(spec).exports.where({ path: ["Client", "login"] });
    statements.length = 0;
    await db.all(login.select({ path: true }));
    assert.equal(statements.length, 1);
    assert.doesNotMatch(statements[0], /grain_v1_declarations|navigation/);
    const rows = await db.all(login.select({ declarations: { signature: { text: true } } }));
    assert.deepEqual(rows, [{ declarations: [{ signature: { text: "login0" } }] }]);
    assert.equal(statements.length, 2);
    const projection = statements[1].split(" FROM ")[0];
    assert.ok(projection.includes("d.body -> '$.signature.text'"));
    assert.doesNotMatch(projection, /parameters|documentation|navigation|d\.body,|\*/);
  } finally {
    db.close();
    sql.close();
  }
});

test("grain-check reads a saved file and reports a removed guide link against a baseline", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "grain-guide-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = await sqlite(join(dir, "api.sqlite"));
  try {
    await db.save(fixture());
    const next = fixture("2.0.0");
    next.packages[0].symbols[0].hidden = true;
    await db.save(next);
  } finally {
    db.close();
  }
  const run = () =>
    spawnSync(
      process.execPath,
      [join(import.meta.dirname, "../bin/grain-check.mjs"), "api.sqlite", "releases.json", "auth.mdx"],
      {
        cwd: dir,
        encoding: "utf8",
      },
    );
  const config = (candidate) =>
    writeFile(
      join(dir, "releases.json"),
      JSON.stringify({ candidate: { app: candidate }, baseline: { app: spec } }),
    );
  await writeFile(join(dir, "auth.mdx"), '# Login\n<ApiLink to="app:Client.login" />');
  await config(spec);
  const ok = run();
  assert.equal(ok.status, 0, ok.stderr);
  await config("@demo/pkg@2.0.0");
  const changed = run();
  assert.equal(changed.status, 1, changed.stderr);
  assert.ok(
    changed.stderr.includes("auth.mdx:2 app:Client.login missing (previously found)"),
    changed.stderr,
  );
});

test("session retry isolates stale completions after clear", async t => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  const query = find(db);
  const old = Promise.withResolvers();
  let calls = 0;
  const session = createSession({ all: () => ++calls === 1 ? old.promise : ["current"] });
  const pending = session.preload(query);
  assert.throws(() => session.read(query), value => value === pending);
  session.clear();
  await session.preload(query);
  old.reject(Error("old"));
  await assert.rejects(pending, /old/);
  assert.deepEqual(session.read(query), ["current"]);
  assert.equal(session.dehydrate().length, 1);
});
