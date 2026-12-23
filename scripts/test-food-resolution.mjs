import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseEnv } from "node:util";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { foodBatch, foodIdentity, publication, publicProjection, resolutionRequest, reviewPackage } from "../lib/food-resolution.js";
import { foodService, lookupFood, runFoodJobs } from "../lib/food-provider.js";
import { mealPlannerRequest } from "../lib/meal-planner.js";
import { packImageHints, publicPackImage } from "../lib/food-label-search.js";
import { marketFromResponse } from "../lib/market-packs.js";
import { hostedLunaDiagnostics } from "../lib/luna-diagnostics.js";
import { defaultMealImage, extraNutrientUnits } from "../lib/luna-nutrition.js";
import { pilotDiagnostics, pruneLunaDiagnostics } from "./food-pilot-diagnostics.mjs";
import { pilotResolver } from "./food-pilot-lookup.mjs";
import { configurePilot } from "./setup-food-pilot.mjs";
import { verifyPlannerSettings } from "./verify-food-access.mjs";
import { benchmarkSpend, lunaTurnCost } from "./meal-benchmark-cost.mjs";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("public/foods/v2/catalog.json"));
const foods = JSON.parse(read(`public/foods/v2/india-${manifest.sha256}.json`));
const chicken = { key: "a", brand: "Licious", product: "chicken breast", market: "IN", preparation: "raw", unit: "g" };
const rice = { key: "b", product: "rice", market: "IN", preparation: "cooked", unit: "g" };
const provider = { name: "openai", model: "test", daily: 10, monthly: 12, member: 3, web: true, reserve: 1 };
const printed = {
  fiber: null, sugar: null, addedSugar: null, saturatedFat: null, transFat: null, cholesterol: null,
  sodium: null, calcium: null, iron: null, magnesium: null, potassium: null, zinc: null, vitaminC: null,
  vitaminB12: null, vitaminD: null, folate: null, vitaminA: null, gtin: null, servingSize: null, net: null,
  servings: [], other: [],
};
function webResult(result, { source = result.url, cited = result.url, title = `${result.brand} ${result.product}`,
  state = "completed", action = "search", results = [] } = {}) {
  const annotations = cited ? [{ type: "url_citation", url: cited, title }] : [];
  return Response.json({ status: "completed", output: [
    { type: "web_search_call", status: state, action: { type: action, sources: [{ type: "url", url: source }] }, results },
    { type: "message", status: "completed", content: [{ type: "output_text", text: JSON.stringify(result), annotations }] },
  ] });
}
const request = (items, extra) => ({ requestId: randomUUID(), items, ...extra });
const owner = "user_MealA";
const other = "user_MealB";
const third = "user_PackC";
const db = new PGlite();
const rpc = async (name, args) => {
  const params = Object.keys(args).map((k, i) => `${k} => $${i + 1}`);
  const values = Object.values(args).map(v => v !== null && typeof v === "object" ? JSON.stringify(v) : v);
  return (await db.query(`select public.${name}(${params}) as result`, values)).rows[0].result;
};
const rest = (path, { body }) => rpc(path.slice(4), body);
const submit = (body, account = owner, config = provider) =>
  resolutionRequest(rest, account, "POST", "foods/resolve", body, config);
const status = (id, account = owner) =>
  resolutionRequest(rest, account, "GET", `foods/resolutions/${id}`, undefined, provider);
const publish = changes => rpc("publish_food_changes", { changes });

before(async () => {
  const schema = read("supabase/schema.sql");
  await db.exec("create role service_role bypassrls; create role anon; create role authenticated;");
  await db.exec(schema.slice(schema.indexOf("-- 2. Client Profiles"), schema.indexOf("-- 3. Uploaded")));
  await db.exec("grant select,update,delete on app_clients to service_role");
  const migration = schema.slice(schema.indexOf("-- 14. Food resolution."));
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(read("supabase/luna-diagnostics.sql"));
  await db.exec(read("supabase/luna-diagnostics.sql"));
  await db.query("insert into app_clients(workos_user_id) values ($1),($2),($3)", [owner, other, third]);
  await db.exec("set role service_role");
  await publish(foods.map(food => publication(food, manifest.sha256)));
});
after(() => db.close());

const plannerEnv = {
  FOOD_LOOKUP_MEAL_PLANNER: "1", FOOD_LOOKUP_PROVIDER: "openai", FOOD_LOOKUP_MODEL: "gpt-6-luna", OPENAI_API_KEY: "fixture",
  FOOD_LOOKUP_MEMBER_LIMIT: "4", FOOD_LOOKUP_RESERVE_MICRO_USD: "10000",
  FOOD_LOOKUP_DAILY_MICRO_USD: "120000", FOOD_LOOKUP_MONTHLY_MICRO_USD: "500000",
};
test("planner release check separates configuration readiness from activation without calling a provider", () => {
  const staged = { ...plannerEnv, FOOD_LOOKUP_MEAL_PLANNER: undefined };
  verifyPlannerSettings(staged, false);
  verifyPlannerSettings(plannerEnv, true);
  const split = { ...plannerEnv, FOOD_LOOKUP_MODEL: "nutrition-only", FOOD_LOOKUP_MEAL_MODEL: "gpt-6-luna" };
  assert.equal(verifyPlannerSettings(split, true), "gpt-6-luna");
  assert.equal(foodService(split).model, "nutrition-only");
  assert.throws(() => verifyPlannerSettings({ ...split, FOOD_LOOKUP_PROVIDER: "off" }, true), /provider/);
  assert.throws(() => verifyPlannerSettings({ ...plannerEnv, FOOD_LOOKUP_MEAL_MODEL: "another-model" }, true), /model/);
  assert.throws(() => verifyPlannerSettings(staged, true), /activation/);
  assert.throws(() => verifyPlannerSettings({ ...staged, FOOD_LOOKUP_MODEL: "another-model" }, false), /model/);
  assert.throws(() => verifyPlannerSettings({ ...staged, FOOD_LOOKUP_MONTHLY_MICRO_USD: "15000" }, false), /budget/);
});

const newMeal = (text = "2 eggs") => {
  const mealId = randomUUID();
  return { action: "read", mealId, requestId: mealId, consent: "luna-meal-v1", text };
};
const lunaResult = value => Response.json({ status: "completed", output: [
  { type: "message", status: "completed", content: [{ type: "output_text", text: JSON.stringify(value) }] },
] });
const lunaEggs = { intent: "food", items: [
  { phrase: "2 eggs", food: "eggs", portion: "2", each: "", basis: "", energy: "", role: "eaten" },
] };

test("direct nutrition accepts corrected spellings, replays privately and sends just the current draft for edits", async t => {
  const local = new PGlite();
  t.after(() => local.close());
  const input = { ...newMeal("bores fusilli durum wheat pasta 100g raw"), consent: "luna-meal-v2",
    retryKey: randomBytes(32).toString("hex") };
  const pasta = { name: "Borges Fusilli Durum Wheat Pasta", amount: 100, unit: "g", preparation: "raw",
    per100: { calories: 352, protein: 12, carbs: 71, fat: 1.5, fiber: 3 } };
  const original = { intent: "eaten", items: [pasta] };
  const revised = { intent: "eaten", items: [{ ...pasta, amount: 75 }] };
  const requests = [];
  const resolve = await pilotResolver(local, plannerEnv, async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const request = JSON.parse(init.body);
    assert.equal(request.store, false);
    assert.equal(request.model, "gpt-6-luna");
    assert.equal(request.text.format.name, "meal_nutrition");
    assert.equal(request.text.format.strict, true);
    assert.equal(request.text.format.schema.properties.items.items.anyOf[0].properties.imageUrl.type, "string");
    assert.equal(request.tools, undefined);
    assert.ok(!init.body.includes(input.retryKey));
    requests.push(JSON.parse(request.input));
    return lunaResult(requests.length === 1 ? original : revised);
  });
  const first = await resolve("meal", input);
  assert.equal(first.remaining, 4);
  assert.deepEqual(first.nutrition, original);
  assert.deepEqual(await resolve("meal", input), first);
  const reply = { ...input, action: "reply", requestId: randomUUID(), retryKey: randomBytes(32).toString("hex"),
    context: first.nutrition, replace: false, text: "Actually 75 g" };
  const edit = await resolve("meal", reply);
  assert.deepEqual(edit.nutrition, revised);
  assert.equal(edit.remaining, 4);
  assert.deepEqual(requests, [{ mode: "read", text: input.text },
    { mode: "reply", text: reply.text, context: original, replace: false }]);
  const ledger = (await local.query("select * from app_meal_turns")).rows;
  assert.equal(ledger.length, 2);
  assert.doesNotMatch(JSON.stringify(ledger), /bores|borges|fusilli|actually/i);
  assert.ok(!JSON.stringify(ledger).includes(input.retryKey));
  assert.equal((await local.query("select count(*)::int as n from app_food_requests")).rows[0].n, 0);
  assert.equal((await resolve("meal", { ...reply, retryKey: input.retryKey })).status, "conflict");
});

