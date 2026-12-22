// node --expose-gc bench/sqlite.mjs discord.js.pack discord-api-types.pack
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connect,
  select,
  packages as p,
  symbols as s,
  eq,
  asc,
  Kind,
  Visibility,
} from "@graindoc/crawler/aql";
import { openSQLite, writeSQLite } from "@graindoc/crawler/aql/sqlite";
import { openReference } from "@graindoc/reference/server";

const now = () => performance.now();
const memory = () => {
  global.gc();
  return process.memoryUsage();
};
const mib = (bytes) => bytes / 2 ** 20;
const count = 9;
const modes = ["pack", "js", "sqlite"];
function queries(apiTypes) {
  const sdk = p.where(eq(p.name, apiTypes ? "discord-api-types" : "discord.js"));
  const owner = apiTypes
    ? sdk.membersOf("APIUser", { entryPoint: { path: "./v10" } })
    : sdk.membersOf("Client");
  const kind = apiTypes ? Kind.Property : Kind.Method;
  const members = (fields) =>
    select(fields).from(owner).where(eq(s.visibility, Visibility.Public), eq(s.kind, kind));
  return {
    names: members({ name: s.name }),
    details: members({ name: s.name, signature: s.signature }),
    sorted: select({ id: s.id }).from(sdk.symbols).where(eq(s.kind, kind)).orderBy(asc(s.name)).limit(10),
    scan: select({ id: s.id, signature: s.signature }).from(sdk.symbols),
    lookup: (name) => select({ id: s.id, name: s.name }).from(sdk.symbols).where(eq(s.name, name)),
  };
}
async function sample(mode, path, apiTypes) {
  const { names, details, lookup, sorted, scan } = queries(apiTypes);
  const before = memory();
  const start = now();
  const db = connect();
  const source = mode === "pack" ? openReference(readFileSync(path)) : openSQLite(path, { engine: mode });
  db.attach(source);
  const opened = now();
  const rows = await db.all(details);
  const first = now();
  assert.ok(rows.length);
  const after = memory();
  async function repeat(q, n) {
    for (let i = 0; i < 10; i++) await db.all(q);
    const start = now();
    for (let i = 0; i < n; i++) await db.all(q);
    return ((now() - start) * 1000) / n;
  }
  const repeatUs = await repeat(details, 300);
  const namesUs = await repeat(names, 300);
  const lookupUs = await repeat(lookup(apiTypes ? "APIUser" : "Client"), 100);
  const sortStart = now();
  await db.all(sorted);
  const firstSortedUs = (now() - sortStart) * 1000;
  const sortedUs = await repeat(sorted, 30);
  const scanStart = now();
  const all = await db.all(scan);
  const scanMs = now() - scanStart;
  db.close();
  source.close?.();
  return {
    openMs: opened - start,
    firstMs: first - start,
    repeatUs,
    namesUs,
    lookupUs,
    firstSortedUs,
    sortedUs,
    scanMs,
    heapMiB: mib(after.heapUsed - before.heapUsed),
    rssMiB: mib(after.rss - before.rss),
    rows: rows.length,
    symbols: all.length,
  };
}
async function verify(pack, file, apiTypes) {
  const view = openReference(readFileSync(pack));
  const sqlite = openSQLite(file);
  const js = openSQLite(file, { engine: "js" });
  const db = connect();
  db.attach(view);
  db.attach(sqlite, "sql");
  db.attach(js, "js");
  const { names, details, lookup, sorted } = queries(apiTypes);
  for (const query of [
    names,
    details,
    sorted,
    lookup(apiTypes ? "APIUser" : "Client"),
    select({ ...s }).from(s),
  ]) {
    const expected = await db.all(query, "main");
    for (const alias of ["js", "sql"]) {
      const actual = await db.all(query, alias);
      assert.equal(actual.length, expected.length);
      for (let i = 0; i < actual.length; i++) assert.deepEqual(actual[i], expected[i]);
    }
  }
  db.close();
  sqlite.close();
  js.close();
  return view.meta.id;
}
function median(rows) {
  return Object.fromEntries(
    Object.keys(rows[0]).map((k) => [
      k,
      +rows
        .map((row) => row[k])
        .sort((a, b) => a - b)
        [Math.floor(rows.length / 2)].toFixed(3),
    ]),
  );
}
async function benchmark(pack, apiTypes) {
  const dir = mkdtempSync(join(tmpdir(), "aql-"));
  const file = join(dir, "package.db");
  try {
    const builds = [];
    for (let i = 0; i < 3; i++) {
      if (i) unlinkSync(file);
      global.gc();
      const start = now();
      writeSQLite(openReference(readFileSync(pack)), file);
      builds.push({ convertMs: now() - start });
    }
    const id = await verify(pack, file, apiTypes);
    console.log(id, median(builds), "identical results for all symbols");
    const paths = { pack, js: file, sqlite: file },
      results = { pack: [], js: [], sqlite: [] };
    for (let i = 0; i < count; i++) {
      for (const mode of [...modes.slice(i % 3), ...modes.slice(0, i % 3)]) {
        const child = spawnSync(
          process.execPath,
          ["--expose-gc", import.meta.filename, "sample", mode, paths[mode], String(apiTypes)],
          { encoding: "utf8" },
        );
        assert.equal(child.status, 0, child.stderr);
        results[mode].push(JSON.parse(child.stdout));
      }
    }
    for (const mode of modes)
      console.log(mode, { bytes: statSync(paths[mode]).size, ...median(results[mode]) });
  } finally {
    try {
      unlinkSync(file);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    rmdirSync(dir);
  }
}
if (process.argv[2] === "sample") {
  console.log(JSON.stringify(await sample(process.argv[3], process.argv[4], process.argv[5] === "true")));
} else {
  assert.ok(
    global.gc && process.argv.length === 4,
    "Use --expose-gc and pass the discord.js and discord-api-types pack paths",
  );
  console.log(
    process.version,
    process.platform,
    process.arch,
    count,
    "fresh processes per case, OS cache warm",
  );
  await benchmark(process.argv[2], false);
  await benchmark(process.argv[3], true);
}
