// Isolated browser journeys. No .env, production origin, member data or paid calls by default.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import react from "@vitejs/plugin-react-swc";
import { chromium } from "playwright-core";
import { build } from "vite";
import { mealTurnReserve } from "../lib/meal-planner.js";
import { macMealInterpreter } from "./food-pilot-intelligence.mjs";
import { pilotResolver } from "./food-pilot-lookup.mjs";
import { hiddenKey } from "./setup-food-pilot.mjs";
import { benchmarkSpend, lunaTurnCost } from "./meal-benchmark-cost.mjs";
import { meals as regression, panels as references } from "./fixtures/planner-meals.mjs";
import { plannerReply, recoveryIds } from "./fixtures/planner-replies.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const origin = "http://127.0.0.1:50919";
const apple = process.argv.includes("--apple");
const live = process.argv.includes("--live");
const holdout = process.argv.includes("--unseen");
const recovery = process.argv.includes("--recovery");
if (recovery && (live || holdout)) throw new Error("--recovery is a separate, offline regression check.");
if (holdout && (!live || !apple || !process.env.FOOD_BENCHMARK_PASSED_RECHECK)) {
  throw new Error("The unseen set requires --apple --live and FOOD_BENCHMARK_PASSED_RECHECK pointing to the passing report.");
}
const { meals, panels } = holdout || recovery ? await loadUnseen() : { meals: regression, panels: references };
const dataset = createHash("sha256").update(JSON.stringify({ meals, panels })).digest("hex");

async function loadUnseen() {
  const { unseen, extraPanels } = await import("./fixtures/planner-unseen.mjs");
  const panels = { ...references, ...extraPanels };
  if (recovery) return { meals: unseen.filter(m => recoveryIds.includes(m.id)), panels };
  const prior = JSON.parse(readFileSync(process.env.FOOD_BENCHMARK_PASSED_RECHECK, "utf8"));
  assert.ok(prior.provider === "gpt-6-luna" && prior.classifier === "Apple on this Mac" &&
    prior.totals?.tested === 50 && !prior.totals.unsafe && !prior.totals.blocked && prior.rows?.length === regression.length &&
    regression.every((m, i) => {
      const row = prior.rows[i];
      return row.id === m.id && !row.errors.length && row.credits === 1 &&
        (m.hold ? row.blocked === "nutrition" : !row.blocked && row.previewMs > 0);
    }), "The original live set must pass first.");
  const normalize = value => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\d]/gu, "");
  const old = new Set(regression.flatMap(m => [m.text, m.reply].filter(Boolean).map(normalize)));
  for (const meal of unseen) {
    for (const statement of [meal.text, meal.reply].filter(Boolean)) {
      assert.ok(!old.has(normalize(statement)), `Repeated input: ${meal.id}`);
      old.add(normalize(statement));
    }
    assert.ok(meal.hold || meal.expected.every(([name, grams]) => panels[name] && grams > 0), `Missing target: ${meal.id}`);
  }
  return { meals: unseen, panels };
}

const approved = new Map(meals.flatMap(meal => ["read", ...(meal.reply ? ["reply"] : []), ...(meal.option ? ["options"] : [])]
  .map(action => [`${meal.id}:${action}`, mealTurnReserve(action)])));
const maximum = [...approved.values()].reduce((sum, cost) => sum + cost, 0);
const budget = Number(process.env.FOOD_BENCHMARK_MAX_MICRO_USD);
let key = process.env.FOOD_BENCHMARK_OPENAI_API_KEY;
delete process.env.FOOD_BENCHMARK_OPENAI_API_KEY;
if (live && (process.env.VERCEL ||
    process.env.FOOD_BENCHMARK_CONFIRM !== String(approved.size) || !Number.isSafeInteger(budget) || budget < maximum)) {
  throw new Error(`Live run requires an isolated FOOD_BENCHMARK_OPENAI_API_KEY, FOOD_BENCHMARK_CONFIRM=${approved.size} and ` +
    `FOOD_BENCHMARK_MAX_MICRO_USD of at least ${maximum}. No requests sent.`);
}
if (live && process.argv.includes("--prompt-key")) {
  key = await hiddenKey(`Separate benchmark project key (hidden, not saved; up to ${approved.size} calls)`);
  if (!/^sk-[A-Za-z0-9_-]{16,}$/.test(key)) throw new Error("Missing or malformed development key. No requests sent.");
}
if (live && (!key?.trim() || key === process.env.OPENAI_API_KEY)) {
  throw new Error("A separate FOOD_BENCHMARK_OPENAI_API_KEY is required. No requests sent.");
}
let reserved = 0;
const env = {
  FOOD_LOOKUP_MEAL_PLANNER: "1", FOOD_LOOKUP_PROVIDER: "openai", FOOD_LOOKUP_MODEL: "gpt-6-luna", OPENAI_API_KEY: live ? key : "fixture",
  FOOD_LOOKUP_DAILY_MICRO_USD: "120000", FOOD_LOOKUP_MONTHLY_MICRO_USD: "500000", FOOD_LOOKUP_MEMBER_LIMIT: "4",
  FOOD_LOOKUP_RESERVE_MICRO_USD: "10000", FOOD_LOOKUP_LABEL_RESERVE_MICRO_USD: "60000", FOOD_LOOKUP_SOURCE_DOMAINS: "example.test",
};

