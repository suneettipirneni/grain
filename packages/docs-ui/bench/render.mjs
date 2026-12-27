import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createGrainServerClient } from "@graindoc/client/server";
import { ApiStream, loadApiQuery } from "@graindoc/react/stream";
import { createElement as h } from "react";
import { renderToReadableStream } from "react-dom/server";
import { DocsProvider, Symbol as Declaration, prepareTypeScript } from "../src/index.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { execFile } from "node:child_process";

const [dir, mode, cli] = process.argv.slice(2);
const name = "RESTPutAPIApplicationCommandsResult";
import { createServer } from "node:http";
import { once } from "node:events";
let response;
if (process.send) {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  process.send(server.address().port);
  const [, res] = await once(server, "request");
  server.close();
  response = res;
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
}
const start = performance.now();
const elapsed = () => Math.round((performance.now() - start) * 10) / 10;
const times = { mode };
async function load() {
  if (cli)
    await promisify(execFile)(cli, [
      "registry",
      "npm",
      "discord-api-types@0.38.62",
      "--public-tarball",
      "--registry",
      "https://registry.npmjs.org/",
      "--typescript",
      "node_modules/grain-typescript",
      "--minimum",
      "public",
      "--include-referenced",
      "--format",
      "json",
      "--subpath",
      "./v10",
      "-o",
      join(dir, "model.json"),
    ]);
  times.generated = elapsed();
}
// Overlap CLI work with the shell or language setup. All modes use the same
// public client, artifact bytes, resolved declaration and final markup.
const generated = load();
const client = createGrainServerClient(async (request) => {
  await generated;
  const path = new URL(request.url).pathname;
  const bytes = await readFile(join(dir, path));
  return new Response(bytes);
});
const query = loadApiQuery(client, {
  package: "npm:discord-api-types@0.38.62",
  entryPoint: { path: "./v10" },
  path: [name],
  declaration: true,
});
if (mode === "preload") prepareTypeScript();
const article = h(ApiStream, {
  query,
  initial: mode === "buffered" || mode === "stream" ? "shell" : "declaration",
  fallback: "Loading declaration",
  children(view) {
    assert.equal(
      view.symbol.signature.text,
      "export type RESTPutAPIApplicationCommandsResult = APIApplicationCommand[];",
    );
    times.loaded ??= elapsed();
    return h(
      DocsProvider,
      { hrefFor: (ref) => (ref?.target ? "/docs/" + encodeURIComponent(ref.target) : undefined) },
      h(Declaration, { value: view.symbol }),
    );
  },
});
const stream = await renderToReadableStream(h("main", null, h("h1", null, "Discord API Types"), article), {
  onError: (e) => {
    throw e;
  },
});
if (mode === "buffered") await stream.allReady;
let html = "";
for await (const text of stream.pipeThrough(new TextDecoderStream())) {
  if (times.shell === undefined) {
    times.shell = elapsed();
    if (mode === "declaration" || mode === "preload") {
      assert.match(text, /href="\/docs\//);
      assert.doesNotMatch(text, /Loading declaration/);
    }
  }
  response?.write(text);
  html += text;
  if (html.replace(/<[^>]+>/g, "").includes("export type " + name + " = APIApplicationCommand[];"))
    times.signature ??= elapsed();
}
response?.end();
times.complete = elapsed();
assert.ok(times.signature);
assert.match(html, /href="\/docs\//);
const final = html.match(/<pre>.*?<\/pre>/gs).at(-1);
assert.match(final, /color:/);
times.hash = createHash("sha256").update(final).digest("hex").slice(0, 12);
if (process.send) process.send(times);
else console.log(JSON.stringify(times));