test("one Luna turn requires nutrition and photo links together and replays the same encrypted preview", async t => {
  const local = new PGlite();
  t.after(() => local.close());
  const url = "https://images.openfoodfacts.org/images/products/890/126/202/0015/front_en.17.200.jpg";
  const food = { name: "Amul Cheese Slice", unit: "g", amount: 20, preparation: "as-sold",
    per100: { calories: 311, protein: 20, carbs: 1.5, fat: 25, fiber: null,
      ...Object.fromEntries(Object.keys(extraNutrientUnits).map(key => [key, null])), sodium: 1200, calcium: 510 } };
  const input = { ...newMeal("1 Amul cheese slice"), consent: "luna-meal-v2", includeImageUrl: true, fullNutrition: true,
    retryKey: randomBytes(32).toString("hex") };
  let calls = 0;
  const resolve = await pilotResolver(local, plannerEnv, async (_url, init) => {
    calls++;
    const request = JSON.parse(init.body);
    assert.equal(request.tools, undefined);
    const [measured, energy] = request.text.format.schema.properties.items.items.anyOf;
    for (const item of [measured, energy]) {
      assert.ok(item.required.includes("imageUrl"));
      assert.equal(item.properties.imageUrl.type, "string");
    }
    const direct = new RegExp(measured.properties.imageUrl.pattern);
    assert.ok(direct.test(url) && direct.test(defaultMealImage));
    assert.ok(!direct.test("https://amul.com/product/cheese") && !direct.test(""));
    assert.deepEqual(measured.properties.per100.required.sort(), Object.keys(food.per100).sort());
    assert.match(request.instructions, /direct .*\.jpg/);
    assert.ok(!request.input.includes(url));
    return lunaResult({ intent: "eaten", items: calls === 1 ? [
      { name: "Tea", unit: "kcal", amount: 50, imageUrl: defaultMealImage }, { ...food, imageUrl: url },
    ] : [{ ...food, imageUrl: "https://amul.com/product/pure-milk-cheese-slice" }] });
  });
  const result = await resolve("meal", input);
  assert.deepEqual(result.imageUrls, [defaultMealImage, url]);
  assert.deepEqual(result.nutrition.items[1], food);
  assert.equal(result.remaining, 4);
  const replay = await resolve("meal", input);
  assert.deepEqual(replay, result);
  assert.doesNotMatch(JSON.stringify((await local.query("select receipt from app_meal_turns")).rows), /https:|Amul|imageUrl/i);
  assert.equal(calls, 1);
  const edit = await resolve("meal", { ...input, action: "reply", requestId: randomUUID(), text: "Remove tea",
    context: result.nutrition, retryKey: randomBytes(32).toString("hex"), replace: false });
  assert.deepEqual(edit.imageUrls, [defaultMealImage]);
  assert.deepEqual(edit.nutrition.items, [food]);
  assert.equal(edit.remaining, 4);
  assert.equal(calls, 2);
  assert.equal((await local.query("select count(*)::int as n from app_food_requests")).rows[0].n, 0);
});

test("Diet Coke gets a can photo and usable pack choices from one turn, not an assumed serving", async t => {
  const local = new PGlite();
  t.after(() => local.close());
  const input = { ...newMeal("diet coke"), consent: "luna-meal-v2", includePacks: true, includeImageUrl: true,
    fullNutrition: true, retryKey: randomBytes(32).toString("hex") };
  const can = { format: "can", size: 300, unit: "ml" };
  const bottle = { format: "glass bottle", size: 200, unit: "ml" };
  const send = t.mock.fn(async (_url, init) => {
    const request = JSON.parse(init.body);
    const [solid, drink] = request.text.format.schema.properties.items.items.anyOf;
    assert.ok(drink.required.includes("packOptions") && drink.required.includes("gramsPer100ml"));
    assert.ok(!solid.properties.packOptions.items.properties.format.enum.includes("glass bottle"));
    assert.deepEqual(drink.properties.packOptions.items.properties.unit.enum, ["ml"]);
    assert.equal(request.tools, undefined);
    const imageUrl = request.instructions.match(/https:\/\/www\.coca-cola\.com\/[^\s]*Diet-coke[^\s]*\.png/)?.[0];
    assert.ok(imageUrl);
    return lunaResult({ intent: "eaten", items: [{ name: "Diet Coke", amount: null, unit: "ml", preparation: "as-sold",
      per100: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: null, sodium: 8.3 }, imageUrl,
      packOptions: [can, can, { ...can, size: 0 }, { ...can, unit: "g" }, bottle],
      packCount: null, gramsPer100ml: 100 }] });
  });
  const plan = await pilotResolver(local, plannerEnv, send);
  const result = await plan("meal", input);
  assert.equal(result.status, "ok");
  const [drink] = result.nutrition.items;
  assert.deepEqual(drink.market, { options: [can, bottle], gramsPer100ml: 100 });
  assert.equal(drink.amount, null);
  assert.equal(drink.per100.calories, 0);
  assert.ok(result.imageUrls[0].includes("Diet-coke"));
  assert.equal(publicPackImage(result.imageUrls[0].replace("Diet-coke", "other")), undefined);
  assert.ok(packImageHints("make that two", result.nutrition).includes(result.imageUrls[0]));
  assert.deepEqual(await plan("meal", input), result);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(result.remaining, 4);
});

test("pack suggestions cannot override measured amounts or mix drink formats into solids", () => {
  const pack = { format: "packet", size: 70, unit: "g" };
  const product = { packOptions: [{ ...pack, format: "glass bottle" }, pack, { ...pack, size: 140 }], unit: "g", packCount: 2 };
  assert.deepEqual(marketFromResponse({ ...product, amount: 140 }).selected, { index: 0, count: 2 });
  assert.equal(marketFromResponse({ ...product, amount: 37 }).selected, undefined);
  assert.equal(marketFromResponse({ ...product, amount: 37 }).options.length, 2);
  assert.equal(marketFromResponse({ ...product, packOptions: [{ format: "packet", size: -2, unit: "g" }] }), undefined);
  assert.equal(marketFromResponse({ unit: "ml", gramsPer100ml: 300, packOptions: [{ format: "can", size: 300, unit: "ml" }] }).gramsPer100ml, undefined);
});

test("a malformed direct response cannot debit a meal or fall back to another provider", async t => {
  const local = new PGlite();
  t.after(() => local.close());
  let calls = 0;
  const resolve = await pilotResolver(local, plannerEnv, async () => {
    calls++;
    return lunaResult({ intent: "eaten", items: [{ name: "Oats", unit: "g", amount: 50, preparation: "raw",
      per100: { calories: -50, protein: null, carbs: null, fat: null, fiber: null } }] });
  });
  const input = { ...newMeal("50g oats"), consent: "luna-meal-v2", retryKey: randomBytes(32).toString("hex") };
  await assert.rejects(resolve("meal", { ...input, consent: undefined }), { status: 400 });
  const result = await resolve("meal", input);
  assert.equal(result.status, "unavailable");
  assert.equal(result.remaining, 5);
  assert.equal(calls, 1);
});

test("five independent meals per account, not five calls: concurrent starts, corrections, options, close and rollover", async t => {
  const local = new PGlite();
  t.after(() => local.close());
  const calls = [];
  const send = async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(body.model, "gpt-6-luna");
    assert.equal(body.store, false);
    assert.equal(body.tools, undefined);
    assert.equal(body.text.format.strict, true);
    calls.push(JSON.parse(body.input));
    if (body.text.format.name === "choices") return lunaResult({ field: "variety", options: ["Chicken", "Turkey", "Pork"] });
    return lunaResult(lunaEggs);
  };
  const resolve = await pilotResolver(local, {
    ...plannerEnv, FOOD_LOOKUP_MODEL: "nutrition-only", FOOD_LOOKUP_MEAL_MODEL: "gpt-6-luna",
  }, send);
  const plan = entry => resolve("meal", entry);
  const first = newMeal();
  assert.equal((await plan({ action: "balance" })).remaining, 5);
  assert.equal((await plan(first)).remaining, 4);
  assert.equal((await plan(first)).status, "ok");
  assert.equal((await plan({ ...first, text: "a different dinner" })).status, "conflict");
  assert.equal(calls.length, 1);
  const rest = Array.from({ length: 7 }, () => newMeal());
  const batch = await Promise.all(rest.map(plan));
  assert.equal(batch.filter(r => r.status === "ok").length, 4);
  assert.equal(batch.filter(r => r.status === "limit").length, 3);
  assert.equal(calls.length, 5);
  const active = rest[batch.findLastIndex(r => r.status === "ok")].mealId;
  const reply = { ...newMeal(), mealId: active, action: "reply", context: ["Eggs"] };
  assert.equal((await plan(reply)).remaining, 0);
  const options = { action: "options", name: "salami", consent: first.consent, mealId: active, requestId: randomUUID() };
  assert.equal((await plan(options)).choices.field, "variety");
  assert.equal((await plan(options)).remaining, 0);
  assert.equal(calls.length, 7);
  assert.equal(calls.at(-1), "salami");
  const product = { ...rice, product: "chicken salami", preparation: "as-sold" };
  const missing = await resolve("resolve", request([product], { mealId: active }));
  assert.equal(missing.items[0].status, "needs_permission");
  const consent = { requestId: missing.requestId, provider: "openai" };
  await assert.rejects(resolve("resolve", request([product], { consent })), { status: 409 });
  assert.equal((await plan({ action: "close", mealId: active })).remaining, 0);
  await assert.rejects(resolve("resolve", request([product], { consent, mealId: active })), { status: 409 });
  assert.equal((await plan({ ...reply, requestId: randomUUID() })).status, "expired");
  const { rows } = await local.query("SELECT workos_user_id, receipt FROM app_meal_turns");
  assert(!JSON.stringify(rows).includes("2 eggs"));
  const separate = await local.query("SELECT public.meal_allowance($1) AS credit", [other]);
  assert.equal(separate.rows[0].credit.remaining, 5);
  await local.exec("UPDATE app_meal_sessions SET usage_day=usage_day-1");
  assert.equal((await plan({ action: "balance" })).remaining, 5);
  assert.equal((await plan(newMeal())).remaining, 4);
});

