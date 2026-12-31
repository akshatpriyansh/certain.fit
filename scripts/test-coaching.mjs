import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { coachingRequest } from "../lib/coaching.js";
import { parseVoiceNote, voicePath } from "../lib/coaching-voice.js";
import mobile from "../api/mobile/index.js";
import deleteAccount from "../api/account/delete.js";
import { openDiagnostic } from "./luna-diagnostics.mjs";
import { defaultMealImage } from "../lib/luna-nutrition.js";

const owner = "user_Fixture";
const request = (rest, data) => coachingRequest(rest, owner, "POST", { mutation_id: randomUUID(), ...data });

function fixture(t, database, claims = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const content = `${encode({ alg: "RS256" })}.${encode({ sub: owner, exp: Math.floor(Date.now() / 1000) + 120, ...claims })}`;
  const authorization = `Bearer ${content}.${sign("RSA-SHA256", Buffer.from(content), privateKey).toString("base64url")}`;
  const env = { SUPABASE_URL: "https://database.invalid", SUPABASE_SERVICE_ROLE_KEY: "fixture",
    WORKOS_CLIENT_ID: "client_fixture10000", WORKOS_API_KEY: "fixture" };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    if (url.startsWith("https://api.workos.com/sso/jwks/")) {
      return Response.json({ keys: [publicKey.export({ format: "jwk" })] });
    }
    const result = await database(new URL(url), init.method || "GET",
      Buffer.isBuffer(init.body) ? init.body : init.body && JSON.parse(init.body), init.headers);
    return result instanceof Response ? result : Response.json(result);
  });
  return async (route, body, method = body ? "POST" : "GET", headers = {}) => {
    const res = {
      setHeader() {},
      status(code) { this.code = code; return this; },
      json(data) { return { status: this.code, data }; },
      send(data) { return { status: this.code, data }; },
    };
    const handler = route === "delete" ? deleteAccount : mobile;
    return handler({ url: `/api/mobile/${route}`, method, body,
      headers: { authorization, "x-user-tier": "paid", ...headers } }, res);
  };
}

// Half a second of synthetic silence, mono AAC, 24 kHz.
const clip = readFileSync(new URL("./fixtures/voice-silence.m4a", import.meta.url));

test("voice notes accept Android MPEG-4 audio as well as iPhone M4A, but not video or incomplete media", () => {
  const read = bytes => parseVoiceNote(bytes.toString("base64"));
  for (const brand of ["mp42", "isom"]) {
    const android = Buffer.from(clip);
    android.write(brand, 8);
    assert.equal(read(android).duration, read(clip).duration);
    const at = android.indexOf("mdat") - 4;
    const header = Buffer.alloc(16);
    header.writeUInt32BE(1);
    header.write("mdat", 4);
    header.writeUInt32BE(android.readUInt32BE(at) + 8, 12);
    const extended = Buffer.concat([android.subarray(0, at), header, android.subarray(at + 8)]);
    assert.deepEqual(read(extended).bytes, extended);
    extended.writeUInt32BE(1, at + 8);
    assert.throws(() => read(extended), { status: 400 });
    android.write("vide", android.indexOf("soun"));
    assert.throws(() => read(android), { status: 400 });
  }
});

test("the food resolver uses a single member-scoped batch and polls without submitting a second job", async t => {
  t.mock.method(console, "warn", () => {});
  const old = process.env.FOOD_LOOKUP_PROVIDER;
  process.env.FOOD_LOOKUP_PROVIDER = "off";
  t.after(() => { if (old === undefined) delete process.env.FOOD_LOOKUP_PROVIDER; else process.env.FOOD_LOOKUP_PROVIDER = old; });
  const requestId = randomUUID();
  const batch = { requestId, items: [{ key: "a", market: "IN", product: "tempeh", preparation: "cooked", unit: "g" }] };
  let calls = 0;
  const call = fixture(t, (url, method, body) => {
    calls++;
    assert.equal(method, "POST");
    assert.equal(body.owner_id, owner);
    assert.equal(body.batch_id, requestId);
    if (calls === 1) {
      assert.equal(url.pathname, "/rest/v1/rpc/request_food_resolution");
      assert.equal(body.service, null);
      assert.equal(body.products.length, 1);
    } else assert.equal(url.pathname, "/rest/v1/rpc/food_resolution_status");
    return { requestId, revision: 1, items: [{ key: "a", status: "not_found" }], provider: null };
  });
  assert.equal((await call("foods/resolve", { ...batch, transcript: "do not send" })).status, 400);
  assert.equal((await call("foods/resolve", batch)).status, 200);
  assert.equal(calls, 1);
  assert.equal((await call(`foods/resolutions/${requestId}`)).status, 200);
  assert.equal((await call(`foods/resolutions/${requestId}`, {})).status, 405);
  assert.equal((await call("foods/worker")).status, 403);
  assert.equal(calls, 2);
});

function plannerSettings(t, extra = {}) {
  const settings = { FOOD_LOOKUP_MEAL_PLANNER: "1", FOOD_LOOKUP_PROVIDER: "openai",
    OPENAI_API_KEY: "fixture", FOOD_LOOKUP_MODEL: "gpt-6-luna", FOOD_LOOKUP_MEMBER_LIMIT: "4",
    FOOD_LOOKUP_RESERVE_MICRO_USD: "10000", FOOD_LOOKUP_DAILY_MICRO_USD: "120000", FOOD_LOOKUP_MONTHLY_MICRO_USD: "500000",
    ...extra };
  for (const [key, value] of Object.entries(settings)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
}

test("the meal planner is opt-in and uses server identity for the shared credit balance", async t => {
  plannerSettings(t);
  let calls = 0;
  const balance = { limit: 5, remaining: 2, resetAt: "2026-12-22T18:30:00+00:00" };
  const call = fixture(t, (url, method, body) => {
    calls++;
    assert.equal(url.pathname, "/rest/v1/rpc/meal_allowance");
    assert.equal(method, "POST");
    assert.deepEqual(body, { owner_id: owner });
    return balance;
  });
  assert.equal((await call("foods/meal")).status, 405);
  assert.equal((await call("foods/meal", { action: "balance", tier: "paid" })).status, 400);
  assert.deepEqual((await call("foods/meal", { action: "balance" })).data, { status: "ready", ...balance });
  process.env.FOOD_LOOKUP_MEAL_PLANNER = "0";
  assert.deepEqual((await call("foods/meal", { action: "balance" })).data, { status: "disabled" });
  assert.equal(calls, 1);
});

test("signed-in Luna dispatches write encrypted original answers and image decisions, never the retry key", async t => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  plannerSettings(t, { LUNA_DIAGNOSTICS_PUBLIC_KEY: publicKey.export({ type: "spki", format: "der" }).toString("base64") });
  const id = randomUUID();
  const input = { action: "read", consent: "luna-meal-v2", text: "Moreish bread and an Amul cheese slice",
    mealId: id, requestId: id, includeImageUrl: true, retryKey: randomBytes(32).toString("hex") };
  const food = { unit: "g", preparation: "as-sold", amount: 25,
    per100: { calories: 260, protein: 8, carbs: 46, fat: 4, fiber: null } };
  const url = "https://moreishfoods.com/images/bread/classic-sliced-bread.png";
  const answer = { intent: "eaten", items: [{ ...food, name: "Moreish Bread", imageUrl: url },
    { ...food, name: "Amul Cheese Slice", imageUrl: null }] };
  let saved = Promise.withResolvers();
  const writes = [], receipts = [];
  const call = fixture(t, (endpoint, method, body) => {
    if (endpoint.pathname.endsWith("/claim_meal_turn")) return { status: "dispatch" };
    if (endpoint.pathname === "/v1/responses") {
      assert.match(body.instructions, /moreishfoods\.com\/images\/bread\//);
      assert.equal(body.tools, undefined);
      return { id: "resp_sample", status: "completed", instructions: "private prompt", output: [
        { type: "message", status: "completed", content: [
          { type: "output_text", text: receipts.length ? '{"intent":' : JSON.stringify(answer) },
        ] },
      ] };
    }
    if (endpoint.pathname.endsWith("/finish_meal_turn")) {
      receipts.push(body);
      return { ...body.answer, remaining: 4 };
    }
    assert.equal(endpoint.pathname, "/rest/v1/rpc/record_luna_response");
    writes.push(body);
    saved.resolve(body);
    return new Response(null, { status: 204 });
  });
  const first = await call("foods/meal", input);
  assert.deepEqual(first.data.imageUrls, [url, defaultMealImage]);
  const row = await saved.promise;
  assert.equal(row.p_owner, owner);
  assert.equal(row.p_job_id, null);
  const log = await openDiagnostic(row.p_ciphertext, privateKey);
  assert.deepEqual(log.output, answer);
  assert.equal(log.input, input.text);
  assert.deepEqual(log.images, ["accepted", "missing"]);
  assert.equal(log.creditCharged, true);
  saved = Promise.withResolvers();
  const edit = { ...input, action: "reply", requestId: randomUUID(), context: first.data.nutrition, replace: false,
    text: "Make it two slices", retryKey: randomBytes(32).toString("hex") };
  const second = await call("foods/meal", edit);
  assert.equal(second.data.status, "unavailable");
  const failed = await openDiagnostic((await saved.promise).p_ciphertext, privateKey);
  assert.equal(failed.issue.reason, "invalid_json");
  assert.equal(failed.output, '{"intent":');
  assert.equal(failed.creditCharged, false);
  assert.equal(writes.length, 2);
  assert.doesNotMatch(JSON.stringify([writes, receipts]), /Moreish|Amul|https:|resp_sample/);
  assert.doesNotMatch(JSON.stringify([first, second, log, failed]), /retryKey|private prompt|fixture|Authorization/);
  assert.ok(![input.retryKey, edit.retryKey].some(key => JSON.stringify([log, failed]).includes(key)));
  assert.doesNotMatch(JSON.stringify([first, second]), /resp_sample|creditCharged|invalid_json/);
});

test("a private label and its recipe sync under the signed-in account only with a complete receipt", async t => {
  const label = { id: randomUUID(), source: "manual", name: "My curd", category: "Manual", aliases: [],
    portion: 100, portionLabel: "100 g", unit: "g", nutrients: { calories: 70 } };
  const changes = [
    { kind: "food", stamp: 5, value: label },
    { kind: "recipe", stamp: 6, value: { id: randomUUID(), name: "Lunch", servings: 1,
      ingredients: [{ food: label, amount: 40 }] } },
  ];
  let result = { items: changes, more: false, cursor: 12 };
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner, tier: "free" }];
    assert.equal(url.pathname, "/rest/v1/rpc/sync_food_library");
    assert.equal(method, "POST");
    assert.deepEqual(body, { owner_id: owner, after_revision: 0, changes });
    return result;
  });
  const send = extra => call("sync/food-library", { cursor: 0, changes, ...extra });
  assert.deepEqual(await send(), { status: 200, data: result });
  for (const items of [changes.slice(1), [changes[0], { ...changes[1], stamp: 4 }]]) {
    result = { ...result, items };
    assert.equal((await send()).status, 502);
  }
  for (const bad of [{ owner_id: "user_Other" }, { changes: [changes[0], changes[0]] },
    { changes: [{ ...changes[0], value: { ...label, transcript: "unsaved" } }] },
    { changes: [{ ...changes[0], value: { ...label, nutrients: { calories: -1 } } }] },
    { changes: [{ ...changes[1], value: { ...changes[1].value, ingredients: [] } }] }]) {
    assert.equal((await send(bad)).status, 400);
  }
});

