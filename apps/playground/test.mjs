import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

// Exercise the actual browser importer with a tiny inert, deterministic registry fixture.
const source = "export interface User { name: string; id: number } export type UserId = string | number;";
const header = Buffer.alloc(512);
header.write("package/index.d.ts");
header.write(source.length.toString(8).padStart(11, "0"), 124);
const archive = gzipSync(Buffer.concat([header, Buffer.from(source), Buffer.alloc(1536 - source.length)]));
const registry = "https://registry.npmjs.org";
const tarball = registry + "/sample/-/sample-1.0.0.tgz";
const dist = { tarball, integrity: "sha512-" + createHash("sha512").update(archive).digest("base64") };
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const requests = [],
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://**/*", (route) => {
    const url = route.request().url();
    requests.push(url);
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (url === tarball) return route.fulfill({ body: archive, headers });
    if (url === registry + "/sample/1.0.0")
      return route.fulfill({
        json: { name: "sample", version: "1.0.0", types: "index.d.ts", dist },
        headers,
      });
    return route.abort();
  });
  await page.goto(new URL("dist/index.html", import.meta.url).href);
  await page.click("#start");
  await page.fill("#spec", "sample@1.0.0");
  assert.deepEqual(requests, []);
  // Simulate a trapped compiler returning simplified data. Discarding it
  // must leave SQLite untouched and the next request must use a real worker.
  await page.evaluate(() => {
    compiler = {
      postMessage() {
        const pkg = {
          id: { ecosystem: "npm", name: "sample", version: "1.0.0" },
          exports: [], symbols: [], extensions: { "grain.npm": { simplified: true } },
        };
        this.onmessage({ data: { result: { packages: [pkg] } } });
      },
      terminate() {},
    };
  });
  await page.click("#extract");
  await page.waitForSelector("#discard");
  assert.match(await page.innerText("#status"), /links and overloads may be missing/);
  await page.click("#discard");
  assert.deepEqual(requests, []);
  await page.click("#extract");
  await page.waitForSelector("#saveModel", { timeout: 12000 });
  assert.deepEqual(requests, [registry + "/sample/1.0.0", tarball]);
  assert.equal(await page.evaluate(() => libraryState.packages.length), 0);
  await page.context().setOffline(true);
  // A failed write restores the review with its original model, even offline.
  await page.evaluate(() => {
    const save = db.save;
    db.save = () => {
      db.save = save;
      throw Error("Quota exceeded");
    };
  });
  await page.click("#saveModel");
  await page.locator("#status", { hasText: "Quota exceeded" }).waitFor();
  assert.equal(await page.evaluate(() => libraryState.packages.length), 0);
  await page.click("#saveModel");
  await page.waitForSelector(".hit");
  await page.click("[data-view=pins]");
  await page.fill("#snapshot", "first");
  await page.click("#savePin");
  await page.waitForSelector("[data-unpin]");
  await page.reload();
  await page.waitForFunction(() => libraryState?.packages.length === 1);
  const children = await page.evaluate(async () => {
    const code = samples["Client children"].replace("discord.js@14.28.1", "sample@1.0.0").replace('"Client"', '"User"');
    return (await send({ code })).rows;
  });
  assert.equal(children.length, 1);
  assert.equal(children[0].name, "User");
  assert.deepEqual(children[0].children.map((child) => child.name).sort(), ["id", "name"]);
  assert.deepEqual(Object.keys(children[0].children[0]).sort(), ["id", "kind", "name"]);
  await page.click("#packages");
  await page.selectOption("#scope", { index: 1 });
  assert(await page.locator("#remove").isHidden());
  await page.fill("#term", "User");
  await page.locator(".hit").first().click();
  await page.click("[data-view-mode=expand]");
  await page.waitForFunction(
    () => document.querySelector(".viewTools small")?.textContent === "Expanded",
    {},
    { timeout: 12000 },
  );
  assert.match(await page.innerText(".sig"), /name: string/);
  await page.click("[data-view-mode=simplify]");
  await page.waitForFunction(() =>
    /Simplified|Unchanged/.test(document.querySelector(".viewTools small")?.textContent),
  );
  await page.click("[data-original]");
  assert.match(await page.innerText(".sig"), /interface User/);
  await page.click("#packages");
  const download = page.waitForEvent("download");
  await page.click("#download");
  const path = await (await download).path();
  assert.equal((await readFile(path)).subarray(0, 15).toString(), "SQLite format 3");
  await reopenLegacyImage(page, path);
  await page.click("#packages");
  await page.click("[data-view=pins]");
  await page.click("[data-unpin]");
  await page.waitForSelector("[data-unpin]", { state: "detached" });
  await page.click("[data-view=local]");
  await page.selectOption("#scope", { index: 1 });
  await page.click("#remove");
  await page.click("#remove");
  await page.waitForFunction(() => libraryState.packages.length === 0);
  assert.equal(requests.length, 2);
  const stopped = await page.evaluate(async () => {
    const reads = [send({ op: "status" }), send({ op: "status" })];
    stopWorker("Worker interrupted");
    return Promise.all(reads.map(read => read.catch(error => error.message)));
  });
  assert.deepEqual(stopped, ["Worker interrupted", "Worker interrupted"]);
  await page.evaluate(() => send({ op: "status" }));
  assert.deepEqual(errors, []);
  console.log("Explicit extraction, offline save, reload, WASM views, pins, export and eviction passed.");
} finally {
  await browser.close();
}

async function reopenLegacyImage(page, path) {
  const sql = new DatabaseSync(path);
  assert.equal(sql.prepare("SELECT count(*) n FROM grain_v1_pins").get().n, 1);
  // Simulate an older saved image. Opening it must not rebuild indexes on every read.
  sql.exec(`
    DROP INDEX grain_v1_names;
    DROP INDEX grain_v1_owners;
    DROP INDEX grain_v1_summaries;
    DROP INDEX grain_v1_declaration_routes;
    DROP INDEX grain_v1_package_info;
    DROP TABLE grain_v1_surface;
    DROP TABLE grain_v1_additional_exports;
    DROP TABLE grain_v1_bindings;
  `);
  sql.close();
  const legacy = await readFile(path);
  await page.evaluate(async (bytes) => {
    const request = indexedDB.open("graindoc-sqlite");
    await new Promise((resolve, reject) => {
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("files", "readwrite");
        tx.objectStore("files").put(new Uint8Array(bytes), "grain.sqlite");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        db.close();
      };
    });
  }, [...legacy]);
  await page.reload();
  await page.waitForFunction(() => libraryState?.packages.length === 1);
  const rows = await page.evaluate(async () => {
    const code = `const api = db.package("sample@1.0.0", { allEntries: true })
      await db.all(api.exports.where({ minimumRelease: "internal" }).select({ path: true, release: true }))`;
    return (await send({code})).rows;
  });
  assert(rows.some(row => row.path[0] === "User" && row.release === "public"));
  const reopened = await page.evaluate(async () => Array.from(await send({ op: "export" })));
  assert.deepEqual(Buffer.from(reopened), legacy);
}
