// node --expose-gc bench/reads.mjs discord.js.pack discord-api-types.pack
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { connect, select, membersOf, symbols as s, eq, Kind, Visibility } from "@graindoc/crawler/aql";
import { openPack } from "@graindoc/reference/pack";
import { openReference } from "@graindoc/reference/server";

const modes = ["lazy", "eager"];
const samples = 15;
const now = () => performance.now();
function heap() {
  global.gc();
  return process.memoryUsage().heapUsed;
}
function median(records) {
  return Object.fromEntries(
    Object.keys(records[0]).map((key) => {
      const values = records.map((row) => row[key]).sort((a, b) => a - b);
      return [key, Number(values[Math.floor(values.length / 2)].toFixed(3))];
    }),
  );
}
async function benchmark(bytes, name, kind, options) {
  const members = (fields) =>
    select(fields)
      .from(membersOf(name, options))
      .where(eq(s.visibility, Visibility.Public), eq(s.kind, kind));
  const names = members({ name: s.name });
  const details = members({ name: s.name, signature: s.signature });
  async function sample(mode) {
    const before = heap();
    const start = now();
    const pack = openPack(bytes);
    let blocks = 0;
    const view = openReference(
      {
        index: pack.index,
        block(i) {
          blocks++;
          return pack.block(i);
        },
      },
      { mode },
    );
    const db = connect();
    db.attach(view);
    const opened = now();
    const list = await db.all(names);
    const named = now();
    const nameBlocks = blocks;
    const rows = await db.all(details);
    const selected = now();
    const queryBlocks = blocks;
    const root = view.resolve(name, options);
    const subtree = Array.from(root.walk(), (node) => node.declaration);
    const walked = now();
    const treeBlocks = blocks;
    const memory = heap() - before;
    assert.deepEqual(
      rows.map((row) => row.name),
      list.map((row) => row.name),
    );
    assert.ok(rows.length && subtree.length);
    if (mode === "lazy") assert.equal(nameBlocks, 0);
    const repeat = now();
    for (let i = 0; i < 1000; i++) await db.all(details);
    const repeatUs = now() - repeat;
    db.close();
    return {
      openMs: opened - start,
      namesMs: named - start,
      queryMs: selected - start,
      throughTreeMs: walked - start,
      repeatUs,
      heapMiB: memory / 2 ** 20,
      nameBlocks,
      queryBlocks,
      treeBlocks,
      rows: rows.length,
      subtree: subtree.length,
    };
  }
  function scan(mode) {
    heap();
    const start = now();
    const view = openReference(bytes, { mode });
    let length = 0;
    for (const { id } of view.meta.symbols) length += view.declaration(id).signature.text.length;
    assert.ok(length);
    return now() - start;
  }
  async function verify() {
    const lazy = openReference(bytes);
    const eager = openReference(bytes, { mode: "eager" });
    const db = connect();
    db.attach(lazy);
    db.attach(eager, "eager");
    const expected = lazy
      .resolve(name, options)
      .children.filter((node) => node.kind === kind && node.summary.visibility === Visibility.Public)
      .map((node) => ({ name: node.name, signature: node.signature }));
    assert.deepEqual(await db.all(details), expected);
    assert.deepEqual(await db.all(details, "eager"), expected);
    db.close();
    for (const { id } of lazy.meta.symbols) assert.deepEqual(lazy.declaration(id), eager.declaration(id));
    console.log(lazy.meta.id, lazy.meta.symbols.length, "equivalent declarations");
  }
  await verify();
  const results = { lazy: [], eager: [] };
  for (let i = -3; i < samples; i++) {
    for (const mode of i % 2 ? [...modes].reverse() : modes) {
      const row = await sample(mode);
      row.scanMs = scan(mode);
      if (i >= 0) results[mode].push(row);
    }
  }
  for (const mode of modes) console.log(mode, median(results[mode]));
}

assert.ok(
  global.gc && process.argv.length === 4,
  "Use --expose-gc and pass discord.js and discord-api-types packs in that order",
);
console.log(
  process.version,
  process.platform,
  process.arch,
  samples,
  "samples per mode, cumulative times from open",
);
await benchmark(readFileSync(process.argv[2]), "Client", Kind.Method);
await benchmark(readFileSync(process.argv[3]), "APIUser", Kind.Property, { entryPoint: { path: "./v10" } });
