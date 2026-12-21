import { checks as wasm } from "./checks/wasm.mjs";
import { parseArgs } from "node:util";
import { features } from "./features.mjs";
import { environment } from "./checks/environment.mjs";
import { checks as apiSurface } from "./checks/api-surface.mjs";
import { checks as artifacts } from "./checks/artifacts.mjs";
import { checks as consumer } from "./checks/consumer.mjs";
import { checks as extraction } from "./checks/extract.mjs";
import { checks as extensions } from "./checks/extensions.mjs";
import { checks as fidelity } from "./checks/fidelity.mjs";
import { checks as fragments } from "./checks/fragments.mjs";
import { checks as linking } from "./checks/link.mjs";
import { checks as relinking } from "./checks/relink.mjs";
import { checks as signatureTypes } from "./checks/types.mjs";
import { checks as reporting } from "./checks/report.mjs";
import { checks as react } from "./checks/react.mjs";
import { checks as workspace } from "./checks/workspace.mjs";
import { checks as generator } from "./checks/generator.mjs";
import { checks as engine } from "./checks/engine.mjs";
import { checks as incremental } from "./checks/generator-incremental.mjs";
import { checks as generatorApi } from "./checks/generator-api.mjs";

const { values } = parseArgs({
  options: {
    json: { type: "boolean" },
    feature: { type: "string", multiple: true },
    list: { type: "boolean" },
    help: { type: "boolean", short: "h" },
    minimum: { type: "string", default: "0" },
    profile: { type: "string", default: "all" },
  },
});
const usage = `Usage: pnpm conformance -- [options]

  --list                 List matching feature IDs without running checks
  --feature ID           Run one feature. Repeat to select several
  --profile NAME         Select all, grain, generator or api-extractor
  --minimum PERCENT      Require this percentage of selected checks to pass
  --json                 Print machine-readable results
  -h, --help             Show this help`;

if (values.help) {
  console.log(usage);
  process.exit(0);
}

function invalid(message) {
  console.error(message + "\n\n" + usage);
  process.exit(1);
}

const minimum = Number(values.minimum);
const profiles = new Set(["all", ...features.map(([, profile]) => profile)]);
if (!Number.isFinite(minimum) || minimum < 0 || minimum > 100) invalid("Expected --minimum between 0 and 100.");
if (!profiles.has(values.profile)) invalid(`Unknown profile "${values.profile}".`);

const requested = new Set(values.feature);
const selected = features.filter(([id, profile]) =>
  (values.profile === "all" || profile === values.profile) && (!requested.size || requested.has(id)));
for (const id of requested) {
  if (!selected.some(([key]) => key === id)) {
    invalid(`Unknown feature "${id}" in profile "${values.profile}". Use --list to see available IDs.`);
  }
}
if (values.list) {
  const entries = selected.map(([id, profile, description]) => ({ id, profile, description }));
  if (values.json) console.log(JSON.stringify(entries, null, 2));
  else for (const row of entries) console.log(`${row.id} [${row.profile}] — ${row.description}`);
  process.exit(0);
}

const checks = new Map();
for (const domain of [wasm, apiSurface, artifacts, consumer, extraction, extensions, fidelity, fragments, generator, generatorApi, incremental, engine, linking, react, relinking, reporting, signatureTypes, workspace]) {
  for (const [id, assertion] of Object.entries(domain)) {
    if (checks.has(id) || !features.some(([known]) => known === id)) {
      throw new Error(`Duplicate or unknown check ${id}`);
    }
    checks.set(id, assertion);
  }
}
const unique = new Set(features.map(([id]) => id));
if (unique.size !== features.length) throw new Error("Duplicate feature ID");

const env = environment();
const results = [];
try {
  for (const [id, profile, description] of selected) {
    const check = checks.get(id);
    const row = { id, profile, description, status: "unverified" };
    if (check) {
      try {
        await check(env);
        row.status = "verified";
      } catch (error) {
        row.status = "failed";
        row.error = error.message;
      }
    }
    results.push(row);
    if (!values.json) {
      process.stdout.write(`[${row.status}] ${row.id} — ${row.description}\n`);
      if (row.error) process.stdout.write(`  ${row.error.replaceAll("\n", "\n  ")}\n`);
    }
  }
} finally {
  env.close();
}

const verified = results.filter(row => row.status === "verified").length;
const failed = results.filter(row => row.status === "failed").length;
const exactPercentage = (verified / results.length) * 100;
const summary = {
  profile: values.profile,
  verified, failed, unverified: results.length - verified - failed, total: results.length,
  percentage: Number(exactPercentage.toFixed(1)),
  features: results,
};
if (values.json) {
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
} else {
  process.stdout.write(`\n${verified}/${results.length} verified (${summary.percentage}%) · ${failed} failed · ${summary.unverified} unverified\n`);
}
if (failed || exactPercentage < minimum) process.exitCode = 1;
