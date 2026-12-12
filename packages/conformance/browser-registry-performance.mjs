import assert from "node:assert/strict";
import { chromium } from "playwright";

// Run against a production build with the catalog references available.
const origin = process.env.GRAIN_REGISTRY_URL ?? "http://127.0.0.1:3100";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (["error", "warning"].includes(message.type())) errors.push(message.text());
  });
  page.setDefaultTimeout(10000);
  async function capture(name) {
    if (!process.env.GRAIN_QA_DIR) return;
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations()
        .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
        .map(animation => animation.finished));
    });
    await page.screenshot({ path: process.env.GRAIN_QA_DIR + "/" + name + ".png" });
  }
  const signature = page.locator(".signature pre");
  const picker = page.locator(".package-heading > .package-actions .entry-points");
  await page.goto(new URL("/npm/date-fns/4.4.0?symbol=format", origin).href);
  await signature.filter({ hasText: "function format(" }).waitFor();
  assert.match(await page.title(), /format/);
  assert.equal(await picker.locator("a").count(), 0);
  await picker.locator("summary").click();
  const input = picker.getByRole("searchbox");
  await input.waitFor();
  assert.equal(await picker.locator("a").count(), 80);
  await input.fill("./format (import)");
  const link = picker.getByRole("link", { name: "./format (import)", exact: true });
  await link.waitFor();
  await capture("picker");
  await link.click();
  await page.waitForURL(url => url.searchParams.get("entry") === "./format" &&
    url.searchParams.get("condition") === "import");
  await picker.locator('summary[title="./format (import)"]').waitFor();

  const route = "/npm/discord-api-types/0.38.62?entry=.%2Fv10&symbol=RESTPutAPIApplicationCommandsResult";
  await page.goto(new URL(route, origin).href);
  await signature.filter({ hasText: "RESTPutAPIApplicationCommandsResult" }).waitFor();
  const rail = page.locator(".desktop-export-rail");
  await rail.getByRole("textbox", { name: "Find a symbol" }).fill("APIEmbedThumbnail");
  const next = rail.locator('a[title="APIEmbedThumbnail"]');
  const prefetch = page.waitForRequest(request =>
    request.url().includes("symbol=APIEmbedThumbnail") && request.headers().rsc === "1");
  await next.hover();
  await prefetch;
  assert.equal(new URL(page.url()).searchParams.get("symbol"), "RESTPutAPIApplicationCommandsResult");
  await next.click();
  await signature.filter({ hasText: "interface APIEmbedThumbnail" }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("entry"), "./v10");
  assert.equal(await page.locator("nextjs-portal, .docs-unavailable, .status-page").count(), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(new URL("/npm/next/16.5.1?symbol=NextConfig", origin).href);
  await signature.filter({ hasText: "interface NextConfig" }).waitFor();
  assert.match(await page.title(), /NextConfig/);
  await capture("mobile");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
