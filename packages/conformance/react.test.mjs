import test from "node:test";
import { environment } from "./checks/environment.mjs";
import { checks } from "./checks/react.mjs";

// Run the same public fixtures as the full matrix without requiring Python,
// package-manager workspaces or a nightly Rust installation.
test("React SDK", async t => {
  const env = environment();
  t.after(() => env.close());
  for (const [name, check] of Object.entries(checks)) {
    await t.test(name, () => check(env));
  }
});
