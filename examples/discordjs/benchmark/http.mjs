import { configuration, request, reset, rotate, save, warm } from "./common.mjs";

const { arms, pages, version, output } = await configuration();
const rows = [];
// Warm the renderer independently of the data cache before measuring misses.
for (const arm of arms) await warm(arm, pages, version);
for (let round = 0; round < 9; round++) {
  for (const name of rotate(pages, round)) {
    for (const arm of rotate(arms, round)) {
      await reset(arm);
      rows.push({ phase: "empty", round, ...await request(arm, name, version) });
    }
  }
}
// Reset the 30-second epoch, then exercise both cache policies over identical requests.
for (const arm of arms) {
  await reset(arm);
  await warm(arm, pages, version);
}
for (let round = 0; round < 31; round++) {
  for (const name of rotate(pages, round)) {
    for (const arm of rotate(arms, round)) {
      const row = await request(arm, name, version);
      if (round >= 6) rows.push({ phase: "repeated", round, ...row });
    }
  }
}
await save(output, rows);