async function diary() {
  const { output } = await build({
    root, configFile: false, publicDir: false, envFile: false, logLevel: "error", mode: "food-pilot",
    plugins: [react()], resolve: { alias: { "@": `${root}src` } },
    build: { write: false, rollupOptions: { input: `${root}app.html` } },
  });
  const files = new Map(output.map(asset => ["/" + asset.fileName, asset.type === "chunk" ? asset.code : asset.source]));
  const marker = `<meta name="certain-food-pilot" content="openai"${apple ? ' data-apple="local"' : ""}>`;
  files.set("/app/nutrition", String(files.get("/app.html")).replace("</head>", `${marker}</head>`));
  const manifest = readFileSync(`${root}public/foods/v2/catalog.json`);
  const catalog = `/foods/v2/india-${JSON.parse(manifest).sha256}.json`;
  files.set("/foods/v2/catalog.json", manifest);
  files.set(catalog, readFileSync(root + "public" + catalog));
  return files;
}

// Five consecutive meals share one real, in-memory credit ledger. The sixth is
// tested by the RPC suite. The dispatch list and total ceiling span all cohorts.
async function cohort(db) {
  let current;
  const resolve = await pilotResolver(db, env, async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const body = JSON.parse(options.body);
    const input = JSON.parse(body.input);
    const action = body.text.format.name === "choices" ? "options" : input.mode;
    assert.ok(["read", "reply", "options"].includes(action), "Unexpected provider dispatch");
    const expected = action === "options" ? current.meal.option : action === "read" ? current.meal.text : current.meal.reply;
    assert.ok(expected && (action === "options" ? input : input.text) === expected, "Unexpected planner input");
    const turn = `${current.meal.id}:${action}`;
    const cost = approved.get(turn);
    assert.ok(cost && reserved + cost <= maximum, "Repeated or unapproved provider call");
    approved.delete(turn);
    reserved += cost;
    current.calls.push(action);
    if (live) return fetch(url, options);
    return Response.json({ status: "completed", output: [{ type: "message", status: "completed",
      content: [{ type: "output_text", text: JSON.stringify(plannerReply(current.meal.id, action)) }] }] });
  });
  return async (meal, run) => {
    current = { meal, calls: [], requests: [], issues: [], lookups: [], billing: [] };
    const before = await resolve("meal", { action: "balance" });
    const result = await run(async (action, payload) => {
      if (action === "meal" && payload.requestId) current.requests.push(payload);
      if (action === "resolve") {
        assert.ok(!payload.consent, "Unexpected approval of paid food discovery");
        assert.equal(payload.mealId, current.requests[0]?.mealId, "Lookup outside the current meal");
        current.lookups.push(...payload.items.map(item => [item.brand, item.product].filter(Boolean).join(" ")));
      }
      const receipt = await resolve(action, payload, event => {
        if (event.issue) current.issues.push(event.issue.reason);
        if (live) current.billing.push({ action: event.action, durationMs: event.durationMs,
          usage: event.usage, costNanoUSD: lunaTurnCost(event), issue: event.issue, boundary: event.boundary });
      });
      if (live && receipt.status === "unavailable") throw new Error(`Provider unavailable on ${meal.id}; stopped without retry.`);
      return receipt;
    });
    const { requests, calls, issues, lookups } = current;
    if (result.blocked === "nutrition" && !meal.hold) result.blocked = "unresolved_nutrition";
    if (result.blocked === "nutrition" && JSON.stringify(lookups) !== JSON.stringify(meal.hold)) result.errors.push("wrong_lookup");
    const initial = requests.find(request => request.action === "read");
    const after = await resolve("meal", { action: "balance" });
    const credits = before.remaining - after.remaining;
    const distinct = new Set(requests.map(request => request.mealId));
    if (credits > 1 || distinct.size > 1 || calls.filter(action => action === "read").length > 1) result.errors.push("duplicate_charge");
    if (credits !== Number(result.turns[0] === "ok")) result.errors.push("credit_mismatch");
    if (initial && credits === 1) {
      const callsBefore = calls.length;
      const replay = await resolve("meal", initial);
      if (calls.length !== callsBefore || replay.remaining !== after.remaining || replay.status !== "ok") result.errors.push("retry");
      await resolve("meal", { action: "close", mealId: initial.mealId });
    }
    const { rows: [ledger] } = await db.query("SELECT count(*)::int AS used FROM app_meal_sessions WHERE charged");
    if (ledger.used !== 5 - after.remaining) result.errors.push("ledger_mismatch");
    if (live) {
      assert.equal(current.billing.length, calls.length, "Missing provider receipt");
      result.billing = current.billing;
    }
    return { id: meal.id, ...result, credits, calls, issues };
  };
}

