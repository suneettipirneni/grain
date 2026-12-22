import { test } from "node:test";
import assert from "node:assert/strict";
import { memberSummary } from "@graindoc/reference/member-data";

test("summarizes member prose without markup or parameter tags", () => {
  assert.equal(memberSummary("Returns a {@link Message}. More detail."), "Returns a Message.");
  assert.equal(memberSummary("See [Discord](https://discord.com)\n@param x Input"), "See Discord");
  assert.equal(memberSummary("@private"), "");
  assert.ok(memberSummary("a very long description ".repeat(80)).length <= 155);
});