test("member activity accepts only owned structured revisions and verifies the exact batch receipt", async t => {
  const diary = { mutation_id: randomUUID(), at: Date.now(), kind: "diary", id: "2026-01-01:meal",
    day: "2026-01-01", action: "edit", data: { name: "Curd", portion: "100 g", slot: "Dinner",
      ingredients: [{ name: "Curd", unit: "g", amount: 100 }], nutrients: { calories: 70, partial: ["protein"] } } };
  const routine = { mutation_id: randomUUID(), at: Date.now(), kind: "routine", id: randomUUID(), action: "create",
    data: { name: "Strength", exercises: [{ name: "Squat", part: "Legs", category: "Barbell", phase: "warmup",
      id: randomUUID(), exerciseId: randomUUID(), custom: false, restSeconds: 15, unit: "lbs",
      sets: [{ id: randomUUID(), weight: 0, reps: 8, type: "Normal" }] }] } };
  const changes = [diary,routine];
  let accepted = changes.map(c => c.mutation_id);
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner, tier: "free" }];
    assert.equal(url.pathname, "/rest/v1/rpc/record_member_activity");
    assert.equal(method, "POST");
    assert.deepEqual(body, { owner_id: owner, changes, build: "test" });
    return { accepted };
  });
  const send = body => call("sync/activity", body, "POST", { "x-certain-app-build": "test" });
  assert.deepEqual(await send({ changes }), { status: 200, data: { accepted } });
  accepted = accepted.toReversed();
  assert.equal((await send({ changes })).status, 502);
  for (const body of [{ changes, owner_id: "user_Other" }, { changes: [diary,diary] },
    { changes: [{ ...diary, day: "2026-02-30" }] }, { changes: [{ ...diary, id: "wrong" }] },
    { changes: [{ ...diary, data: { ...diary.data, transcript: "private" } }] },
    { changes: [{ ...routine, data: { ...routine.data, notes: "private" } }] },
    { changes: [{ ...routine, data: { ...routine.data, exercises: [{ ...routine.data.exercises[0], phase: "unknown" }] } }] }]) {
    assert.equal((await send(body)).status, 400);
  }
});

test("partial activity writes preserve absent sections and only confirm a supplied workout backup", async t => {
  const writes = [];
  const call = fixture(t, (url, method, body, headers) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner }];
    assert.equal(url.pathname, "/rest/v1/app_client_telemetry");
    assert.equal(url.searchParams.get("on_conflict"), "workos_user_id");
    assert.equal(method, "POST");
    assert.match(headers.Prefer, /resolution=merge-duplicates/);
    assert.equal(body.workos_user_id, owner);
    writes.push(body);
    return null;
  });
  const backup = JSON.stringify({ settings: {}, exercises: [{ id: "press" }], folders: [], routines: [], workouts: [], measurements: [] });
  const full = await call("sync/telemetry", { summary: { steps_today: 20 }, workouts: [{ id: 31 }],
    measurements: [], nutrition_days: [{ entriesCount: 1 }], backup_snapshot: backup });
  assert.equal(full.status, 200);
  assert.equal(full.data.synced, true);
  assert.equal(full.data.partial_updates, true);
  assert.equal(full.data.activity_version, 2);
  assert.equal(full.data.backup_saved, true);
  const cleared = await call("sync/telemetry", { workos_user_id: "other", nutrition_days: [] }, "PATCH");
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.backup_saved, false);
  assert.deepEqual(writes[1], { workos_user_id: owner, updated_at: cleared.data.updated_at, nutrition_days_json: [] });
  assert.equal(writes[0].backup_snapshot, backup);
  for (const invalid of [{}, { summary: [] }, { measurements: null }, { workouts: [false] },
    { backup_snapshot: "truncated" }, { backup_snapshot: "{}" },
    { backup_snapshot: backup.replace("press", "é".repeat(1_000_000)) }]) {
    assert.equal((await call("sync/telemetry", invalid, "PATCH")).status, 400);
  }
  assert.equal(writes.length, 2);
  const assignment = { id: randomUUID(), routineTemplateId: randomUUID(), coachPlanVersion: 7, sets: 3 };
  const meal = { mealID: "supper", state: "swapped", planVersion: 7, dietVersion: 4 };
  const update = { workouts: [assignment], nutrition_days: [{ dayKey: "2026-12-01", mealEvidence: [meal] }] };
  assert.equal((await call("sync/telemetry", update, "PATCH")).status, 200);
  assert.deepEqual(writes.at(-1).workouts_json, update.workouts);
  assert.deepEqual(writes.at(-1).nutrition_days_json, update.nutrition_days);
  assert.equal((await call("sync/telemetry", { workouts: [{ ...assignment, coachPlanVersion: -1 }] })).status, 400);
  assert.equal((await call("sync/telemetry", { nutrition_days: [{ mealEvidence: [{ ...meal, state: "guess" }] }] })).status, 400);
  assert.equal(writes.length, 3);
});

test("feature observations keep only approved fields, authenticated owner and stable retry identity", async t => {
  const writes = [];
  const call = fixture(t, (url, method, body, headers) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner }];
    assert.equal(url.pathname, "/rest/v1/app_events");
    assert.equal(url.searchParams.get("on_conflict"), "event_uuid");
    assert.match(headers.Prefer, /ignore-duplicates/);
    writes.push(body);
    return [];
  });
  const flow = randomUUID(), id = randomUUID();
  const approved = { schema: 1, producer: "web", action_id: flow, surface: "home_sheet", method: "luna", outcome: "preview" };
  const item = { event_uuid: id, event_name: "usage.meal_reviewed", category: "PRIVATE", app_build: "PRIVATE",
    entity_type: "PRIVATE", entity_id: "PRIVATE", workos_user_id: "PRIVATE",
    payload: { ...approved, note: "PRIVATE", barcode: "PRIVATE", action: "PRIVATE", url: "PRIVATE", weight: 70, step: -1 } };
  assert.equal((await call("events", item, "POST", { authorization: undefined })).status, 401);
  for (const malformed of [{ event_name: "usage.unknown" }, { event_uuid: "PRIVATE" },
    { payload: { ...approved, surface: "PRIVATE" } }, { payload: { ...approved, schema: 2 } }]) {
    assert.equal((await call("events", { events: [item, { ...item, ...malformed }] })).status, 400);
  }
  assert.equal(writes.length, 0);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual((await call("events", { events: [item] })).data, { saved: true, accepted: 1 });
    const [row] = writes[i];
    assert.deepEqual(row.payload, approved);
    assert.equal(row.event_uuid, id);
    assert.equal(row.category, "usage");
    assert.equal(row.workos_user_id, owner);
    assert.equal(row.entity_id, null);
    assert.doesNotMatch(JSON.stringify(row), /PRIVATE/);
  }
});

test("profile retries keep their audit identity and an unconfirmed write has no receipt", async t => {
  const edit = { mutation_id: randomUUID(), target_weight_kg: 74 };
  const client = { workos_user_id: owner, tier: "free" };
  const events = new Set();
  let confirmed = true;
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) {
      assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
      if (method === "PATCH") return confirmed ? [{ ...client, ...body }] : [];
      return [client];
    }
    if (url.pathname.endsWith("/app_events") && method === "POST") events.add(body[0].event_uuid);
    return [];
  });
  for (let i = 0; i < 2; i++) {
    const reply = await call("profile/preferences", edit, "PATCH");
    assert.equal(reply.status, 200);
    assert.equal(reply.data.mutation_id, edit.mutation_id);
    assert.equal(reply.data.targets.target_weight_kg, 74);
  }
  assert.deepEqual([...events], [edit.mutation_id]);
  confirmed = false;
  assert.equal((await call("profile/preferences", edit, "PATCH")).status, 409);
  assert.equal((await call("reports/defer", { mutation_id: randomUUID() })).status, 409);
});

test("a member clearing their goal does not revive the earlier nested coach value", async t => {
  const client = { workos_user_id: owner, tier: "paid", target_weight_origin: "coach", target_weight_kg: 74,
    plan_json: { title: "Programme", version: 4, target_weight_kg: 74, meals_text: "Lunch" } };
  const call = fixture(t, (url, method, body) => {
    if (!url.pathname.endsWith("/app_clients")) return [];
    if (method === "PATCH") Object.assign(client, body);
    return [client];
  });
  const response = await call("profile/preferences", { target_weight_kg: null, mutation_id: randomUUID() }, "PATCH");
  assert.equal(response.status, 200);
  assert.equal(response.data.targets.target_weight_kg, null);
  assert.equal(response.data.plan.target_weight_kg, null);
  assert.equal(client.plan_json.target_weight_kg, 74);
  assert.equal(client.target_weight_origin, "member");
});

function uploadedObject(type, size) {
  return new Response(null, { headers: { "Content-Length": String(size), "Content-Type": type } });
}

