import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

test("Keepsake keeps the opening photo in the story and the reader controls active across widths", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const origin = "https://www.certain.fit";
  const path = "/editorials/rethinking-weight-loss";
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 204 });
    const file = url.pathname === path ? `${path}.html` : url.pathname;
    return route.fulfill({ path: fileURLToPath(new URL(`../dist${file}`, import.meta.url)) });
  });
  await page.goto(origin + path);

  const title = page.getByRole("heading", { level: 1 });
  const teaser = page.locator(".reader-keepsake");
  const prints = page.locator(".editorial-prose figure");
  const first = prints.first();
  const opening = await title.boundingBox();
  const hero = await first.boundingBox();
  assert.ok(opening.x + opening.width < hero.x, "The headline and photograph must not overlap");
  assert.ok(hero.y + hero.height <= 768, "The full portrait and caption fit on a laptop");
  const text = await page.locator(".ed-lead-para").boundingBox();
  assert.ok(text.y >= hero.y + hero.height && Math.abs(text.x * 2 + text.width - 1366) < 2);

  await teaser.click();
  await page.keyboard.press("ArrowRight");
  const viewer = page.getByRole("dialog");
  const second = prints.nth(1);
  assert.equal(await viewer.locator("img").getAttribute("src"), await second.locator("img").evaluate(img => img.src));
  await page.setViewportSize({ width: 820, height: 1060 });
  await viewer.getByRole("button", { name: "See in story" }).click();
  assert.ok(await second.locator("button").evaluate(el => document.activeElement === el));

  const contents = page.getByRole("button", { name: "Contents and text size" });
  await contents.click();
  await viewer.getByRole("link").nth(1).click();
  await page.waitForFunction(() => window.location.hash && document.querySelector(window.location.hash)?.getBoundingClientRect().top < 160);
  assert.ok(await page.locator(".reader-bar > span").evaluate(meter => meter.getBoundingClientRect().width > 0));
  await contents.click();
  assert.equal(await viewer.locator("[aria-current]").getAttribute("href"), new URL(page.url()).hash);
  await page.keyboard.press("Escape");

  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForFunction(() => {
      const strip = document.querySelector(".reader-keepsake").getBoundingClientRect();
      const photo = document.querySelector(".editorial-prose figure").getBoundingClientRect();
      return strip.width > 0 && strip.bottom <= photo.top && Math.abs(photo.width - strip.width) < 1;
    });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
});
