import test from "node:test";
import assert from "node:assert/strict";
import { generateMany, workerCount } from "../src/pool.mjs";

test("automatic workers respect hardware, memory budget and package count", () => {
  assert.equal(workerCount(10, "auto", 2), 2);
  assert.equal(workerCount(10, "auto", 32), 4);
  assert.equal(workerCount(10, "auto", 0), 1);
  assert.equal(workerCount(2, 12, 1), 2);
  assert.equal(workerCount(9, 6, 2), 6);
});
test("empty batches and invalid limits never launch a worker", async () => {
  assert.deepEqual(await generateMany([]), []);
  for (const threads of [0, -1, 1.2, Infinity, "2", null]) {
    await assert.rejects(generateMany([], { threads }), RangeError);
  }
});
