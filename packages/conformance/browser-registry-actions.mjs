import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.GRAIN_REGISTRY_URL ?? "http://127.0.0.1:3100";
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const hold = Promise.withResolvers();
  let failures = 0;
  await page.route("**/api/search?**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const query = params.get("q");
    const offset = Number(params.get("from"));
    if (query === "slow") {
      await hold.promise;
    }
    if (offset && failures++ === 0) return route.fulfill({ status: 503, json: {} });
    const name = [params.get("registry"), query, offset].join("-");
    const items = [{ name, version: "1.0.0", description: "Example" }];
    await route.fulfill({ json: { items, received: 1, total: query === "paged" ? 2 : 1 } });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  await page.goto(origin);
  const input = page.locator("#search");
  await input.fill("first");
  await link("npm-first-0").waitFor();
  const started = page.waitForRequest("**/api/search?**q=slow**");
  await input.fill("slow");
  await started;
  try {
    await link("npm-first-0").waitFor();
    await input.fill("fast");
    await link("npm-fast-0").waitFor();
  } finally {
    hold.resolve();
  }
  await button("Cargo").click();
  await link("cargo-fast-0").waitFor();
  assert.equal(await link("npm-slow-0").count(), 0);
  assert.equal(await link("npm-fast-0").count(), 0);

  await input.fill("paged");
  await button("Retry").waitFor();
  await link("cargo-paged-0").waitFor();
  await button("Retry").click();
  await link("cargo-paged-1").waitFor();
  assert.equal(await link("cargo-paged-0").count(), 1);

  await page.goto(new URL("/npm/react/19.3.1?symbol=useState", origin).href);
  const signature = page.locator(".signature pre");
  await signature.waitFor();
  const original = await signature.textContent();
  const release = Promise.withResolvers();
  await page.route("**/npm/react/19.3.1?**", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await release.promise;
    await route.continue();
  });
  await button("Expand one type level").click();
  const group = page.getByRole("group", { name: "Type expansion" });
  try {
    await group.and(page.locator('[aria-busy="true"]')).waitFor();
    assert.equal(await group.locator(".type-level").innerText(), "1");
    assert.equal(await signature.textContent(), original);
  } finally {
    release.resolve();
  }
  await group.and(page.locator('[aria-busy="false"]')).waitFor();
  assert.equal(await group.locator(".type-level").innerText(), "1");
  assert.notEqual(await signature.textContent(), original);
  await button("Collapse one type level").click();
  await group.and(page.locator('[aria-busy="false"]')).waitFor();
  assert.equal(await signature.textContent(), original);
  // Declining storage and clipboard access must leave confirmed state intact.
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("Storage unavailable");
    };
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new DOMException("Clipboard unavailable")) },
    });
  });
  const bookmark = page.locator(".package-sidebar .save-package");
  await bookmark.click();
  await page.locator(".storage-error").waitFor();
  assert.equal(await bookmark.getAttribute("aria-pressed"), "false");
  await button("Dismiss").click();
  await page.locator(".signature .copy-button").click();
  await page.getByText("Could not copy the code.").waitFor({ state: "attached" });
  await page.keyboard.press("Control+k");
  const dialog = page.locator(".package-search");
  await dialog.getByRole("textbox").fill("fast");
  await dialog.getByText("npm-fast-0").waitFor();
  await dialog.getByRole("button", { name: "Cargo" }).click();
  await dialog.getByText("cargo-fast-0").waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
