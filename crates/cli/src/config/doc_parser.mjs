import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

const request = JSON.parse(readFileSync(0, "utf8"));
const specifier = process.argv[1];
const { default: parse } = await import(isAbsolute(specifier) ? pathToFileURL(specifier).href : specifier);
if (typeof parse !== "function") {
  throw new TypeError("A Graindoc documentation parser module must export a default function");
}
const model = await parse(request);
process.stdout.write(JSON.stringify({ protocol_version: request.protocol_version, model }));
