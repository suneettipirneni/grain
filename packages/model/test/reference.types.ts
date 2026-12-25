import type { Reference as PortableReference } from "@graindoc/model";
import { Reference } from "@graindoc/model/reference";

declare const value: unknown;
const parsed = Reference.parse(value);
if (parsed) {
  const child = new Reference("on", parsed);
  const path: readonly string[] = child.path;
  const parent: Reference | null = child.parent;
  const data: PortableReference = child.toReference({ path: "./v10", conditions: [] });
  // @ts-expect-error Parsed names are immutable.
  child.path.push("x");
  // @ts-expect-error A child is one literal string.
  parsed.child(["x", "y"]);
  // @ts-expect-error Resolved target IDs are not part of selector syntax.
  parsed.target;
}
