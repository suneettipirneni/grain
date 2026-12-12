import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";

export async function configuration() {
  const [path, output] = process.argv.slice(2);
  if (!path || !output) throw new Error("Usage: node SCRIPT CONFIG.json OUTPUT.jsonl");
  const config = JSON.parse(await readFile(path, "utf8"));
  return { ...config, output };
}

export function pageUrl(arm, name, version) {
  return `${arm.url}/docs/packages/discord.js/${version}/${name}:Class`;
}

export async function reset(arm) {
  const response = await fetch(`${arm.url}/api/benchmark-state`, { method: "POST" });
  assert.equal(response.status, 200);
}

export async function request(arm, name, version, scheduled = performance.now()) {
  const start = performance.now();
  const response = await fetch(pageUrl(arm, name, version));
  const headers = performance.now();
  const body = await response.arrayBuffer();
  const finished = performance.now();
  return {
    arm: arm.name, page: name, status: response.status,
    startDelayMs: start - scheduled, ttfbMs: headers - scheduled, totalMs: finished - scheduled,
    serviceTtfbMs: headers - start, bytes: body.byteLength,
    htmlCache: response.headers.get("x-nextjs-cache"),
  };
}

export async function warm(arm, pages, version) {
  for (const name of pages) {
    const result = await request(arm, name, version);
    assert.equal(result.status, 200);
  }
}

export function rotate(values, index) {
  const offset = index % values.length;
  return [...values.slice(offset), ...values.slice(0, offset)];
}

export async function save(path, rows) {
  await writeFile(path, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
}