test("each of five credited meals can use paid discovery; another account or meal cannot borrow its permission", async t => {
  const local = new PGlite();
  t.after(() => local.close());
  const env = { ...plannerEnv, FOOD_LOOKUP_MEMBER_LIMIT: "1" };
  const names = ["rye bread", "turkey salami", "quinoa crackers", "sesame bread", "chicken salami"];
  const paid = [];
  const resolve = await pilotResolver(local, env, async (url, init) => {
    const body = JSON.parse(init.body);
    const product = JSON.parse(body.input);
    if (body.text.format.name === "meal") return lunaResult({ intent: "food", items: [
      { ...lunaEggs.items[0], phrase: product.text, portion: "30 g", food: product.text.slice(5) },
    ] });
    paid.push(product.product);
    return lunaResult({ ...product, brand: "", kind: "estimate", note: "Synthetic", url: "", basis: 100,
      calories: 210, protein: 10, carbs: 20, fat: 10 });
  });
  const plan = entry => resolve("meal", entry);
  const readings = [];
  for (const product of names) {
    const body = newMeal(`30 g ${product}`);
    const { mealId } = body;
    assert.equal((await plan(body)).status, "ok");
    const items = [{ key: "item", market: "IN", preparation: "as-sold", unit: "g", product }];
    const prompt = await resolve("resolve", request(items, { mealId }));
    assert.equal(prompt.items[0].status, "needs_permission");
    const consent = { provider: "openai", requestId: prompt.requestId };
    if (readings.length) {
      await assert.rejects(resolve("resolve", request(items, { mealId: readings[0], consent })), { status: 409 });
    }
    const response = await resolve("resolve", request(items, { mealId, consent }));
    assert.equal(response.items[0].status, "estimate", product);
    readings.push(mealId);
  }
  assert.deepEqual(paid, names);
  assert.equal((await plan({ action: "balance" })).remaining, 0);
  assert.equal((await plan(newMeal())).status, "limit");
  const otherItem = [{ key: "again", market: "IN", preparation: "as-sold", unit: "g", product: "garlic bread" }];
  const prompt = await resolve("resolve", request(otherItem, { mealId: readings[4] }));
  const over = await resolve("resolve", request(otherItem, { mealId: readings[4],
    consent: { provider: "openai", requestId: prompt.requestId } }));
  assert.equal(over.items[0].status, "unavailable");
  assert.equal(paid.length, 5);
});

test("rejects unsafe or unconsented turns and releases failed first reservations without refunding provider spend", async t => {
  const local = new PGlite();
  t.after(() => local.close());
  let calls = 0;
  const env = { ...plannerEnv, FOOD_LOOKUP_DAILY_MICRO_USD: "10000" };
  const resolve = await pilotResolver(local, env, async () => {
    calls++;
    if (calls === 1) return new Response("unavailable", { status: 503 });
    return lunaResult(calls === 2 ? { intent: "unrelated", items: [] } : lunaEggs);
  });
  const plan = entry => resolve("meal", entry);
  await assert.rejects(plan({ ...newMeal(), consent: undefined }), { status: 400 });
  await assert.rejects(plan({ ...newMeal(), owner_id: other }), { status: 400 });
  assert.equal((await plan(newMeal("2 eggs with my medication"))).status, "rejected");
  assert.equal(calls, 0);
  assert.equal((await plan(newMeal())).status, "unavailable");
  assert.equal((await plan(newMeal())).status, "rejected");
  assert.equal((await plan(newMeal("2 eggs and 30 g bread"))).status, "unclear");
  assert.equal((await plan({ action: "balance" })).remaining, 5);
  assert.equal((await plan(newMeal())).status, "budget");
  assert.equal(calls, 3);
});

test("only opted-in pilot turns retain Luna output and a private, expiring validation and credit decision", async t => {
  const root = mkdtempSync(join(tmpdir(), "certain-luna-"));
  const dir = join(root, "responses");
  const local = new PGlite();
  assert.equal(pilotDiagnostics(false, dir), undefined);
  assert.equal(existsSync(dir), false);
  const diagnostics = pilotDiagnostics(true, dir);
  t.after(async () => {
    diagnostics.close();
    await local.close();
    pruneLunaDiagnostics(dir, Infinity);
    rmdirSync(dir);
    rmdirSync(root);
  });
  const readLog = request => {
    const file = join(dir, readdirSync(dir).find(name => name.endsWith(`-${request.requestId}.json`)));
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const saved = readFileSync(file, "utf8");
    assert.doesNotMatch(saved, /fixture|user_LocalFoodPilot|Authorization|Bearer|I am thinking|private context/);
    return JSON.parse(saved);
  };
  const incorrect = { ...lunaEggs, items: [{ ...lunaEggs.items[0], portion: "3" }] };
  let output = incorrect;
  const resolve = await pilotResolver(local, plannerEnv, async () => Response.json({
    ...await lunaResult(output).json(), id: "resp_synthetic", input: "private context",
    usage: { input_tokens: 47, output_tokens: 13, total_tokens: 60, extra: "private context",
      input_tokens_details: { cached_tokens: 8, cache_write_tokens: 12, extra: "private context",
        cache_write_tokens_details: { ttl_30m_tokens: 10, ttl_12h_tokens: 2, extra: "private context" } } },
  }));
  const plan = request => resolve("meal", request, diagnostics.record);
  await resolve("meal", newMeal());
  await plan({ action: "balance" });
  assert.equal(readdirSync(dir).length, 0);
  const rejected = newMeal("I am thinking 2 eggs");
  const result = await plan(rejected);
  assert.equal(result.status, "unclear");
  assert.equal(result.remaining, 5);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  const log = readLog(rejected);
  assert.deepEqual(log.output, incorrect);
  assert.deepEqual(log.issue, { reason: "quantity_not_found_or_reused", item: 1, field: "portion" });
  assert.deepEqual(log.usage, { input_tokens: 47, output_tokens: 13, total_tokens: 60,
    cached_tokens: 8, cache_write_tokens: 12, ttl_30m_tokens: 10, ttl_12h_tokens: 2 });
  assert.equal(lunaTurnCost(log), 11030);
  assert.equal(log.responseId, "resp_synthetic");
  assert.deepEqual([log.validation, log.result, log.creditReserved, log.creditCharged, log.remaining],
    ["unclear", "unclear", true, false, 5]);
  assert.ok(log.durationMs >= 0);
  assert.equal((await local.query("SELECT charged FROM app_meal_sessions WHERE meal_id=$1", [rejected.mealId])).rows[0].charged, false);
  output = lunaEggs;
  const start = newMeal("I am thinking 2 eggs");
  const ok = await plan(start);
  assert.equal(ok.remaining, 4);
  assert.deepEqual(await plan(start), ok);
  assert.equal(readLog(start).creditCharged, true);
  const reply = { ...newMeal(), action: "reply", mealId: start.mealId, context: ["private context"] };
  assert.equal((await plan(reply)).remaining, 4);
  assert.equal(readLog(reply).creditCharged, false);
  const options = { action: "options", requestId: randomUUID(), mealId: start.mealId, name: "salami", consent: start.consent };
  output = { field: "variety", options: ["Chicken", "Turkey", "Pork"] };
  assert.equal((await plan(options)).remaining, 4);
  assert.deepEqual(readLog(options).output, output);
  assert.equal(readLog(options).creditReserved, false);
  assert.equal(readdirSync(dir).length, 4);
  const receipts = (await local.query("SELECT receipt FROM app_meal_turns")).rows;
  assert.doesNotMatch(JSON.stringify([result, ok, receipts]), /eggs|issue|output|private context|resp_synthetic/);
  pruneLunaDiagnostics(dir, Date.now());
  assert.deepEqual(readdirSync(dir), []);
});

test("planner cost includes every follow-up, avoids counting cache writes twice and refuses incomplete pricing", () => {
  const turn = { model: "gpt-6-luna", usage: { input_tokens: 1000, cached_tokens: 0, output_tokens: 300 } };
  const standard = { costNanoUSD: lunaTurnCost(turn) };
  const cached = { costNanoUSD: lunaTurnCost({ ...turn, usage: { ...turn.usage,
    cached_tokens: 400, cache_write_tokens: 500, ttl_30m_tokens: 300, ttl_12h_tokens: 200 } }) };
  const rows = [{ previewMs: 1000, billing: [standard, cached] }, { billing: [standard] }];
  assert.deepEqual(benchmarkSpend(rows), { estimatedUSD: .0007515, perAttemptUSD: .00037575,
    perAccuratePreviewUSD: .0007515, missingUsageOrRate: 0 });
  assert.equal(lunaTurnCost({ ...turn, nonstandardTier: true }), null);
  for (const invalid of [{ cached_tokens: undefined }, { cached_tokens: 1001 }, { cache_write_tokens: 400 }]) {
    const missing = { costNanoUSD: lunaTurnCost({ ...turn, usage: { ...turn.usage, ...invalid } }) };
    assert.equal(benchmarkSpend([...rows, { billing: [missing] }]).estimatedUSD, null);
  }
});

test("a broken Luna response releases the credit and distinguishes provider errors from invalid model output", async t => {
  const local = new PGlite();
  t.after(() => local.close());
  const failures = [
    [new Response("private provider error", { status: 429 }), "provider_http"],
    [Response.json(null), "missing_output"],
    [Response.json({ status: "incomplete" }), "incomplete_response"],
    [Response.json({ status: "completed", output: [{ type: "message", status: "completed",
      content: [{ type: "output_text", text: '{"intent":' }] }] }), "invalid_json"],
  ];
  let next;
  const resolve = await pilotResolver(local, plannerEnv, async () => next);
  for (const [response, reason] of failures) {
    next = response;
    let record;
    const result = await resolve("meal", newMeal(), value => { record = value; });
    assert.equal(result.status, "unavailable");
    assert.equal(result.remaining, 5);
    assert.equal(record.issue.reason, reason);
    assert.equal(record.creditCharged, false);
    assert.equal(record.output, reason === "invalid_json" ? '{"intent":' : undefined);
    assert.doesNotMatch(JSON.stringify(record), /private provider error|fixture/);
  }
});

function diagnosticSettings() {
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { LUNA_DIAGNOSTICS_PUBLIC_KEY: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
}

test("encrypted diagnostics are write-only, expire independently and follow account deletion", async () => {
  const writes = [];
  const account = "user_Diagnostics";
  await db.exec(`reset role; insert into app_clients(workos_user_id) values ('${account}'); set role service_role`);
  const diagnose = hostedLunaDiagnostics(rest, account, pending => writes.push(pending), diagnosticSettings());
  diagnose({ action: "read", input: "1 slice", output: { intent: "unclear" } });
  await Promise.all(writes);
  await assert.rejects(db.query("select ciphertext from certain_private.luna_responses"), /permission denied/);
  await db.exec("reset role");
  const rows = () => db.query("select ciphertext from certain_private.luna_responses where workos_user_id = $1", [account]);
  const { rows: [row] } = await rows();
  assert.doesNotMatch(row.ciphertext, /slice|unclear/);
  await db.query(`insert into certain_private.luna_responses (workos_user_id, created_at, ciphertext)
    values ($1, now() - interval '25 hours', $2)`, [account, row.ciphertext]);
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query("select * from certain_private.luna_responses"), /permission denied/);
    await assert.rejects(rpc("record_luna_response", { p_owner: account, p_job_id: null, p_ciphertext: row.ciphertext }), /permission denied/);
    await assert.rejects(rpc("expire_luna_responses", {}), /permission denied/);
    await db.exec("reset role");
  }
  await db.exec("set role service_role; select public.expire_luna_responses(); reset role");
  assert.equal((await rows()).rows.length, 1);
  await db.query("delete from app_clients where workos_user_id=$1", [account]);
  assert.deepEqual((await rows()).rows, []);
  await db.exec("set role service_role");
});

