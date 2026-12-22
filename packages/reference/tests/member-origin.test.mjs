import test from "node:test";
import assert from "node:assert/strict";
import { memberEntries } from "@graindoc/reference/member-data";

test("merged members keep original destinations without duplicating direct entries", () => {
  const rows = memberEntries({
    owner: { inherited_members: ["a", "b"].map((target) => ({ target: { target } })) },
    entries: [{ symbol: { id: "b", name: "b" } }],
    view: { summary: (id) => ({ name: id }) },
    href: () => "own",
    hrefFor: () => "base",
  });
  assert.deepEqual(
    rows.map((row) => [row.name, row.destination]),
    [
      ["a", "base"],
      ["b", "own"],
    ],
  );
});
