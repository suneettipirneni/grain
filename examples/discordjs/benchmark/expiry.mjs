import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { configuration, request, reset, save } from "./common.mjs";

const { arms, pages, version, origin, output } = await configuration();
const cached = arms.filter(arm => arm.name.endsWith("-on"));
const rows = [];
for (const arm of cached) {
  await reset(arm);
  rows.push({ phase: "empty", ...await request(arm, pages[0], version) });
  rows.push({ phase: "hit", ...await request(arm, pages[0], version) });
}
const before = await (await fetch(`${origin}/metrics`)).json();
await setTimeout(31_000);
for (const arm of cached) rows.push({ phase: "expired", ...await request(arm, pages[0], version) });
const after = await (await fetch(`${origin}/metrics`)).json();
for (const arm of cached) assert.ok(after[arm.name].requests > before[arm.name].requests, `${arm.name} must refresh after TTL`);
await save(output, rows);