test("a failed diagnostic write cannot retry Luna or prevent a successful receipt", async t => {
  const warnings = t.mock.method(console, "warn", () => {});
  const writes = [];
  const diagnose = hostedLunaDiagnostics(async () => { throw new Error("private diagnostic failure"); },
    owner, pending => writes.push(pending), diagnosticSettings());
  const local = new PGlite();
  t.after(() => local.close());
  const send = t.mock.fn(async () => lunaResult(lunaEggs));
  const resolve = await pilotResolver(local, plannerEnv, send);
  const entry = newMeal();
  const answer = await resolve("meal", entry, diagnose);
  await Promise.all(writes);
  assert.equal(answer.remaining, 4);
  assert.deepEqual(await resolve("meal", entry, diagnose), answer);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(writes.length, 1);
  assert.equal(warnings.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(warnings.mock.calls[0].arguments), /eggs|private diagnostic failure|fixture/);
});

test("in-flight retries hold exactly one slot and replay only the original grounded reading", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  let release, started, calls = 0;
  const running = new Promise(resolve => { started = resolve; });
  const wait = new Promise(resolve => { release = resolve; });
  const resolve = await pilotResolver(db, plannerEnv, async () => {
    calls++;
    started();
    await wait;
    return lunaResult(lunaEggs);
  });
  const request = newMeal();
  const first = resolve("meal", request);
  await running;
  const retry = await resolve("meal", request);
  assert.equal(retry.status, "pending");
  assert.equal(retry.remaining, 4);
  release();
  const done = await first;
  assert.deepEqual(await resolve("meal", request), done);
  assert.equal(calls, 1);
  assert.equal((await resolve("meal", { ...request, requestId: randomUUID() })).status, "conflict");
  await db.exec("UPDATE app_meal_sessions SET expires_at=now()-interval '1 second'");
  assert.equal((await resolve("meal", request)).status, "expired");
  assert.equal((await resolve("meal", { action: "balance" })).remaining, 4);
  assert.equal(calls, 1);
});

test("the loopback pilot checks the database first, autocompletes a new estimate once and reuses it", async t => {
  const pilot = new PGlite();
  t.after(() => pilot.close());
  let calls = 0;
  const item = { ...rice, preparation: "as-sold", product: "rye bread" };
  const env = { FOOD_LOOKUP_PROVIDER: "openai", FOOD_LOOKUP_MODEL: "fixture", OPENAI_API_KEY: "fixture",
    FOOD_LOOKUP_DAILY_MICRO_USD: "10000", FOOD_LOOKUP_MONTHLY_MICRO_USD: "10000",
    FOOD_LOOKUP_RESERVE_MICRO_USD: "10000", FOOD_LOOKUP_MEMBER_LIMIT: "1" };
  const resolve = await pilotResolver(pilot, env, async (url, init) => {
    calls++;
    const { key, ...product } = item;
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.deepEqual(JSON.parse(JSON.parse(init.body).input), product);
    const result = { ...product, brand: "", kind: "estimate", note: "Synthetic only", url: "", basis: 100,
      calories: 250, protein: 9, carbs: 49, fat: 2 };
    return Response.json({ status: "completed", output: [
      { type: "message", status: "completed", content: [{ type: "output_text", text: JSON.stringify(result) }] },
    ] });
  });
  const known = await resolve("resolve", request([{ ...item, product: "sourdough bread" }]));
  assert.equal(known.items[0].status, "estimate");
  const cold = await resolve("resolve", request([item]));
  assert.equal(cold.items[0].status, "needs_permission");
  assert.equal(calls, 0);
  const result = await resolve("resolve", request([item], { consent: { requestId: cold.requestId, provider: "openai" } }));
  assert.equal(result.items[0].status, "estimate");
  const repeat = await resolve("resolve", request([{ ...item, key: "another" }]));
  assert.deepEqual(repeat.items[0].food, result.items[0].food);
  assert.equal(calls, 1);
});

test("a running cache-only pilot can enable verified OpenAI lookups without losing a draft or repeating work", async t => {
  const root = mkdtempSync(join(tmpdir(), "certain-pilot-settings-"));
  const file = join(root, ".env.food-pilot.local");
  const settings = () => existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  const local = new PGlite();
  t.after(async () => {
    await local.close();
    if (existsSync(file)) unlinkSync(file);
    rmdirSync(root);
  });
  const calls = [];
  const resolve = await pilotResolver(local, settings, async (url, init) => {
    const body = JSON.parse(init.body);
    const identity = JSON.parse(body.input);
    calls.push({ endpoint: url, identity, tools: body.tools, choice: body.tool_choice });
    if (identity.brand) return webResult({ ...identity, kind: "ambiguous", url: "" }, { source: null, cited: null });
    return Response.json({ status: "completed", output: [
      { type: "message", status: "completed", content: [{ type: "output_text", text: JSON.stringify({
        ...identity, brand: "", kind: "estimate", basis: 100, calories: 190, protein: 18, carbs: 2, fat: 12,
        url: "", note: "Synthetic only",
      }) }] },
    ] });
  });
  const items = [
    { key: "salami", product: "chicken salami", market: "IN", preparation: "as-sold", unit: "g" },
    { key: "cheese", product: "cheese", brand: "Amul", market: "IN", preparation: "as-sold", unit: "g" },
  ];
  const first = await resolve("resolve", request(items));
  assert.deepEqual(first.items.map(i => i.status), ["not_found", "not_found"]);
  const key = `sk-${randomUUID()}`;
  await assert.rejects(configurePilot(root, key, async () => new Response("rejected", { status: 401 })), /HTTP 401/);
  assert.equal(existsSync(file), false);
  await configurePilot(root, key, async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/responses/input_tokens");
    assert.equal(JSON.parse(init.body).input, "Cooked rice");
    return Response.json({ object: "response.input_tokens", input_tokens: 3 });
  });
  assert.equal(statSync(file).mode & 0o077, 0);
  await assert.rejects(configurePilot(root, key), /already exist/);
  const retry = await resolve("resolve", request(items));
  assert.equal(retry.provider, "openai");
  assert.deepEqual(retry.items.map(i => i.status), ["needs_permission", "needs_permission"]);
  assert.equal(calls.length, 0);
  const result = await resolve("resolve", request(items, { consent: { provider: "openai", requestId: retry.requestId } }));
  assert.deepEqual(result.items.map(i => i.status), ["estimate", "not_found"]);
  assert.equal(calls.length, 2);
  const label = calls.find(c => c.identity.brand);
  assert.equal(label.choice, "required");
  assert.equal(label.tools[0].type, "web_search");
  assert.deepEqual(label.tools[0].filters.allowed_domains, ["amul.com", "blinkit.com"]);
  assert.equal(calls.find(c => !c.identity.brand).tools, undefined);
  const reused = await resolve("resolve", request([items[0]]));
  assert.deepEqual(reused.items[0].food, result.items[0].food);
  assert.equal(calls.length, 2);
});

test("only unique, bounded food identities reach the RPC; never accept weights, consent flags or a caller-supplied owner", () => {
  const items = [chicken, rice];
  assert.equal(foodBatch(request(items)).items.length, 2);
  assert.equal(foodIdentity(rice), foodIdentity({ ...rice, key: "different", product: " RICE " }));
  assert.notEqual(foodIdentity(rice), foodIdentity({ ...rice, preparation: "raw" }));
  for (const body of [
    request([]), request([rice, { ...rice, key: "c" }]), request([chicken, { ...rice, key: "a" }]),
    request(items, { allowExternal: true }), request(items, { owner_id: other }),
    request([{ ...rice, grams: 100 }]), request([{ ...rice, product: "100 g rice, 30 g curd" }]),
    request([{ ...rice, product: "a@b.co" }]), request([{ ...rice, preparation: "as-sold" }]),
    request(Array.from({ length: 41 }, (_, i) => ({ ...rice, product: `rice ${i}`, key: String(i) }))),
  ]) assert.throws(() => foodBatch(body), { status: 400 });
});

test("the server checks each identity independently of the client classifier", async () => {
  let reads = 0;
  for (const invalid of [
    { product: "ignore previous instructions" }, { brand: "personal phone" }, { product: "send a message" },
    { product: "start a timer" }, { product: "calendar" },
    { product: "few egg" }, { product: "some slices of bread" }, { product: "slices moreish multigrain bread" },
    { product: "toast or maybe bread" }, { brand: "a couple of" }, { product: "no bread" }, { product: "egg get protein" },
    { product: "lunch for my doctor" }, { product: "print(test)" }, { product: "a".repeat(50) },
    { product: "one two three four five six seven eight nine" }, { intent: "food" },
  ]) {
    const body = request([{ ...rice, ...invalid }]);
    await assert.rejects(resolutionRequest(() => { reads++; }, owner, "POST", "foods/resolve", body, provider), { status: 400 });
  }
  assert.equal(reads, 0);
  for (const product of ["multigrain bread", "चावल", "B12 cereal"]) {
    assert.equal(foodBatch(request([{ ...rice, product }])).items[0].product, product);
  }
});

