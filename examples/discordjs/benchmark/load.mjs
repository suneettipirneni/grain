import { setTimeout } from "node:timers/promises";
import { configuration, request, reset, rotate, save, warm } from "./common.mjs";

const { arms, pages, version, output } = await configuration();
const rows = [];
for (const rate of [20, 40]) {
  for (let round = 0; round < 3; round++) {
    for (const arm of rotate(arms, round)) {
      await reset(arm);
      await warm(arm, pages, version);
      const epoch = performance.now() + 100;
      const samples = await Promise.all(Array.from({ length: 60 }, async (_, index) => {
        const scheduled = epoch + index * 1000 / rate;
        await setTimeout(Math.max(0, scheduled - performance.now()));
        const name = pages[(index + round) % pages.length];
        try {
          return { rate, round, ...await request(arm, name, version, scheduled) };
        } catch (error) {
          return { rate, round, arm: arm.name, page: name, error: error.message };
        }
      }));
      rows.push(...samples);
      console.log(`${arm.name}: ${rate}/s, round ${round + 1}`);
    }
  }
}
await save(output, rows);
