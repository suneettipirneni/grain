#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const { version } = require("../package.json");

const name = `@graindocs/cli-${process.platform}-${process.arch}`;
const executable = process.platform === "win32" ? "grain.exe" : "grain";
let binary;
try {
  binary = require.resolve(`${name}/bin/${executable}`);
  if (require(`${name}/package.json`).version !== version) throw new Error("Version mismatch");
} catch {
  console.error(`Grain needs ${name}@${version}. Reinstall @graindocs/cli with optional dependencies enabled on a supported platform.`);
  process.exit(1);
}

const result = spawnSync(binary, process.argv.slice(2), { stdio: "inherit" });
if (result.error) throw result.error;
if (result.signal) process.kill(process.pid, result.signal);
else process.exitCode = result.status;