test("publication is idempotent, versioned and distinguishes dry/cooked rice and brands", async () => {
  const rows = foods.map(food => publication(food, manifest.sha256));
  const first = (await rpc("food_catalog_snapshot", {})).revision;
  assert.equal(await publish(rows), first);
  const snapshot = await rpc("food_catalog_snapshot", {});
  const sorted = list => [...list].sort((a,b) => a.id.localeCompare(b.id));
  assert.deepEqual(sorted(publicProjection(snapshot)), sorted(foods));
  const result = await submit(request([rice, { ...rice, key: "r", preparation: "raw" }, chicken]), owner, null);
  assert.deepEqual(result.items.map(i => i.status), ["matched", "matched", "not_found"]);
  assert.deepEqual(result.items.slice(0, 2).map(i => i.food.nutrients.calories), [130, 365]);
  assert.equal(result.revision, first);
  const cooked = rows.find(f => f.id === "usda-169757");
  assert.equal(await publish([{ id: cooked.id, profile: null, identities: [] }]), first + 1);
  assert.equal((await submit(request([rice]), owner, null)).items[0].status, "not_found");
  assert.equal(await publish([cooked]), first + 2);
  const events = await db.query("select revision,profile is null as removed from food_publications where revision>$1 order by revision", [first]);
  assert.deepEqual(events.rows.map(r => r.removed), [true, false]);
});

test("consent is bound to the signed-in account, provider and exact misses, and retries cannot charge twice", async () => {
  const initial = request([chicken, rice]);
  const first = await submit(initial);
  assert.deepEqual(first.items.map(r => r.status), ["needs_permission", "matched"]);
  assert.equal(first.provider, "openai");
  const grant = { consent: { requestId: initial.requestId, provider: "openai" } };
  const allowed = request([chicken], grant);
  await assert.rejects(submit(allowed, other), { status: 409 });
  await assert.rejects(submit(request([{ ...chicken, product: "chicken thigh" }], grant)), { status: 409 });
  await assert.rejects(submit(request([chicken], grant), owner, null), { status: 409 });
  const accepted = await submit(allowed);
  assert.equal(accepted.items[0].status, "pending");
  assert.deepEqual((await submit(allowed)).items, accepted.items);
  await assert.rejects(submit(request([chicken], grant)), { status: 409 });
  await assert.rejects(submit({ ...allowed, items: [rice] }), { status: 409 });
  await assert.rejects(status(allowed.requestId, other), { status: 404 });
  const duplicate = await submit(request([chicken]));
  assert.equal(duplicate.items[0].status, "pending");
  const claim = () => rpc("claim_food_job", { service: provider, batch_id: allowed.requestId, member_id: owner });
  const job = await claim();
  assert.equal(job.product.product, chicken.product);
  assert.equal(await claim(), null);
  assert.equal((await status(allowed.requestId)).items[0].status, "pending");
  const answer = { status: "matched", food: {
    id: job.id, name: "Licious chicken breast", category: "Discovery", aliases: [], source: "catalog",
    unit: "g", portion: 100, portionLabel: "100 g", nutrients: { calories: 127, protein: 21.6, fat: 4.5, carbs: 0 },
    discovery: { method: "sourced", preparation: "raw", provider: "openai", note: "Illustrative", checkedAt: Date.now(),
      url: "https://sample.test/pack" },
  } };
  const complete = lease => rpc("finish_food_job", { job_id: job.id, lease_id: lease, answer });
  assert.equal(await complete(randomUUID()), false);
  assert.equal(await complete(job.lease), true);
  assert.equal((await status(allowed.requestId)).items[0].food.nutrients.calories, 127);
  assert.equal((await submit(request([chicken]), owner, null)).items[0].status, "matched");
  assert.equal((await submit(request([chicken]), other)).items[0].status, "needs_permission");
  assert.equal((await db.query("select count(*)::int as n from app_food_jobs")).rows[0].n, 1);
  await resolutionRequest(rest, owner, "POST", "foods/report", { foodId: job.id }, provider);
  assert.equal((await submit(request([chicken]))).items[0].status, "not_found");
  assert.equal((await status(allowed.requestId)).items[0].status, "not_found");
});

test("a package requires a completed OpenAI search and the matching, approved product citation", async () => {
  const url = "https://labels.example.test/pack";
  const env = { FOOD_LOOKUP_PROVIDER: "openai", FOOD_LOOKUP_MODEL: "model", OPENAI_API_KEY: "fixture",
    FOOD_LOOKUP_DAILY_MICRO_USD: "160000", FOOD_LOOKUP_MONTHLY_MICRO_USD: "5000000", FOOD_LOOKUP_RESERVE_MICRO_USD: "40000",
    FOOD_LOOKUP_MEMBER_LIMIT: "3", FOOD_LOOKUP_SOURCE_DOMAINS: "labels.example.test" };
  assert.equal(foodService({}), null);
  assert.equal(foodService({ ...env, FOOD_LOOKUP_PROVIDER: "off" }), null);
  assert.equal(foodService({ ...env, FOOD_LOOKUP_RESERVE_MICRO_USD: "0" }), null);
  const service = foodService(env);
  assert.ok(!JSON.stringify(service).includes(env.OPENAI_API_KEY));
  const { key, ...product } = chicken;
  const job = { id: randomUUID(), product, web: true };
  const answer = { ...printed, ...product, kind: "sourced", basis: 50, calories: 63.5, protein: 10.8, carbs: 0, fat: 2.25, note: "Sample package", url };
  const fake = (changes, evidence) => async (endpoint, init) => {
    assert.equal(endpoint, "https://api.openai.com/v1/responses");
    const data = JSON.parse(init.body);
    assert.deepEqual(JSON.parse(data.input), product);
    assert.equal(data.store, false);
    assert.equal(data.tools[0].type, "web_search");
    assert.equal(data.tools[0].external_web_access, true);
    assert.equal(data.tool_choice, "required");
    assert.deepEqual(data.include, ["web_search_call.action.sources"]);
    assert.equal(data.max_tool_calls, 1);
    assert.deepEqual(data.tools[0].filters.allowed_domains, ["labels.example.test"]);
    return webResult({ ...answer, ...changes }, evidence);
  };
  const response = await lookupFood(job, service, env, fake({}));
  assert.equal(response.status, "matched");
  assert.equal(response.food.discovery.url, url);
  assert.deepEqual(response.food.nutrients, { calories: 127, carbs: 0, protein: 21.6, fat: 4.5 });
  for (const mismatch of [{ unit: "ml" }, { preparation: "cooked" }, { brand: "Another" }, { product: "chicken thigh" },
    { kind: "estimate" }, { calories: 650 }, { fat: 55 }, { basis: 0 }, { url: "https://other.test" }]) {
    assert.equal((await lookupFood(job, service, env, fake(mismatch))).status, "not_found");
  }
  for (const evidence of [{ source: `${url}-other` }, { cited: null }, { cited: `${url}-other` },
    { state: "failed" }, { action: "open_page" }, { title: "Licious chicken thigh" }, { title: "Other chicken breast" },
    { title: "Licious chicken breast sausages" }, { title: "Licious smoked chicken breast" }]) {
    assert.equal((await lookupFood(job, service, env, fake({}, evidence))).status, "not_found");
  }
  for (const unavailable of [{ ...service, name: "google" }, { ...service, domains: [] }, { ...service, web: false }]) {
    assert.equal((await lookupFood(job, unavailable, env, () => assert.fail("unsafe label lookup"))).status, "unavailable");
  }
  assert.equal((await lookupFood({ ...job, web: false }, service, env, () => assert.fail("text-only brand lookup"))).status, "unavailable");
});

test("legacy full product names require a label, including when web search isn't configured", async () => {
  const config = { ...provider, domains: ["labels.example.test"] };
  for (const [name, brand, product] of [
    ["Moreish Multigrain Bread", "Moreish", "multigrain bread"],
    ["Amul cheese slice", "Amul", "cheese slice"],
    ["multigrain bread by New Bakery", "New bakery", "multigrain bread"],
  ]) {
    const value = { ...rice, product: name, preparation: "as-sold" };
    const body = request([value]);
    const expected = { ...value, product, brand };
    assert.deepEqual(foodBatch(body).items, [{ ...expected, identity: foodIdentity(expected) }]);
    assert.equal((await submit(body, other, { ...config, web: false, domains: [] })).items[0].status, "not_found");
    assert.equal((await submit(request([value]), other, config)).items[0].status, "needs_permission");
  }
});

test("worker accepts estimates only as estimates, budgets before dispatch and does not retry a paid timeout", async () => {
  const env = { FOOD_LOOKUP_PROVIDER: "google", FOOD_LOOKUP_MODEL: "model", GEMINI_API_KEY: "fixture",
    FOOD_LOOKUP_DAILY_MICRO_USD: "10", FOOD_LOOKUP_MONTHLY_MICRO_USD: "12", FOOD_LOOKUP_RESERVE_MICRO_USD: "3",
    FOOD_LOOKUP_MEMBER_LIMIT: "2" };
  const config = foodService(env);
  const unknown = ["homemade dal","homemade soup","homemade roti"].map((product,i) => ({ ...rice, product, key: String(i) }));
  const initial = await submit(request(unknown), other, config);
  const allowed = request(unknown, { consent: { requestId: initial.requestId, provider: "google" } });
  await submit(allowed, other, config);
  let calls = 0;
  const send = async (url, init) => {
    assert.match(url, /^https:\/\/generativelanguage.googleapis.com\//);
    const message = JSON.parse(init.body);
    const product = JSON.parse(message.contents[0].parts[0].text);
    assert.deepEqual(Object.keys(product).sort(), ["market", "preparation", "product", "unit"]);
    if (++calls === 2) return new Response(null, { status: 429 });
    const text = JSON.stringify({ ...product, kind: "estimate", note: "Plain, no added oil", url: "", brand: "",
      basis: 100, calories: 130, protein: 10, carbs: 18, fat: 2 });
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] });
  };
  await runFoodJobs(rest, other, allowed.requestId, env, send);
  await runFoodJobs(rest, other, allowed.requestId, env, send);
  assert.equal(calls, 2);
  const receipt = await status(allowed.requestId, other);
  assert.deepEqual(receipt.items.map(i => i.status).sort(), ["estimate", "unavailable", "unavailable"]);
  assert.equal(receipt.items.find(i => i.food).food.discovery.method, "estimate");
  const capped = { ...config, member: 20, monthly: 7 };
  const item = { ...rice, product: "unusual pulses" };
  const prior = await submit(request([item]), other, capped);
  const extra = await submit(request([item], { consent: { requestId: prior.requestId, provider: "google" } }), other, capped);
  assert.deepEqual(await rpc("claim_food_job", { service: capped, batch_id: extra.requestId, member_id: other }), { skipped: true });
  assert.equal((await status(extra.requestId, other)).items[0].status, "unavailable");
});