test("Health uses the authenticated member, and rejects incomplete results instead of inventing an empty dashboard", async t => {
  let ready = true;
  const data = { version: 1, reports: [], bites: [] };
  const call = fixture(t, (url, method, body) => {
    assert.equal(url.pathname, "/rest/v1/rpc/member_health");
    assert.equal(method, "POST");
    assert.deepEqual(body, { p_owner: owner });
    return ready ? data : { version: 1 };
  });
  assert.deepEqual((await call("health?owner=another&topic=lipids&p_workos_premium=true", undefined, "GET",
    { "x-user-tier": "paid", "x-workos-premium": "true" })).data, data);
  assert.equal((await call("health", { topic: "weight" })).status, 405);
  ready = false;
  assert.equal((await call("health")).status, 502);
});

test("a signed WorkOS upgrade unlocks only the member's own confirmed results, not assigned coaching", async t => {
  const data = { version: 1, reports: [{ id: 7, results: [] }], bites: [] };
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) {
      assert.equal(method, "GET");
      return [{ workos_user_id: owner, tier: "free" }];
    }
    assert.equal(url.pathname, "/rest/v1/rpc/member_health");
    assert.deepEqual(body, { p_owner: owner, p_workos_premium: true });
    return data;
  }, { metadata: { tier: " Premium " }, "urn:certain:tier": "free" });
  assert.deepEqual((await call("health?owner=other")).data, data);
  assert.equal((await call("coaching")).status, 403);
  assert.equal((await call("checkins", { week_start: "2026-12-21" })).status, 403);
});

test("Health accepts a namespaced WorkOS tier when user metadata is omitted", async t => {
  const call = fixture(t, (url, method, body) => {
    assert.equal(url.pathname, "/rest/v1/rpc/member_health");
    assert.deepEqual(body, { p_owner: owner, p_workos_premium: true });
    return { version: 1, reports: [], bites: [] };
  }, { "urn:certain:tier": "paid" });
  assert.equal((await call("health")).status, 200);
});

test("a WorkOS session for a different client does not dispatch a Health read", async t => {
  const call = fixture(t, () => assert.fail("unexpected member read"),
    { client_id: "client_other", metadata: { tier: "paid" } });
  assert.equal((await call("health")).status, 401);
});

test("report consent, registration, upload verification, replay and removal stay bound to the original owner", async t => {
  let report, stored, patches = 0;
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner, tier: "paid" }];
    if (url.pathname.includes("/upload/sign/blood-reports/")) return { url: "/signed" };
    if (url.pathname.endsWith("/app_blood_reports")) {
      if (method === "POST") {
        assert.equal(body.workos_user_id, owner);
        report = { ...body, id: 7 };
        return [report];
      }
      assert.equal(url.searchParams.get("workos_user_id"), "eq." + owner);
      if (!report || (url.searchParams.has("id") && url.searchParams.get("id") !== "eq.7")) return [];
      if (method === "PATCH") {
        assert.equal(url.searchParams.get("storage_path"), "eq." + report.storage_path);
        patches++;
        report.upload_status = body.upload_status;
      }
      if (method === "DELETE") { report = null; return []; }
      return [report];
    }
    if (url.pathname.includes("/object/blood-reports/")) {
      assert.equal(url.pathname, `/storage/v1/object/blood-reports/${report.storage_path}`);
      return method === "HEAD" ? stored : new Response(null, { status: 200 });
    }
    return [];
  });
  const file = { content_type: "application/pdf", filename: "test.pdf", size_bytes: 4096, workos_user_id: "other" };
  assert.equal((await call("reports/upload-url", file)).status, 400);
  const signed = await call("reports/upload-url", { ...file, consent: true });
  assert.equal(signed.data.report_id, 7);
  const complete = () => call("reports/complete", { report_id: 7 });
  assert.equal((await call("reports/complete", { report_id: 8 })).status, 404);
  for (stored of [new Response(null, { status: 404 }), uploadedObject("application/pdf", 20), uploadedObject("image/png", 4096)]) {
    assert.equal((await complete()).status, 409);
    assert.equal(patches, 0);
  }
  stored = uploadedObject("application/pdf", 4096);
  for (let i = 0; i < 2; i++) {
    const response = await complete();
    assert.equal(response.data.checklist.blood_report_status, "uploaded_pending_review");
    assert.equal(response.data.reports[0].confirmed, false);
  }
  assert.deepEqual((await call("reports/7", null, "DELETE")).data.reports, []);
});

test("health observations retry by event ID and do not send markers, lesson topics or photo filenames", async t => {
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner }];
    assert.equal(url.pathname, "/rest/v1/app_events");
    for (const record of body) {
      assert.equal(record.entity_id, null);
      assert.deepEqual(Object.keys(record.payload).sort(), ["action_id","producer","schema","section","surface"]);
      assert.equal(record.workos_user_id, owner);
    }
    return [];
  });
  const events = ["health_section","biomarker_opened","report_compared","photos_compared","photo_library",
    "bite_opened","bite_completed","bite_saved"].map(name => ({ event_uuid: randomUUID(), event_name: `usage.${name}`,
    entity_id: "omit", payload: { producer: "ios", schema: 1, action_id: randomUUID(), surface: "health",
      section: "biomarkers", marker: "omit", topic: "omit", photo: "omit" } }));
  assert.equal((await call("events", { events })).data.accepted, events.length);
});

test("weekly photo signing checks the same membership as submission before transferring a picture", async t => {
  let tier = "free";
  let signed = 0;
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner, tier }];
    if (method === "HEAD") return uploadedObject("image/jpeg", 1200);
    if (url.pathname.includes("/upload/sign/checkin-photos/")) {
      signed++;
      return { url: "/upload/photo" };
    }
    if (url.pathname.endsWith("/app_weekly_checkins") && method === "POST") return [{ id: 1, ...body }];
    return [];
  });
  const week = { week_start: "2026-12-21", uploaded_date: "2026-12-25" };
  const image = { ...week, pose: "front", size_bytes: 1200 };
  const sign = "checkins/photo-upload-url";
  const refused = await call(sign, image);
  assert.equal(refused.status, 403);
  assert.equal(refused.data.upload_url, undefined);
  assert.equal(signed, 0);
  assert.equal((await call("checkins", week)).status, 403);
  assert.equal((await call(sign, { ...image, photo_uuid: randomUUID() })).status, 200);

  tier = "paid";
  const upload = await call(sign, image);
  assert.equal(upload.status, 200);
  const saved = await call("checkins", { ...week, front_photo_path: upload.data.storage_path });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.weekly_checkin.front_photo_path, upload.data.storage_path);
  assert.equal(saved.data.weekly_checkin.reflection, null);
  assert.equal(signed, 2);
});

test("photo signing is stable, registration is replayable, and a receipt must match the stored photo", async t => {
  const events = new Map();
  let available = false;
  const call = fixture(t, (url, method, body, headers) => {
    if (method === "HEAD") return available ? uploadedObject(url.pathname.endsWith(".png") ? "image/png" : "image/jpeg", 3100)
      : new Response(null, { status: 404 });
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner, tier: "paid" }];
    if (url.pathname.includes("/upload/sign/checkin-photos/")) {
      if (url.pathname.includes("/standalone_")) assert.equal(headers["x-upsert"], "true");
      return { url: "/upload/photo" };
    }
    if (url.pathname.endsWith("/object/sign/checkin-photos")) return [];
    assert.equal(url.pathname, "/rest/v1/app_events");
    if (method === "POST") {
      const [row] = body;
      assert.equal(row.workos_user_id, owner);
      assert.match(headers.Prefer, /ignore-duplicates,return=representation/);
      if (events.has(row.event_uuid)) return [];
      events.set(row.event_uuid, row);
      return body;
    }
    assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
    if (url.searchParams.get("event_name")) return [];
    return [events.get(url.searchParams.get("event_uuid").slice(3))];
  });
  const sign = { photo_uuid: randomUUID(), size_bytes: 3100, pose: "Front", content_type: "image/png" };
  const signed = await call("checkins/photo-upload-url", sign);
  assert.equal(signed.status, 200);
  assert.equal((await call("checkins/photo-upload-url", sign)).data.storage_path, signed.data.storage_path);
  const photo = { pose: "Front", photo_uuid: sign.photo_uuid, storage_path: signed.data.storage_path, captured_date: "2026-12-17" };
  assert.match(photo.storage_path, /^[0-9a-f]{16}\/standalone_[a-f0-9-]+\.png$/);
  assert.equal((await call("photos", photo)).status, 409);
  assert.equal(events.size, 0);
  available = true;
  const saved = await call("photos", photo);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.photo.photo_uuid, photo.photo_uuid);
  assert.equal(saved.data.photo.storage_path, photo.storage_path);
  assert.deepEqual(await call("photos", photo), saved);
  assert.equal((await call("photos", { ...photo, photo_uuid: randomUUID() })).status, 400);
  const older = (await call("checkins/photo-upload-url", { pose: "Side", size_bytes: 2200 })).data.storage_path;
  assert.equal((await call("photos", { ...photo, storage_path: older })).status, 409);
  assert.equal((await call("photos", { ...photo, storage_path: older, photo_uuid: randomUUID() })).status, 200);
  assert.equal(events.size, 2);
});

