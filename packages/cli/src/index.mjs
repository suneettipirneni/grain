import { spawn } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import resolveBinary from "./binary.cjs";

/** Use the native project runner so discovery, linking and release filters stay in sync. */
export async function extract(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Expected Graindoc extraction options");
  }
  const args = ["run", "--print-model"];
  for (const [key, value] of Object.entries(options)) {
    if (!["cwd", "config", "filter"].includes(key)) throw new TypeError(`Unknown extract option: ${key}`);
    if (value === undefined) continue;
    if (typeof value !== "string" || !value) throw new TypeError(`Expected a nonempty string for ${key}`);
    if (key !== "cwd") args.push(`--${key}=${value}`);
  }
  const { cwd } = options;

  // Models routinely exceed execFile's default buffer. Drain both pipes concurrently.
  const child = spawn(resolveBinary(), args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
  const [[code, signal], stdout, stderr] = await Promise.all([
    once(child, "close"), text(child.stdout), text(child.stderr),
  ]);
  if (code !== 0) throw new Error(stderr.trim() || `Graindoc extraction failed (${signal ?? code})`);
  return JSON.parse(stdout);
}