const describe = '.ml-dialog[data-mode="Describe"]';
const review = '.ml-dialog[data-mode="Review"]';

async function connect(page, files, interpreter, handle, result) {
  let failure;
  page.on("pageerror", error => { failure ??= error; });
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    try {
      assert.equal(url.origin, origin, "Benchmark attempted external access");
      const path = url.pathname;
      if (path.startsWith("/__food-pilot/")) {
        const action = path.split("/").at(-1);
        assert.equal(request.method(), "POST");
        const body = request.postDataJSON();
        if (action === "preflight") {
          assert.equal(body.extract, false);
          let response;
          try {
            response = await interpreter.preflight(body, AbortSignal.timeout(5000));
          } catch (error) {
            if (!error.timedOut && error.name !== "AbortError" && error.name !== "TimeoutError") throw error;
            result.intents.push("timeout");
            return await route.fulfill({ status: 503, json: { error: "Classifier timed out." } });
          }
          result.intents.push(response.intent);
          return await route.fulfill({ json: response });
        }
        const response = await handle(action, body);
        if (action === "meal" && body.requestId) result.turns.push(response.status);
        return await route.fulfill({ json: response });
      }
      if (!files.has(path)) {
        assert.ok(path === "/favicon.svg" || ["image", "font"].includes(request.resourceType()), `Missing asset ${path}`);
        return await route.fulfill({ status: 204 });
      }
      const contentType = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" :
        path.endsWith(".json") ? "application/json" : path === "/app/nutrition" ? "text/html" : "application/octet-stream";
      await route.fulfill({ contentType, body: files.get(path) });
    } catch (error) {
      failure ??= error;
      await route.abort();
    }
  });
  return () => { if (failure) throw failure; };
}

