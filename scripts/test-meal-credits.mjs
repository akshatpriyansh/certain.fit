import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

let browser;
before(async () => { browser = await chromium.launch({ channel: "chrome" }); });
after(async () => browser?.close());

async function diary(t) {
  const origin = "https://www.certain.fit";
  const page = await browser.newPage({ viewport: { width: 375, height: 760 }, reducedMotion: "reduce" });
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith("/api/")) return route.abort();
    const file = url.pathname === "/app/nutrition" ? "/app.html" : url.pathname;
    return route.fulfill({ path: fileURLToPath(new URL(`../dist${file}`, import.meta.url)) });
  });
  await page.addInitScript(() => {
    window.actions = [];
    window.openings = [];
    window.webkit = { messageHandlers: {
      certainDiary: { postMessage() {} },
      certainMealInput: { async postMessage() { return { mealPlanner: true, dictate: false, scanLabel: true }; } },
      certainFoodResolution: { async postMessage({ payload }) {
        const { action } = JSON.parse(payload);
        window.actions.push(action);
        const allowance = { limit: 5, resetAt: new Date(Date.now() + 3600000).toISOString() };
        if (action === "read") return JSON.stringify({ ...allowance, status: "limit", remaining: 0 });
        if (action !== "balance") throw new Error("Unexpected planner action.");
        return new Promise(resolve => {
          window.balance = remaining => resolve(JSON.stringify({ ...allowance, status: "ready", remaining }));
        });
      } },
    } };
    const seen = new WeakSet();
    new MutationObserver(() => {
      const form = document.querySelector('.ml-dialog[data-mode="Describe"]');
      if (form && !seen.has(form)) {
        seen.add(form);
        window.openings.push([form.querySelector(".ml-description p")?.textContent, form.querySelector(".ml-footer button")?.textContent.trim()]);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(`${origin}/app/nutrition?native=1`);
  await page.waitForFunction(() => window.actions.length === 1);
  return page;
}

test("Log meal shows the confirmed balance and calorie action on its first frame, even on a cold tap", async t => {
  const page = await diary(t);
  const log = page.locator(".ml-actions").getByText("Log meal");
  await log.click();
  assert.deepEqual(await page.evaluate(() => window.openings), []);
  await page.evaluate(() => window.balance(3));
  const calculate = page.getByRole("button", { name: "Figure out Calories", exact: true });
  await calculate.waitFor();
  await page.keyboard.press("Escape");
  await log.click();
  await calculate.waitFor();
  const firstFrame = ["3 of 5 AI meal credits left · Resets at midnight IST", "Figure out Calories"];
  assert.deepEqual(await page.evaluate(() => window.openings), [firstFrame, firstFrame]);
  assert.deepEqual(await page.evaluate(() => window.actions), ["balance"]);
  assert.ok(await calculate.isEnabled());
});

test("zero credits show as zero; a resumed balance enables calorie estimation without losing input", async t => {
  const page = await diary(t);
  await page.evaluate(() => window.balance(0));
  await page.locator(".ml-actions").getByText("Log meal").click();
  await page.getByText(/^0 of 5 AI meal credits left/).waitFor();
  assert.ok(await page.getByRole("button", { name: "Log without AI" }).isEnabled());
  assert.equal(await page.getByRole("button", { name: "Figure out Calories" }).count(), 0);
  const text = page.getByLabel("Meal description", { exact: true });
  await text.fill("2 eggs");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForFunction(() => window.actions.length === 2);
  await page.evaluate(() => window.balance(5));
  await page.getByRole("button", { name: "Figure out Calories" }).waitFor();
  assert.equal(await text.inputValue(), "2 eggs");
  assert.deepEqual(await page.evaluate(() => window.actions), ["balance", "balance"]);
});

test("an older balance cannot undo the server's last-credit decision", async t => {
  const page = await diary(t);
  await page.evaluate(() => window.balance(1));
  await page.locator(".ml-actions").getByText("Log meal").click();
  await page.getByText(/^1 of 5 AI meal credits left/).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForFunction(() => window.actions.length === 2);
  await page.getByLabel("Meal description", { exact: true }).fill("2 eggs");
  await page.getByRole("button", { name: "Figure out Calories", exact: true }).click();
  await page.getByText(/^0 of 5 AI meal credits left/).waitFor();
  await page.evaluate(() => window.balance(1));
  await page.keyboard.press("Escape");
  await page.locator(".ml-actions").getByText("Log meal").click();
  await page.getByText(/^0 of 5 AI meal credits left/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Figure out Calories" }).count(), 0);
});