test("a failed cloud removal stays hidden in both timelines, retries by identity and never clears a replacement", async t => {
  let path, other, marker;
  let removals = 0;
  const signed = [];
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner, tier: "paid" }];
    if (url.pathname.includes("/upload/sign/checkin-photos/")) return { url: "/upload/photo" };
    if (url.pathname.endsWith("/app_events")) {
      if (method === "POST") {
        assert.equal(body[0].workos_user_id, owner);
        assert.equal(body[0].event_name, "progress_photo.deleted");
        if (marker) return [];
        marker = body[0];
        return body;
      }
      assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
      if (url.searchParams.has("event_uuid") || url.searchParams.has("entity_id")) return marker ? [marker] : [];
      return [marker, { event_name: "progress_photo.added", entity_id: path, payload: { pose: "Front", storage_path: path } }];
    }
    if (url.pathname.endsWith("/app_weekly_checkins")) {
      assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
      if (method === "PATCH") {
        assert.equal(url.searchParams.get("front_photo_path"), `eq.${path}`);
        assert.equal(body.front_photo_path, null);
        assert.ok(!("side_photo_path" in body));
        return [];
      }
      return [{ week_start: "2026-12-14", front_photo_path: path, side_photo_path: other }];
    }
    if (url.pathname.endsWith("/object/checkin-photos")) {
      assert.equal(method, "DELETE");
      assert.equal(marker.entity_id, path);
      assert.deepEqual(body, { prefixes: [path] });
      removals++;
      if (removals === 1) return new Response("", { status: 503 });
    }
    if (url.pathname.endsWith("/object/sign/checkin-photos")) signed.push(...body.paths);
    return [];
  });
  const signing = { photo_uuid: randomUUID(), pose: "Front", size_bytes: 711 };
  path = (await call("checkins/photo-upload-url", signing)).data.storage_path;
  other = (await call("checkins/photo-upload-url", { pose: "Side", size_bytes: 1000 })).data.storage_path;
  const change = { mutation_id: randomUUID(), pose: "Front", storage_path: path };
  assert.equal((await call("photos/delete", { ...change, storage_path: "other/photo.jpg" })).status, 400);
  assert.equal((await call("photos/delete", { ...change, storage_path: `${path}/../photo.jpg` })).status, 400);
  assert.equal((await call("photos/delete", change)).status, 502);
  assert.equal(marker.event_uuid, change.mutation_id);
  const { data } = await call("onboarding");
  assert.deepEqual(data.deleted_photo_paths, [path]);
  assert.deepEqual(data.progress_photos.map(photo => photo.storage_path), [other]);
  assert.equal(data.weekly_checkins[0].front_photo_path, null);
  assert.deepEqual(signed, [other]);
  assert.equal((await call("checkins/photo-upload-url", signing)).status, 409);
  assert.equal((await call("photos/delete", { ...change, storage_path: other })).status, 409);
  const result = await call("photos/delete", change);
  assert.deepEqual(result.data, { deleted: true, storage_path: path, mutation_id: change.mutation_id });
  assert.equal(removals, 2);
});

test("beta signup creates once, accepts a member opting out of a coach habit and binds only the signed-in phone", async t => {
  const previous = process.env.CERTAIN_FCM_PROJECT_NUMBER;
  process.env.CERTAIN_FCM_PROJECT_NUMBER = "12345678";
  t.after(() => {
    if (previous === undefined) delete process.env.CERTAIN_FCM_PROJECT_NUMBER;
    else process.env.CERTAIN_FCM_PROJECT_NUMBER = previous;
  });
  const binding = randomUUID(), phone = randomUUID();
  const headers = { "x-certain-app-build": "android-beta.11", "x-certain-installation": phone, "x-certain-day": "2026-12-23" };
  const record = { workos_user_id: owner, tier: "free" };
  const removed = { key: `coach:${randomUUID()}`, removed: true, category: "Consistency", title: "", started_on: "2025-01-01" };
  let creates = 0, calls = 0;
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) return creates ? [record] : [];
    if (url.pathname.endsWith("/create_mobile_member")) {
      creates++;
      assert.equal(body.p_owner, owner);
      assert.equal(body.p_day, "2026-12-23");
      return record;
    }
    if (url.pathname.endsWith("/sync_habits")) {
      assert.deepEqual(body.registrations, [removed]);
      return { habits: [removed], entries: [], accepted: 1, cursor: 0, more: false };
    }
    if (url.pathname.endsWith("/mobile_push_device")) {
      assert.equal(method, "POST");
      assert.equal(body.p_owner, owner);
      assert.equal(body.p_installation, phone);
      assert.equal(body.p_binding, binding);
      calls++;
      return body.p_token ? { binding, bound: true } : { binding, removed: true };
    }
    return [];
  });
  for (let i = 0; i < 2; i++) assert.equal((await call("onboarding", undefined, "GET", headers)).data.mobile_push_version, 1);
  assert.equal(creates, 1);
  assert.equal((await call("sync/habits", { habits: [removed], entries: [], cursor: 0 })).status, 200);
  const registration = { binding, provider: "fcm", token: "fixture:" + "A".repeat(80), workos_user_id: "other",
    preferences: { private: true, announcement: true, programme: false } };
  assert.equal((await call("delivery/device", registration, "PUT", headers)).data.bound, true);
  assert.equal((await call("delivery/device", registration, "PUT", { ...headers, "x-certain-app-build": "ios-beta.11" })).status, 400);
  assert.equal((await call("delivery/device", registration, "PUT", { ...headers, authorization: "" })).status, 401);
  assert.equal((await call("delivery/device", { binding }, "DELETE", headers)).data.removed, true);
  assert.equal(calls, 2);
  assert.equal((await call("delivery/validate", {})).status, 403);
});

test("habit sync uses the signed-in owner for both tiers and only acknowledges a complete batch", async t => {
  const habit = { key: `personal:${randomUUID()}`, title: "Morning walk", category: "Movement",
    started_on: "2026-01-07", removed: false };
  const entry = { key: habit.key, day: "2026-01-07", kind: "day", value: "undone", stamp: 150 };
  const review = { key: habit.key, day: "2026-01-05", kind: "review", value: "timing", stamp: 151 };
  let receipt = { accepted: 3, habits: [habit], entries: [entry, review], cursor: 9, more: false };
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) {
      assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
      return [{ workos_user_id: owner, tier: "free" }];
    }
    assert.equal(url.pathname, "/rest/v1/rpc/sync_habits");
    assert.equal(method, "POST");
    assert.deepEqual(body, { owner_id: owner, registrations: [habit], edits: [entry, review], after_revision: 7 });
    return receipt;
  });
  const batch = { owner_id: "other", habits: [habit], entries: [{ ...entry, habit_id: 12 }, review], cursor: 7 };
  const response = await call("sync/habits", batch);
  assert.equal(response.status, 200);
  assert.deepEqual(response.data.entries, [entry, review]);
  const complete = receipt;
  for (const missing of [{ accepted: 2 }, { entries: [entry] }, { habits: [] }, { entries: [entry, { ...review, stamp: 3 }] }]) {
    receipt = { ...complete, ...missing };
    assert.equal((await call("sync/habits", batch)).status, 502);
  }
});

test("habit sync rejects invalid local days, duplicate keys and unbounded edits before storage", async t => {
  const call = fixture(t, () => assert.fail("No database request for invalid input"));
  const entry = { key: "starter:Recovery", day: "2025-02-01", kind: "day", value: "done", stamp: 20 };
  for (const entries of [
    [entry, entry], [{ ...entry, day: "2025-02-30" }], [{ ...entry, kind: "review", value: "worked" }],
    [{ ...entry, value: "skipped" }], [{ ...entry, stamp: -1 }], [{ ...entry, key: "unknown" }],
    Array(301).fill(entry),
  ]) {
    assert.equal((await call("sync/habits", { habits: [], entries, cursor: 0 })).status, 400);
  }
});

test("a private voice-only update is replayable, scoped, and retained through text edits", async t => {
  let tier = "free";
  let item;
  const files = new Map();
  const events = [];
  const call = fixture(t, (url, method, body, headers) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner, tier }];
    if (url.pathname.endsWith("/app_events")) {
      events.push(...body);
      return [];
    }
    if (url.pathname.includes("/storage/")) {
      assert.match(url.pathname, /^\/storage\/v1\/object\/coaching-voice\/[0-9a-f]{16}\/[0-9a-f-]+-[0-9a-f]{64}\.m4a$/);
      if (method === "POST") {
        assert.equal(headers["Content-Type"], "audio/mp4");
        files.set(url.pathname, body);
        return { saved: true };
      }
      assert.equal(method, "GET");
      return new Response(files.get(url.pathname));
    }
    assert.equal(url.pathname, "/rest/v1/app_coaching");
    if (method === "POST") {
      assert.equal(body.workos_user_id, owner);
      assert.ok(!("voice_audio" in body));
      item = { ...body, revision: 1, updated_at: "2026-12-18" };
    } else {
      assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
      if (method === "PATCH") item = { ...item, ...body, revision: item.revision + 1 };
    }
    return item ? [item] : [];
  });
  const id = randomUUID();
  const update = { id, action: "create", kind: "help", activity_date: "2026-12-18",
    voice_audio: clip.toString("base64"), mutation_id: randomUUID() };
  assert.equal((await call("coaching/voice", update)).status, 403);
  assert.equal((await call(`coaching/voice?id=${id}`)).status, 403);
  assert.equal(files.size, 0);
  tier = "paid";
  assert.ok((await call("coaching")).data.capabilities.includes("voice_notes"));
  for (const invalid of ["", "not a recording", Buffer.alloc(1048577).toString("base64"), clip.subarray(0, 90).toString("base64")]) {
    assert.equal((await call("coaching/voice", { ...update, voice_audio: invalid, note: "has text" })).status, 400);
  }
  assert.equal((await call("coaching", { ...update, voice_path: "someone/else.m4a" })).status, 400);
  assert.equal(files.size, 0);
  const receipt = await call("coaching/voice", update);
  assert.equal(receipt.status, 200);
  assert.ok(receipt.data.item.voice_duration_ms > 0);
  assert.deepEqual(await call("coaching/voice", update), receipt);
  assert.ok(events.every(e => e.event_uuid === update.mutation_id && !Object.keys(e.payload).length));
  assert.equal(files.size, 1);
  const history = (await call("coaching")).data;
  assert.deepEqual(history.items, [receipt.data.item]);
  assert.ok(!("voice_path" in history.items[0]) && !("voice_audio" in history.items[0]));
  assert.deepEqual((await call(`coaching/voice?id=${id}`)).data, clip);
  assert.equal((await call(`coaching/voice?id=${randomUUID()}`)).status, 404);
  const path = item.voice_path;
  const edit = await call("coaching", { action: "edit", revision: 1, mutation_id: randomUUID(), id, note: "More context" });
  assert.equal(edit.status, 200);
  assert.equal(item.voice_path, path);
  item.voice_path = `other/${path}`;
  assert.equal((await call(`coaching/voice?id=${id}`)).status, 404);
});

test("a failed voice insert is cleaned up, but a lost receipt never deletes committed audio", async () => {
  const change = { id: randomUUID(), action: "create", kind: "change", activity_date: "2026-12-17",
    mutation_id: randomUUID(), note: "My schedule changed", voice_audio: clip.toString("base64") };
  const files = new Map();
  const storage = { put: (path, data) => files.set(path, data), remove: path => files.delete(path) };
  let stored;
  let committed = false;
  const rest = async (path, options = {}) => {
    if (options.method === "POST") {
      if (committed) stored = options.body;
      throw new Error("no response");
    }
    return stored ? [stored] : [];
  };
  await assert.rejects(coachingRequest(rest, owner, "POST", change, storage), /no response/);
  assert.equal(files.size, 0);
  committed = true;
  const { item } = await coachingRequest(rest, owner, "POST", change, storage);
  assert.equal(item.note, change.note);
  assert.deepEqual(files.get(stored.voice_path), clip);
  const other = Buffer.from(clip);
  other[70] ^= 1;
  await assert.rejects(coachingRequest(rest, owner, "POST", { ...change, voice_audio: other.toString("base64") }, storage), { status: 409 });
  assert.equal(files.size, 1);
});

