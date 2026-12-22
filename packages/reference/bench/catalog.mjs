// node --expose-gc bench/catalog.mjs path/to/pinned
import assert from "node:assert/strict";
import { globSync, readFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { connect, packages as p, symbols as s, select, eq } from "@graindoc/crawler/aql";
import { openSQLite, writeSQLite } from "@graindoc/crawler/aql/sqlite";
import { openReference } from "@graindoc/reference/server";

const clock = () => performance.now();
function memory() {
  global.gc();
  return process.memoryUsage();
}

async function run(mode, paths) {
  const before = memory();
  const start = clock();
  const db = connect();
  const sources = paths.map((file, i) => {
    const source = mode === "pack" ? openReference(readFileSync(file)) : openSQLite(file, { engine: mode });
    db.attach(source, String(i));
    return source;
  });
  const catalog = await db.all(p);
  const openMs = clock() - start;
  const after = memory();
  const chosen = p.where(eq(p.name, "discord.js"), eq(p.version, "14.28.1"));
  const query = select({ name: s.name, signature: s.signature }).from(chosen.membersOf("Client"));
  const first = await db.all(query);
  assert.ok(first.length);
  const t = clock();
  for (let i = 0; i < 200; i++) await db.all(query);
  const queryUs = (clock() - t) * 5;
  const search = select({ pkg: p.name, version: p.version, id: s.id })
    .from(p.symbols)
    .where(eq(s.name, "Client"));
  const results = await db.all(search);
  const searched = clock();
  for (let i = 0; i < 50; i++) await db.all(search);
  const searchUs = (clock() - searched) * 20;
  const active = memory();
  db.close();
  for (const source of sources) source.close?.();
  return {
    catalog,
    results,
    first,
    stats: {
      openMs,
      queryUs,
      searchUs,
      openRssMiB: (after.rss - before.rss) / 2 ** 20,
      activeRssMiB: (active.rss - before.rss) / 2 ** 20,
      activeHeapMiB: (active.heapUsed - before.heapUsed) / 2 ** 20,
    },
  };
}

if (process.argv[2] === "sample") {
  console.log(JSON.stringify(await run(process.argv[3], process.argv.slice(4))));
} else {
  const pack = globSync(join(process.argv[2], "**/*.pack")).sort();
  const dir = mkdtempSync(join(tmpdir(), "grain-catalog-"));
  try {
    const sqlite = pack.map((path, i) => {
      const file = join(dir, i + ".db");
      writeSQLite(openReference(readFileSync(path)), file);
      return file;
    });
    const runs = { pack: [], js: [], sqlite: [] };
    const modes = Object.keys(runs);
    let expected;
    for (let i = 0; i < 9; i++) {
      for (const mode of [...modes.slice(i % 3), ...modes.slice(0, i % 3)]) {
        const files = mode === "pack" ? pack : sqlite;
        const child = spawnSync(
          process.execPath,
          ["--expose-gc", import.meta.filename, "sample", mode, ...files],
          { encoding: "utf8" },
        );
        assert.equal(child.status, 0, child.stderr);
        const { stats, ...data } = JSON.parse(child.stdout);
        expected ??= data;
        assert.deepEqual(data, expected);
        runs[mode].push(stats);
      }
    }
    console.log(
      expected.catalog.map((x) => x.name + "@" + x.version),
      expected.results.length,
      "search matches",
    );
    for (const [mode, rows] of Object.entries(runs)) {
      const files = mode === "pack" ? pack : sqlite;
      console.log(
        mode,
        files.reduce((acc, file) => acc + statSync(file).size, 0),
        "bytes",
        Object.fromEntries(
          Object.keys(rows[0]).map((k) => [
            k,
            +rows
              .map((row) => row[k])
              .sort((a, b) => a - b)[4]
              .toFixed(3),
          ]),
        ),
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
