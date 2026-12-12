import assert from "node:assert/strict";
import { configuration, request, reset, save } from "./common.mjs";

const { arms, pages, version, origin, output } = await configuration();
const rows = [];
const metrics = async () => (await fetch(`${origin}/metrics`)).json();
for (const arm of arms) {
  await reset(arm);
  await fetch(`${origin}/metrics`, { method: "POST" });
  assert.equal((await request(arm, pages[0], version)).status, 200);
  const first = (await metrics())[arm.name]?.requests ?? 0;
  assert.equal((await request(arm, pages[0], version)).status, 200);
  const second = (await metrics())[arm.name]?.requests ?? 0;
  await reset(arm);
  assert.equal((await request(arm, pages[0], version)).status, 200);
  const third = (await metrics())[arm.name]?.requests ?? 0;
  assert.ok(first > 0, `${arm.name} must read its source`);
  assert.ok(third > second, `${arm.name} reset must clear the actual data cache`);
  if (arm.name.endsWith("-on")) assert.equal(second, first, `${arm.name} must reuse source data`);
  else assert.ok(second > first, `${arm.name} must reopen source data`);
  rows.push({ arm: arm.name, firstReads: first, repeatedReads: second - first, afterResetReads: third - second });
}
await save(output, rows);
