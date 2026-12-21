#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
let binary;
try {
  binary = require("../src/binary.cjs")();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const result = spawnSync(binary, process.argv.slice(2), { stdio: "inherit" });
if (result.error) throw result.error;
if (result.signal) process.kill(process.pid, result.signal);
else process.exitCode = result.status;
