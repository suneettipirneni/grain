import assert from "node:assert/strict";
import { chromium } from "playwright";

// Run against a local registry explorer with the real React declarations.
const origin = process.env.GRAIN_REGISTRY_URL ?? "http://127.0.0.1:3100";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1380, height: 820 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(new URL("/npm/react/19.3.1?symbol=useMemo", origin).href);
  const signature = page.locator(".signature pre");
  await signature.filter({ hasText: "useMemo" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const rail = page.locator(".desktop-export-rail");
  const filter = rail.getByRole("textbox", { name: "Find a symbol" });
  await filter.fill("use");
  // The filter is deferred. Measure the filtered list after React replaces the initial groups.
  await rail.locator('.symbol-scroll[aria-busy="false"]').waitFor();
  const target = rail.locator('a[title="useState"]');
  await target.scrollIntoViewIfNeeded();
  const list = rail.locator('ul[aria-label="Functions"]');
  const offset = await list.evaluate((el) => el.scrollTop);
  assert.ok(offset > 0);
  const originalInput = await filter.elementHandle();
  const originalList = await list.elementHandle();

  // Hold the response so that the pending state is observable even on a warm cache.
  const release = Promise.withResolvers();
  await page.route("**/npm/react/19.3.1?**", async (route) => {
    await release.promise;
    await route.continue();
  }, { times: 1 });
  await target.click();
  try {
    await target.getByRole("status").waitFor({ state: "attached", timeout: 5000 });
    assert.match(await signature.innerText(), /useMemo/);
  } finally {
    release.resolve();
  }
  await signature.filter({ hasText: "useState" }).waitFor();
  const current = page.locator(".variants a[aria-current]");
  await page.locator(".variants").getByText("2", { exact: true }).click();
  await current.filter({ hasText: "2" }).waitFor();
  await page.goBack();
  await current.filter({ hasText: "1" }).waitFor();
  assert.equal(await originalInput.evaluate((el) => el.isConnected && el.value), "use");
  assert.equal(await originalList.evaluate((el) => el.isConnected && el.scrollTop), offset);
  assert.equal(await target.getAttribute("aria-current"), "page");

  // Long identifiers in a virtual group must fit inside their fixed-height rows.
  await page.setViewportSize({ width: 768, height: 820 });
  await filter.clear();
  const interfaces = rail.locator('ul[aria-label="Interfaces"][data-virtual="true"]');
  await rail.locator("summary").filter({ hasText: "Interfaces" }).click();
  await interfaces.locator("li").first().waitFor();
  const overflowing = await interfaces.locator(".nav-item").evaluateAll((links) =>
    links.filter((link) => {
      const row = link.getBoundingClientRect();
      const text = link.lastElementChild.getBoundingClientRect();
      return text.top < row.top - 1 || text.bottom > row.bottom + 1;
    }).map((link) => link.title),
  );
  assert.deepEqual(overflowing, []);
  const search = await page.locator(".quick-search").boundingBox();
  const toolbar = await page.locator(".article-toolbar").boundingBox();
  assert.ok(Math.abs(search.x - toolbar.x) < 1);

  await page.setViewportSize({ width: 390, height: 844 });
  const exports = page.getByRole("button", { name: "Exports", exact: true });
  const drawer = page.locator(".export-drawer");
  await exports.click();
  await drawer.locator("input[name=q]").fill("useMemo");
  await drawer.locator('a[title="useMemo"]').click();
  await signature.filter({ hasText: "useMemo" }).waitFor();
  await drawer.waitFor({ state: "hidden" });
  await exports.click();
  assert.equal(await drawer.locator("input[name=q]").inputValue(), "useMemo");
  const icon = drawer.locator(".codicon-symbol-function");
  await icon.waitFor();
  assert.ok(await icon.evaluate((el) => {
    const style = getComputedStyle(el);
    return style.fontFamily.includes("codicon") && document.fonts.check("16px codicon") &&
      getComputedStyle(el, "::before").content !== "none" && style.backgroundColor !== "rgba(0, 0, 0, 0)";
  }));
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+k");
  await page.locator(".package-search").waitFor({ timeout: 3000 });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
