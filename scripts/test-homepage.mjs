import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

test("the homepage is limited to the coaching story and recommendation page, with a sticky free-call CTA", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "no-preference" });
  const origin = "https://www.certain.fit";
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const file = url.pathname === "/" ? "/index.html" : url.pathname;
    return route.fulfill({ path: fileURLToPath(new URL(`../dist${file}`, import.meta.url)) });
  });
  await page.goto(origin);
  assert.equal(await page.locator(".home-album").getAttribute("href"), "/coach");
  assert.equal(await page.locator(".home-review").count(), 0);
  assert.equal(await page.locator(".home-announcement").textContent(), "PERSONALLY LED BY AKSHAT, LIMITED COACHING SPACES AVAILABLE");
  assert.equal((await page.locator(".home-contact").textContent()).trim(), "Book a Free Call");
  assert.equal(await page.locator(".home-recommendations-empty").textContent(), "Client recommendations will appear here once they’re approved for publication.");
  assert.equal(await page.locator("#main .showcase-home > .home-intro, #main .showcase-home > .home-recommendations").count(), 2);
  assert.equal(await page.locator("#main .showcase-home .home-tour, #main .showcase-home .home-programme, #main .showcase-home .home-closing").count(), 0);
  assert.equal(await page.getByText("Certain App", { exact: true }).count(), 0);
  for (const [width, height] of [[320, 568], [375, 548], [390, 664], [402, 714], [430, 932], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const layout = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      return {
        image: box(".home-album"), caption: box(".home-feature figcaption"),
        process: box(".home-paths a:first-child"), book: box(".home-paths a:last-child"),
        strip: box(".home-employers"), width: document.documentElement.scrollWidth,
      };
    });
    assert.equal(layout.width, width);
    assert.ok(Math.abs(layout.image.height - layout.image.width * 9 / 16) < 1);
    assert.equal(layout.image.bottom, layout.caption.top);
    assert.ok(layout.caption.bottom < layout.process.top);
    assert.equal(layout.process.top, layout.book.top);
    assert.ok(layout.process.bottom < layout.strip.top);
    assert.ok(layout.strip.bottom <= height + 1, `Strip ends at ${layout.strip.bottom} on ${width} × ${height}`);
  }
  await page.getByRole("button", { name: "Pause company strip" }).click();
  const track = page.locator(".home-employer-track");
  assert.equal(await track.evaluate(node => getComputedStyle(node).animationPlayState), "paused");
  await page.getByRole("button", { name: "Resume company strip" }).click();
  assert.equal(await track.evaluate(node => getComputedStyle(node).animationPlayState), "running");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await track.evaluate(node => node.getAnimations().length), 0);
  const companyOrder = ["Google", "Deliveroo", "Salesforce", "Microsoft", "DoorDash", "Honeywell"];
  const logos = page.locator(".home-employer-track > div").first().locator("img");
  assert.deepEqual(await logos.evaluateAll(images => images.map(image => new URL(image.src).pathname)), [
    "/company-logos/google.svg", "/company-logos/deliveroo.svg", "/company-logos/salesforce.svg",
    "/company-logos/microsoft.svg", "/company-logos/doordash.svg", "/company-logos/honeywell.svg",
  ]);
  assert.ok(await logos.evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)));
  assert.ok(Math.abs(companyOrder.indexOf("Deliveroo") - companyOrder.indexOf("DoorDash")) > 1);
  assert.equal(await track.locator("span:visible").count(), companyOrder.length);
  assert.match(await page.locator(".home-employers").getAttribute("aria-label"), /not endorsers/i);
  await page.locator(".home-recommendations").evaluate(element => element.scrollIntoView());
  await page.waitForTimeout(100);
  assert.equal(Math.round((await page.locator(".home-header").boundingBox()).y), 0);
  assert.ok(await page.locator(".home-header .home-contact").isVisible());
  assert.equal(await page.locator("#coaching-credentials .home-certified-by").textContent(), "Certified by");
  assert.equal(await page.locator("#coaching-credentials .home-provider-logo").count(), 2);
  assert.equal(await page.locator("#coaching-credentials .home-provider > span").nth(0).textContent(), "Precision Nutrition, Canada");
  assert.equal(await page.locator("#coaching-credentials .home-provider > span").nth(1).textContent(), "National Fitness & Nutrition Academy");
  assert.deepEqual(await page.locator("#coaching-credentials .home-provider-instagram").evaluateAll(as => as.map(a => a.href)), [
    "https://www.instagram.com/precisionnutrition/",
    "https://www.instagram.com/nfna.education/",
  ]);
  assert.ok(await page.locator("#coaching-credentials").evaluate(node => node.textContent.includes("Certified by") && !node.textContent.includes("Qualifications")));
});

test("local story preview and recommendation profiles work with a keyboard", async t => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0, hmr: false, open: false } });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 402, height: 714 } });
  await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  await page.goto(server.resolvedUrls.local[0]);
  const story = page.getByRole("button", { name: "Watch Akshat’s story" });
  await story.press("Enter");
  await page.getByRole("dialog", { name: "Video not supplied" }).waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await story.evaluate(node => node === document.activeElement));
  const reviews = page.locator(".home-review button");
  assert.equal(await reviews.count(), 3);
  assert.equal(await reviews.first().getAttribute("aria-expanded"), "true");
  for (const index of [1, 2, 0]) {
    await reviews.nth(index).press("Enter");
    assert.equal(await page.locator(".home-review.is-open").count(), 1);
    assert.ok(await page.locator(`#recommendation-${index}`).isVisible());
  }
  const credentials = page.locator("#coaching-credentials");
  assert.equal(await credentials.locator("a").count(), 4);
  assert.equal(await credentials.locator(".home-provider-logo").count(), 2);
  assert.equal(await credentials.locator(".home-provider-instagram").count(), 2);
  assert.equal(await credentials.locator(".home-provider-logo").nth(0).getAttribute("href"),
    "https://www.precisionnutrition.com/nutrition-certification");
  assert.equal(await credentials.locator(".home-provider-logo").nth(1).getAttribute("href"),
    "https://www.nfna.in/diploma-nutrition-course/");
  assert.deepEqual(await credentials.locator(".home-provider-instagram").evaluateAll(links => links.map(link => link.getAttribute("href"))), [
    "https://www.instagram.com/precisionnutrition/",
    "https://www.instagram.com/nfna.education/",
  ]);
  assert.deepEqual(await credentials.locator(".home-provider > span").allTextContents(), [
    "Precision Nutrition, Canada", "National Fitness & Nutrition Academy",
  ]);
  for (const [width, height] of [[402, 714], [375, 548]]) {
    await page.setViewportSize({ width, height });
    const start = await page.locator(".home-recommendations").boundingBox();
    const footer = await credentials.boundingBox();
    assert.ok(footer.y + footer.height - start.y <= height);
  }
});
