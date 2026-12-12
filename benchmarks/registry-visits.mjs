// Run from a workspace with packages/conformance's Playwright and a Chromium installation.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(new URL("../packages/conformance/package.json", import.meta.url));
const { chromium } = require("playwright");
const [beforeSite, beforeBin, afterSite, afterBin, rounds = "3"] = process.argv.slice(2);
if (!afterBin || !Number.isSafeInteger(+rounds) || +rounds < 1) {
  throw new Error("Usage: node benchmarks/registry-visits.mjs BEFORE_APP BEFORE_BIN AFTER_APP AFTER_BIN [ROUNDS]");
}
const port = process.env.BENCH_PORT || "3176";
const cases = [
  ["/npm/discord-api-types/0.38.62?entry=.%2Fv10&symbol=RESTPutAPIApplicationCommandsResult", "RESTPutAPIApplicationCommandsResult"],
  ["/npm/lodash/4.18.1?symbol=LoDashStatic&symbol=toFinite", "toFinite"],
  ["/npm/@discordjs/core/2.7.0?symbol=Client", "class Client"],
  ["/cargo/serde/1.0.230?symbol=Serialize&kind=trait", "trait Serialize"],
  ["/pypi/requests/2.32.5?symbol=PreparedRequest", "class PreparedRequest"],
].filter(([route]) => !process.env.BENCH_RELEASE || route.split("?")[0] === process.env.BENCH_RELEASE);
assert(cases.length, "BENCH_RELEASE must match a pinned benchmark route");
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "grain-registry-bench-"));

async function isolateBuild(site, label) {
  const source = path.resolve(site);
  const app = path.join(scratch, label);
  await fs.mkdir(app);
  const next = createRequire(path.join(source, "package.json")).resolve("next/dist/bin/next");
  await fs.symlink(path.join(source, "node_modules"), path.join(app, "node_modules"), "dir");
  for (const name of ["package.json", "next.config.ts", ".next"]) {
    await fs.cp(path.join(source, name), path.join(app, name), {
      recursive: true,
      filter: file => !["cache", "dev"].includes(path.basename(file)),
    });
  }
  return { app, next, compiler: path.join(source, "node_modules/grain-typescript") };
}

async function visit(browser, url, needle) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const traceTransitions = process.env.BENCH_TRANSITIONS === "1";
    if (traceTransitions) await page.addInitScript(() => {
      const start = document.startViewTransition;
      window.reveals = [];
      if (!start) return;
      document.startViewTransition = function (...args) {
        const entry = { start: performance.now() };
        window.reveals.push(entry);
        const transition = start.apply(this, args);
        transition.ready.then(() => {
          entry.ready = performance.now();
          entry.names = document.getAnimations().map(a => [a.animationName, a.effect.getTiming().duration]);
        }, error => { entry.error = error.message; });
        transition.finished.then(() => { entry.finished = performance.now(); });
        return transition;
      };
    });
    await page.addInitScript(expected => {
      const observer = new MutationObserver(() => {
        const signature = document.querySelector(".signature pre");
        if (signature?.getBoundingClientRect().height && signature.textContent.includes(expected)) {
          window.signatureVisible = performance.now();
          observer.disconnect();
        }
      });
      observer.observe(document, { subtree: true, childList: true, attributes: true });
    }, needle);
    await page.goto(url, { waitUntil: "commit" });
    await page.waitForFunction(() => typeof window.signatureVisible === "number", null, { timeout: 130000 });
    // Leave time to collect completion events after the measured signature.
    if (traceTransitions) await page.waitForTimeout(450);
    return await page.evaluate(() => {
      const navigation = performance.getEntriesByType("navigation")[0];
      return {
        usable: window.signatureVisible, ttfb: navigation.responseStart, end: navigation.responseEnd,
        transitions: window.reveals,
      };
    });
  } finally {
    await context.close();
  }
}

async function sample(browser, build, label, binary, round, route, needle) {
  const tmp = await fs.mkdtemp(path.join(scratch, "visit-"));
  const models = path.join(tmp, "models");
  const prebuilt = process.env.BENCH_MODELS;
  if (prebuilt) await fs.cp(prebuilt, models, { recursive: true });
  const log = await fs.open(path.join(tmp, "next.log"), "w");
  const readLog = () => fs.readFile(path.join(tmp, "next.log"), "utf8");
  const server = spawn(process.execPath, [build.next, "start", "-H", "127.0.0.1", "-p", port], {
    cwd: build.app, stdio: ["ignore", log.fd, log.fd],
    env: { ...process.env,
      GRAIN_CRAWLER_NATIVE: label === "after" ? process.env.BENCH_NATIVE : undefined,
      GRAIN_REGISTRY_OFFLINE: prebuilt ? "1" : process.env.GRAIN_REGISTRY_OFFLINE,
      GRAIN_CACHE_DIR: models, GRAIN_BIN: path.resolve(binary),
      npm_config_cache: path.join(tmp, "npm"), GRAIN_TYPESCRIPT: process.env.GRAIN_TYPESCRIPT || build.compiler },
  });
  const stopped = once(server, "exit");
  try {
    for (let i = 0; i < 200 && !(await readLog()).includes("Ready"); i++) {
      if (server.exitCode !== null) throw new Error(await readLog());
      await delay(50);
    }
    assert((await readLog()).includes("Ready"), "Next failed to start");
    for (const state of [prebuilt ? "prebuilt" : "cold", "warm"]) {
      const timings = await visit(browser, "http://127.0.0.1:" + port + route, needle);
      // Measure server-side preview reuse separately, after both navigations.
      // Node fetch has no browser HTTP cache to satisfy repeat requests.
      if (state === "warm" && process.env.BENCH_PREVIEW === "1") {
        timings.previewMs = [];
        const url = "http://127.0.0.1:" + port + "/api/preview?href=" + encodeURIComponent(route);
        for (let i = 0; i < 4; i++) {
          const start = performance.now();
          const response = await fetch(url);
          assert.equal(response.status, 200);
          const preview = await response.json();
          timings.previewMs.push(performance.now() - start);
          assert(preview.tokens.map(token => token.text).join("").includes(needle), "missing preview signature");
        }
      }
      const generations = (await readLog()).split("[grain] generating").length - 1;
      assert.equal(generations, prebuilt ? 0 : 1, "unexpected registry generation count");
      const entries = await fs.readdir(models);
      assert.equal(entries.length, 1);
      await fs.access(path.join(models, entries[0], "manifest.json"));
      console.log(JSON.stringify({ round, label, route, state, generations, ...timings }));
    }
  } catch (error) {
    console.error(await readLog());
    throw error;
  } finally {
    server.kill();
    await stopped;
    await log.close();
    await fs.rm(path.join(build.app, ".next/cache"), { recursive: true, force: true });
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

try {
  const before = ["before", await isolateBuild(beforeSite, "before"), beforeBin];
  const after = ["after", await isolateBuild(afterSite, "after"), afterBin];
  const browser = await chromium.launch();
  try {
    for (let round = 1; round <= +rounds; round++) {
      for (const [label, build, binary] of (round % 2 ? [before, after] : [after, before])) {
        for (const [route, needle] of cases) {
          await sample(browser, build, label, binary, round, route, needle);
        }
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await fs.rm(scratch, { recursive: true, force: true });
}
