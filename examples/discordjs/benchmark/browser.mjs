import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { configuration, pageUrl, reset, rotate, save } from "./common.mjs";

const { arms, pages, version, playwright, output } = await configuration();
const require = createRequire(import.meta.url);
const { chromium } = require(playwright ?? "playwright");
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--disable-background-networking"] });
const rows = [];
try {
  const contexts = new Map();
  for (const arm of arms) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue() : route.abort());
    await context.addInitScript(() => {
      window.benchmarkLcp = 0;
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) window.benchmarkLcp = entry.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
    });
    contexts.set(arm.name, await context.newPage());
    await reset(arm);
  }
  for (let round = 0; round < 13; round++) {
    for (const name of rotate(pages, round)) {
      for (const arm of rotate(arms, round)) {
        const page = contexts.get(arm.name);
        const response = await page.goto(pageUrl(arm, name, version), { waitUntil: "load", timeout: 30000 });
        assert.equal(response.status(), 200);
        assert.match(await page.locator("h1").textContent(), new RegExp(name));
        // Observe paint shortly after load; report this fixed window rather than final field LCP.
        await page.waitForTimeout(200);
        const timings = await page.evaluate(() => {
          const navigation = performance.getEntriesByType("navigation")[0];
          return {
            ttfbMs: navigation.responseStart, loadMs: navigation.loadEventEnd,
            domContentLoadedMs: navigation.domContentLoadedEventEnd,
            observedLcpMs: window.benchmarkLcp,
            transferBytes: navigation.transferSize,
            documentBytes: navigation.encodedBodySize,
          };
        });
        if (round >= 4) rows.push({ round, arm: arm.name, page: name, ...timings });
      }
    }
  }
} finally {
  await browser.close();
}
await save(output, rows);
