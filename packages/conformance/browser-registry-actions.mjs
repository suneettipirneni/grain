import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

const origin = process.env.GRAIN_REGISTRY_URL ?? "http://127.0.0.1:3100";
async function fixture(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const hold = Promise.withResolvers();
  let failures = 0;
  await page.route("https://registry.npmjs.org/-/v1/search?**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const query = params.get("text");
    const offset = Number(params.get("from"));
    if (query === "slow") {
      await hold.promise;
    }
    if (offset && failures++ === 0) return route.fulfill({ status: 503, json: {} });
    const name = ["npm", query, offset].join("-");
    const objects = [{ package: { name, version: "1.0.0", description: "Example" } }];
    await route.fulfill({ json: { objects, total: query === "paged" ? 2 : 1 } });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  return { page, errors, hold, button, link };
}

test("search ignores stale pages and retries a failed offset", async t => {
  const { page, errors, hold, button, link } = await fixture(t);
  await page.goto(origin);
  const input = page.locator("#search");
  await input.fill("first");
  await link("npm-first-0").waitFor();
  const started = page.waitForRequest("**/v1/search?**text=slow**");
  await input.fill("slow");
  await started;
  try {
    await link("npm-first-0").waitFor();
    await input.fill("fast");
    await link("npm-fast-0").waitFor();
  } finally {
    hold.resolve();
  }
  assert.equal(await link("npm-slow-0").count(), 0);
  await input.fill("paged");
  await link("npm-paged-0").waitFor();
  await button("Load more").click();
  await button("Retry").waitFor();
  await link("npm-paged-0").waitFor();
  await button("Retry").click();
  await link("npm-paged-1").waitFor();
  assert.equal(await link("npm-paged-0").count(), 1);
  assert.equal(await button("Load more").count(), 0);
  assert.equal(await button("Retry").count(), 0);
  await page.reload();
  await link("npm-paged-0").waitFor();
  assert.deepEqual(errors, []);
});

test("the registry resolves local ancestors and previews from the same release", async t => {
  const { page, errors } = await fixture(t);
  await page.goto(new URL("/npm/react/19.3.1?symbol=ClassAttributes", origin).href);
  await page.waitForLoadState("networkidle");
  const ancestry = page.locator(".ancestry-root").filter({ visible: true });
  const parent = ancestry.getByRole("link", { name: /Ref\s*Attributes/ });
  await parent.waitFor();
  assert.match(await ancestry.textContent(), /ClassAttributes.*RefAttributes<T>.*extends\s*Attributes/);
  await page.mouse.move(10, 10);
  await parent.hover();
  const preview = page.locator('.type-preview pre[aria-label="Type signature"]');
  await preview.waitFor();
  assert.match(await preview.textContent(), /RefAttributes/);
  assert.deepEqual(errors, []);
});

test("declaration controls preserve confirmed state while pending", async t => {
  const { page, errors, button } = await fixture(t);
  await page.goto(new URL("/npm/react/19.3.1?symbol=useState", origin).href);
  const signature = page.getByRole("region", { name: "Declaration source" }).locator("pre");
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
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
});