test("the hosted router checks the account tier and keeps setup, targets and labs independent", async t => {
  const client = { workos_user_id: owner, tier: "free", setup_completed_at: "2026-12-07", plan_ready: true,
    plan_json: { version: 1, title: "Coaching plan", macro_targets: { calories: 2100, protein_g: 130 } } };
  const call = fixture(t, (url, method) => {
    assert.equal(method, "GET");
    assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
    if (url.pathname.endsWith("/app_clients")) return [client];
    if (url.pathname.endsWith("/app_blood_reports")) return [{ storage_path: "crm-onboarded/old", confirmed_by_coach: true }];
    return [];
  });
  assert.equal((await call("coaching")).status, 403);
  client.tier = "paid";
  assert.equal((await call("coaching")).status, 200);
  const { data } = await call("onboarding");
  assert.equal(data.coaching_version, 1);
  assert.equal(data.checklist.blood_report_status, "none");
  assert.equal(data.checklist.plan_ready, false);
  assert.equal(data.plan, null);
  assert.equal(data.targets.calories, 2100);
  assert.equal((await call("onboarding/macro-targets", { calorie_target: 1700, protein_target: 90 })).status, 403);
  client.plan_json.habits = [{ id: 1, name: "Walk" }];
  assert.equal((await call("onboarding")).data.checklist.plan_ready, true);
});

test("coach messages are scoped by authenticated owner for Free and Premium, never by client parameters", async t => {
  const item = { id: randomUUID(), kind: "private", body: "Example note", headline: "", created_at: new Date().toISOString() };
  let reads = 0;
  const call = fixture(t, (url, method) => {
    assert.equal(method, "GET");
    assert.equal(url.pathname, "/rest/v1/coach_messages");
    assert.equal(url.searchParams.get("select"), "id,kind,headline,body,created_at");
    assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
    if (reads++) assert.equal(url.searchParams.get("id"), `eq.${item.id}`);
    return [item];
  });
  assert.equal((await call("coach-messages", undefined, "GET", { authorization: "" })).status, 401);
  assert.equal((await call("coach-messages/dispatch", { batch: randomUUID() })).status, 403);
  assert.equal((await call("coach-messages", { kind: "announcement" })).status, 405);
  assert.equal((await call("coach-messages?id=not-an-id")).status, 400);
  assert.deepEqual((await call("coach-messages?workos_user_id=other", undefined, "GET",
    { "x-user-tier": "free" })).data.messages, [item]);
  assert.deepEqual((await call(`coach-messages?id=${item.id}`)).data.messages, [item]);
  assert.equal(reads, 2);
});

test("threads only send member text to the bound root, never the audit or another account", async t => {
  const root_id=randomUUID(), mutation_id=randomUUID();
  const request={root_id,source:"message",mutation_id,body:"A private reply",quote:0};
  const at=new Date().toISOString();
  let writes=0;
  const call=fixture(t,(url,method,body)=>{
    assert.equal(method,"POST");
    assert.equal(body.p_owner,owner);
    if (url.pathname==="/rest/v1/rpc/member_coach_threads") {
      assert.equal(body.p_after,null);
      return [{source:"message",root_id,id:root_id,position:0,action:"private",created_at:at,
        title:"",body:"Lunch",voice_path:"hidden",workos_user_id:owner}];
    }
    assert.equal(url.pathname,"/rest/v1/rpc/reply_coach_thread");
    assert.deepEqual(body,{p_owner:owner,p_source:"message",p_root:root_id,p_id:mutation_id,
      p_body:request.body,p_quote:0,p_voice:null,p_ms:null});
    return ++writes===1 ? {id:mutation_id,position:1,created_at:at} : {conflict:true};
  });
  assert.equal((await call("coach-threads",request,"POST",{authorization:""})).status,401);
  for (const additional of [{body:" "},{author:"coach"},{owner:"someone"},{quote:-1},{voice_path:"x"},{body:"x".repeat(1501)}]) {
    assert.equal((await call("coach-threads",{...request,...additional})).status,400);
  }
  const page=await call("coach-threads?workos_user_id=other");
  assert.equal(page.data.entries[0].body,"Lunch");
  assert.equal(page.data.entries[0].voice_path,undefined);
  assert.equal(page.data.entries[0].workos_user_id,undefined);
  assert.equal((await call("coach-threads",request)).data.mutation_id,mutation_id);
  assert.equal((await call("coach-threads",request)).status,409);
});

test("thread voice uses owner storage only after checking the target and never returns a locator", async t => {
  const root_id=randomUUID(), mutation_id=randomUUID();
  const request={root_id,source:"update",mutation_id,voice_audio:clip.toString("base64")};
  const voice_path=voicePath(owner,"thread-"+mutation_id,clip);
  let allowed=false, uploaded=false;
  const call=fixture(t,(url,method,body)=>{
    if(url.pathname==="/rest/v1/rpc/thread_voice_reference"){
      assert.equal(body.p_owner,owner);
      return allowed?{exists:uploaded,voice_path:uploaded?voice_path:null}:null;
    }
    if(url.pathname.endsWith(voice_path)){
      if(method==="GET")return new Response(clip);
      uploaded=true;
      assert.deepEqual(body,clip);
      return {};
    }
    assert.equal(body.p_voice,voice_path);
    assert(body.p_ms>0);
    return {id:mutation_id,position:1,created_at:new Date().toISOString()};
  });
  assert.equal((await call("coach-threads",request)).status,404);
  assert.equal(uploaded,false);
  allowed=true;
  const sent=await call("coach-threads",request);
  assert.equal(sent.status,200);
  assert.equal(sent.data.voice_path,undefined);
  assert.deepEqual((await call(`coach-threads/voice?source=update&root_id=${root_id}&id=${mutation_id}`)).data,clip);
});

test("negotiated awards retain a separate owner-scoped history and exact push lookups", async t => {
  const headers = { "x-certain-coach-awards": "1" };
  const stamp = "2026-12-25T12:01:12.123456+00:00";
  const award = { id: randomUUID(), kind: "private", body: "Well done", headline: "", created_at: stamp,
    award_medal: "consistency", award_title: "Keep showing up", award_opened_at: null, award_voice_duration_ms: 1800 };
  const call = fixture(t, (url, method) => {
    assert.equal(method, "GET");
    assert.equal(url.pathname, "/rest/v1/coach_award_feed");
    assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
    assert.match(url.searchParams.get("select"), /award_medal,award_opened_at,award_voice_duration_ms/);
    assert.doesNotMatch(url.searchParams.get("select"), /voice_path|batch_id|voice_audio/);
    if (url.searchParams.get("id")) {
      assert.equal(url.searchParams.get("id"), `eq.${award.id}`);
      return [award];
    }
    if (url.searchParams.get("award_title") === "is.null") return [];
    assert.equal(url.searchParams.get("award_title"), "not.is.null");
    if (url.searchParams.has("or")) {
      assert.equal(url.searchParams.get("or"), `(created_at.lt.${stamp},and(created_at.eq.${stamp},id.lt.${award.id}))`);
      return [];
    }
    return Array.from({ length: 51 }, (_,i) => i === 49 ? award : { ...award, id: randomUUID() });
  });
  const read = query => call(`coach-messages${query}`, undefined, "GET", headers);
  const first = await read("");
  assert.equal(first.data.awards.length, 50);
  assert.match(first.data.next_award, /^[\w-]+$/);
  assert.deepEqual((await read(`?before_award=${encodeURIComponent(first.data.next_award)}`)).data,
    { messages: [], awards: [], next_award: null });
  assert.deepEqual((await read(`?id=${award.id}`)).data.messages, [award]);
  assert.equal((await read("?before_award=bad")).status, 400);
});

test("award voice playback resolves only the member's medal and verifies the private recording on both tiers", async t => {
  const id = randomUUID(), batch = randomUUID(), path = voicePath(owner, `award-${batch}`, clip);
  const row = { id, batch_id:batch, voice_path:path, workos_user_id:owner };
  let stored = row, bytes = clip, reads = 0;
  const call = fixture(t, (url, method) => {
    assert.equal(method, "GET");
    if (url.pathname.startsWith("/storage/")) {
      reads++;
      assert.equal(url.pathname, `/storage/v1/object/coaching-voice/${path}`);
      return new Response(bytes);
    }
    assert.equal(url.pathname, "/rest/v1/coach_award_feed");
    assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
    assert.equal(url.searchParams.get("award_title"), "not.is.null");
    assert.equal(url.searchParams.get("award_voice_duration_ms"), "not.is.null");
    return url.searchParams.get("id") === `eq.${id}` ? [stored] : [];
  });
  const route = `coach-awards/voice?id=${id}`;
  assert.equal((await call(route,undefined,"GET",{authorization:""})).status,401);
  assert.equal((await call(route,{})).status,405);
  assert.equal((await call("coach-awards/voice?id=invalid")).status,400);
  assert.equal((await call(`coach-awards/voice?id=${randomUUID()}`)).status,404);
  for (const mismatch of [{id:randomUUID()},{workos_user_id:"other"},{batch_id:randomUUID()},
    {voice_path:voicePath(owner,id,clip)},{voice_path:null}]) {
    stored = {...row,...mismatch};
    assert.equal((await call(route)).status,404);
  }
  assert.equal(reads,0);
  stored = row;
  for (const tier of ["free","paid"]) {
    assert.deepEqual((await call(route,undefined,"GET",{"x-user-tier":tier})).data,clip);
  }
  bytes = Buffer.from("bad");
  assert.equal((await call(route)).status,502);
});

