import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

test("scrolling builds the strategy, carries it into the app and rewinds the same story", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const origin = "https://www.certain.fit";
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const file = url.pathname === "/your-strategy" ? "/your-strategy.html" : url.pathname;
    return route.fulfill({ path: fileURLToPath(new URL(`../dist${file}`, import.meta.url)) });
  });

  for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto(`${origin}/your-strategy`);
    const pin = page.locator(".strategy-pin");
    const steps = await page.locator(".strategy-timeline > li").all();
    await steps[0].evaluate(el => el.scrollIntoView({ behavior: "instant" }));
    const start = (await steps[0].boundingBox()).y;
    const pinnedAt = (await pin.boundingBox()).y;
    const meter = pin.locator(".strategy-track span");
    const images = new Set();

    async function scrollToStep(step, previous) {
      const id = await step.getAttribute("id");
      const distance = Math.round((await step.boundingBox()).y - start);
      if (distance) await page.mouse.wheel(0, distance);
      await page.waitForFunction(({ id, previous }) =>
        document.querySelector(".strategy-pin").dataset.scene === id &&
        document.querySelector(".strategy-track span").getBoundingClientRect().width !== previous, { id, previous });
      assert.equal(await step.getAttribute("aria-current"), "step");
      assert.ok(Math.abs((await pin.boundingBox()).y - pinnedAt) < 2);
      return (await meter.boundingBox()).width;
    }

    let progress = 0;
    for (const step of steps) {
      const next = await scrollToStep(step, progress);
      assert.ok(next > progress);
      progress = next;
      if (await step.locator("mark").count()) {
        assert.equal(await pin.locator("mark").textContent(), await step.locator("mark").textContent());
      }
      const opener = pin.getByRole("button", { name: /Enlarge/ });
      if (await opener.isVisible()) {
        const src = await pin.locator(".home-phone img").getAttribute("src");
        images.add(src);
        await opener.click();
        const viewer = page.getByRole("dialog");
        await viewer.locator("img").evaluate(image => image.decode());
        assert.equal(await viewer.locator("img").getAttribute("src"), src);
        await page.keyboard.press("Escape");
        assert.ok(await opener.evaluate(button => document.activeElement === button));
      }
    }
    assert.equal(images.size, 3);
    const draftProgress = await scrollToStep(page.locator("#strategy-example"), progress);
    assert.ok(draftProgress < progress);
    assert.ok(await pin.getByText(/AI suggestion/).isVisible());
    assert.ok(await scrollToStep(steps[0], draftProgress) < draftProgress);
    assert.ok(await pin.getByText(/still feel strong/).isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
});
