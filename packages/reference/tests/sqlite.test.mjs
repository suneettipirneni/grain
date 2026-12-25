import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { connectDatabase, PackageDatabase } from "@graindoc/reference/sqlite";
import { bindDeclarations, fromRows } from "@graindoc/reference/release";
import { select, eq, on, inArray, Package, Export, Declaration, Symbol } from "@graindoc/crawler/aql";

function fixture(version) {
  const rows = [1, 2].map((overload) => ({
    id: "send" + overload,
    name: "send",
    path: ["send"],
    kind: "function",
    overload,
    visibility: "public",
    release: "public",
    signature: { text: "send()" },
    documentation: { summary: version, markdown: "" },
  }));
  const aliases = ["send", "post"].map((name) => ({
    path: [name],
    target: { path: ["send"], target: "send1", absolute: true, kind: "function" },
  }));
  const meta = [
    { name: "sdk", ecosystem: "npm", version },
    aliases,
    rows.map((r) => [r.id, r.name, r.kind, r.path, null, r.visibility, r.release, false, r.overload]),
    64,
    { entry: ".", points: [{ path: "." }], dependencies: {}, details: {} },
  ];
  const data = gzipSync(JSON.stringify(rows));
  const index = gzipSync(JSON.stringify(meta));
  return Buffer.concat([
    Buffer.from(JSON.stringify([0, data.length, data.length + index.length]) + "\n"),
    data,
    index,
  ]);
}

function storage(db, log) {
  return {
    sql: {
      exec(sql, ...params) {
        log.push(sql);
        if (!params.length) return db.exec(sql);
        const stmt = db.prepare(sql);
        if (!stmt.columns().length) return { rowsWritten: stmt.run(...params).changes };
        const rows = stmt
          .all(...params)
          .map((row) =>
            Object.fromEntries(
              Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? v.slice().buffer : v]),
            ),
          );
        return { one: () => rows[0], toArray: () => rows };
      },
    },
    transactionSync(write) {
      db.exec("BEGIN");
      try {
        const result = write();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
test("hosted AQL joins aliases, scopes releases and reads only the requested projections", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const log = [];
  let downloads = 0;
  function connection(version) {
    const host = new PackageDatabase(storage(sqlite, log), {
      compiler: "build",
      assets: {
        fetch() {
          downloads++;
          return new Response(fixture(version));
        },
      },
    });
    const pin = { name: "sdk", version, entry: "." };
    return connectDatabase({ catalog: [], pins: [pin] }, () => ({
      query: (request) => host.query(structuredClone(request)),
    }));
  }
  const db = connection("1.0.0");
  const statement = select(Export)
    .where(eq(Export.path, ["post"]))
    .innerJoin(
      select(Declaration).where(eq(Declaration.overload, 2)),
      on(Export.symbolId, Declaration.symbolId),
    );
  const { right } = await db.get(statement);
  const api = db.package("sdk@1.0.0");
  const post = api.exports.where({ path: ["post"] }).select({
    declarations: { id: true, symbolId: true, overload: true },
  });
  assert.deepEqual(await db.all(post), [{
    declarations: [
      { id: "send1", symbolId: "send1", overload: 1 },
      { id: "send2", symbolId: "send1", overload: 2 },
    ],
  }]);
  assert.equal(right.id, "send2");
  assert.equal(right.documentation.summary, "1.0.0");
  assert.equal((await connection("2.0.0").get(statement)).right.documentation.summary, "2.0.0");
  assert.equal((await connection("1.0.0").get(statement)).right.documentation.summary, "1.0.0");
  assert.equal(downloads, 2);
  log.length = 0;
  assert.equal((await db.all(select(Symbol))).length, 1);
  assert.equal((await db.all(select(Export))).length, 2);
  assert.equal(await db.get(select(Declaration).where(eq(Declaration.id, "absent"))), undefined);
  assert.deepEqual(
    await db.all(
      select({ id: Declaration.id })
        .from(Declaration)
        .where(inArray(Declaration.id, ["send2"])),
    ),
    [{ id: "send2" }],
  );
  assert.ok(!log.some((q) => /SELECT navigation|INSERT INTO/.test(q)));
  const pkg = await db.get(
    select({
      name: Package.name,
      version: Package.version,
      ecosystem: Package.ecosystem,
      metadata: Package.metadata,
    }).from(Package),
  );
  assert.equal(pkg.metadata.entry, ".");
  const data = fromRows({
    pkg,
    exports: await db.all(select(Export)),
    declarations: await db.all(select(Declaration)),
  });
  assert.deepEqual(
    data.release.view.lookup(["post"]).map((x) => x.symbol.id),
    ["send1", "send2"],
  );
  const reads = [];
  const ref = bindDeclarations(
    data,
    async (ids) => {
      reads.push(ids);
      return db.all(select(Declaration).where(inArray(Declaration.id, ids)));
    },
    { initial: right },
  );
  const view = ref.release.view;
  assert.equal((await view.symbol("send2")).name, "send");
  assert.deepEqual(reads, []);
  assert.equal((await view.symbol("send1")).name, "send");
  assert.deepEqual(reads, [["send1"]]);
});

test("one database scopes queries by package URI and joins releases", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const host = new PackageDatabase(storage(sqlite, []), {
    compiler: "build",
    assets: {
      fetch(url) {
        return new Response(fixture(url.pathname.split("/").at(-1).replace(".pack", "")));
      },
    },
  });
  const pins = ["1.0.0", "2.0.0"].map((version) => ({ name: "sdk", version, entry: "." }));
  const db = connectDatabase({ catalog: [], pins }, () => ({
    query: (q) => host.query(structuredClone(q)),
  }));
  const releaseQuery = (version) => select(Package).where(eq(Package.alias, "/npm/sdk/" + version));
  const methodsQuery = (version) =>
    select({ id: Declaration.id, docs: Declaration.documentation }).from(
      select(Declaration).from(releaseQuery(version)),
    );
  const rows = await db.all(methodsQuery("1.0.0").innerJoin(methodsQuery("2.0.0"), on(Declaration.id)));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].left.docs.summary, "1.0.0");
  assert.equal(rows[0].right.docs.summary, "2.0.0");
  assert.equal(await db.get(methodsQuery("missing")), undefined);
  assert.equal((await db.all(select(Package))).length, 2);
});
