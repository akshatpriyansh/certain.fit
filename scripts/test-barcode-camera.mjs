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

async function diary(t, { portrait = false, denied = false, delayed = false, lookup, photoMode } = {}) {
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
    window.observations = [];
    window.webkit = { messageHandlers: { certainDiary: { postMessage(message) {
      if (message.action === "event") window.observations.push(message);
    } } } };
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
  assert.deepEqual(await page.evaluate(() => window.observations), []);
  return { page, requests, errors };
}

async function scanner(t, options = {}) {
  const { page, requests, errors } = await diary(t, options);
  if (options.fromMeal) {
    await page.locator(".ml-actions").getByText("Log meal").click();
    await page.getByRole("button", { name: "Scan barcode", exact: true }).click();
  } else await page.locator(".ml-actions").getByRole("button", { name: "Scan", exact: true }).click();
  return { page, requests, errors };
}

test("a parked diary accepts the current Home plan immediately, links undo and refuses stale versions", async t => {
  const { page, errors } = await diary(t);
  await page.waitForFunction(() => typeof window.__certainHomeMeal === "function");
  const result = await page.evaluate(() => {
    const now = new Date();
    const day = new Date(+now - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    const meal = { meal_id: "lunch", name: "PRIVATE", slot: "Lunch", links: [],
      totals: { kcal: 402, protein_g: 20, carbs_g: 40, fat_g: 18 } };
    const plan = { version: 8, nutritionPlan: { start_date: day, end_date: day, diet_version: 3, days: [{ date: day, meals: [meal] }] } };
    window.webkit.messageHandlers.certainDiaryActivity = {
      postMessage: async raw => JSON.stringify({ accepted: JSON.parse(raw).changes.map(c => c.mutation_id) }),
    };
    window.__certainCoachNutritionPlan = plan;
    window.dispatchEvent(new CustomEvent("certain:coach-nutrition-plan", { detail: plan }));
    const request = { day, mealID: "lunch", planVersion: 8, dietVersion: 3, entryID: crypto.randomUUID().toUpperCase(), action: "log" };
    const log = window.__certainHomeMeal(request);
    const logged = localStorage.getItem("certain:nutrition:v1");
    const replayLog = window.__certainHomeMeal(request);
    const unchangedLog = logged === localStorage.getItem("certain:nutrition:v1");
    const undo = window.__certainHomeMeal({ ...request, action: "undo" });
    const removed = localStorage.getItem("certain:nutrition:v1");
    const replayUndo = window.__certainHomeMeal({ ...request, action: "undo" });
    const unchangedUndo = removed === localStorage.getItem("certain:nutrition:v1");
    const stale = window.__certainHomeMeal({ ...request, dietVersion: 1, entryID: crypto.randomUUID() });
    return { log, undo, replayLog, replayUndo, unchangedLog, unchangedUndo, stale, events: window.observations,
      count: JSON.parse(localStorage.getItem("certain:nutrition:v1")).days[day].entries.length };
  });
  assert.equal(result.log.saved, true);
  assert.equal(result.undo.saved, true);
  assert.equal(result.replayLog.saved && result.unchangedLog, true);
  assert.equal(result.replayUndo.saved && result.unchangedUndo, true);
  assert.equal(result.stale.saved, false);
  assert.equal(result.count, 0);
  assert.deepEqual(result.events.map(e => e.eventName), ["usage.meal_requested", "usage.meal_saved",
    "usage.meal_requested", "usage.meal_removed", "usage.meal_requested", "usage.meal_failed"]);
  assert.equal(result.events[3].payload.parent_id, result.events[1].payload.action_id);
  assert.notEqual(result.events[3].payload.action_id, result.events[1].payload.action_id);
  assert.ok(result.events.every(e => e.payload.surface === "home_shortcut"));
  assert.doesNotMatch(JSON.stringify(result.events), /PRIVATE/);
  assert.deepEqual(errors, []);
});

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
  assert.deepEqual(await page.evaluate(() => window.observations.map(m => m.eventName)),
    ["usage.meal_logger_opened", "usage.meal_exited"]);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});

test("denied camera access offers a working number fallback without a photo", async t => {
  const { page, requests, errors } = await scanner(t, { denied: true });
  await page.getByText(/Allow camera access/).waitFor();
  await page.getByLabel("Barcode number").fill(code);
  await page.getByRole("button", { name: "Look up barcode" }).click();
  await page.locator('.ml-dialog[data-mode="Review"]').waitFor();
  const events = await page.evaluate(() => window.observations);
  assert.deepEqual(events.map(e => e.eventName), ["usage.meal_logger_opened", "usage.meal_result",
    "usage.meal_result", "usage.meal_reviewed"]);
  assert.deepEqual(events.slice(1, 3).map(e => e.payload.outcome), ["denied", "matched"]);
  assert.equal(new Set(events.map(e => e.payload.action_id)).size, 1);
  assert.doesNotMatch(JSON.stringify(events), /3017620422003|Hazelnut|https:|calories/);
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

test("a reviewed scan is not a save, and only a matching diary receipt confirms it", async t => {
  const { page, errors } = await scanner(t);
  await page.waitForFunction(() => window.framesRead > 0);
  await page.evaluate(pattern => { window.bars = pattern; }, valid);
  const review = page.locator('.ml-dialog[data-mode="Review"]');
  await review.locator(".ml-market-options button").filter({ hasText: "15 g" }).click();
  const names = () => page.evaluate(() => window.observations.map(e => e.eventName));
  const reviewStages = ["usage.meal_logger_opened", "usage.meal_result", "usage.meal_reviewed", "usage.meal_corrected"];
  assert.deepEqual(await names(), reviewStages);
  await page.evaluate(() => {
    window.webkit.messageHandlers.certainDiaryActivity = {
      postMessage: raw => new Promise(resolve => {
        const accepted = JSON.parse(raw).changes.map(c => c.mutation_id);
        window.confirmEntries = () => resolve(JSON.stringify({ accepted }));
      }),
    };
  });
  await review.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => Boolean(window.confirmEntries));
  const savedStages = [...reviewStages, "usage.meal_requested", "usage.meal_saved"];
  assert.deepEqual(await names(), savedStages);
  await page.evaluate(() => window.confirmEntries());
  await page.waitForFunction(() => window.observations.some(m => m.eventName === "usage.meal_confirmed"));
  const events = await page.evaluate(() => window.observations);
  assert.deepEqual(events.map(e => e.eventName), [...savedStages, "usage.meal_confirmed"]);
  assert.equal(new Set(events.map(e => e.payload.action_id)).size, 1);
  assert.ok(events.every(e => /^[\w-]{8}$/.test(e.payload.web_build)));
  assert.ok(Number.isInteger(events.find(e => e.eventName === "usage.meal_saved").payload.elapsed_ms));
  assert.doesNotMatch(JSON.stringify(events), /3017620422003|Hazelnut|https:|calories/);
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
