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
    minimum: { type: "string", default: "0" },
    profile: { type: "string", default: "all" },
  },
});
const minimum = Number(values.minimum);
const profiles = new Set(["all", ...features.map(([, profile]) => profile)]);
if (!Number.isFinite(minimum) || minimum < 0 || minimum > 100 || !profiles.has(values.profile)) {
  throw new Error("Use --minimum 0–100 and --profile all|api-extractor|grain|generator");
}

const checks = new Map();
for (const domain of [apiSurface, artifacts, consumer, extraction, extensions, fidelity, fragments, generator, generatorApi, incremental, engine, linking, react, relinking, reporting, signatureTypes, workspace]) {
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
  for (const [id, profile, description] of features) {
    if (values.profile !== "all" && profile !== values.profile) continue;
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
  for (const row of results) {
    process.stdout.write(`[${row.status}] ${row.id} — ${row.description}\n`);
    if (row.error) process.stdout.write(`  ${row.error.replaceAll("\n", "\n  ")}\n`);
  }
  process.stdout.write(`\n${verified}/${results.length} verified (${summary.percentage}%) · ${failed} failed · ${summary.unverified} unverified\n`);
}
if (failed || exactPercentage < minimum) process.exitCode = 1;
