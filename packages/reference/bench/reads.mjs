// node --expose-gc bench/reads.mjs discord.js.pack discord-api-types.pack
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { symbols } from "@graindoc/crawler";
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
function benchmark(bytes, name, kind, options) {
  const base = symbols.membersOf(name, options).where("visibility", "public").where("kind", kind);
  const names = base.select("name");
  const details = base.select("name", "signature");
  function sample(mode) {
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
    const opened = now();
    const list = names.run(view);
    const named = now();
    const nameBlocks = blocks;
    const rows = details.run(view);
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
    for (let i = 0; i < 1000; i++) details.run(view);
    const repeatUs = now() - repeat;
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
  function verify() {
    const lazy = openReference(bytes);
    const eager = openReference(bytes, { mode: "eager" });
    assert.deepEqual(details.run(lazy), details.run(eager));
    for (const { id } of lazy.meta.symbols) assert.deepEqual(lazy.declaration(id), eager.declaration(id));
    console.log(lazy.meta.id, lazy.meta.symbols.length, "equivalent declarations");
  }
  verify();
  const results = { lazy: [], eager: [] };
  for (let i = -3; i < samples; i++) {
    for (const mode of i % 2 ? [...modes].reverse() : modes) {
      const row = sample(mode);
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
benchmark(readFileSync(process.argv[2]), "Client", "method");
benchmark(readFileSync(process.argv[3]), "APIUser", "property", { entryPoint: { path: "./v10" } });