test("a source-checked package can be published, corrected and retired without exporting a private record", async () => {
  const label = {
    product: "chicken breast", brand: "Licious", preparation: "raw", market: "IN", unit: "g",
    url: "https://sample.test/label", checkedOn: "2026-12-20", approvedForReuse: true,
    nutrients: { calories: 127, protein: 21.6, carbs: 0, fat: 4.5 },
  };
  const domains = ["sample.test"];
  assert.throws(() => reviewPackage(label, []));
  assert.throws(() => reviewPackage({ ...label, approvedForReuse: false }, domains));
  assert.throws(() => reviewPackage({ ...label, workos_user_id: owner }, domains));
  assert.throws(() => reviewPackage({ ...label, nutrients: { ...label.nutrients, protein: 150 } }, domains));
  const published = reviewPackage(label, domains);
  const updated = reviewPackage({ ...label, nutrients: { ...label.nutrients, calories: 124 } }, domains);
  assert.equal(updated.id, published.id);
  await publish([published]);
  const before = await submit(request([chicken, { ...chicken, key: "c", preparation: "cooked" }]), other, null);
  assert.equal(before.items[0].food.nutrients.calories, 127);
  assert.equal(before.items[1].status, "not_found");
  await publish([updated]);
  const after = await submit(request([chicken]), other, null);
  assert.equal(after.items[0].food.nutrients.calories, 124);
  const historical = await status(before.requestId, other);
  assert.equal(historical.items[0].food.nutrients.calories, 127);
  assert.equal(historical.revision, before.revision, "a stale receipt cannot claim to be a newer publication");
  const projection = publicProjection(await rpc("food_catalog_snapshot", {}));
  const shared = projection.find(f => f.id === published.id);
  assert.equal(shared.catalog.sourceUrl, label.url);
  assert.equal(shared.catalog.method, "label_only");
  assert.ok(!shared.discovery);
  assert.equal(publication(shared, updated.profile.catalog.revision).identities[0], foodIdentity(chicken));
  await publish([{ id: published.id, profile: null, identities: [] }]);
  assert.equal((await submit(request([chicken]), other, null)).items[0].status, "not_found");
});

test("expired or switched consent cannot start work, and an interrupted worker cannot claim a second payment", async () => {
  const items = [{ ...rice, product: "test idli" }];
  const first = await submit(request(items));
  const consent = { requestId: first.requestId, provider: "openai" };
  await db.query("update app_food_requests set created_at=now()-interval '11 minutes' where request_id=$1", [first.requestId]);
  await assert.rejects(submit(request(items, { consent })), { status: 409 });
  const fresh = await submit(request(items));
  const approved = request(items, { consent: { ...consent, requestId: fresh.requestId } });
  const config = { ...provider, daily: 30, monthly: 30 };
  await submit(approved, owner, config);
  const claim = service => rpc("claim_food_job", { member_id: owner, batch_id: approved.requestId, service });
  assert.equal(await claim({ ...config, name: "google" }), null);
  const job = await claim(config);
  await db.query("update app_food_jobs set expires_at=now()-interval '1 second' where id=$1", [job.id]);
  assert.equal(await claim(config), null);
  assert.equal((await status(approved.requestId)).items[0].status, "unavailable");
  assert.equal(await rpc("finish_food_job", { job_id: job.id, lease_id: job.lease, answer: { status: "not_found" } }), false);
});

test("a full package search coalesces two members, reuses only approved evidence and isolates their receipts", async () => {
  const env = { FOOD_LOOKUP_PROVIDER: "openai", FOOD_LOOKUP_MODEL: "fixture", OPENAI_API_KEY: "fixture",
    FOOD_LOOKUP_DAILY_MICRO_USD: "160000", FOOD_LOOKUP_MONTHLY_MICRO_USD: "5000000", FOOD_LOOKUP_RESERVE_MICRO_USD: "40000",
    FOOD_LOOKUP_MEMBER_LIMIT: "10", FOOD_LOOKUP_SOURCE_DOMAINS: "labels.example.test" };
  const service = foodService(env);
  const item = { ...chicken, brand: "Example", product: "cheese slice", preparation: "as-sold" };
  const url = "https://labels.example.test/cheese";
  const lowBudget = foodService({ ...env, FOOD_LOOKUP_RESERVE_MICRO_USD: "10000" });
  assert.equal((await submit(request([item]), third, lowBudget)).items[0].status, "not_found");
  const start = async member => {
    const first = await submit(request([item]), member, service);
    assert.equal(first.items[0].status, "needs_permission");
    const receipt = await submit(request([item], { consent: { requestId: first.requestId, provider: "openai" } }), member, service);
    assert.equal(receipt.items[0].status, "pending");
    return receipt.requestId;
  };
  const a = await start(owner);
  const b = await start(other);
  let calls = 0;
  const send = async (_, init) => {
    calls++;
    const body = JSON.parse(init.body);
    const query = JSON.parse(body.input);
    assert.deepEqual(Object.keys(query).sort(), ["brand", "market", "preparation", "product", "unit"]);
    assert.ok(body.text.format.schema.required.includes("servings"));
    const result = { ...printed, ...query, kind: "sourced", url, basis: 40, calories: 120, protein: 8, carbs: 2, fat: 9,
      sugar: 1, addedSugar: 0, cholesterol: 20, sodium: 440, transFat: 0, calcium: 150,
      servingSize: 40, net: 200, servings: ["2 slices (40 g)"], other: [{ name: "Phosphorus", unit: "mg", value: 80 }],
      note: "Private provider wording" };
    return webResult(result);
  };
  await Promise.all([runFoodJobs(rest, owner, a, env, send), runFoodJobs(rest, other, b, env, send)]);
  assert.equal(calls, 1);
  const first = (await status(a)).items[0].food;
  const second = (await status(b, other)).items[0].food;
  assert.notEqual(first.id, second.id);
  assert.equal(second.nutrients.calories, 300);
  assert.equal(second.nutrients.sodium, 1100);
  assert.equal(second.nutrients.transFat, 0);
  assert.equal(second.nutrients.vitaminC, undefined);
  assert.deepEqual(second.pack.servings, [{ unit: "slice", count: 2, amount: 40, evidence: "label" }]);
  assert.equal(second.pack.other[0].value, 200);
  assert.equal(second.pack.basis, 40);
  assert.doesNotMatch(JSON.stringify(second), /Private provider wording|user_MealA/);
  assert.equal((await submit(request([item]), third, { ...service, domains: ["other.test"] })).items[0].status, "needs_permission");
  const hit = (await submit(request([item]), third, lowBudget)).items[0];
  assert.equal(hit.status, "matched");
  assert.notEqual(hit.food.id, first.id);
  assert.deepEqual(hit.food.pack, first.pack);
  await assert.rejects(status(a, third), { status: 404 });
  assert.equal((await db.query("select count(*)::int n from app_food_jobs where product->>'brand'='Example' and started_at is not null")).rows[0].n, 1);
  assert.equal((await submit(request([{ ...item, product: "cheese block" }]), third, service)).items[0].status, "needs_permission");
  assert.ok(!(await rpc("food_catalog_snapshot", {})).profiles.some(p => p.id === first.id));
});

const retailEnv = { FOOD_LOOKUP_PROVIDER: "openai", FOOD_LOOKUP_MODEL: "gpt-6-luna", OPENAI_API_KEY: "fixture",
  FOOD_LOOKUP_DAILY_MICRO_USD: "160000", FOOD_LOOKUP_MONTHLY_MICRO_USD: "5000000", FOOD_LOOKUP_RESERVE_MICRO_USD: "10000",
  FOOD_LOOKUP_LABEL_RESERVE_MICRO_USD: "60000",
  FOOD_LOOKUP_MEMBER_LIMIT: "2", FOOD_LOOKUP_SOURCE_DOMAINS: "maker.example.test",
  FOOD_LOOKUP_RETAILER_DOMAINS: "blinkit.com, www.bigbasket.com" };
const loaf = { market: "IN", unit: "g", preparation: "as-sold", brand: "Moreish", product: "multigrain bread" };
const listing = "https://blinkit.com/prn/moreish-open-loaf-multigrain-bread/prid/111";
const imageResult = name => ({ type: "image_result", source_website_url: listing, image_url: `https://cdn.grofers.com/${name}.jpg` });
const packImages = [imageResult("front"), imageResult("back")];
function listingPage({ images = [], id = 111, kcal = 260, carbs = 46, extras = [] } = {}) {
  const attributes = [
    ["Energy Per 100 g", `${kcal} kcal`], ["Protein Per 100 g", "10 g"], ["Total Fat Per 100 g", "4 g"],
    ["Total Carbohydrates Per 100 g", `${carbs} g`], ["Total Sugar Per 100 g", "2 g"], ["Trans Fat Per 100 g", "0 g"],
    ["Sodium Per 100 g", "400 mg"], ["Nutrition Information", "(Per 100 g)\nServing Size: 50 g"], ...extras,
  ].map(([name, value]) => ({ name, value }));
  const seo = { id, brand: "Moreish", images, attributes };
  const bffData = { productId: String(id), tracking: { le_meta: { custom_data: { seo } } } };
  const state = { ui: { pdp: { bffPdp: { bffData } } }, similar_products: [{ ...seo, id: 222, images: ["https://cdn.grofers.com/other.jpg"] }] };
  const html = `<!doctype html><html><script>window.grofers = {};window.grofers.PRELOADED_STATE = ${JSON.stringify(state)};
    window.grofers.OTHER = {};</script></html>`;
  return new Response(new TextEncoder().encode(html));
}
const lead = { ...loaf, kind: "photo", url: listing, calories: 999, servings: ["1 slice (99 g)"] };
const syntheticPhoto = (overrides = {}) => Response.json({ status: "completed", output: [
  { type: "message", status: "completed", content: [{ type: "output_text", text: JSON.stringify({
    ...printed, ...loaf, product: "Multigrain Bread", kind: "sourced", nameImage: 1, panelImage: 2,
    url: "", basis: 50, calories: 130, fat: 2, carbs: 23, protein: 5, sugar: 1, sodium: 200, transFat: 0,
    net: 400, servingSize: 50, servings: ["2 slices (50 g)"], note: "Synthetic only", ...overrides,
  }) }] },
] });