test("opening one award writes a scoped receipt, never the title, words or ID to analytics", async t => {
  const id = randomUUID(), opened_at = new Date().toISOString();
  let writes = 0, audits = 0;
  const call = fixture(t, (url, method, body) => {
    assert.equal(method,"POST");
    if (url.pathname.endsWith("/app_events")) {
      audits++;
      assert.equal(body[0].event_name, "coaching.award_opened");
      assert.equal(body[0].entity_id, null);
      assert.deepEqual(body[0].payload, {});
      return [];
    }
    assert.equal(url.pathname, "/rest/v1/rpc/open_coach_award");
    assert.equal(body.p_owner, owner);
    return body.p_id === id ? { id, opened_at, changed: ++writes === 1 } : null;
  });
  assert.equal((await call("coach-awards/open", { id }, "POST", { authorization: "" })).status, 401);
  assert.equal((await call("coach-awards/open", { id, workos_user_id:"other" })).status, 400);
  assert.equal((await call("coach-awards/open", { id:randomUUID() })).status, 404);
  for (let i=0; i<2; i++) assert.deepEqual((await call("coach-awards/open", { id })).data, { id, opened_at });
  assert.equal(audits, 1);
});

test("earned opens accept only validated milestone or session keys; no other owner or free text", async t => {
  const received = [], opened_at = new Date().toISOString();
  const call = fixture(t, (url, method, body) => {
    assert.equal(method, "POST");
    assert.equal(url.pathname, "/rest/v1/rpc/open_earned_award");
    assert.equal(body.p_owner, owner);
    received.push(body.p_key);
    return { id: body.p_key, opened_at, changed: false };
  });
  const valid = ["habit:first:2025-12-01","habit:run:2025-12-03","habit:week:2025-12-04:4:5",`workout:${randomUUID()}`];
  for (const id of valid) assert.deepEqual((await call("coach-awards/open",{ id })).data, { id, opened_at });
  for (const id of ["habit:first:2025-02-30","habit:first:2025-12-01:1:1","habit:week:2025-12-04",
    "habit:week:2025-12-04:3:5","habit:run:3000-01-03","habit:cue:2025-12-01","workout:unknown"]) {
    assert.equal((await call("coach-awards/open",{ id })).status,400);
  }
  assert.deepEqual(received,valid);
});

test("weekly award is optional, bounded, correctable and never accepts a private cue", async t => {
  const writes = [], scores = [];
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner }];
    if (url.pathname.endsWith("/rpc/sync_weekly_award")) {
      assert.equal(method, "POST");
      scores.push(body);
      return true;
    }
    assert.equal(url.pathname, "/rest/v1/app_client_telemetry");
    assert.equal(body.workos_user_id,owner);
    writes.push(body);
    return null;
  });
  const award = { day:"2025-12-04",logged:4,target:5 };
  for (const weekly_award of [award,null]) assert.equal((await call("sync/telemetry",{weekly_award},"PATCH")).status,200);
  for (const weekly_award of [{...award,cue:"Private"}, {...award,logged:5}, {...award,target:9}, {...award,day:"2026-02-31"}]) {
    assert.equal((await call("sync/telemetry",{weekly_award},"PATCH")).status,400);
  }
  assert.equal((await call("sync/telemetry",{summary:{steps_today:6}})).status,200);
  assert.deepEqual(scores, [
    { p_owner:owner,p_day:award.day,p_logged:4,p_target:5 },
    { p_owner:owner,p_day:null,p_logged:null,p_target:null },
  ]);
  assert.equal(writes.length,1);
  assert.ok(!Object.hasOwn(writes[0],"weekly_award"));
});

test("programme alerts are only returned to the opted-in, signed-in member", async t => {
  const previous = process.env.CERTAIN_PROGRAMME_ALERTS;
  process.env.CERTAIN_PROGRAMME_ALERTS = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.CERTAIN_PROGRAMME_ALERTS;
    else process.env.CERTAIN_PROGRAMME_ALERTS = previous;
  });
  let alertReads = 0;
  const change = { revision: 45, sections: ["habits"], created_at: "2026-12-22T11:30:01Z" };
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner, tier: "paid" }];
    if (url.pathname.endsWith("/programme_alerts")) {
      alertReads++;
      assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
      assert.equal(url.searchParams.get("select"), "revision,sections,created_at");
      return [change];
    }
    if (url.pathname.endsWith("/programme_push_devices")) {
      assert.equal(method, "POST");
      assert.equal(body.workos_user_id, owner);
    }
    return [];
  });
  assert.equal((await call("onboarding")).data.programme_updates, undefined);
  assert.deepEqual((await call("onboarding?workos_user_id=other", undefined, "GET",
    { "x-certain-programme-updates": "1" })).data.programme_updates, [change]);
  assert.equal(alertReads, 1);
  const body = { token: "ab".repeat(32), environment: "sandbox", binding: randomUUID(), workos_user_id: "other" };
  assert.equal((await call("programme-push/device", body, "PUT")).status, 200);
  assert.equal((await call("programme-push/device", body, "PUT", { authorization: "" })).status, 401);
});

test("weekly text and photo-only edits cannot erase each other or claim an unconfirmed save", async t => {
  const weekly = { id: 4, week_start: "2026-12-07", uploaded_date: "2026-12-10", updated_at: "2026-12-10T12:00:00Z",
    reflection: { confidence: "ready" }, adherence_score: 6, wins_and_obstacles: "Prep", metrics_snapshot: { sleep: 7 } };
  const writes = [];
  const call = fixture(t, (url, method, body) => {
    if (url.pathname.endsWith("/app_clients")) return [{ workos_user_id: owner, tier: "paid" }];
    if (url.pathname.endsWith("/app_weekly_checkins")) {
      if (method === "GET") return [weekly];
      writes.push(body);
      return url.searchParams.get("updated_at") === `eq.${weekly.updated_at}` ? [{ ...weekly, ...body }] : [];
    }
    return [];
  });
  const { data } = await call("checkins", { week_start: weekly.week_start, sleep_and_energy: "Rested" });
  assert.equal(data.weekly_checkin.adherence_score, 6);
  assert.equal(data.weekly_checkin.reflection.confidence, "ready");
  assert.equal(data.weekly_checkin.wins_and_obstacles, "Prep");
  assert.equal(data.weekly_checkin.metrics_snapshot.sleep, 7);
  assert.ok(!("adherence_score" in writes[0]) && !("front_photo_path" in writes[0]));
  const conflict = await call("checkins", { week_start: weekly.week_start, previous_updated_at: "2026-12-09",
    wins_and_obstacles: "Older response" });
  assert.equal(conflict.status, 409);
  assert.ok(!conflict.data.saved);
});

test("account deletion cleans standalone photos and stops before identity deletion if storage fails", async t => {
  const calls = [];
  let failed = true;
  let photo = true;
  let voice = true;
  const call = fixture(t, (url, method, body) => {
    calls.push([method, url.pathname]);
    if (url.pathname.includes("/list/checkin-photos")) return photo ? [{ name: "photo.jpg" }] : [];
    if (url.pathname.endsWith("/object/checkin-photos")) {
      assert.match(body.prefixes[0], /^[a-f0-9]{16}\/photo\.jpg$/);
      if (failed) return new Response("", { status: 503 });
      photo = false;
    }
    if (url.pathname.includes("/list/coaching-voice")) return voice ? [{ name: "recording.m4a" }] : [];
    if (url.pathname.endsWith("/object/coaching-voice")) {
      assert.match(body.prefixes[0], /^[a-f0-9]{16}\/recording\.m4a$/);
      voice = false;
    }
    if (url.pathname.startsWith("/rest/v1/")) assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
    return [];
  });
  assert.equal((await call("delete", {})).status, 502);
  assert.ok(!calls.some(([, path]) => path.includes("user_management")));
  failed = false;
  assert.equal((await call("delete", {})).data.cloudDeleted, true);
  assert.equal(voice, false);
  assert.deepEqual(calls.slice(-2), [["DELETE", "/rest/v1/app_clients"], ["DELETE", `/user_management/users/${owner}`]]);
});

