import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";

// EAN-13 modules for 3017620422003, an invalid final digit and an unrelated product.
const valid = "10100011010011001001000100001010011011000110101010101110011011001101100111001011100101000010101";
const invalid = "10100011010011001001000100001010011011000110101010101110011011001101100111001011100101011100101";
const other = "10100010110100111001100100110110000101001001101010111001011011001110010111001011001101001110101";
const code = "3017620422003";
const origin = "https://www.certain.fit";
const image = "https://images.openfoodfacts.org/images/products/301/762/042/2003/front_en.879.200.jpg";
const thumb = image.replace(".200.jpg", ".100.jpg");
const product = { code, brands: "Example", product_name: "Hazelnut spread", product_quantity: 400,
  product_quantity_unit: "g", serving_quantity: 15, serving_quantity_unit: "g", image_front_small_url: image, image_front_thumb_url: thumb,
  nutriments: { "energy-kcal_100g": 539, proteins_100g: 6, carbohydrates_100g: 58, fat_100g: 31, sodium_100g: 0.1 } };
let browser;
before(async () => { browser = await chromium.launch({ channel: "chrome" }); });
after(async () => browser?.close());

async function scanner(t, { portrait = false, denied = false, fromMeal = false, delayed = false, lookup, photoMode } = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, serviceWorkers: "block" });
  t.after(() => page.close());
  page.setDefaultTimeout(8000);
  const requests = [], errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("filechooser", () => errors.push("Opened a file picker during live scanning"));
  await page.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin && !url.pathname.startsWith("/api/")) {
      const path = url.pathname === "/app/nutrition" ? "/app.html" : url.pathname;
      return route.fulfill({ path: fileURLToPath(new URL(`../dist${path}`, import.meta.url)) });
    }
    if (url.hostname === "world.openfoodfacts.org" && request.method() === "GET") {
      requests.push(url.pathname);
      if (lookup) return lookup(route);
      return route.fulfill({ json: { status: "success", product }, headers: { "Access-Control-Allow-Origin": "*" } });
    }
    if (url.href === image && photoMode === "stall") return;
    if (url.href === image || url.href === thumb) {
      if (photoMode === "broken") return route.abort();
      return route.fulfill({ path: fileURLToPath(new URL("../public/foods/meal-default.png", import.meta.url)) });
    }
    errors.push(`Unexpected request: ${url.hostname}`);
    return route.abort();
  });
  await page.addInitScript(({ portrait, denied, delayed, invalid, other }) => {
    window.webkit = { messageHandlers: { certainDiary: { postMessage() {} } } };
    if (portrait) Object.defineProperty(window, "BarcodeDetector", { value: undefined });
    window.cameras = [];
    window.framesRead = 0;
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      if (args[0] instanceof HTMLVideoElement) window.framesRead++;
      return draw.apply(this, args);
    };
    navigator.mediaDevices.getUserMedia = async options => {
      if (options.audio !== false || options.video.facingMode.ideal !== "environment") throw new Error("Unexpected camera");
      if (denied) throw new DOMException("Permission denied", "NotAllowedError");
      const canvas = document.createElement("canvas");
      const w = canvas.width = portrait ? 720 : 1280;
      const h = canvas.height = portrait ? 1280 : 720;
      const ctx = canvas.getContext("2d");
      window.bars = invalid;
      function frame() {
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "black";
        for (const [pattern, y] of [[other, h / 2 - 300], [window.bars, h / 2 - 50]]) {
          [...pattern].forEach((bit, i) => {
            if (bit === "1") ctx.fillRect(w / 2 - pattern.length * 2 + i * 4, y, 4, 100);
          });
        }
      }
      const stream = canvas.captureStream(15);
      window.cameras.push(stream.getVideoTracks()[0]);
      if (delayed) await new Promise(resolve => { window.grant = resolve; });
      frame();
      const timer = setInterval(() => {
        if (stream.active) frame();
        else clearInterval(timer);
      }, 80);
      return stream;
    };
  }, { portrait, denied, delayed, invalid, other });
  await page.goto(`${origin}/app/nutrition?native=1`);
  if (fromMeal) {
    await page.locator(".ml-actions").getByText("Log meal").click();
    await page.getByRole("button", { name: "Scan barcode", exact: true }).click();
  } else await page.locator(".ml-actions").getByText("Scan", { exact: true }).click();
  return { page, requests, errors };
}

for (const portrait of [false, true]) {
  test(`live ${portrait ? "portrait ZXing" : "landscape"} feed reads only a valid in-frame code and opens Review once`, async t => {
    const { page, requests, errors } = await scanner(t, { portrait, fromMeal: portrait });
    await page.waitForFunction(() => window.framesRead >= 4);
    assert.deepEqual(requests, []);
    assert.equal(await page.locator(".nt-camera video").isVisible(), true);
    await page.evaluate(pattern => { window.bars = pattern; }, valid);
    const review = page.locator('.ml-dialog[data-mode="Review"]');
    await review.getByText("Hazelnut spread · Example", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.cameras[0].readyState), "ended");
    assert.equal(await review.locator(".ml-market-options button").count(), 2);
    assert.ok(await review.getByText("539 kcal", { exact: true }).isVisible());
    assert.ok(await review.getByText("More nutrients", { exact: true }).isVisible());
    await review.locator(".ml-glyph[data-pack] img").waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("certain:nutrition:v1")), null);
    await review.locator(".ml-market-options button").filter({ hasText: "15 g" }).click();
    assert.ok(await review.getByRole("button", { name: "Edit calories, 81 kcal" }).isVisible());
    assert.deepEqual(requests, [`/api/v3/product/${code}`]);
    assert.deepEqual(errors, []);
  });
}