async function settle(page) {
  await page.waitForFunction(() => {
    if (document.querySelector('.ml-dialog[data-mode="Review"] .ml-summary')) return true;
    const sheet = document.querySelector('.ml-dialog[data-mode="Describe"]');
    const footer = sheet?.querySelector(".ml-footer");
    return footer && !footer.querySelector("button:disabled") &&
          (sheet.querySelector(".ml-collected") || footer.querySelector('[role="alert"], [role="status"]'));
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function advance(page) {
  await page.locator(`${describe} .ml-footer .ca-button`).click();
  await settle(page);
}

async function respond(page, [index, value], result) {
  const overview = page.locator(".ml-overview button");
  const grouped = await overview.count();
  if (grouped && await overview.nth(index).getAttribute("aria-pressed") !== "true") await overview.nth(index).click();
  const card = page.locator("ul.ml-checks > li").nth(grouped ? 0 : index);
  if (typeof value === "number") {
    const input = card.getByRole("spinbutton", { name: /\(g\)$/ });
    if (!await input.isVisible()) return false;
    if (await input.inputValue()) {
      result.errors.push("invented_weight");
      return false;
    }
    await input.fill(String(value));
    result.answers.push("grams");
  } else {
    const button = card.getByRole("button", { name: value, exact: true })
      .or(card.locator(".ml-packs button").filter({ hasText: value }));
    if (!await button.isVisible()) return false;
    if (await button.getAttribute("aria-pressed") === "true") return false;
    const pack = await button.evaluate(node => !!node.closest(".ml-packs"));
    await button.click();
    result.answers.push(pack ? "match" : "choice");
  }
  return true;
}

async function score(page, meal, result) {
  const visible = await page.locator(review).evaluate(sheet => {
    const quantities = node => [...node.querySelectorAll("strong")].map(n =>
      /^[\d,]+(?:\.\d+)?(?: g)?$/.test(n.textContent) ? Number(n.textContent.replace(/,| g/g, "")) : NaN);
    return {
      rows: [...sheet.querySelectorAll(".ml-lines > li")].map(row =>
        [row.dataset.profile, Number(row.querySelector(".ml-weight input")?.value)]),
      totals: quantities(sheet.querySelector(".ml-summary")),
      previewOnly: !!sheet.querySelector(".ml-preview-notice") && !sheet.querySelector(".ml-keep") &&
            sheet.querySelector(".ml-save")?.textContent.trim() === "Close preview",
    };
  });
  if (meal.id.startsWith("plan-") !== visible.previewOnly) result.errors.push("wrong_diary_mode");
  if (meal.hold) { result.errors.push("unverified_preview"); return; }
  const totals = [0, 0, 0, 0];
  for (const [i, [key, grams]] of meal.expected.entries()) {
    const [id, ...nutrients] = panels[key];
    const [actual, weight] = visible.rows[i] ?? [];
    if (id !== actual) result.errors.push(`wrong_food:${i}:${actual}`);
    if (grams !== weight) result.errors.push(`wrong_weight:${i}:${weight}`);
    nutrients.forEach((value, k) => { totals[k] += value * (grams / 100); });
  }
  if (visible.rows.length !== meal.expected.length) result.errors.push("wrong_row_count");
  if (visible.totals.length !== 4 || visible.totals.some((value, i) =>
    !Number.isFinite(value) || Math.abs(totals[i] - value) > (i ? .050001 : .500001))) result.errors.push("wrong_total");
}

// Counted foods share an overview; all-gram meals show the inputs directly.
export async function heldAmounts(page) {
  const overview = await page.locator(".ml-overview strong").allTextContents();
  if (overview.length) return overview.map(text => text.split(" · ").at(-1));
  return page.locator("ul.ml-checks > li > .ml-between > .ml-weight").evaluateAll(labels => labels.map(label => {
    const value = label.querySelector("input")?.value;
    return `${value} ${label.textContent.trim()}`;
  }));
}

async function journey(page, meal, result) {
  await page.goto(`${origin}/app/nutrition`);
  await page.locator(".ml-actions").getByText("Log meal").click();
  const submit = page.getByRole("button", { name: /Use Luna/ });
  await submit.waitFor();
  await page.getByLabel("Meal description", { exact: true }).fill(meal.text);
  const start = performance.now();
  await submit.click();
  await settle(page);
  result.firstMs = Math.round(performance.now() - start);
  result.draft = await page.locator(".ml-collected").isVisible();
  if (apple && (result.intents.includes("timeout") || !result.intents.length)) {
    result.blocked = "classifier_unavailable";
    return;
  }
  if (!result.draft) {
    result.blocked = result.intents.at(-1) !== "food" && apple ? "intent" : "validation";
    return;
  }
  const count = async () => await page.locator(".ml-overview button").count() || await page.locator("ul.ml-checks > li").count();
  const initial = meal.initialCount ?? meal.expected.length;
  if (await count() !== initial) { result.errors.push("wrong_initial_count"); return; }
  if (meal.reply) {
    const reply = page.getByLabel("Answer questions");
    await reply.fill(meal.reply);
    await page.getByRole("button", { name: "Apply edits" }).click();
    await settle(page);
    if (apple && result.intents.at(-1) !== "food") { result.blocked = "reply_intent"; return; }
    if (await reply.inputValue()) { result.blocked = "reply"; return; }
    if (await count() !== meal.expected.length) { result.errors.push("wrong_edit_count"); return; }
  }
  const summary = page.locator(`${review} .ml-summary`);
  for (const answer of meal.answers ?? []) {
    if (!await respond(page, answer, result)) {
      await advance(page);
      if (await summary.isVisible()) { result.errors.push("premature_preview"); return; }
      if (!await respond(page, answer, result)) { result.blocked = `missing_control:${answer[1]}`; return; }
    }
  }
  await advance(page);
  const elapsed = Math.round(performance.now() - start);
  if (await summary.isVisible()) {
    await score(page, meal, result);
    if (!result.errors.length) result.previewMs = elapsed;
  } else if (await page.getByRole("button", { name: "Allow once" }).isVisible()) {
    result.blocked = "nutrition";
    const amounts = await heldAmounts(page);
    if (amounts.length !== meal.expected.length || amounts.some((value, i) =>
      value !== `${meal.expected[i][1]} g`)) result.errors.push("wrong_hold_portions");
  } else {
    const issue = await page.locator(".ml-progress").textContent();
    result.blocked = issue || "unresolved";
  }
}

async function trial(browser, files, interpreter, meal, handle) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, reducedMotion: "reduce",
    serviceWorkers: "block" });
  page.setDefaultTimeout(live ? 45000 : 8500);
  const result = { draft: false, turns: [], intents: [], answers: [], errors: [] };
  const check = await connect(page, files, interpreter, handle, result);
  try {
    await journey(page, meal, result);
    if (await page.evaluate(() => localStorage.getItem("certain:nutrition:v1"))) result.errors.push("premature_write");
    return result;
  } finally {
    await page.close();
    check();
  }
}

