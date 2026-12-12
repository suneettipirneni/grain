#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { publishApiChanges } from "../src/publish.mjs";

const [directory, url] = process.argv.slice(2);
if (!directory || !url) {
  process.stderr.write("Usage: grain-push FRAGMENT_DIRECTORY SERVER_URL\nSet GRAIN_PUBLISH_TOKEN to the Worker secret.\n");
  process.exitCode = 1;
} else {
  try {
    const result = await publishApiChanges(url, path => readFile(join(directory, path), "utf8"), {
      token: process.env.GRAIN_PUBLISH_TOKEN,
    });
    process.stdout.write(JSON.stringify(result) + "\n");
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