test("leaving a scan releases the camera and prevents stale reads", async t => {
  const { page, requests, errors } = await scanner(t);
  await page.waitForFunction(() => window.framesRead > 0);
  await page.getByRole("button", { name: "Enter barcode instead" }).click();
  await page.waitForFunction(() => window.cameras[0].readyState === "ended");
  await page.getByRole("button", { name: "Scan again" }).click();
  await page.waitForFunction(() => window.cameras.length === 2);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.waitForFunction(() => window.cameras.every(track => track.readyState === "ended"));
  await page.getByText(/Camera paused/).waitFor();
  assert.equal(await page.locator(".nt-camera video").count(), 0);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});

test("a late camera permission grant cannot restart a dismissed scanner", async t => {
  const { page, requests, errors } = await scanner(t, { delayed: true });
  await page.waitForFunction(() => Boolean(window.grant));
  await page.locator('.ml-dialog[data-mode="Scan"]').getByRole("button", { name: "Close", exact: true }).click();
  await page.locator(".nt-camera video").waitFor({ state: "detached" });
  await page.evaluate(() => window.grant());
  await page.waitForFunction(() => window.cameras[0].readyState === "ended");
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});

test("denied camera access offers a working number fallback without a photo", async t => {
  const { page, requests, errors } = await scanner(t, { denied: true });
  await page.getByText(/Allow camera access/).waitFor();
  await page.getByLabel("Barcode number").fill(code);
  await page.getByRole("button", { name: "Look up barcode" }).click();
  await page.locator('.ml-dialog[data-mode="Review"]').waitFor();
  assert.deepEqual(requests, [`/api/v3/product/${code}`]);
  assert.deepEqual(errors, []);
});

test("a missing product keeps the scanned number and lets the member scan again", async t => {
  const { page, requests, errors } = await scanner(t, { lookup: route =>
    route.fulfill({ status: 404, json: {}, headers: { "Access-Control-Allow-Origin": "*" } }) });
  await page.waitForFunction(() => window.framesRead > 0);
  await page.evaluate(pattern => { window.bars = pattern; }, valid);
  await page.getByText(/barcode wasn't found/).waitFor();
  assert.equal(await page.getByLabel("Barcode number").inputValue(), code);
  assert.equal(await page.evaluate(() => window.cameras[0].readyState), "ended");
  await page.getByRole("button", { name: "Scan again" }).click();
  await page.waitForFunction(() => window.cameras.length === 2);
  assert.deepEqual(requests, [`/api/v3/product/${code}`]);
  assert.deepEqual(errors, []);
});

test("a stalled pack photo does not delay nutrition or cause a second barcode lookup", async t => {
  const { page, requests, errors } = await scanner(t, { photoMode: "stall" });
  await page.waitForFunction(() => window.framesRead > 0);
  await page.evaluate(pattern => { window.bars = pattern; }, valid);
  const review = page.locator('.ml-dialog[data-mode="Review"]');
  await review.getByText("539 kcal", { exact: true }).waitFor();
  assert.equal(await review.locator(".ml-photo-link").count(), 0);
  await review.locator(".ml-market-options button").filter({ hasText: "15 g" }).click();
  assert.ok(await review.getByRole("button", { name: "Save", exact: true }).isEnabled());
  await review.locator(".ml-glyph[data-pack] img").waitFor();
  assert.equal(await review.locator(".ml-photo-link").getAttribute("href"), thumb);
  assert.deepEqual(requests, [`/api/v3/product/${code}`]);
  assert.deepEqual(errors, []);
});

test("unavailable front images leave the product, manual portion and default icon intact", async t => {
  const { page, requests, errors } = await scanner(t, { photoMode: "broken" });
  await page.waitForFunction(() => window.framesRead > 0);
  const fallback = page.waitForRequest(thumb);
  await page.evaluate(pattern => { window.bars = pattern; }, valid);
  await fallback;
  const review = page.locator('.ml-dialog[data-mode="Review"]');
  await review.locator(".ml-glyph img").waitFor({ state: "detached" });
  assert.ok(await review.locator(".ml-glyph svg").isVisible());
  assert.equal(await review.locator(".ml-photo-link").count(), 0);
  await review.getByRole("spinbutton").fill("25");
  assert.ok(await review.getByRole("button", { name: "Edit calories, 135 kcal" }).isVisible());
  assert.deepEqual(requests, [`/api/v3/product/${code}`]);
  assert.deepEqual(errors, []);
});

test("closing during lookup cancels the request and cannot open product review", async t => {
  const pending = Promise.withResolvers();
  const { page, requests, errors } = await scanner(t, { lookup: () => pending.promise });
  await page.waitForFunction(() => window.framesRead > 0);
  const cancelled = page.waitForEvent("requestfailed", req => req.url().includes(`/product/${code}`));
  await page.evaluate(pattern => { window.bars = pattern; }, valid);
  await page.getByText(/Looking up product/).waitFor();
  assert.equal(await page.evaluate(() => window.cameras[0].readyState), "ended");
  await page.locator('.ml-dialog[data-mode="Scan"]').getByRole("button", { name: "Close", exact: true }).click();
  await cancelled;
  pending.resolve();
  assert.equal(await page.locator('.ml-dialog[data-mode="Review"]').count(), 0);
  assert.deepEqual(requests, [`/api/v3/product/${code}`]);
  assert.deepEqual(errors, []);
});
