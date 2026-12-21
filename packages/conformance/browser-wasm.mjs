import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { chromium } from "playwright";
import { parseApiModel } from "@graindoc/model";

const workspace = new URL("../wasm/", import.meta.url);
const build = spawnSync("node", ["node_modules/vite/bin/vite.js", "build", "example"], {
  cwd: workspace, encoding: "utf8",
});
assert.equal(build.status, 0, build.stderr);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const files = [];
  page.on("pageerror", error => console.error(error.message));
  await page.route("**/*", async route => {
    const { origin, pathname, search } = new URL(route.request().url());
    assert.equal(search, "");
    assert.equal(origin, "https://preview.test");
    assert.equal(route.request().method(), "GET");
    const path = pathname === "/" ? "index.html" : pathname.slice(1);
    files.push(path);
    await route.fulfill({
      body: await readFile(new URL("example/dist/" + path, workspace)),
      contentType: { ".js": "text/javascript", ".wasm": "application/wasm", ".html": "text/html" }[extname(path)],
    });
  });
  await page.goto("https://preview.test/");
  assert.equal(await page.evaluate(() => crossOriginIsolated), false);
  const run = page.getByRole("button", { name: "Generate" });
  assert.equal(files.some(file => file.endsWith(".wasm")), false);
  await run.click();
  await page.getByRole("status").filter({ hasText: /Generated|Error|stopped/ }).waitFor({ timeout: 10000 });
  assert.match(await page.getByRole("status").textContent(), /^Generated/);
  assert.match(await page.locator("pre").textContent(), /findBook/);
  assert.equal(files.filter(file => file.endsWith(".wasm")).length, 1);
  const count = files.length;
  await page.context().setOffline(true);
  await page.locator("textarea").fill("/** @public */ export interface Edited { id: string }");
  await run.click();
  await page.locator("pre").filter({hasText: "Edited"}).waitFor({ timeout: 5000 });
  const href = await page.locator("a").getAttribute("href");
  const model = parseApiModel(await page.evaluate(async url => (await fetch(url)).json(), href));
  assert(model.packages[0].symbols.some(symbol => symbol.name === "Edited"));
  assert(!model.packages[0].symbols.some(symbol => symbol.name === "Book"));
  assert.equal(files.length, count);
  console.log("Chromium generated Markdown and an offline edited model in a module worker.");
} finally {
  await browser.close();
}
