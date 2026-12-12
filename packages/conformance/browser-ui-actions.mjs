import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.GRAIN_UI_URL ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type())) errors.push(message.text());
  });
  await page.goto(new URL("/actions.test.html", origin).href);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const group = page.locator('[data-slot="toggle-group"]');
  const idle = () => page.locator('[data-slot="toggle-group"]:not([data-pending])').waitFor();
  await page.waitForSelector("button").catch((error) => {
    throw new Error(errors.join(", ") || error.message);
  });
  await button("Prevent").click();
  await page.getByRole("switch").press("Space");
  assert.equal(await page.locator("code").textContent(), "");

  // Hold each write until explicitly released. Later edits should paint immediately.
  await button("b").click();
  assert.equal(await group.getAttribute("aria-busy"), "true");
  assert.equal(await button("b").getAttribute("aria-pressed"), "true");
  await button("c").click();
  assert.equal(await button("c").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("output").textContent(), "a");
  await button("Confirm").click();
  await page.locator("code", { hasText: "b,c" }).waitFor();
  await button("Decline").click();
  await idle();
  assert.equal(await button("b").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("output").textContent(), "b");

  for (const name of ["Run", "Send"]) {
    await button(name).click();
    assert.equal(await button(name).getAttribute("aria-busy"), "true");
    assert.ok(await button(name).isDisabled());
    await button("Decline").click();
    await button(name).and(page.locator(":enabled")).waitFor();
  }
  assert.equal(await page.locator("code").textContent(), "b,c,button,form");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
