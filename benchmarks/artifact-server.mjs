// Compare the Node Fetch handler with one or more builds of the Axum serve example.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, get, Agent } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { createGrainHandler } from "../packages/server/src/index.mjs";
import { createDirectorySource } from "../packages/server/src/node.mjs";

const [directory, ...builds] = process.argv.slice(2);
if (!directory || !builds.length) throw new Error("Usage: node benchmarks/artifact-server.mjs FRAGMENTS SERVE [OTHER_SERVE]");
const base = "http://127.0.0.1:3101/grain/";
if (builds[0] === "--proxy") {
  // Minimal HTTP relay, no parsing, application caching or Fetch conversion.
  createServer((req, res) => {
    get({ host: "127.0.0.1", port: 3101, path: req.url }, upstream => {
      res.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(res);
    }).on("error", () => res.destroy());
  }).listen(3102, "127.0.0.1");
} else if (builds[0] === "--node") {
  const handle = createGrainHandler({ basePath: "/grain", source: createDirectorySource(directory) });
  createServer(async (req, res) => {
    const response = await handle(new Request(new URL(req.url, base), { headers: req.headers }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(res);
    else res.end();
  }).listen(3101, "127.0.0.1");
} else {
  await benchmark();
}

async function benchmark() {
  const load = file => readFile(join(directory, file));
  const [pkg] = JSON.parse(await load("manifest.json")).packages;
  const meta = JSON.parse(await load(pkg.meta));
  const symbol = meta.symbols.find(item => item.name === "RESTPutAPIApplicationCommandsResult");
  assert(symbol && pkg.index, "Expected discord-api-types local-fragments with a compact index");
  const files = ["manifest.json", meta.chunks[symbol.chunk], pkg.index];
  const sizes = await Promise.all(files.map(async file => (await load(file)).length));
  const node = mode => [process.execPath, process.argv[1], directory, mode];
  const servers = [
    { server: "node", command: node("--node") },
    ...builds.map(bin => ({ server: bin, command: [bin, directory] })),
    { server: "proxy", command: [builds.at(-1), directory] },
  ];
  for (let round = 1; round <= 5; round++) {
    for (const { server, command } of round % 2 ? servers : [...servers].reverse()) {
      const children = [];
      const agent = new Agent({ keepAlive: true, maxSockets: 1 });
      async function startServer([program, ...args], url) {
        const child = spawn(program, args, { stdio: "inherit" });
        children.push({ child, stopped: once(child, "exit") });
        for (let i = 0; ; i++) {
          assert.equal(child.exitCode, null);
          try { await request(agent, url + files[0]); return; }
          catch (e) {
            if (i >= 100 || e.code !== "ECONNREFUSED") throw e;
            await delay(20);
          }
        }
      }
      try {
        await startServer(command, base);
        const url = server === "proxy" ? base.replace(":3101", ":3102") : base;
        if (server === "proxy") await startServer(node("--proxy"), url);
        const ms = [];
        for (const [i, file] of files.entries()) {
          const expected = createHash("sha256").update(await load(file)).digest("hex");
          assert.equal(await request(agent, url + file, true), expected);
          const count = i === 2 ? 5 : 100;
          const start = performance.now();
          for (let n = 0; n < count; n++) await request(agent, url + file);
          ms.push((performance.now() - start) / count);
        }
        console.log(JSON.stringify({ round, server, sizes, ms }));
      } finally {
        agent.destroy();
        for (const { child } of children) child.kill();
        await Promise.all(children.map(c => c.stopped));
      }
    }
  }
}

function request(agent, url, verify = false) {
  return new Promise((resolve, reject) => {
    get(url, { agent }, response => {
      assert.equal(response.statusCode, 200);
      const hash = verify && createHash("sha256");
      if (hash) response.on("data", bytes => hash.update(bytes));
      response.on("end", () => resolve(hash && hash.digest("hex"))).on("error", reject);
      response.resume();
    }).on("error", reject);
  });
}
