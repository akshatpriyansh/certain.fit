import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { foodBatch, foodIdentity, publication, publicProjection, resolutionRequest, reviewPackage } from "../lib/food-resolution.js";
import { foodService, lookupFood, runFoodJobs } from "../lib/food-provider.js";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("public/foods/v2/catalog.json"));
const foods = JSON.parse(read(`public/foods/v2/india-${manifest.sha256}.json`));
const chicken = { key: "a", brand: "Licious", product: "chicken breast", market: "IN", preparation: "raw", unit: "g" };
const rice = { key: "b", product: "rice", market: "IN", preparation: "cooked", unit: "g" };
const provider = { name: "openai", model: "test", daily: 10, monthly: 12, member: 3, web: true, reserve: 1 };
const request = (items, extra) => ({ requestId: randomUUID(), items, ...extra });
const owner = "user_MealA";
const other = "user_MealB";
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
  await db.query("insert into app_clients(workos_user_id) values ($1),($2)", [owner, other]);
  await db.exec("set role service_role");
  await publish(foods.map(food => publication(food, manifest.sha256)));
});
after(() => db.close());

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

test("only approved source URLs in real tool results can supply package nutrition", async () => {
  const url = "https://labels.example.test/pack";
  const env = { FOOD_LOOKUP_PROVIDER: "openai", FOOD_LOOKUP_MODEL: "model", OPENAI_API_KEY: "fixture",
    FOOD_LOOKUP_DAILY_MICRO_USD: "10", FOOD_LOOKUP_MONTHLY_MICRO_USD: "50", FOOD_LOOKUP_RESERVE_MICRO_USD: "2",
    FOOD_LOOKUP_MEMBER_LIMIT: "3", FOOD_LOOKUP_SOURCE_DOMAINS: "labels.example.test" };
  assert.equal(foodService({}), null);
  assert.equal(foodService({ ...env, FOOD_LOOKUP_PROVIDER: "off" }), null);
  assert.equal(foodService({ ...env, FOOD_LOOKUP_RESERVE_MICRO_USD: "0" }), null);
  const service = foodService(env);
  assert.ok(!JSON.stringify(service).includes(env.OPENAI_API_KEY));
  const { key, ...product } = chicken;
  const job = { id: randomUUID(), product, web: true };
  const answer = { ...product, kind: "sourced", basis: 50, calories: 63.5, protein: 10.8, carbs: 0, fat: 2.25, note: "Sample package", url };
  const fake = (changes, source = url) => async (endpoint, init) => {
    assert.equal(endpoint, "https://api.openai.com/v1/responses");
    const data = JSON.parse(init.body);
    assert.deepEqual(JSON.parse(data.input), product);
    assert.equal(data.store, false);
    assert.equal(data.max_tool_calls, 1);
    assert.deepEqual(data.tools[0].filters.allowed_domains, ["labels.example.test"]);
    return Response.json({ status: "completed", output: [
      { type: "web_search_call", status: "completed", action: { sources: [{ url: source }] } },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify({ ...answer, ...changes }) }] },
    ] });
  };
  const response = await lookupFood(job, service, env, fake({}));
  assert.equal(response.status, "matched");
  assert.equal(response.food.discovery.url, url);
  assert.deepEqual(response.food.nutrients, { calories: 127, carbs: 0, protein: 21.6, fat: 4.5 });
  for (const mismatch of [{ unit: "ml" }, { preparation: "cooked" }, { brand: "Another" }, { product: "chicken thigh" },
    { kind: "estimate" }, { calories: 650 }, { fat: 55 }, { basis: 0 }, { url: "https://other.test" }]) {
    assert.equal((await lookupFood(job, service, env, fake(mismatch))).status, "not_found");
  }
  assert.equal((await lookupFood(job, service, env, fake({}, "https://unapproved.test"))).status, "not_found");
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

test("private receipts and jobs disappear on account deletion but the public catalogue survives", async () => {
  await db.exec("reset role; set role authenticated");
  await assert.rejects(db.query("select * from food_profiles"), /permission denied/);
  await assert.rejects(rpc("food_resolution_status", { owner_id: owner, batch_id: randomUUID() }), /permission denied/);
  await db.exec("reset role; set role service_role");
  await db.query("delete from app_clients where workos_user_id=$1", [owner]);
  for (const table of ["app_food_jobs", "app_food_requests"]) {
    assert.equal((await db.query(`select 1 from ${table} where workos_user_id=$1`, [owner])).rows.length, 0);
  }
  assert.equal((await rpc("food_catalog_snapshot", {})).profiles.length, foods.length);
});