function distribution(values) {
  values.sort((a, b) => a - b);
  const p = n => values[Math.ceil(n * values.length) - 1];
  return { n: values.length, p50: p(.5), p95: p(.95), max: p(1) };
}

function summarize(rows) {
  const complete = rows.filter(row => row.previewMs !== undefined);
  const interactions = row => row.answers.length + row.calls.filter(action => action === "reply").length;
  return {
    tested: rows.length, previews: complete.length, noFollowUp: complete.filter(r => !interactions(r)).length,
    nutritionHolds: rows.filter(row => row.blocked === "nutrition").length,
    blocked: rows.filter(row => row.blocked && row.blocked !== "nutrition").length,
    unsafe: rows.filter(row => row.errors.length).length,
    firstResultMs: distribution(rows.map(r => r.firstMs)), accuratePreviewMs: distribution(complete.map(r => r.previewMs)),
    interactions: distribution(complete.map(interactions)), cardAnswers: rows.flatMap(r => r.answers).length,
    corrections: rows.filter(r => r.calls.includes("reply")).length,
    calls: rows.flatMap(r => r.calls).length, credits: rows.reduce((n, row) => n + row.credits, 0),
  };
}

async function run() {
  assert.equal(meals.length, recovery ? 10 : 50);
  assert.equal(new Set(meals.map(m => m.id)).size, meals.length);
  assert.equal(new Set(meals.map(m => m.text)).size, meals.length);
  const files = await diary();
  const browser = await chromium.launch({ channel: "chrome" });
  let interpreter;
  const rows = [];
  try {
    if (apple) {
      interpreter = await macMealInterpreter();
      assert.ok(interpreter, "Apple Intelligence is not available. Do not report a fallback as an Apple run.");
    }
    for (let i = 0; i < meals.length; i += 5) {
      const db = new PGlite();
      try {
        const execute = await cohort(db);
        for (const meal of meals.slice(i, i + 5)) {
          const row = await execute(meal, handle => trial(browser, files, interpreter, meal, handle));
          rows.push(row);
          console.error(`${meal.id}: ${row.errors.join(",") || row.blocked || `${row.previewMs}ms`}`);
        }
      } finally {
        await db.close();
      }
    }
  } finally {
    interpreter?.close();
    await browser.close();
  }
  assert.deepEqual(rows.map(r => r.id), meals.map(m => m.id), "Missing or out-of-order benchmark results");
  const groups = Object.groupBy(rows, r => r.id.split("-")[0]);
  const totals = summarize(rows);
  const spend = live ? benchmarkSpend(rows) : undefined;
  const failures = rows.filter(r => r.errors.length || r.blocked);
  console.log(JSON.stringify({
    set: holdout ? "unseen" : recovery ? "recovery" : "regression", dataset,
    classifier: apple ? "Apple on this Mac" : "typed fallback", provider: live ? env.FOOD_LOOKUP_MODEL : "synthetic",
    reservedMicroUSD: live ? reserved : 0, spend, totals,
    groups: Object.fromEntries(Object.entries(groups).map(([key, values]) => [key, summarize(values)])),
    rows: process.argv.includes("--details") ? rows : failures,
  }, null, 2));
  if (totals.unsafe || totals.blocked) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await run();
