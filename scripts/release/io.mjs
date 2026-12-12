import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const read = path => readFileSync(path, "utf8");
export const output = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
export const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: "inherit" });