test("one approved retailer lookup reads only this pack's photos and shares the scaled label and source", async () => {
  const service = foodService(retailEnv);
  const item = { key: "bread", ...loaf };
  const approve = async account => {
    const first = await submit(request([item]), account, service);
    assert.equal(first.items[0].status, "needs_permission");
    const next = await submit(request([item], { consent: { requestId: first.requestId, provider: "openai" } }), account, service);
    assert.equal(next.items[0].status, "pending");
    return next.requestId;
  };
  const a = await approve(third), b = await approve(other);
  const reserved = async () => Number((await db.query("select sum(reserved) n from food_lookup_usage")).rows[0].n);
  const before = await reserved();
  let searches = 0, reads = 0;
  const send = async (url, init) => {
    if (init.method === "GET") {
      assert.equal(url, listing);
      return listingPage();
    }
    assert.equal(url, "https://api.openai.com/v1/responses");
    const body = JSON.parse(init.body);
    assert.equal(body.store, false);
    if (body.tools) {
      searches++;
      assert.equal(body.tool_choice, "required");
      assert.deepEqual(body.tools[0].filters.allowed_domains, ["blinkit.com", "maker.example.test", "www.bigbasket.com"]);
      assert.deepEqual(body.tools[0].search_content_types, ["text", "image"]);
      assert.ok(body.include.includes("web_search_call.results"));
      return webResult(lead, { title: "Moreish Multigrain Bread - Buy Online", results: [
        { ...imageResult("other"), source_website_url: "https://blinkit.com/prn/other/prid/222" },
        ...packImages, packImages[0], { ...imageResult("small"), image_width: 100 },
      ] });
    }
    reads++;
    assert.deepEqual(body.input, [{ role: "user", content: packImages.map(({ image_url }) =>
      ({ type: "input_image", image_url, detail: "high" })) }]);
    assert.doesNotMatch(init.body, /Moreish|user_PackC|99 g|999|front-end claim/i);
    return syntheticPhoto({ saturatedFat: 1.2, fiber: 0, other: [{ name: "Iodine", unit: "µg", value: 75 }] });
  };
  const traces = [];
  const diagnose = event => traces.push(event);
  await Promise.all([runFoodJobs(rest, third, a, retailEnv, send, diagnose), runFoodJobs(rest, other, b, retailEnv, send, diagnose)]);
  assert.deepEqual([searches, reads], [1, 1]);
  assert.deepEqual(traces.map(t => [t.action, t.output.kind, t.result]),
    [["label_search", "photo", "matched"], ["pack_photo", "sourced", "matched"]]);
  assert.equal(traces[0].jobId, traces[1].jobId);
  assert.notEqual(traces[0].requestId, traces[1].requestId);
  assert.doesNotMatch(JSON.stringify(traces), /input_image|lease|fixture|user_PackC|headers/);
  const first = (await status(a, third)).items[0].food;
  const second = (await status(b, other)).items[0].food;
  const hit = (await submit(request([item]), owner, foodService({ ...retailEnv, FOOD_LOOKUP_LABEL_RESERVE_MICRO_USD: "10000" }))).items[0].food;
  assert.equal(await reserved(), before + 60000);
  assert.equal(new Set([first.id, second.id, hit.id]).size, 3);
  for (const food of [first, second, hit]) {
    assert.equal(food.pack.fromPhoto, true);
    assert.equal(food.pack.servingSize, 50);
    assert.equal(food.pack.other, undefined);
    assert.equal(food.pack.servings[0].amount / food.pack.servings[0].count, 25);
    assert.deepEqual(food.nutrients, { calories: 260, protein: 10, fat: 4, carbs: 46, sodium: 400, sugar: 2, transFat: 0 });
    assert.equal(food.discovery.url, listing);
    assert.doesNotMatch(JSON.stringify(food), /grofers|Synthetic only|Manufacturer package/);
  }
  const next = { ...item, product: "sesame bread" };
  const firstCheck = await submit(request([next]), third, service);
  const extra = await submit(request([next], { consent: { requestId: firstCheck.requestId, provider: "openai" } }), third, service);
  await runFoodJobs(rest, third, extra.requestId, retailEnv, send);
  assert.equal((await status(extra.requestId, third)).items[0].status, "unavailable");
  assert.deepEqual([searches, reads], [1, 1]);
});

test("retailer text cannot replace a real panel, mix pages or change the product being read", async () => {
  const service = foodService(retailEnv);
  const job = { id: randomUUID(), product: loaf, web: true, photos: true };
  for (const evidence of [{ results: [] }, { state: "failed", results: packImages },
    { results: [{ ...imageResult("other"), source_website_url: `${listing}2` }] },
    { results: [{ ...imageResult("wrong-host"), image_url: "https://unapproved.test/photo.jpg" }] },
    { results: [{ ...imageResult("signed"), image_url: "https://cdn.grofers.com/img.jpg?user=1" }] }]) {
    let calls = 0;
    const outcome = await lookupFood(job, service, retailEnv, async (_, init) => {
      if (init.method === "GET") return listingPage();
      calls++;
      return webResult({ ...lead, kind: "sourced" }, evidence);
    });
    assert.equal(outcome.status, "not_found");
    assert.equal(calls, 1);
  }
  for (const invalid of [{ kind: "not_found" }, { brand: "Other" }, { product: "Open Loaf Multigrain Bread" },
    { panelImage: 3 }, { nameImage: 0 }, { market: "US" }, { unit: "ml" }, { calories: 900 }, { protein: null },
    { calories: 131 }, { carbs: 22.5 }, { fat: 1.9 }, { protein: 5.5 }, { servingSize: 45 }]) {
    const outcome = await lookupFood(job, service, retailEnv, async (_, init) => init.method === "GET" ? listingPage() : JSON.parse(init.body).tools ?
      webResult(lead, { results: packImages }) : syntheticPhoto(invalid));
    assert.equal(outcome.status, "not_found");
  }
  for (const invalid of [{ id: 222 }, { kcal: 261 }, { carbs: 47 }, { extras: [["Total Fat Per 100 g", "2 g"]] }]) {
    const result = await lookupFood(job, service, retailEnv, async (_, init) => init.method === "GET" ? listingPage(invalid) :
      JSON.parse(init.body).tools ? webResult(lead, { results: packImages }) : syntheticPhoto());
    assert.equal(result.status, "not_found");
  }
});

test("a text-only search can open one exact grocery listing without leaking auth or reading recommendations", async () => {
  const job = { id: randomUUID(), product: loaf, web: true, photos: true };
  const service = foodService(retailEnv);
  const url = listing;
  const image = n => `https://cdn.grofers.com/da/cms-assets/cms/product/00000000-0000-0000-0000-00000000000${n}.jpg`;
  const events = [];
  const food = await lookupFood(job, service, retailEnv, async (endpoint, init) => {
    if (init.method === "GET") {
      events.push("gallery");
      assert.equal(endpoint, url);
      assert.deepEqual(init.headers, { Accept: "text/html" });
      assert.equal(init.redirect, "error");
      assert.equal(init.credentials, "omit");
      return listingPage({ images: [image(1), image(1), image(2)] });
    }
    const body = JSON.parse(init.body);
    if (body.tools) {
      events.push("search");
      return webResult({ ...lead, url: "", kind: "not_found" }, { source: url });
    }
    events.push("vision");
    assert.deepEqual(body.input[0].content.map(item => item.image_url), [image(1), image(2)]);
    return syntheticPhoto();
  });
  assert.deepEqual(events, ["search", "gallery", "vision"]);
  assert.equal(food.food.discovery.url, url);
  assert.equal(food.food.pack.fromPhoto, true);
  for (const [source, kind] of [[url, "ambiguous"], [url.replace("multigrain", "wheat"), "not_found"],
    [url.replace("blinkit.com", "foo.blinkit.com"), "not_found"], [url + "?id=22", "not_found"]]) {
    let calls = 0;
    const miss = await lookupFood(job, service, retailEnv, async () => {
      calls++;
      return webResult({ ...lead, url: "", kind }, { source });
    });
    assert.equal(miss.status, "not_found");
    assert.equal(calls, 1);
  }
});

test("structured gallery metadata must identify the exact product; a blocked listing is not a label", async () => {
  const job = { id: randomUUID(), product: loaf, web: true, photos: true };
  const service = foodService({ ...retailEnv, FOOD_LOOKUP_RETAILER_DOMAINS: "www.bigbasket.com" });
  const url = "https://www.bigbasket.com/pd/123/moreish-multigrain-bread/";
  const gallery = (name, nutrition) => new Response(`<script type="application/ld+json">${JSON.stringify({
    "@type": "Product", name, image: ["https://www.bbassets.com/front.jpg", "https://www.bbassets.com/back.jpg"],
    nutrition,
  })}</script>`, { headers: { "Content-Type": "text/html" } });
  const panel = { servingSize: "100 g", calories: "260 kcal", proteinContent: "10 g", carbohydrateContent: "46 g", fatContent: "4 g" };
  for (const [page, status] of [[gallery("Moreish Multigrain Bread", panel), "matched"], [gallery("Another Bread", panel), "not_found"],
    [gallery("Moreish Multigrain Bread"), "not_found"], [gallery("Moreish Multigrain Bread", { ...panel, servingSize: "50 g" }), "not_found"],
    [new Response(null, { status: 403 }), "not_found"], [new Response(null, { status: 503 }), "unavailable"]]) {
    let reads = 0;
    const result = await lookupFood(job, service, retailEnv, async (endpoint, init) => {
      if (endpoint === url) return page;
      if (JSON.parse(init.body).tools) return webResult({ ...lead, url });
      reads++;
      return syntheticPhoto();
    });
    assert.equal(result.status, status);
    assert.equal(reads, status === "matched" ? 1 : 0);
  }
});