test("the private identity shadow denies app access and follows only the removed member", async t => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  const sql = name => readFileSync(new URL(`../supabase/${name}.sql`, import.meta.url), "utf8");
  const schema = sql("schema");
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema certain_private; grant usage on schema certain_private to service_role;
    ${schema.slice(schema.indexOf("-- 2. Client Profiles"), schema.indexOf("-- 3. Uploaded"))}
    grant select,delete on app_clients to service_role;
    insert into app_clients(workos_user_id) values ('${owner}'), ('user_Other');`);
  await pg.exec(sql("coach-identity"));
  for (const role of ["anon", "authenticated", "service_role"]) {
    await pg.exec(`set role ${role}`);
    for (const table of ["clients", "coaches", "user_coach", "changes"]) {
      await assert.rejects(pg.query(`select * from certain_private.${table}`), { code: "42501" });
    }
    await pg.exec("reset role");
  }
  await pg.exec(`set search_path=certain_private,public;
    insert into clients(client_uid,client_code,workos_user_id,status,revision) values
      ('a','A','${owner}','active',1), ('b','B','user_Other','active',1), ('c','C',null,'archived',1);
    insert into coaches(workos_user_id,active) values ('user_Coach1',true), ('user_Coach2',true);
    insert into user_coach(client_uid,coach_id)
      select client_uid,coach_id from clients cross join coaches
      where clients.status='active' and coaches.workos_user_id='user_Coach1';
    insert into changes(scope,client_uid,actor,operation_id,item_key,fingerprint,entity,entity_key,
                        revision,source,format_version,delta,cursor)
      select 'case',client_uid,'operator','import','baseline',repeat('a',64),'binding',client_uid,
        1,'test',1,'{}',1 from clients;`);
  await assert.rejects(pg.query(`insert into user_coach(client_uid,coach_id)
    select 'b',coach_id from coaches where workos_user_id='user_Coach2'`), { code: "23505" });
  await assert.rejects(pg.query(`insert into changes(scope,client_uid,actor,operation_id,item_key,
    fingerprint,entity,entity_key,revision,source,format_version,delta,cursor)
    values ('case','b','operator','import','baseline',repeat('b',64),'binding','b',2,'test',1,'{}',2)`), { code: "23505" });
  await assert.rejects(pg.query("update changes set scope='practice' where client_uid='b'"), { code: "23514" });
  const call = fixture(t, async (url, method) => {
    if (url.pathname === "/rest/v1/app_clients") {
      assert.equal(method, "DELETE");
      assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
      await pg.exec("set role service_role");
      await pg.query("delete from public.app_clients where workos_user_id=$1", [owner]);
      await pg.exec("reset role");
    }
    return [];
  });
  delete process.env.WORKOS_API_KEY;
  assert.deepEqual((await call("delete", {})).data, { deleted: true, cloudDeleted: false });
  const remaining = async table => (await pg.query(`select client_uid from ${table} order by client_uid`)).rows;
  assert.deepEqual(await remaining("clients"), [{ client_uid: "b" }, { client_uid: "c" }]);
  assert.deepEqual(await remaining("changes"), await remaining("clients"));
  assert.deepEqual(await remaining("user_coach"), [{ client_uid: "b" }]);
});

test("the roster and direct record both recheck the coach, transfer, archive and dated account link", async t => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  const sql = name => readFileSync(new URL(`../supabase/${name}.sql`, import.meta.url), "utf8");
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  for (const name of ["schema", "coach-identity", "coach-roster-read"]) await pg.exec(sql(name));
  const a = "a".repeat(32), b = "b".repeat(32), c = "c".repeat(32);
  await pg.exec(`insert into app_clients(workos_user_id,name,medical_notes)
      values ('user_First','First','not part of the roster'), ('user_Member','Second','private');
    insert into certain_private.coaches(workos_user_id,active) values ('user_First',true),('user_Second',true);
    insert into certain_private.clients(client_uid,client_code,workos_user_id,status,revision)
      values ('${a}','A','user_First','active',1), ('${b}','B','user_Member','active',1),
             ('${c}','C',null,'active',1), (repeat('d',32),'D',null,'active',1);
    insert into certain_private.user_coach(client_uid,coach_id)
      select client_uid,coach_id from certain_private.clients cross join certain_private.coaches k
      where client_code<>'D' and k.workos_user_id='user_First';
    insert into certain_private.changes(scope,client_uid,actor,operation_id,item_key,fingerprint,
      entity,entity_key,revision,effective_on,source,format_version,delta,cursor)
      select 'case','${b}','test','op'||n,'binding',repeat('a',64),'client_binding','${b}',n,
        date '2026-01-01'+n,'fixture',1,jsonb_build_object('status',case when n=2 then 'paused' else 'active' end,
          'workos_user_id','user_Member'),n from generate_series(1,3) n;
    insert into checkins(workos_user_id,checkin_date,weight_kg,display_weight)
      select 'user_Member',date '2026-01-01'+n,70+n,70+n from generate_series(0,5) n;
    insert into checkins(workos_user_id,checkin_date,weight_kg,display_weight) values ('user_First','2026-01-04',90,90);`);
  const read = async (subject, uid = null, after = null) => (await pg.query(
    "select public.read_coach_roster($1,$2,$3) as result", [subject, uid, after])).rows[0].result;
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`set role ${role}`);
    await assert.rejects(read("user_First", b), { code: "42501" });
    await pg.exec("reset role");
  }
  await pg.exec("set role service_role");
  await assert.rejects(pg.query("select * from certain_private.clients"), { code: "42501" });
  const list = async subject => (await read(subject)).items.map(row => row.uid);
  const none = { state: "ok", items: [], more: false };
  for (const uid of [null, b]) assert.deepEqual(await read("user_Member", uid), { state: "denied" });
  assert.deepEqual(await list("user_First"), [a, b, c]);
  assert.deepEqual(await read("user_Second", b), none);
  assert.deepEqual(await read("user_First", "d".repeat(32)), none);
  assert.deepEqual(await read("user_First", "e".repeat(32)), none);
  const record = (await read("user_First", b)).items[0];
  assert.deepEqual(Object.keys(record).sort(), ["binding", "checkins", "code", "name", "uid"]);
  assert.deepEqual(record.checkins.map(r => r.kg), [75, 74, 73, 71]);
  assert.deepEqual((await read("user_First", c)).items[0].checkins, []);
  await pg.exec(`reset role; update certain_private.user_coach set coach_id=
    (select coach_id from certain_private.coaches where workos_user_id='user_Second') where client_uid='${b}';
    set role service_role`);
  assert.deepEqual(await list("user_First"), [a, c]);
  assert.deepEqual(await read("user_First", b), none);
  assert.deepEqual(await list("user_Second"), [b]);
  assert.deepEqual((await read("user_Second", b)).items, [record]);
  await pg.exec(`reset role; update certain_private.clients set status='archived' where client_uid='${b}';
    update certain_private.coaches set active=false where workos_user_id='user_First'; set role service_role`);
  assert.deepEqual(await list("user_Second"), []);
  assert.deepEqual(await read("user_Second", b), none);
  for (const uid of [null, a]) assert.deepEqual(await read("user_First", uid), { state: "denied" });
});

test("the daily reader scopes the calendar window, dated owner, undo and review independently", async t => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  for (const name of ["schema", "coach-identity", "coach-roster-read", "coach-daily-read"]) {
    await pg.exec(readFileSync(new URL(`../supabase/${name}.sql`, import.meta.url), "utf8"));
  }
  const uid = "b".repeat(32), key = `coach:${randomUUID()}`;
  await pg.exec(`insert into app_clients(workos_user_id,name) values ('user_Member','Member'),('user_Other','Other');
    insert into certain_private.coaches(workos_user_id,active) values ('user_One',true),('user_Two',true);
    insert into certain_private.clients(client_uid,client_code,workos_user_id,status,revision)
      values ('${uid}','C12','user_Member','active',1);
    insert into certain_private.user_coach(client_uid,coach_id)
      select '${uid}',coach_id from certain_private.coaches where workos_user_id='user_One';
    create temp table anchor as select (now() at time zone 'Asia/Kolkata')::date as today;
    insert into certain_private.changes(scope,client_uid,actor,operation_id,item_key,fingerprint,
      entity,entity_key,revision,effective_on,source,format_version,delta,cursor)
      select 'case','${uid}','operator','op'||n,'bind',repeat('b',64),'client_binding','${uid}',n,
        today-offset_days,'test',1,jsonb_build_object('status','active','workos_user_id',subject),n
      from anchor cross join (values (1,40,'user_Member'),(2,12,'user_Other'),(3,9,'user_Member')) v(n,offset_days,subject);
    insert into checkins(workos_user_id,checkin_date,weight_kg,display_weight)
      select 'user_Member',today-d,70+d,70+d from anchor cross join unnest(array[0,6,7,12,27,28]) d;
    insert into app_habits(workos_user_id,habit_key,title,category,started_on,removed)
      select who,k,title,'Movement',today-60,removed from anchor cross join (values
        ('user_Member','${key}','Walk',false), ('user_Other','${key}','Other',false),
        ('user_Member','personal:${randomUUID()}','Private',false),
        ('user_Member','starter:Movement','Starter',false),
        ('user_Member','coach:${randomUUID()}','Removed',true)) a(who,k,title,removed);
    insert into app_habit_days(habit_id,day,kind,value,stamp)
      select id,today-d,'day',case when d=0 then 'undone' else 'done' end,100
      from app_habits cross join anchor cross join unnest(array[0,12,27,28]) d;
    insert into app_habit_days(habit_id,day,kind,value,stamp)
      select id,date_trunc('week',today)::date,'review','clear',101 from app_habits cross join anchor;`);
  const read = async (actor, id = uid) => (await pg.query(
    "select public.read_coach_daily($1,$2) as result", [actor, id])).rows[0].result;
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`set role ${role}`);
    await assert.rejects(read("user_One"), { code: "42501" });
    await pg.exec("reset role");
  }
  await pg.exec("set role service_role");
  await assert.rejects(read("user_One", null), { code: "22023" });
  assert.deepEqual(await read("user_Member"), { state: "denied" });
  assert.deepEqual((await read("user_Two")).items, []);
  const { daily } = (await read("user_One")).items[0];
  assert.deepEqual(daily.weights.map(w => w.kg), [70, 76, 77, 97]);
  assert.deepEqual(daily.habits.map(h => h.key), [key]);
  assert.deepEqual(daily.habits[0].responses.map(r => r.value).sort(), ["clear", "done", "undone"]);
  await pg.exec(`reset role; update certain_private.user_coach set coach_id=
    (select coach_id from certain_private.coaches where workos_user_id='user_Two'); set role service_role`);
  assert.deepEqual((await read("user_One")).items, []);
  assert.deepEqual((await read("user_Two")).items[0].daily, daily);
  await pg.exec("reset role; update certain_private.clients set status='archived'; set role service_role");
  assert.deepEqual((await read("user_Two")).items, []);
});

test("a check-in header cannot enroll an account or route a versioned retry through the old writer", async t => {
  const selector = "CERTAIN_WEIGHT_PILOT_SUBJECT";
  const old = process.env[selector];
  t.after(() => { if (old === undefined) delete process.env[selector]; else process.env[selector] = old; });
  delete process.env[selector];
  const headers = { "x-certain-checkin-versions": "1" };
  const input = { checkin_date: "2026-12-23", weight: 73, weight_unit: "kg", mutation_id: randomUUID() };
  const writes = [];
  const call = fixture(t, (url, method, body) => {
    if (method === "GET" && url.pathname === "/rest/v1/app_clients") return [{ workos_user_id: owner }];
    if (method === "GET" && url.pathname === "/rest/v1/checkins") {
      assert.equal(url.searchParams.get("workos_user_id"), `eq.${owner}`);
      assert.equal(url.searchParams.get("checkin_date"), `eq.${input.checkin_date}`);
      return [{ ...input, weight_kg: 73, display_weight: 73, revision: 2 }];
    }
    writes.push(url.pathname);
    if (url.pathname === "/rest/v1/checkins") {
      assert.equal(body.workos_user_id, owner);
      return [body];
    }
    if (url.pathname === "/rest/v1/app_events") return [];
    assert.equal(url.pathname, "/rest/v1/rpc/save_weight_revision");
    assert.equal(body.owner_id, owner);
    assert.equal(body.expected, 1);
    return { conflict: "stale", head: 2 };
  });
  const legacy = await call("daily-checkin", input, "PUT");
  assert.equal(legacy.status, 200);
  assert.equal(legacy.data.checkin.revision, undefined);
  process.env[selector] = "user_Other";
  const spoof = { ...input, workos_user_id: "user_Other" };
  assert.equal((await call("daily-checkin", spoof, "POST", headers)).status, 200);
  const retry = { ...spoof, expected_revision: 1 };
  assert.equal((await call("daily-checkin", retry, "PUT", headers)).status, 503);
  process.env[selector] = owner;
  assert.equal((await call("daily-checkin", input, "PUT")).status, 426);
  assert.equal((await call("daily-checkin", retry, "PUT", headers)).status, 409);
  const day = await call(`daily-checkin?checkin_date=${input.checkin_date}`, null, "GET", headers);
  assert.equal(day.data.daily_checkins[0].revision, 2);
  assert.deepEqual(writes, ["/rest/v1/checkins", "/rest/v1/app_events", "/rest/v1/checkins",
    "/rest/v1/app_events", "/rest/v1/rpc/save_weight_revision"]);
});

test("weight enrollment fences only a disposable member and commits the receipt, fact and audit together", async t => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  const install = name => pg.exec(readFileSync(new URL(`../supabase/${name}.sql`, import.meta.url), "utf8"));
  for (const name of ["schema", "coach-identity", "coach-roster-read", "coach-daily-read"]) await install(name);
  await pg.exec(`insert into app_clients(workos_user_id) values ('user_Test'),('user_Other');
    insert into certain_private.coaches(workos_user_id,active) values ('user_Other',true);
    insert into checkins(workos_user_id,checkin_date,weight_kg,display_weight)
      values ('user_Test','2026-12-23',81,81),('user_Other','2026-12-23',61,61);`);
  await install("weight-pilot");
  const counts = async () => (await pg.query(`select
    (select weight_kg::float from checkins where workos_user_id='user_Test') as kg,
    (select count(*)::int from certain_private.changes where scope='member') as versions,
    (select count(*)::int from app_events where event_name='weight.daily_checkin_saved') as events`)).rows[0];
  assert.deepEqual(await counts(), { kg: 81, versions: 0, events: 0 });
  await assert.rejects(pg.query("select certain_private.start_weight_pilot('user_Other')"), { code: "P0001" });
  await pg.query("select certain_private.start_weight_pilot('user_Test')");
  await pg.query("update checkins set weight_kg=60,display_weight=60 where workos_user_id='user_Other'");
  await assert.rejects(pg.query("update checkins set weight_kg=90 where workos_user_id='user_Test'"), { code: "P0409" });
  const save = async (op, weight, revision) => (await pg.query(
    "select public.save_weight_revision('user_Test','2026-12-23',$1,'kg',$2,$3) as receipt",
    [weight, op, revision])).rows[0].receipt;
  const first = randomUUID();
  await pg.exec("set role service_role");
  assert.equal((await save(first, 80, 1)).head, 2);
  assert.equal((await save(randomUUID(), 79, 2)).head, 3);
  const replay = await save(first, 80, 1);
  assert.equal(replay.checkin.weight_kg, 80);
  assert.equal(replay.current.weight_kg, 79);
  assert.equal((await save(first, 80, 3)).conflict, "key_reuse");
  assert.equal((await save(randomUUID(), 78, 1)).conflict, "stale");
  await pg.exec(`reset role;
    create function stop_event() returns trigger language plpgsql as $$begin raise exception 'stop'; end$$;
    create trigger stop_event before insert on app_events for each row execute function stop_event()`);
  await assert.rejects(save(randomUUID(), 78, 3), { code: "P0001" });
  assert.deepEqual(await counts(), { kg: 79, versions: 3, events: 2 });
  await pg.query("delete from app_clients where workos_user_id='user_Test'");
  assert.deepEqual(await counts(), { kg: null, versions: 0, events: 0 });
  await assert.rejects(pg.query("insert into app_clients(workos_user_id) values ('user_Test')"), { code: "PT410" });
  assert.equal((await pg.query("select weight_kg::float as kg from checkins")).rows[0].kg, 60);
});

test("member update retries have one identity and return only the client projection", async () => {
  let stored;
  const rest = async (path, options) => {
    if (options?.method === "POST") {
      assert.equal(options.body.workos_user_id, owner);
      assert.match(options.headers.Prefer, /ignore-duplicates/);
      if (stored) return [];
      stored = { ...options.body, revision: 1, updated_at: "2026-12-07", decision: "discuss", lesson: "not shared" };
    } else {
      assert.match(path, /workos_user_id=eq.user_Fixture/);
    }
    return [stored];
  };
  const update = { action: "create", kind: "help", note: "Busy week", activity_date: "2026-12-07",
    id: randomUUID(), mutation_id: randomUUID(), workos_user_id: "user_Another" };
  const first = await request(rest, update);
  assert.deepEqual(await request(rest, update), first);
  assert.deepEqual((await coachingRequest(rest, owner, "GET")).items, [first.item]);
  assert.equal(first.item.lesson, null);
  assert.equal(first.item.closed, false);
  for (const name of ["decision", "workos_user_id", "last_mutation"]) assert.ok(!(name in first.item));
  await assert.rejects(request(rest, { ...update, note: "different" }), { status: 409 });
  await assert.rejects(request(rest, { ...update, note: "x".repeat(1501) }), { status: 400 });
  await assert.rejects(request(rest, { ...update, kind: "meal" }), { status: 400 });
});

test("parallel decisions use the same revision once; a journal requires outcome and consent", async () => {
  const id = randomUUID();
  let row = { id, workos_user_id: owner, revision: 2, experiment: "Try earlier lunch" };
  const rest = async (path, options) => {
    assert.ok(path.includes(`workos_user_id=eq.${owner}&id=eq.${id}`));
    if (options?.method === "PATCH") {
      if (!path.includes(`&revision=eq.${row.revision}`)) return [];
      row = { ...row, ...options.body, revision: row.revision + 1 };
    }
    return [{ ...row }];
  };
  await assert.rejects(request(rest, { action: "outcome", id, outcome: "helped", revision: 2 }), { status: 409 });
  const choice = { action: "choice", id, revision: 2, choice: "accepted", mutation_id: randomUUID() };
  const results = await Promise.allSettled([request(rest, choice), request(rest, { ...choice, mutation_id: randomUUID(), choice: "declined" })]);
  assert.equal(results[0].value.item.choice, "accepted");
  assert.equal(results[1].reason.status, 409);
  assert.equal((await request(rest, choice)).item.revision, 3);
  await assert.rejects(request(rest, { id, revision: 3, action: "journal", share: true, lesson: "early" }), { status: 400 });
  await request(rest, { id, revision: 3, action: "outcome", outcome: "partly" });
  await request(rest, { id, revision: 4, action: "journal", share: true, lesson: "More time helped" });
  assert.equal(row.lesson_shared, true);
  await request(rest, { id, revision: 5, action: "journal", share: false, lesson: "private" });
  assert.equal(row.lesson, null);
  assert.equal(row.lesson_shared, false);
});

test("a scheduled day is scoped, reversible and independent from agreement and benefit", async () => {
  const id = randomUUID();
  const date = "2026-01-05";
  let row = { id, revision: 4, workos_user_id: owner, experiment: "Pack lunch", choice: "accepted",
    updated_at: date, action_dates: [date], action_timezone: "Asia/Kolkata", trial_days: [] };
  let writes = 0;
  const rest = async (path, options = {}) => {
    if (path === "rpc/record_coaching_day") {
      const { owner_id, item_id, scheduled_day, answer, mutation_id, expected_revision } = options.body;
      assert.deepEqual([owner_id, item_id, scheduled_day], [owner, id, date]);
      if (expected_revision !== row.revision) return false;
      writes++;
      row = { ...row, revision: row.revision + 1, last_mutation: mutation_id,
        trial_days: answer === "undo" ? [] : [{ action_date: date, response: answer, coaching_id: id }] };
      return true;
    }
    assert.match(path, /trial_days:app_coaching_days/);
    if (options.method === "PATCH") row = { ...row, ...options.body, revision: row.revision + 1 };
    return [row];
  };
  const answer = { id, mutation_id: randomUUID(), action: "day", activity_date: date, revision: 4, day_response: "done" };
  await assert.rejects(request(rest, { ...answer, activity_date: "2026-01-06" }), { status: 409 });
  const done = await request(rest, answer);
  assert.deepEqual(await request(rest, answer), done);
  assert.equal(writes, 1);
  assert.deepEqual(done.item.trial_days, [{ action_date: date, response: "done" }]);
  assert.ok(!done.item.outcome);
  const mark = day_response => request(rest, { ...answer, mutation_id: randomUUID(), revision: row.revision, day_response });
  assert.equal((await mark("skipped")).item.trial_days.length, 1);
  assert.deepEqual((await mark("undo")).item.trial_days, []);
  const choose = choice => request(rest, { id, action: "choice", choice, revision: row.revision });
  await choose("declined");
  assert.equal(row.response_changed, true);
  await assert.rejects(mark("done"), { status: 409 });
  await choose("accepted");
  const result = outcome => request(rest, { id, action: "outcome", outcome, revision: row.revision });
  await result("partly");
  await assert.rejects(choose("declined"), { status: 409 });
  await assert.rejects(mark("done"), { status: 409 });
  await result("helped");
  row.decision = "keep";
  await assert.rejects(result("not_tried"), { status: 409 });
});

test("a scoreless reflection edits its own fields without rewriting a photo or a concurrent answer", async () => {
  let row;
  const rest = async (path, options) => {
    if (options?.method === "POST") {
      assert.match(path, /on_conflict=workos_user_id,week_start/);
      assert.equal(options.body.adherence_score, undefined);
      row = { id: 1, ...options.body };
    } else if (options?.method === "PATCH") {
      assert.ok(path.includes(`reflection_id=eq.${row.reflection_id}`));
      assert.deepEqual(Object.keys(options.body).sort(), ["reflection", "reflection_id", "updated_at"]);
      row = { ...row, ...options.body };
    }
    return row ? [row] : [];
  };
  const data = { action: "reflect", week_start: "2026-12-07", activity_date: "2026-12-09", worked: "Prep", mutation_id: randomUUID() };
  await request(rest, data);
  row.front_photo_path = "existing";
  assert.equal((await request(rest, data)).saved, true);
  await request(rest, { ...data, previous_id: data.mutation_id, mutation_id: randomUUID(), worked: "Walk" });
  assert.equal(row.front_photo_path, "existing");
  assert.equal(row.reflection.worked, "Walk");
  await assert.rejects(request(rest, data), { status: 409 });
  await assert.rejects(request(rest, { ...data, worked: "" }), { status: 400 });
  await assert.rejects(request(rest, { ...data, week_start: "2026-02-30" }), { status: 400 });
});
