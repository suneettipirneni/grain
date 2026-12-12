// Build for the same OS and architecture as the Node server.
import { execFileSync } from "node:child_process";
import { copyFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";

const output = execFileSync("cargo", [
  "build", "--release", "--locked", "-p", "grain-crawler-node", "--message-format=json-render-diagnostics",
], { cwd: new URL("../../../", import.meta.url), encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const library = output.trim().split("\n").map(line => JSON.parse(line))
  .find(row => row.reason === "compiler-artifact" && row.target.name === "grain_crawler_node")
  ?.filenames.find(file => /\.(dylib|so|dll)$/.test(file));
if (!library) throw new Error("Cargo did not produce the Grain crawler library");
const addon = join(dirname(library), "grain-crawler.node");
// Replace atomically so a rebuild cannot truncate code mapped by a running server.
const staging = addon + "." + process.pid;
copyFileSync(library, staging);
renameSync(staging, addon);
console.log(addon);