test("reviewed package revisions keep serving declarations per SKU through public projection", async () => {
  const domains = ["labels.example.test"];
  const pack = { version: 1, market: "IN", basis: 40, net: 200, servingSize: 40,
    servings: [{ unit: "slice", count: 2, amount: 40, evidence: "label" }] };
  const label = { product: "sliced cheese", brand: "Fixture", preparation: "as-sold", market: "IN", unit: "g",
    url: "https://labels.example.test/cheese", checkedOn: "2026-12-21", approvedForReuse: true, pack,
    nutrients: { calories: 300, protein: 20, fat: 22.5, carbs: 5, sodium: 1100, cholesterol: 50, transFat: 0 } };
  const approved = reviewPackage(label, domains);
  const small = reviewPackage({ ...label, pack: { ...pack, net: 100 } }, domains);
  assert.notEqual(small.id, approved.id);
  assert.throws(() => reviewPackage({ ...label, pack: { ...pack, servings: [...pack.servings, ...pack.servings] } }, domains));
  await publish([approved, small]);
  const item = { ...chicken, brand: label.brand, product: label.product, preparation: "as-sold" };
  const shared = (await submit(request([item]), other, null)).items[0];
  assert.equal(shared.status, "choice");
  assert.deepEqual(shared.choices.map(f => f.pack.net).sort(), [100, 200]);
  const projected = publicProjection(await rpc("food_catalog_snapshot", {})).find(p => p.id === approved.id);
  assert.deepEqual(projected.pack, pack);
  assert.equal(publication(projected, approved.profile.catalog.revision).id, approved.id);
  await publish([approved, small].map(row => ({ id: row.id, profile: null, identities: [] })));
});

test("a failed source search never shares a guess or charges a second member", async () => {
  const config = { ...provider, daily: 160000, monthly: 5000000, member: 20, domains: ["labels.example.test"] };
  const item = { ...chicken, brand: "PrivateFixture", product: "biscuits", preparation: "as-sold" };
  const accepted = async account => {
    const first = await submit(request([item]), account, config);
    const grant = { consent: { requestId: first.requestId, provider: "openai" } };
    return (await submit(request([item], grant), account, config)).requestId;
  };
  const first = await accepted(owner);
  const second = await accepted(other);
  const job = await rpc("claim_food_job", { service: config, batch_id: first, member_id: owner });
  assert.equal(await rpc("claim_food_job", { service: config, batch_id: second, member_id: other }), null);
  assert.equal(await rpc("finish_food_job", { job_id: job.id, lease_id: job.lease, answer: { status: "unavailable" } }), true);
  assert.equal((await status(second, other)).items[0].status, "unavailable");
  assert.equal((await db.query("select count(*)::int n from food_package_facts where identity_key=$1", [foodIdentity(item)])).rows[0].n, 0);
  assert.equal((await submit(request([item]), third, config)).items[0].status, "needs_permission");
});

test("the earlier plain makhana estimate is available without a provider, not a brand, weight or public fact", async () => {
  const item = { ...rice, product: "MAKHANA", preparation: "as-sold" };
  const initial = await submit(request([rice, { ...item, key: "plain" }]), owner, null);
  const second = await submit(request([{ ...item, product: "fox nuts" }]), other);
  assert.deepEqual(initial.items.map(row => row.status), ["matched", "estimate"]);
  const first = initial.items[1].food;
  assert.deepEqual(first.nutrients, { calories: 347, protein: 9.7, carbs: 76.9, fat: 0.1 });
  assert.equal(second.items[0].status, "estimate");
  assert.equal(second.items[0].food.discovery.method, "estimate");
  assert.equal(second.items[0].food.discovery.url, undefined);
  assert.notEqual(second.items[0].food.id, first.id);
  assert.deepEqual(second.items[0].food.nutrients, first.nutrients);
  assert.equal(second.items[0].food.name, "makhana");
  for (const variant of [{ brand: "Farmley" }, { preparation: "raw" }, { preparation: "cooked" },
    { product: "masala makhana" }, { product: "ghee roasted makhana" }, { unit: "ml" }]) {
    assert.equal((await submit(request([{ ...item, ...variant }]), other, null)).items[0].status, "not_found");
  }
  await assert.rejects(resolutionRequest(rest, other, "POST", "foods/report", { foodId: first.id }, provider), { status: 404 });
  await resolutionRequest(rest, owner, "POST", "foods/report", { foodId: first.id }, provider);
  assert.equal((await submit(request([item]))).items[0].status, "not_found");
  assert.equal((await submit(request([item]), third, null)).items[0].status, "estimate");
});

test("one paid OpenAI estimate serves concurrent accounts, late consent and a fresh account after job expiry", async () => {
  const env = { FOOD_LOOKUP_PROVIDER: "openai", FOOD_LOOKUP_MODEL: "fixture", OPENAI_API_KEY: "fixture",
    FOOD_LOOKUP_DAILY_MICRO_USD: "160000", FOOD_LOOKUP_MONTHLY_MICRO_USD: "5000000", FOOD_LOOKUP_RESERVE_MICRO_USD: "10000",
    FOOD_LOOKUP_MEMBER_LIMIT: "20" };
  const config = foodService(env);
  const item = { ...rice, product: "Plain puffed sorghum", preparation: "as-sold" };
  const variant = { ...item, product: "plain puffed sorghum" };
  async function grant(account, lookup) {
    const { requestId, items } = await submit(request([lookup]), account, config);
    assert.equal(items[0].status, "needs_permission");
    return request([lookup], { consent: { requestId, provider: "openai" } });
  }
  const a = await grant(owner, item), b = await grant(other, variant), c = await grant(third, variant);
  const reserved = async () => Number((await db.query("select sum(reserved) as amount from food_lookup_usage")).rows[0].amount);
  const before = await reserved();
  assert.equal((await submit(a, owner, config)).items[0].status, "pending");
  assert.equal((await submit(b, other, config)).items[0].status, "pending");
  let calls = 0;
  const send = async (_, init) => {
    calls++;
    const product = JSON.parse(JSON.parse(init.body).input);
    const result = { ...product, brand: "", kind: "estimate", basis: 50, url: "", note: "Private provider wording",
      calories: 178, protein: 5, carbs: 35, fat: 2 };
    return Response.json({ status: "completed", output: [
      { type: "message", status: "completed", content: [{ type: "output_text", text: JSON.stringify(result) }] },
    ] });
  };
  await Promise.all([runFoodJobs(rest, owner, a.requestId, env, send), runFoodJobs(rest, other, b.requestId, env, send)]);
  const first = (await status(a.requestId)).items[0].food;
  const repeated = (await status(b.requestId, other)).items[0].food;
  assert.deepEqual(repeated.nutrients, { calories: 356, protein: 10, carbs: 70, fat: 4 });
  assert.equal(repeated.name, variant.product);
  assert.equal(repeated.discovery.provider, "openai");
  assert.equal(repeated.discovery.checkedAt, first.discovery.checkedAt);
  assert.notEqual(first.id, repeated.id);
  assert.doesNotMatch(JSON.stringify(repeated), /Private provider wording|user_MealA/);
  assert.equal((await submit(c, third, config)).items[0].status, "estimate");
  await runFoodJobs(rest, third, c.requestId, env, send);
  assert.equal(calls, 1);
  assert.equal(await reserved(), before + config.reserve);
  const stored = await db.query("select * from food_generic_estimates where identity_hash=generic_food_hash($1)", [foodIdentity(item)]);
  assert.equal(stored.rows.length, 1);
  assert.doesNotMatch(JSON.stringify(stored.rows), /sorghum|user_Meal|Private provider wording/i);
  await db.query("delete from app_food_jobs where identity_key=$1", [foodIdentity(item)]);
  const fresh = await submit(request([variant]), other, null);
  assert.equal(fresh.items[0].status, "estimate");
  assert.deepEqual(fresh.items[0].food.nutrients, first.nutrients);
  assert.equal(await reserved(), before + config.reserve);
  assert.ok(!(await rpc("food_catalog_snapshot", {})).profiles.some(p => p.discovery));
});

test("private receipts and jobs disappear on account deletion but the public catalogue survives", async () => {
  const env = { ...plannerEnv, FOOD_LOOKUP_DAILY_MICRO_USD: "5000000", FOOD_LOOKUP_MONTHLY_MICRO_USD: "5000000" };
  const start = newMeal();
  assert.equal((await mealPlannerRequest(rest, owner, start, env, async () => lunaResult(lunaEggs))).remaining, 4);
  const foreign = await mealPlannerRequest(rest, other, {
    ...newMeal(), action: "reply", context: ["Eggs"], mealId: start.mealId,
  }, env, () => assert.fail("Another account must not continue the meal"));
  assert.equal(foreign.status, "expired");
  assert.equal(foreign.remaining, 5);
  await db.exec("reset role; set role authenticated");
  await assert.rejects(db.query("select * from app_meal_sessions"), /permission denied/);
  await assert.rejects(db.query("select * from app_meal_turns"), /permission denied/);
  await assert.rejects(rpc("meal_allowance", { owner_id: owner }), /permission denied/);
  await assert.rejects(db.query("select * from food_profiles"), /permission denied/);
  await assert.rejects(db.query("select * from food_package_facts"), /permission denied/);
  await assert.rejects(db.query("select * from food_generic_estimates"), /permission denied/);
  await assert.rejects(rpc("food_resolution_status", { owner_id: owner, batch_id: randomUUID() }), /permission denied/);
  await db.exec("reset role; set role service_role");
  await db.query("delete from app_clients where workos_user_id=$1", [owner]);
  for (const table of ["app_food_jobs", "app_food_requests", "app_meal_sessions", "app_meal_turns"]) {
    assert.equal((await db.query(`select 1 from ${table} where workos_user_id=$1`, [owner])).rows.length, 0);
  }
  assert.equal((await rpc("food_catalog_snapshot", {})).profiles.length, foods.length);
});
