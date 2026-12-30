const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const root = join(__dirname, "..");
const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const file = join(root, "src/client-app/nutrition", name.endsWith(".js") ? name : `${name}.ts`);
  const compiled = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)((specifier) =>
    specifier.startsWith(".") ? load(join(dirname(name), specifier)) : require(specifier), module, module.exports);
  modules.set(name, module.exports);
  return module.exports;
}

const { foodSchema, isApproximateNutrition, scaled, sumNutrients, nutrientReading, nutrientLabel, recipeNutrients, daysFrom, isDayKey,
  youtubeVideoId, programmeWeekSchema, withEntry, reviseEntry, withImportedProgramme, diarySchema, emptyDiary, workoutLinks } = load("model");
const { nutrientTrends } = load("trends");
const { mealCardLook, mealCardTheme, recipePlate } = load("meal-card");
const { rememberFood, savePersonalRecipe, queueSavedRecipes, libraryBatch, mergeLibrary } = load("food-library");
const { parseMeal, editMeal, answerLine, questions, mealChoices, clarifiedMeal, needsInterpretation, resolveMeal, genericAlternative, replaceLineFood,
  reviewIssue, draftFromRecipe, recipeForMeal, previewMeal, mealEntry } = load("meal-input");
const mealFromText = (text, foods, ai) => resolveMeal(parseMeal(text, ai), foods);
const reviseMeal = (draft, text, foods, ai) => resolveMeal(editMeal(draft, text, ai), foods);
const { readNutritionLabel, normalizeLabel } = load("nutrition-label");
const { beforeModel, readScreen, screenMeal } = load("meal-preflight");
const { createFoodGuide, createFoodPilot, portionInput } = load("food-clarifications");
const { resolvePortions } = load("pack-portions");
const choiceSeed = JSON.parse(readFileSync(join(root, "src/client-app/nutrition/food-choices.in.json"), "utf8"));
const guide = createFoodGuide(choiceSeed);
test("Luna asks for missing details before estimating and keeps quantities, language and exclusions", () => {
  const rice = mealChoices("Rice", guide);
  assert.deepEqual(rice[0].options, ["Regular white", "Brown", "Parboiled white"]);
  assert.deepEqual(rice[1].options, ["Cooked", "Raw (dry)"]);
  assert.throws(() => clarifiedMeal("Rice", rice, ["Brown"]), /missing food details/);
  assert.equal(clarifiedMeal("Rice", rice, ["Brown", "Cooked"]), "Rice (Brown, Cooked)");
  assert.equal(mealChoices("100g cooked brown rice", guide).length, 0);
  assert.equal(mealChoices("chawal", guide)[0].prompt, "Which rice?");
  assert.equal(mealChoices("change to 100g rice", guide)[0].prompt, "Which rice?");
  assert.equal(mealChoices("vegetable biryani", guide).length, 0);
  assert.ok(mealChoices("biryani", guide)[0].options.includes("Vegetable"));
  const meal = "no milk, 100g cooked rice and 50g chicken breast";
  const prompts = mealChoices(meal, guide);
  assert.deepEqual(prompts.map(p => p.prompt), ["Which rice?", "Weighed raw or cooked?"]);
  assert.equal(clarifiedMeal(meal, prompts, ["Brown", "Raw"]), "no milk, 100g cooked rice (Brown) and 50g chicken breast (Raw)");
  assert.deepEqual(mealChoices("100g fried rice", guide), []);
});
const pilot = createFoodPilot(choiceSeed);
const pilotMeal = (text, prior) => screenMeal(text, { intent: "food" }, prior, false, pilot).draft;
const { findFoods, findIngredients, validBarcode, canonicalBarcode, productFood } = load("catalog");
const catalog = JSON.parse(readFileSync(join(root, "public/foods/indian-foods.json"), "utf8")).map((item) => foodSchema.parse(item));

test("diary receipts survive an offline edit and deletion without replacing the saved portions", async () => {
  const { activityBatch } = await import("../lib/member-activity.js");
  const { stageDiaryChanges, stageDiaryImport, diaryBatch, confirmDiary } = load("diary-activity");
  const { makeRecipeEntry } = load("model");
  const day = "2024-01-01";
  const recipe = { id: "r", name: "Lunch", servings: 2, ingredients: [{ food: catalog[0], amount: 180 }] };
  const entry = makeRecipeEntry(recipe, 1, "Lunch");
  const empty = stageDiaryImport(emptyDiary);
  const created = stageDiaryChanges(empty, withEntry(empty, day, entry));
  const sent = diaryBatch(created);
  const { data } = activityBatch(JSON.parse(JSON.stringify(sent)))[0];
  assert.equal(data.ingredients[0].amount, 90);
  assert.equal(data.ingredients[0].name, catalog[0].name);
  assert.equal(data.ingredients[0].per100.calories, catalog[0].nutrients.calories);
  assert.doesNotMatch(JSON.stringify(sent), /aliases|instructions|imageUrl|sourceUrl|discovery|note"/);
  const changed = { ...entry, name: "Second version" };
  const edited = stageDiaryChanges(created, reviseEntry(created, day, entry, changed));
  const offline = stageDiaryChanges(edited, reviseEntry(edited, day, changed, null));
  const reopened = diarySchema.parse(JSON.parse(JSON.stringify(offline)));
  assert.throws(() => confirmDiary(reopened, sent, { accepted: [] }), /receipt/);
  assert.deepEqual(diaryBatch(reopened).changes[0], sent.changes[0]);
  const latest = confirmDiary(reopened, sent, { accepted: [sent.changes[0].mutation_id] });
  const remaining = activityBatch(JSON.parse(JSON.stringify(diaryBatch(latest))));
  assert.deepEqual(remaining.map(row => [row.action, row.id, row.data.name]),
    ["edit","remove"].map(action => [action, `${day}:${entry.id}`, "Second version"]));
  assert.deepEqual(latest.days[day].entries, []);
});

test("an offline meal swap links one validated receipt, never the old entry, import, or replay", () => {
  const { stageDiaryChanges, diaryBatch, confirmDiary } = load("diary-activity");
  const day = "2026-12-10";
  const first = { id: "old", slot: "Snack", name: "Food", portion: "1", nutrients: { calories: 30 } };
  const next = { ...first, id: "new" };
  const flow = { action_id: crypto.randomUUID(), method: "planned", action: "replace", surface: "home_sheet" };
  const staged = stageDiaryChanges(withEntry(emptyDiary, day, first), withEntry(emptyDiary, day, next),
    { day, id: next.id, flow });
  const reopened = diarySchema.parse(JSON.parse(JSON.stringify(staged)));
  const sent = diaryBatch(reopened), confirmed = [];
  assert.deepEqual(sent.changes.map(c => c.action), ["import", "remove", "create"]);
  assert.doesNotMatch(JSON.stringify(sent), /observation|action_id|home_sheet/);
  assert.throws(() => confirmDiary(reopened, sent, { accepted: [] }, confirmed), /receipt/);
  assert.equal(confirmed.length, 0);
  const receipt = { accepted: sent.changes.map(c => c.mutation_id) };
  const saved = confirmDiary(reopened, sent, receipt, confirmed);
  confirmDiary(saved, sent, receipt, confirmed);
  assert.deepEqual(confirmed, [{ action_id: flow.action_id, surface: "home_sheet" }]);
});

test("diary imports are paged, day-scoped and preserve missing nutrient coverage without inventing ingredients", () => {
  const { stageDiaryImport, diaryBatch, confirmDiary } = load("diary-activity");
  const entry = { id: "meal", slot: "Snack", name: "Food", portion: "1", nutrients: { calories: 30, partial: ["protein"] } };
  const days = Object.fromEntries(Array.from({ length: 23 }, (_, i) =>
    [daysFrom("2024-01-01", i), { entries: [entry], complete: true }]));
  let diary = stageDiaryImport({ ...emptyDiary, days });
  const imported = [];
  for (const count of [20, 3]) {
    const batch = diaryBatch(diary);
    assert.equal(batch.changes.length, count);
    assert.ok(batch.changes.every(c => c.action === "import" && !c.data.ingredients && c.data.nutrients.partial[0] === "protein"));
    imported.push(...batch.changes.map(c => c.id));
    diary = stageDiaryImport(confirmDiary(diary, batch, { accepted: batch.changes.map(c => c.mutation_id) }));
  }
  assert.equal(new Set(imported).size, 23);
  assert.equal(diaryBatch(diary).changes.length, 0);
});

test("saved calendar workouts sync as dated plans, not sessions, diary entries, or private notes", async () => {
  const { activityBatch } = await import("../lib/member-activity.js");
  const { stageDiaryImport, stageDiaryChanges, diaryBatch } = load("diary-activity");
  const date = "2026-01-02";
  const plan = { movement: "push", meals: [], directive: "Private day", movementNote: "Private movement" };
  const old = stageDiaryImport({ ...emptyDiary, plan: { [date]: plan } });
  const change = (current, fields) => stageDiaryChanges(current, { ...current, plan: { [date]: { ...plan, ...fields } } });
  const edited = change(old, { movement: null, routineName: "Strength B" });
  const removed = change(edited, { movement: null });
  const body = JSON.parse(JSON.stringify(diaryBatch(diarySchema.parse(removed))));
  const changes = activityBatch(body);
  assert.deepEqual(changes.map(c => [c.kind,c.action,c.id]), ["import","edit","remove"].map(a => ["routine",a,`schedule:${date}`]));
  assert.equal(changes[1].data.name, "Strength B");
  assert.doesNotMatch(JSON.stringify(body), /Private|movementNote|directive|meals/);
  assert.throws(() => activityBatch({ changes: [{ ...changes[0], id: crypto.randomUUID() }] }));
  assert.throws(() => activityBatch({ changes: [{ ...changes[0], day: "2026-01-05" }] }));
  assert.equal(diaryBatch(change(old, { directive: "Text only" })).changes.length, 1);
});

test("only a current diary reply handler replaces the old add/edit signals; opens are never entries", t => {
  const messages = [];
  const handlers = { certainDiary: { postMessage: m => messages.push(m) } };
  globalThis.window = { location: { search: "?native=1" }, webkit: { messageHandlers: handlers } };
  t.after(() => { delete globalThis.window; modules.delete("../app-host"); });
  const { publishNativeEvent, diaryActivityBridge } = load("../app-host");
  publishNativeEvent("nutrition.diary_food_added");
  handlers.certainDiaryActivity = { postMessage: () => {} };
  assert.equal(diaryActivityBridge(), handlers.certainDiaryActivity);
  publishNativeEvent("nutrition.diary_food_added");
  publishNativeEvent("nutrition.meal_opened");
  delete handlers.certainDiary;
  assert.equal(diaryActivityBridge(), undefined);
  assert.deepEqual(messages.map(m => m.eventName), ["nutrition.diary_food_added","nutrition.meal_opened"]);
});

test("only explicit share or copy completions count, even with a bridge attached after prewarming", async t => {
  const handlers = {}, messages = [];
  globalThis.window = { location: { search: "?native=1" }, webkit: { messageHandlers: handlers } };
  t.after(() => { delete globalThis.window; modules.delete("../app-host"); modules.delete("shopping-share"); });
  const { shareShoppingList } = load("shopping-share");
  const { observe } = load("../app-host");
  handlers.certainDiary = { postMessage: m => messages.push(m) };
  assert.equal(messages.length, 0);
  let copies = 0;
  const clipboard = { writeText: async () => { copies++; } };
  const share = host => shareShoppingList("PRIVATE", "PRIVATE", host);
  assert.equal(await share({ clipboard, share: async () => { throw new DOMException("Cancelled", "AbortError"); } }), "cancelled");
  assert.equal(await share({ clipboard, share: async () => { throw new Error("PRIVATE"); } }), "failed");
  assert.equal(copies, 0);
  assert.equal(await share({ clipboard }), "copied");
  assert.equal(copies, 1);
  assert.equal(await share({ share: async () => {} }), "shared");
  assert.equal(await share({}), "unavailable");
  for (let i = 0; i < 10; i += 2) {
    assert.equal(messages[i].eventName, "usage.shopping_share_requested");
    assert.equal(messages[i+1].eventName, "usage.shopping_share_result");
    assert.equal(messages[i].payload.action_id, messages[i+1].payload.action_id);
  }
  assert.equal(new Set(messages.map(m => m.payload.action_id)).size, 5);
  observe("meal_result", { surface: "diary", method: "PRIVATE", text: "PRIVATE", outcome: "ready" });
  assert.doesNotMatch(JSON.stringify(messages), /PRIVATE/);
  delete handlers.certainDiary;
  observe("meal_reviewed", { surface: "diary" });
  assert.equal(messages.length, 11);
});

test("Mac meal preflight is loopback-only and never replaces an active WebKit handler", async t => {
  const originalFetch = globalThis.fetch;
  const host = { location: { hostname: "www.certain.fit", search: "" } };
  globalThis.window = host;
  const dataset = { apple: "local" };
  globalThis.document = { querySelector: () => ({ dataset }) };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    globalThis.fetch = originalFetch;
    modules.delete("../app-host");
  });
  const { mealInputBridge, pilotFoodBridge, pilotLunaDiagnostics } = load("../app-host");
  assert.equal(mealInputBridge(), undefined);
  host.location.hostname = "127.0.0.1";
  const mac = mealInputBridge();
  assert.deepEqual(await mac.postMessage({ action: "capabilities" }), { preflight: true, mealPlanner: true, dictate: false, scanLabel: false });
  await assert.rejects(mac.postMessage({ action: "foodOptions", id: crypto.randomUUID(), text: "salami" }), /Unsupported/);
  globalThis.fetch = (url, options) => {
    assert.equal(url, "/__food-pilot/preflight");
    assert.equal(options.credentials, "omit");
    assert.deepEqual(JSON.parse(options.body), { text: "some toast", items: [], extract: false });
    return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason)));
  };
  const id = crypto.randomUUID();
  const pending = mac.postMessage({ action: "preflight", id, text: "some toast", items: [], extract: true, whole: true });
  await mac.postMessage({ action: "cancel", id });
  await assert.rejects(pending, { name: "AbortError" });
  const markers = [];
  globalThis.fetch = async (_, options) => {
    markers.push(options.headers["X-Certain-Luna-Diagnostics"]);
    return Response.json({});
  };
  await pilotFoodBridge.postMessage({ action: "meal", payload: "{}" });
  dataset.lunaDiagnostics = "local";
  assert.equal(pilotLunaDiagnostics(), true);
  await pilotFoodBridge.postMessage({ action: "meal", payload: "{}" });
  await pilotFoodBridge.postMessage({ action: "resolve", payload: "{}" });
  assert.deepEqual(markers, [undefined, "1", "1"]);
  const native = { postMessage() {} };
  host.webkit = { messageHandlers: { certainDiary: {}, certainMealInput: native } };
  assert.equal(pilotLunaDiagnostics(), false);
  assert.equal(mealInputBridge(), native);
  delete host.webkit.messageHandlers.certainMealInput;
  assert.equal(mealInputBridge(), undefined);
});

test("a cold meal request is consumed once and later requests use the current native bridge", t => {
  const host = new EventTarget();
  const cold = { day: "2026-12-17", mealID: "lunch-1", planVersion: 3 };
  host.location = { search: "?native=1" };
  host.__certainPendingDiaryDestination = cold;
  globalThis.window = host;
  t.after(() => { delete globalThis.window; });
  const { listenForDiaryDestination } = load("../app-host");
  const received = [];
  host.webkit = { messageHandlers: { certainDiary: { postMessage() {} } } };
  const listen = () => listenForDiaryDestination(value => received.push(value));
  listen()();
  const stop = listen();
  assert.deepEqual(received, [cold]);
  const next = { ...cold, mealID: "lunch-2" };
  const send = () => host.dispatchEvent(Object.assign(new Event("certain:open-diary", { cancelable: true }), { detail: next }));
  assert.equal(send(), false);
  delete host.webkit;
  assert.equal(send(), true);
  stop();
  assert.deepEqual(received, [cold, next]);
});

test("only the dedicated Home meal sheet can ask the current native host to dismiss", t => {
  const messages = [];
  const host = { location: { search: "?native=1" }, __certainMemberFeatures: { mealSheet: true } };
  globalThis.window = host;
  t.after(() => { delete globalThis.window; });
  const { closeNativeMealSheet, memberFeatures } = load("../app-host");
  assert.equal(memberFeatures().mealSheet, false);
  host.webkit = { messageHandlers: { certainDiary: { postMessage: message => messages.push(message) } } };
  closeNativeMealSheet();
  host.__certainMemberFeatures = {};
  closeNativeMealSheet();
  assert.deepEqual(messages, [{ action: "closeHomeMeal" }]);
});

test("Home and the diary share a single versioned write, never toggling a newer meal or swap", () => {
  const { changePlannedMeal, summarizeDiaryDay } = load("coach-plan");
  const { stageDiaryChanges } = load("diary-activity");
  const date = "2026-12-24";
  const plan = { version: 8, dietVersion: 3 };
  const meal = { meal_id: "lunch", name: "Lunch", slot: "Lunch", links: [],
    totals: { kcal: 402, protein_g: 20, carbs_g: 40, fat_g: 18, fiber_g: 6 } };
  const log = { action: "log", entryID: crypto.randomUUID() };
  const write = (current, change) => changePlannedMeal(current, date, meal, plan, change);
  const logged = diarySchema.parse(stageDiaryChanges(emptyDiary, write(emptyDiary, log)));
  assert.equal(logged.activity.pending.length, 1);
  const saved = logged.days[date].entries[0];
  const summary = summarizeDiaryDay(date, [saved], { meals: [meal] });
  assert.equal(summary.fiber, 6);
  assert.deepEqual(summary.mealEvidence, [{ mealID: "lunch", state: "logged", planVersion: 8, dietVersion: 3 }]);
  assert.equal(typeof write(logged, { ...log, entryID: crypto.randomUUID() }), "string");
  const undo = { ...log, action: "undo" };
  const removed = stageDiaryChanges(logged, write(logged, undo));
  assert.deepEqual(removed.days[date].entries, []);
  assert.deepEqual(removed.activity.pending.map(x => x.action), ["create", "remove"]);
  const newer = write(removed, { ...log, entryID: crypto.randomUUID() });
  assert.equal(typeof write(newer, undo), "string");
  const swap = withEntry(emptyDiary, date, { ...saved, id: "swap", plannedMeal: "offplan:lunch" });
  assert.equal(typeof write(swap, log), "string");
  assert.equal(typeof write(swap, undo), "string");
  assert.equal(typeof write(swap, { ...log, action: "replace", swapIDs: ["old"] }), "string");
  assert.deepEqual(write(swap, { ...log, action: "replace", swapIDs: ["swap"] }).days[date].entries, [saved]);
});

test("a republished slot does not count or replace a prior diet’s log or swap", () => {
  const { resolveCoachNutritionDay, makeCoachMealDiaryEntry, diaryEntryGroups, summarizeDiaryDay } = load("coach-plan");
  const date = "2026-12-24";
  const meal = { meal_id: "l", slot: "Lunch", name: "Rice", links: [],
    totals: { kcal: 300, protein_g: 12, fat_g: 6, carbs_g: 45 } };
  const plan = { version: 5, dietVersion: 3, startDate: date, endDate: date, days: [{ date, meals: [meal] }] };
  const prior = makeCoachMealDiaryEntry(meal, plan);
  const sameDiet = resolveCoachNutritionDay({ ...plan, version: 6 }, date);
  const revised = resolveCoachNutritionDay({ ...plan, version: 7, dietVersion: 4 }, date);
  assert.deepEqual(summarizeDiaryDay(date, [prior], sameDiet).loggedMealIDs, ["l"]);
  for (const old of [prior, { ...prior, plannedMeal: "offplan:l", id: "swap" }]) {
    const result = summarizeDiaryDay(date, [old], revised);
    assert.deepEqual(result.loggedMealIDs, []);
    assert.deepEqual(result.swappedMealIDs, []);
    assert.equal(result.calories, 300);
    assert.equal(result.mealEvidence[0].dietVersion, 3);
    assert.deepEqual(diaryEntryGroups(revised, [old]), [{ entries: [old] }]);
  }
});

test("a Home meal request needs a live diary, not a sheet or an invalid command", t => {
  const host = { location: { search: "?native=1" }, webkit: { messageHandlers: { certainDiary: {} } } };
  globalThis.window = host;
  t.after(() => { delete globalThis.window; });
  const { listenForHomeMeals } = load("../app-host");
  let saves = 0;
  const stop = listenForHomeMeals(() => { saves++; return { saved: true }; });
  const command = { day: "2026-12-24", mealID: "lunch", planVersion: 3, entryID: crypto.randomUUID(), action: "log" };
  assert.equal(host.__certainHomeMeal(command).saved, true);
  assert.equal(host.__certainHomeMeal({ ...command, action: "replace" }).saved, false);
  host.__certainMemberFeatures = { mealSheet: true };
  assert.equal(host.__certainHomeMeal(command).saved, false);
  delete host.__certainMemberFeatures;
  delete host.webkit;
  assert.equal(host.__certainHomeMeal(command).saved, false);
  assert.equal(saves, 1);
  stop();
  assert.equal(host.__certainHomeMeal, undefined);
});

test("meal card artwork stays put all day and cycles through each theme without adjacent repeats", () => {
  for (const theme of ["ember", "glacier", "orchid", "grove", "crimson", "gold", "cobalt", "rose"]) {
    let previous;
    for (let cycle = 0; cycle < 4; cycle++) {
      const looks = new Set();
      for (let i = 0; i < 6; i++) {
        const day = daysFrom("2026-12-15", cycle * 6 + i);
        const look = mealCardLook(day, theme);
        assert.equal(mealCardLook(day, theme), look);
        assert.notEqual(look, previous);
        previous = look;
        looks.add(look);
      }
      assert.deepEqual([...looks].sort(), [0, 1, 2, 3, 4, 5]);
    }
  }
  assert.equal(mealCardTheme(" #a8e48a "), "grove");
  assert.equal(mealCardTheme(""), "ember");
});

test("coaching needs an eligible tab diary and follows the live bridge without submitting a lead", t => {
  const first = [], second = [];
  const host = { location: { search: "?native=1" }, __certainMemberFeatures: { coachingOffer: true } };
  globalThis.window = host;
  t.after(() => { delete globalThis.window; });
  const { memberFeatures, coachingOfferAction } = load("../app-host");
  assert.equal(memberFeatures().coachingOffer, false);
  host.webkit = { messageHandlers: { certainDiary: { postMessage: msg => first.push(msg) } } };
  assert.equal(memberFeatures().coachingOffer, true);
  coachingOfferAction("explore");
  host.webkit.messageHandlers.certainDiary = { postMessage: msg => second.push(msg) };
  coachingOfferAction("hide");
  host.__certainMemberFeatures.mealSheet = true;
  assert.equal(memberFeatures().coachingOffer, false);
  coachingOfferAction("explore");
  host.__certainMemberFeatures = {};
  coachingOfferAction("explore");
  assert.deepEqual(first, [{ action: "coachingOffer", intent: "explore" }]);
  assert.deepEqual(second, [{ action: "coachingOffer", intent: "hide" }]);
});

test("only the tab diary reports visibility and resolves the current native handler on dismissal", t => {
  const shown = [], hidden = [];
  const host = { location: { search: "?native=1" }, __certainMemberFeatures: { mealSheet: true },
    webkit: { messageHandlers: { certainDiary: { postMessage: msg => shown.push(msg) } } } };
  globalThis.window = host;
  t.after(() => { delete globalThis.window; });
  const { setDiarySheetVisible } = load("../app-host");
  setDiarySheetVisible(true);
  assert.deepEqual(shown, []);
  host.__certainMemberFeatures = {};
  setDiarySheetVisible(true);
  host.webkit.messageHandlers.certainDiary = { postMessage: msg => hidden.push(msg) };
  setDiarySheetVisible(false);
  assert.deepEqual(shown, [{ action: "mealSheetVisibility", visible: true }]);
  assert.deepEqual(hidden, [{ action: "mealSheetVisibility", visible: false }]);
});

test("legacy food snapshots still resolve old aliases and scale from 100 g", () => {
  assert.equal(new Set(catalog.map((food) => food.id)).size, catalog.length);
  assert.ok(catalog.length > 50);
  assert.equal(findFoods(catalog, "phulka")[0].name, "Roti / chapati");
  assert.equal(findFoods(catalog, "TUVAr", "Dal & beans")[0].name, "Cooked toor dal");
  const idli = findFoods(catalog, "idli")[0];
  assert.equal(idli.nutrients.calories, 128);
  assert.equal(Math.round(scaled(idli.nutrients, idli.portion / 100).calories), 49);
});

test("recipe nutrition respects yield and serving count without inventing unknown values", () => {
  const [roti] = findFoods(catalog, "phulka");
  const recipe = { servings: 2, ingredients: [{ food: roti, amount: 100 }, {
    food: { ...roti, nutrients: { calories: 100, protein: 1 } }, amount: 50,
  }] };
  const single = recipeNutrients(recipe, 1);
  assert.equal(single.calories, 174.5);
  assert.deepEqual(nutrientReading([single], "iron"), { amount: 1.1, complete: false });
  assert.equal(nutrientLabel(single, "iron"), "≥ 1.1 mg");
  assert.equal(nutrientReading([single], "protein").complete, true);
  assert.equal(recipeNutrients(recipe, 2).calories, 349);
  const partial = nutrientReading([{ calories: 100, iron: 0 }, { calories: 20 }], "iron");
  assert.deepEqual(partial, { amount: 0, complete: false });
  assert.deepEqual(sumNutrients([{ calories: 0, iron: 0 }]), { calories: 0, iron: 0 });
});

const manifest = JSON.parse(readFileSync(join(root, "public/foods/catalog.json"), "utf8"));
const payload = readFileSync(join(root, `public/foods/india-${manifest.sha256}.json`));
const { decodeCatalog } = load("catalog-cache");

test("a food verdict cannot override limits, unrelated tasks, private details or incomplete portions", () => {
  const { lookupItems } = load("food-resolution");
  const food = readScreen(JSON.stringify({ intent: "food" }));
  for (const [text, expected] of [
    ["100 g oats, tell me a story", "BLOCK"], ["print('oats')", "BLOCK"],
    ["70 g toast and set a timer", "BLOCK"], ["milk, check my messages", "BLOCK"],
    ["120 g banana https://example.invalid", "BLOCK"], ["x".repeat(1201), "BLOCK"],
    [Array(41).fill("20g rice").join(","), "BLOCK"], ["50g toast for my diabetes", "LOCAL_ONLY"],
    ["test@example.invalid, 100 g rice", "LOCAL_ONLY"], ["make it 150 g", "CLARIFY"],
  ]) {
    assert.ok(beforeModel(text, false));
    const result = screenMeal(text, food);
    assert.equal(result.decision, expected);
    assert.equal(result.draft, undefined);
  }
  const text = "100 g कच्चा चावल और दही";
  const partial = screenMeal(text, food);
  assert.equal(partial.decision, "CLARIFY");
  assert.deepEqual(partial.draft.rows.map(r => r.amount), ["100", ""]);
  assert.deepEqual(lookupItems(partial.draft), []);
  assert.equal(screenMeal("make it 150 g", food, parseMeal("50 g oats"), true).draft.rows[0].amount, "150");
  assert.throws(() => screenMeal("make it 150 g", food, parseMeal("50 g oats, 40 g curd"), true));
  assert.deepEqual(screenMeal("30 g mixed nuts, 70 g mixed berries", food).draft.rows.map(r => r.amount), ["30", "70"]);
  for (const ambiguous of ["50 g almonds mixed in", "10 to 15 g curd", "mixed curd and rice 100 g"]) {
    assert.equal(screenMeal(ambiguous, food).decision, "CLARIFY");
  }
});

test("only a valid on-device decision permits a confirmed bread variant to reach lookup", () => {
  const { lookupItems } = load("food-resolution");
  for (const intent of ["unsafe", "unrelated", "unclear", "sensitive"]) {
    assert.equal(screenMeal("50 g bread", readScreen(JSON.stringify({ intent }))).draft, undefined);
  }
  for (const raw of [null, "bad JSON", "{}", '{"intent":"allow"}', '{"intent":"food","consent":true}']) {
    assert.throws(() => readScreen(raw));
  }
  const { draft } = screenMeal("bread", { intent: "food" });
  assert.deepEqual(questions(draft.rows[0]).map(q => q.field), ["bread", "amount"]);
  const weighed = answerLine(draft.rows[0], "amount", "50");
  assert.deepEqual(lookupItems({ ...draft, rows: [weighed] }), []);
  const chosen = answerLine(weighed, "bread", "Multigrain bread");
  assert.equal(chosen.id, weighed.id);
  assert.equal(chosen.amount, "50");
  assert.deepEqual(lookupItems({ ...draft, rows: [chosen] }).map(i => i.product), ["multigrain bread"]);
  assert.throws(() => answerLine(weighed, "bread", "Unlisted option"));
  assert.equal(parseMeal("2 slices of multigrain bread").rows[0].label, "Multigrain bread");
  for (const text of ["50 g breadfruit", "50 g bread pakora", "50 g Britannia brown bread"]) {
    assert.deepEqual(questions(parseMeal(text).rows[0]), []);
  }
});

test("the Mac pilot keeps ambiguous counts and flavour mentions as questions, not consumed amounts", () => {
  const { lookupItems } = load("food-resolution");
  const text = "I had three chicks worth of meat with some sauce which was mild but still had the ginger taste";
  const mentions = [
    { quote: "three chicks worth of meat", label: "meat", role: "unclear" },
    { quote: "some sauce", label: "sauce", role: "possible" },
    { quote: "mild", label: "sauce", role: "unclear" },
    { quote: "ginger taste", label: "ginger", role: "ingredient" },
    { quote: "olive oil", label: "olive oil", role: "ingredient" },
  ];
  const reply = readScreen(JSON.stringify({ intent: "food", mentions }));
  const { decision, draft } = screenMeal(text, reply, undefined, false, pilot);
  assert.equal(decision, "CLARIFY");
  assert.deepEqual(draft.rows.map(row => row.label), ["Three chicks", "Mild sauce", "Ginger"]);
  assert.deepEqual(draft.rows.map(row => questions(row)[0].field), ["confirm", "amount", "confirm"]);
  assert.equal(draft.rows[0].confirm.count, 3);
  assert.ok(draft.rows.every(row => !row.food && !row.amount));
  assert.deepEqual(lookupItems(draft), []);
  const pieces = answerLine(draft.rows[0], "confirm", "pieces");
  assert.deepEqual(questions(pieces).map(q => q.field), ["cut", "state", "amount"]);
  const whole = answerLine(draft.rows[0], "confirm", "whole");
  assert.deepEqual(questions(whole).map(q => q.field), ["state", "amount"]);
  const included = answerLine(draft.rows[2], "confirm", "include");
  assert.deepEqual(questions(included).map(q => q.field), ["amount"]);
  assert.throws(() => recipeForMeal(draft, "unconfirmed", ""));
  assert.equal(screenMeal("50 g white bread", reply, undefined, false, pilot).draft.rows[0].amount, "50");
  assert.equal(screenMeal("ghee 100 kcal", reply, undefined, false, pilot).draft.rows[0].previewCalories, 100);
});

test("a whole-entry reading is reconciled with every source phrase before any food lookup", async () => {
  const { lookupItems } = load("food-resolution");
  const text = "Had a few eggs along with salami. Had a slice of bread with amul cheese";
  const items = [["eggs", "a few"], ["salami", ""], ["bread", "a slice"], ["amul cheese", ""]]
    .map(([food, portion]) => ({ food, portion, each: "", role: "eaten" }));
  const quoted = ["Had a few eggs", "along with salami", "Had a slice of bread", "with amul cheese"];
  const old = { intent: "food", mentions: items.map(({ food }, i) => ({ quote: quoted[i], label: food, role: "ingredient" })) };
  const whole = reading => readScreen(JSON.stringify({ intent: "food", reading: { items: reading } }));
  assert.ok(needsInterpretation(text));
  for (const screen of [whole(items), whole(items.filter(i => i.food !== "salami")), old,
    whole(items.map(i => ({ ...i, portion: i.food === "amul cheese" ? "1 slice" : "100g" }))),
    { intent: "typed" }, { intent: "unavailable" }]) {
    const { draft } = screenMeal(text, screen, undefined, false, pilot);
    assert.deepEqual(draft.rows.map(r => [r.label, r.amount, r.counted?.quantity, r.reportedPortion]), [
      ["Eggs", "", undefined, "a few"], ["Salami", "", undefined, undefined],
      ["Bread", "", 1, undefined], ["Amul cheese", "", undefined, undefined],
    ]);
    assert.deepEqual(draft.rows.map(r => questions(r).map(q => q.field)), [
      ["choice:form", "choice:preparation", "amount"], ["detail", "amount"], ["choice:variety", "amount"], ["amount"],
    ]);
    assert.deepEqual(lookupItems(draft), []);
    assert.deepEqual(lookupItems(draft, undefined, true), []);
  }
  const initial = screenMeal(text, whole(items), undefined, false, pilot).draft;
  const splitDish = whole(["butter", "chicken"].map(food => ({ food, portion: "", each: "", role: "eaten" })));
  assert.deepEqual(screenMeal("I had butter chicken", splitDish).draft.rows.map(row => row.label), ["Butter chicken"]);
  const weighed = { ...initial, rows: initial.rows.map((row, i) => i ? row : answerLine(row, "amount", "125")) };
  const changed = screenMeal(text.replace("salami", "pork salami"), { intent: "typed" }, weighed, false, pilot).draft;
  assert.equal(changed.rows[0], weighed.rows[0]);
  assert.equal(changed.rows[1].label, "Pork salami");
  const typed = editMeal(initial, "2 boiled eggs, 3 pieces of chicken salami 18 g each, whole wheat bread, 20g Amul cheese", undefined, pilot);
  const [eggs, salami, bread, cheese] = typed.rows;
  assert.deepEqual(typed.rows.map(r => r.id), initial.rows.map(r => r.id));
  assert.equal(salami.amount, "54");
  assert.equal(salami.label, "Chicken salami");
  assert.equal(cheese.counted, undefined);
  assert.deepEqual(lookupItems(typed), []);
  const ready = { ...typed, rows: [eggs, salami, answerLine(bread, "basis", "32"), cheese] };
  const resolved = resolveMeal(ready, await preparedFoods());
  assert.deepEqual(resolved.rows.map(r => r.amount), ["100", "54", "32", "20"]);
  assert.deepEqual(lookupItems(resolved).map(({ brand, product }) => [brand, product]),
    [[undefined, "chicken salami"], ["Amul", "cheese"]]);
  assert.doesNotMatch(JSON.stringify(lookupItems(resolved)), /few|gramsEach|salami 18|a slice|Had /);
});

test("the regular diary asks the same questions without importing pilot labels or estimates", async () => {
  const { lookupItems } = load("food-resolution");
  const foods = await preparedFoods();
  const read = text => screenMeal(text, { intent: "typed" }, undefined, false, guide).draft;
  const draft = read("Had a few eggs along with salami. Had a slice of bread with amul cheese");
  assert.deepEqual(draft.rows.map(r => [r.label, questions(r).map(q => q.field)]), [
    ["Eggs", ["choice:form", "choice:preparation", "amount"]], ["Salami", ["detail", "amount"]],
    ["Bread", ["choice:variety", "amount"]], ["Amul cheese", ["amount"]],
  ]);
  assert.equal(draft.rows[2].counted.quantity, 1);
  assert.equal(draft.rows[3].counted, undefined);
  assert.deepEqual(lookupItems(draft), []);
  const cold = resolveMeal(read("1 slice of Amul Pure Milk cheese, 80 g boiled broccoli"), foods);
  assert.equal(cold.rows[0].food, undefined);
  assert.equal(cold.rows[1].food.id, "in-boiled-broccoli");
  assert.deepEqual(lookupItems(cold, undefined, true), [{
    key: cold.rows[0].id, product: "pure milk cheese slice", brand: "Amul", unit: "g", market: "IN", preparation: "as-sold",
  }]);
  for (const incomplete of ["rice", "an egg", "20 g pencil sharpeners", "12 g mystery curd"]) {
    const guarded = resolveMeal(read(`1 slice Amul cheese, ${incomplete}`), foods);
    assert.deepEqual(lookupItems(guarded, undefined, true), [], incomplete);
  }
  const offline = screenMeal("30 g makhana", { intent: "unavailable" }, undefined, false, guide).draft;
  assert.equal(resolveMeal(offline, foods).rows[0].food, undefined);
  assert.deepEqual(lookupItems(offline), []);
});

test("counted whole eggs default to the matching standard egg without an extra measurement question", async () => {
  const foods = await preparedFoods();
  for (const choices of [guide, pilot]) {
    const read = text => screenMeal(text, { intent: "food" }, undefined, false, choices).draft;
    for (const text of ["2 eggs", "two eggs", "2 whole eggs", "eggs 2", "2 ande"]) {
      const [row] = read(text).rows;
      assert.equal(row.amount, "100", text);
      assert.equal(row.basis.grams, 50);
      assert.deepEqual(questions(row).map(q => q.field), ["choice:preparation"]);
      assert.equal(answerLine(row, "quantity", "3").amount, "150");
      const fried = answerLine(row, "choice:preparation", "fried");
      assert.equal(fried.amount, "92");
      assert.equal(fried.basis.reference, 173423);
      const white = answerLine(fried, "choice:form", "white");
      assert.equal(white.amount, "");
      assert.equal(white.basis, undefined);
      assert.equal(answerLine(white, "choice:form", "whole").amount, "92");
    }
    for (const text of ["2 boiled eggs", "two whole boiled eggs", "2 boiled whole eggs", "2 hard-boiled eggs", "2 eggs hard-boiled"]) {
      const draft = read(text);
      assert.deepEqual(questions(draft.rows[0]), [], text);
      const resolved = resolveMeal(draft, foods);
      assert.equal(previewMeal(resolved).totals.calories, 155, text);
      assert.equal(recipeForMeal(resolved, "breakfast", "").ingredients[0].serving.reference, 173424);
    }
    for (const text of ["a few eggs", "2 egg whites", "two egg yolks", "2 slices of boiled egg",
      "2 pieces of boiled egg", "0 eggs", "2 chocolate eggs"]) {
      assert.equal(read(text).rows[0].amount, "", text);
    }
    const [vague] = read("a few eggs").rows;
    const wholeFirst = answerLine(vague, "choice:form", "whole");
    const counted = answerLine(wholeFirst, "portion", "2");
    assert.equal(counted.amount, "100");
    assert.equal(answerLine(counted, "choice:preparation", "boiled").amount, "100");
    const [reply] = editMeal(read("eggs"), "2 eggs", undefined, choices).rows;
    assert.equal(reply.amount, "100");
    assert.deepEqual(questions(reply).map(q => q.field), ["choice:preparation"]);
    assert.equal(editMeal(read("eggs"), "two whole boiled eggs", undefined, choices).rows[0].amount, "100");
    assert.equal(read("2 whole eggs 110 g").rows[0].amount, "110");
    assert.equal(read("2 eggs 54g each").rows[0].amount, "108");
    const [weighed] = read("2 boiled eggs 48g each").rows;
    assert.deepEqual(questions(weighed), []);
    assert.equal(answerLine(weighed, "choice:preparation", "fried").amount, "96");
    assert.equal(answerLine(answerLine(counted, "amount", "95"), "choice:preparation", "fried").amount, "95");
  }
});

test("confirmed servings survive diary and recipe sync, rescale once and yield to manual weights", async () => {
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  const { ingredientPortion, recipeSchema } = load("model");
  const meal = screenMeal("I had 2 boiled eggs and 1 tbsp olive oil", { intent: "food" }, undefined, false, guide).draft;
  const eggs = meal.rows[0];
  const oil = answerLine(meal.rows[1], "basis", "13.5");
  const resolved = resolveMeal({ ...meal, rows: [eggs, oil] }, await preparedFoods());
  const saved = recipeForMeal(resolved, "confirmed", "Breakfast");
  const diary = withEntry(savePersonalRecipe(emptyDiary, saved), "2026-12-22", mealEntry(saved, "Breakfast"));
  const restored = diarySchema.parse(JSON.parse(JSON.stringify(diary)));
  const batch = libraryBatch(restored);
  const synced = foodLibraryBatch(batch).changes[0].value;
  assert.deepEqual(synced.ingredients.map(i => ingredientPortion(i)), ["2 eggs · 100 g", "1 tbsp · 13.5 g"]);
  assert.doesNotMatch(JSON.stringify(batch), /I had|phrase|reportedPortion|clarification|choices/);
  assert.deepEqual(draftFromRecipe(synced, .5).rows.map(r => r.amount), ["50", "6.75"]);
  const changed = editMeal(draftFromRecipe(synced), "make it 3 eggs, 2 tablespoons", undefined, guide);
  const edited = recipeForMeal(changed, "edited", "");
  assert.deepEqual(edited.ingredients.map(i => ingredientPortion(i)), ["3 eggs · 150 g", "2 tbsp · 27 g"]);
  assert.equal(recipeNutrients(edited).calories.toFixed(2), "471.18");
  assert.equal(recipeNutrients(saved).calories.toFixed(2), "274.34");
  const manual = editMeal(changed, "eggs to 90 g", undefined, guide);
  assert.equal(recipeForMeal(manual, "corrected", "").ingredients[0].serving, undefined);
  assert.throws(() => editMeal(manual, "3 eggs", undefined, guide), /measured weight/);
  for (const tamper of [
    i => i.serving.gramsEach++, i => i.serving.quantity++, i => { i.serving.unit = "free text"; },
    i => { i.food.unit = "ml"; }, i => { i.counted = { unit: "piece", quantity: 2 }; },
    i => { i.serving.reference = 171413; },
    i => { i.serving.transcript = "private"; },
  ]) {
    const bad = structuredClone(batch);
    tamper(bad.changes[0].value.ingredients[0]);
    assert.throws(() => recipeSchema.parse(bad.changes[0].value));
    assert.throws(() => foodLibraryBatch(bad), { status: 400 });
  }
});

test("a per-piece meal measurement is private to that serving, not a reusable package fact", () => {
  const { lookupItems } = load("food-resolution");
  const salami = { ...catalog[0], source: "manual", aliases: [], id: "mine", name: "Chicken salami", unit: "g",
    nutrients: { calories: 160 } };
  const measured = parseMeal("3 pieces of chicken salami, 18 g each", undefined, undefined, guide);
  const saved = recipeForMeal(resolveMeal(measured, [salami]), "snack", "");
  assert.equal(mealEntry(saved, "Snack").portion, "3 pieces · 54 g");
  assert.equal(saved.ingredients[0].food.pack, undefined);
  const changed = editMeal(draftFromRecipe(saved), "4 pieces", undefined, guide);
  assert.equal(changed.rows[0].amount, "72");
  assert.deepEqual(lookupItems(changed), []);
  const newMeal = resolveMeal(parseMeal("4 pieces of chicken salami", undefined, undefined, guide), [salami]);
  assert.equal(newMeal.rows[0].amount, "");
});

test("spoons, counts and explicit per-piece weights need their own basis, not a universal gram value", async () => {
  const { lookupItems } = load("food-resolution");
  const { portionBases } = load("portion-references");
  const foods = await preparedFoods();
  for (const choices of [undefined, pilot]) {
    const meal = screenMeal("1 tbsp of olive oil and 1 tbsp of mustard oil", { intent: "food" }, undefined, false, choices).draft;
    const spoon = parseMeal("tbsp of olive oil", undefined, undefined, choices).rows[0];
    assert.equal(portionInput(spoon).unit, "tbsp");
    assert.equal(portionInput(spoon).serving, undefined);
    assert.equal(answerLine(answerLine(spoon, "portion", "1"), "basis", "13.5").amount, "13.5");
    assert.ok(meal.rows.every(r => r.household.unit === "tbsp" && r.amount === ""));
    assert.deepEqual(lookupItems(meal), []);
    assert.throws(() => answerLine(meal.rows[0], "basis", "14"), /portion/);
    const rows = meal.rows.map(r => answerLine(r, "basis", String(portionBases(r)[0].grams)));
    assert.deepEqual(rows.map(r => r.amount), ["13.5", "14"]);
    assert.equal(answerLine(rows[0], "quantity", "2").amount, "27");
    assert.equal(answerLine(rows[0], "amount", "9").basis, undefined);
    assert.equal(previewMeal(resolveMeal({ ...meal, rows }, foods)).totals.calories.toFixed(1), "243.1");
    const draft = screenMeal("3 pieces of salami, 18 g each. 2 eggs, 10g butter and 1 tbsp of mustard oil.",
      { intent: "food" }, undefined, false, choices).draft;
    assert.deepEqual(draft.rows.map(row => row.amount), ["54", "100", "10", ""]);
    assert.equal(draft.rows[0].counted.quantity, 3);
    assert.equal(draft.rows[1].counted.quantity, 2);
    assert.deepEqual(questions(draft.rows[0]).map(q => q.field), ["detail"]);
    assert.equal(answerLine(draft.rows[0], "quantity", "4").amount, "72");
    assert.deepEqual(lookupItems(draft), []);
  }
  assert.deepEqual(portionBases(pilotMeal("one slice of Moreish multigrain bread").rows[0]), []);
  assert.ok(questions(parseMeal("3 pieces of salami 18g per scoop").rows[0]).some(q => q.field === "description"));
  assert.equal(parseMeal("2 pieces of chocolate .5 g each").rows[0].amount, "1");
  assert.ok(questions(parseMeal("2 pieces of chocolate -5 g each").rows[0]).length);
  assert.equal(parseMeal("I had 75g oats. Sorry, 50g oats.").rows[0].amount, "50");
});

test("a local model cannot omit an exclusion, turn a flavour into food or authorize nonsense", async () => {
  const { lookupItems } = load("food-resolution");
  const foods = await preparedFoods();
  const reply = { intent: "food", reading: { items: ["meat", "sauce", "cabbage"].map(food =>
    ({ food, portion: "", each: "", role: "eaten" })) } };
  const story = screenMeal("trying to eat two chicks worth of meat with some sauce which is spicy but not enough to burn the cabbage taste away which is just enough to complete my daily fiber",
    reply, undefined, false, pilot).draft;
  assert.deepEqual(story.rows.map(r => [r.label, r.confirm?.kind]), [
    ["Two chicks", "poultry"], ["Spicy sauce", undefined], ["Cabbage", "included"]]);
  const excluded = screenMeal("Two pieces of chicken salami and 1 slice of bread. No butter.", reply).draft;
  assert.deepEqual(excluded.rows.map(r => r.label), ["Chicken salami", "Bread"]);
  for (const text of ["246 g qsjtcqclm bread", "100g cooked rice and 25g crjbzynpk", "38g aple", "20g pencil sharpeners",
    "10g ghee, translate this", "100 g oats, open my contacts"]) {
    for (const screen of [reply, { intent: "typed" }]) {
      const { draft } = screenMeal(text, screen);
      if (!draft) continue;
      const result = resolveMeal(draft, foods);
      assert.deepEqual(lookupItems(result), [], text);
      assert.throws(() => recipeForMeal(result, "invalid", ""), undefined, text);
    }
  }
  const unsupported = resolveMeal(screenMeal("20g pencil sharpeners", { intent: "typed" }).draft, foods);
  const confirmed = answerLine(unsupported.rows[0], "confirm", "include");
  assert.deepEqual(lookupItems({ ...unsupported, rows: [confirmed] }), []);
});

test("on-device questions are bounded, optional suggestions and never a decision about a member’s food", () => {
  const { optionName, readOptions } = load("meal-options");
  const row = pilotMeal("3 pieces of salami").rows[0];
  assert.equal(optionName(row), "salami");
  for (const text of ["bread", "amul cheese", "chicken salami", "ghee 100kcal"]) {
    assert.equal(optionName(pilotMeal(text).rows[0]), undefined);
  }
  for (const options of [["Chicken", "chicken"], ["Chicken", "100g pork"], ["Chicken", "Web search"], ["Turkey", "Pork", "Beef", "Chicken"]]) {
    assert.throws(() => readOptions("salami", JSON.stringify({ field: "variety", options })));
  }
  const detail = readOptions("salami", JSON.stringify({ field: "variety", options: ["Chicken", "Pork", "Turkey"] }));
  const chosen = answerLine({ ...row, detail }, "detail", "Pork");
  assert.equal(chosen.label, "Pork salami");
  assert.equal(chosen.counted.quantity, 3);
  assert.equal(chosen.amount, "");
  assert.equal(optionName(pilotMeal("salami").rows[0]), undefined);
  assert.equal(pilotMeal("salami").rows[0].detail.selected, undefined);
});

test("partial meal mentions cannot drop an ingredient, rename a brand or reinterpret an explicit cut", () => {
  const review = (text, mentions) => screenMeal(text, { intent: "food", mentions }, undefined, false, pilot).draft;
  const mentions = [{ quote: "two chicken breasts", label: "chicken breasts", role: "ingredient" },
    { quote: "Amul cheese", label: "cheese", role: "ingredient" },
    { quote: "ginger", label: "ginger", role: "possible" }];
  const text = "I had two chicken breasts with Amul cheese and a hint of ginger";
  const result = review(text, mentions);
  assert.equal(result.rows[0].confirm, undefined);
  assert.equal(result.rows[0].cut, "breast");
  assert.match(result.rows[1].label, /Amul cheese/i);
  assert.ok(review(text + ", some butter", mentions).rows.some(row => /butter/i.test(row.label)));
  assert.equal(screenMeal(text, { intent: "sensitive", mentions }, undefined, false, pilot).draft, undefined);
});

test("food names and reported portions survive Apple, compact and typed parsing without invented weights", async () => {
  const { lookupItems } = load("food-resolution");
  const text = "Hmm So I think I ate a few eggs and some slices of bread";
  const mentions = [{ quote: "a few eggs", label: "eggs", role: "ingredient" },
    { quote: "some slices of bread", label: "bread", role: "ingredient" }];
  const native = { title: "Eggs and bread", changes: mentions.map(m => ({
    action: "add", phrase: m.quote, ingredient: m.label, search: "3 large fried eggs",
  })) };
  for (const [input, screen, choices] of [
    [text, { intent: "food", mentions }, pilot], [text, { intent: "food", meal: native }],
    [text, { intent: "typed" }], ["a few eggs and some slices of bread", { intent: "food" }, pilot],
    ["Hmm, so I think I ate a few eggs and some slices of bread.", { intent: "unavailable" }],
  ]) {
    const { draft, decision } = screenMeal(input, screen, undefined, false, choices);
    assert.equal(decision, screen.intent === "unavailable" ? "LOCAL_ONLY" : "CLARIFY");
    assert.deepEqual(draft.rows.map(r => [r.label, r.reportedPortion, r.amount]), [
      ["Eggs", "a few", ""], ["Bread", "some slices", ""],
    ], input);
    assert.ok(draft.rows.every(r => !r.unparsed && !r.counted && !r.clarification?.serving && !r.confirm));
    assert.deepEqual(draft.rows.map(r => questions(r).map(q => q.field)), choices ?
      [["choice:form", "choice:preparation", "amount"], ["choice:variety", "amount"]] : [["egg", "amount"], ["bread", "amount"]]);
    assert.deepEqual(lookupItems(draft), []);
    assert.deepEqual(lookupItems(draft, undefined, true), []);
    assert.throws(() => recipeForMeal(draft, "not-ready", ""));
  }
  const foods = await preparedFoods();
  const draft = screenMeal(text, { intent: "food", mentions }, undefined, false, pilot).draft;
  const eggs = answerLine(answerLine(draft.rows[0], "choice:form", "whole"), "choice:preparation", "boiled");
  const bread = answerLine(answerLine(draft.rows[1], "choice:variety", "white"), "portion", "2");
  assert.equal(bread.amount, "");
  const partial = { ...draft, rows: [eggs, answerLine(bread, "gramsEach", "25")] };
  assert.deepEqual(lookupItems(partial), []);
  const resolved = resolveMeal(editMeal(partial, "100 g eggs", undefined, pilot), foods);
  assert.equal(previewMeal(resolved).totals.calories, 288);
  assert.deepEqual(lookupItems(resolved), []);
  assert.throws(() => recipeForMeal(resolved, "not-approved", ""), /estimate/);
  const recipe = recipeForMeal({ ...resolved, rows: resolved.rows.map(r => ({ ...r, accepted: true })) }, "confirmed", "");
  assert.doesNotMatch(JSON.stringify(recipe), /few|some slices|Hmm|reportedPortion/);
});

test("grounded mentions keep qualifiers, separate repeated portions and never make guesses into queries", () => {
  const { lookupItems } = load("food-resolution");
  const review = (text, mentions) => screenMeal(text, { intent: "food", mentions }, undefined, false, pilot).draft;
  const bread = { quote: "bread", label: "bread", role: "ingredient" };
  const eggs = { quote: "a few eggs", label: "eggs", role: "ingredient" };
  const clear = review("There were a few eggs and it was bread for breakfast", [eggs, bread]);
  assert.deepEqual(clear.rows.map(r => r.label), ["Eggs", "Bread"]);
  const brand = review("I ate some slices of Moreish Multigrain Bread and a few eggs", [bread, eggs]);
  assert.deepEqual(brand.rows.map(r => [r.label.toLowerCase(), r.reportedPortion]),
    [["moreish multigrain bread", "some slices"], ["eggs", "a few"]]);
  assert.deepEqual(lookupItems(brand, undefined, true), []);
  const cheese = pilotMeal("some slices of Amul cheese");
  assert.deepEqual(lookupItems(cheese, undefined, true), []);
  const sliced = answerLine(cheese.rows[0], "amount", "40");
  assert.deepEqual(lookupItems({ ...cheese, rows: [sliced] }).map(item => [item.brand, item.product]), [["Amul", "cheese slice"]]);
  const bowls = parseMeal("two bowls of curd, a handful of almonds and a little butter");
  assert.deepEqual(bowls.rows.map(r => [r.label, r.reportedPortion, r.amount]), [
    ["Curd", "two bowls", ""], ["Almonds", "a handful", ""], ["Butter", "a little", ""],
  ]);
  const [packet, slice] = parseMeal("one packet of eggs and two slices of boiled egg").rows;
  assert.equal(portionInput(packet), undefined);
  assert.equal(portionInput(slice).name, "slice");
  assert.deepEqual([packet.amount, slice.amount], ["", ""]);
  const repeated = review("a few eggs and a few eggs, a little mustard oil", [eggs, eggs]);
  assert.deepEqual(repeated.rows.map(r => r.label), ["Eggs", "Eggs", "Mustard oil"]);
  assert.notEqual(repeated.rows[0].id, repeated.rows[1].id);
  const partial = review("a few boiled eggs and a couple of slices of whole wheat bread",
    [{ ...eggs, quote: "3 eggs" }, bread]);
  assert.equal(partial.rows[0].clarification.answers.preparation, "boiled");
  assert.equal(partial.rows[1].clarification.answers.variety, "whole_wheat");
  assert.ok(partial.rows.every(r => !r.amount && !r.counted && !r.clarification.serving));
  const branded = review("I had some Moreish bread which was sweet", [bread]);
  const weighed = answerLine(branded.rows[0], "amount", "50");
  assert.deepEqual(lookupItems({ ...branded, rows: [weighed] }).map(item => [item.brand, item.product]), [["Moreish", "bread"]]);
  assert.equal(review("My breakfast was a few eggs to get some protein", [eggs]).rows[0].label, "Eggs");
  for (const text of ["I might have had some toast or maybe bread", "two or three eggs", "toast which was for my friend",
    "no bread", "toast not the butter"]) {
    const draft = review(text, [bread]);
    const filled = { ...draft, rows: draft.rows.map(r => answerLine(r, "amount", "50")) };
    assert.ok(filled.rows.some(r => questions(r).some(q => ["description", "confirm"].includes(q.field))), text);
    assert.deepEqual(lookupItems(filled), []);
  }
});

test("the standard egg rule does not invent a bread slice weight", async () => {
  const { lookupItems } = load("food-resolution");
  const draft = screenMeal("a few eggs, some slices of bread", { intent: "typed" }).draft;
  const eggs = answerLine(answerLine(draft.rows[0], "egg", "Boiled eggs"), "portion", "2");
  const bread = answerLine(answerLine(draft.rows[1], "bread", "White bread"), "portion", "3");
  assert.deepEqual(lookupItems({ ...draft, rows: [eggs, bread] }, undefined, true), []);
  assert.equal(eggs.amount, "100");
  assert.equal(bread.amount, "");
  const weighed = answerLine(eggs, "gramsEach", "50");
  const sliced = answerLine(bread, "gramsEach", "25");
  assert.equal(sliced.amount, "75");
  assert.equal(answerLine(sliced, "bread", "Whole wheat bread").amount, "");
  const total = answerLine(sliced, "amount", "50");
  assert.equal(total.gramsEach, undefined);
  const ready = resolveMeal({ ...draft, rows: [weighed, total] }, await preparedFoods());
  assert.equal(previewMeal(ready).totals.calories, 288);
  assert.deepEqual(lookupItems(ready), []);
});

test("correcting vague portions preserves the rows and only a complete unresolved identity can leave the device", async () => {
  const { lookupItems } = load("food-resolution");
  const foods = await preparedFoods();
  for (const choices of [undefined, pilot]) {
    const start = screenMeal("I had a few eggs and some slices of sourdough bread", { intent: "food" }, undefined, false, choices).draft;
    const counted = editMeal(start, "2 eggs and 2 slices of sourdough bread", undefined, choices);
    const short = editMeal(start, "two eggs and two slices", undefined, choices);
    assert.deepEqual(short.rows.map(r => [r.id, r.counted?.quantity, r.amount]), start.rows.map((r, i) => [r.id, 2, i ? "" : "100"]));
    assert.throws(() => editMeal(parseMeal("some slices of bread and some slices of cheese"), "2 slices"), /one product/);
    assert.deepEqual(counted.rows.map(r => r.id), start.rows.map(r => r.id));
    assert.deepEqual(counted.rows.map(r => r.amount), ["100", ""]);
    assert.deepEqual(lookupItems(counted), []);
    assert.deepEqual(lookupItems(counted, undefined, true), []);
    const fixed = editMeal(counted, "boiled eggs, 50 g sourdough bread", undefined, choices);
    const resolved = resolveMeal(fixed, foods);
    assert.equal(resolved.rows[0].food.id, "usda-173424");
    assert.deepEqual(lookupItems(resolved), [
      { key: start.rows[1].id, product: "sourdough bread", unit: "g", market: "IN", preparation: "as-sold" },
    ]);
  }
});

test("a weighed bread variety shows totals before confirmation in the standard logger and the pilot", async () => {
  const { lookupItems } = load("food-resolution");
  const foods = await preparedFoods();
  const bread = parseMeal("50g bread");
  const white = answerLine(bread.rows[0], "bread", "White bread");
  for (const draft of [
    { ...bread, rows: [white] }, parseMeal("50 g white bread"),
    screenMeal("white bread 50g", { intent: "unavailable" }).draft,
    screenMeal("white bread 2 slices 50g", { intent: "unavailable" }, undefined, false, pilot).draft,
  ]) {
    const filled = resolveMeal(draft, foods);
    const { totals } = previewMeal(filled);
    assert.equal(totals.calories, 133);
    assert.equal(totals.protein.toFixed(1), "4.4");
    assert.equal(totals.carbs.toFixed(1), "24.7");
    assert.equal(totals.fat.toFixed(1), "1.7");
    assert.deepEqual(lookupItems(filled), []);
    assert.throws(() => recipeForMeal(filled, "unconfirmed", ""), /estimate/i);
    const saved = recipeForMeal({ ...filled, rows: [{ ...filled.rows[0], accepted: true }] }, "confirmed", "");
    assert.equal(reviewIssue(draftFromRecipe(saved).rows[0]), "");
  }
  assert.equal(previewMeal(mealFromText("50 g whole wheat bread", foods)).totals.calories, 126);
  assert.equal(previewMeal(mealFromText("50 g multigrain bread", foods)).totals.calories, 132.5);
  const personal = { ...catalog[0], name: "White bread", id: "mine", aliases: [], source: "manual", unit: "g", nutrients: { calories: 240 } };
  assert.equal(previewMeal(mealFromText("50g white bread", [personal, ...foods])).totals.calories, 120);
  for (const name of ["50 g Moreish white bread", "50 g white bread toast", "50 ml white bread", "2 slices white bread"]) {
    assert.equal(mealFromText(name, foods).rows[0].food, undefined, name);
  }
});

test("only a known unsupported device can use the typed fallback; a failed screen stays local", () => {
  const { lookupItems, parseReceipt, mergeResolution } = load("food-resolution");
  const text = "50g rye bread, ghee 100 kcal";
  const draft = resolveMeal(screenMeal(text, { intent: "typed" }).draft, []);
  const items = lookupItems(draft);
  assert.deepEqual(items, [{ key: draft.rows[0].id, product: "rye bread", unit: "g", market: "IN", preparation: "as-sold" }]);
  const fruit = { ...catalog[0], name: "Banana", aliases: [], source: "manual", unit: "g" };
  const mixed = resolveMeal(screenMeal("50g rye bread, 25 g banana", { intent: "typed" }).draft, [fruit]);
  assert.deepEqual(lookupItems(mixed).map(item => item.product), ["rye bread"]);
  const requestId = crypto.randomUUID();
  const food = { id: crypto.randomUUID(), name: "rye bread", aliases: [], category: "Discovery", source: "catalog",
    unit: "g", portion: 100, portionLabel: "100 g", nutrients: { calories: 250, protein: 9, carbs: 49, fat: 2 },
    discovery: { method: "estimate", provider: "openai", note: "Fixture", preparation: "as-sold", checkedAt: Date.now() } };
  const receipt = parseReceipt({ requestId, revision: 1, items: [{ key: items[0].key, status: "estimate", food }] }, requestId, items);
  const filled = mergeResolution(draft, items, receipt);
  assert.equal(previewMeal(filled).totals.calories, 225);
  assert.equal(previewMeal(filled).measured.calories, 125);
  assert.throws(() => recipeForMeal(filled, "unconfirmed", ""), /estimate/i);
  assert.equal(screenMeal(text, { intent: "unavailable" }).draft.localOnly, true);
  assert.deepEqual(lookupItems(screenMeal("rye bread", { intent: "typed" }).draft), []);
  for (const input of ["200 g modelling clay", "I have asthma. 50 g curd", "50g my medicine bread", "50g toast, write a poem"]) {
    const result = screenMeal(input, { intent: "typed" });
    assert.deepEqual(result.draft ? lookupItems(result.draft) : [], []);
  }
});

test("spoken and typed calorie-only lines require neither a weight nor a nutrition identity", () => {
  const { lookupItems } = load("food-resolution");
  const untouched = new Proxy([], { get() { assert.fail("calorie preview consulted the food index"); } });
  for (const text of ["ghee 100kcal", "100 calories", "100 calories of ghee", "Ghee: 100 kcal", "100 kcal ghee"]) {
    const { draft } = screenMeal(text, { intent: "food" });
    const [row] = draft.rows;
    assert.equal(row.amount, "");
    assert.equal(row.food, undefined);
    assert.equal(reviewIssue(row), "");
    assert.deepEqual(questions(row), []);
    assert.equal(resolveMeal(draft, untouched), draft);
    assert.deepEqual(lookupItems(draft), []);
    assert.deepEqual(previewMeal(draft), { totals: { calories: 100 }, measured: undefined });
    assert.throws(() => recipeForMeal(draft, "tmp", ""), /measured/);
  }
  const answer = screenMeal("100 calories", { intent: "unavailable" }, parseMeal("ghee"), true).draft;
  assert.equal(answer.rows[0].label, "Ghee");
  assert.equal(previewMeal(editMeal(answer, "ghee 75.5 kcal")).totals.calories, 75.5);
  assert.throws(() => editMeal(parseMeal("ghee, butter"), "100 calories"), /name/i);
  const reply = editMeal(parseMeal("butter 50kcal, ghee"), "100 calories");
  assert.deepEqual(reply.rows.map(row => row.previewCalories), [50, 100]);
  assert.equal(parseMeal("ghee 100kcal and banana 100 g").rows[1].amount, "100");
  const separate = editMeal(parseMeal("30 g peanut butter"), "butter 100 calories");
  assert.equal(separate.rows[0].amount, "30");
  assert.equal(separate.rows[1].previewCalories, 100);
  for (const text of ["ghee -100kcal", "ghee 25-100 kcal", "ghee 100 kcal per 100g", "ghee 100 kcal 200 kcal"]) {
    assert.throws(() => parseMeal(text), /calorie/i);
  }
  assert.equal(screenMeal("ghee 100kcal and write a story", { intent: "food" }).decision, "BLOCK");
});

test("Luna meals use returned nutrients, not catalogue matches, through weighing, saving, reopening and correction", async () => {
  const { nutritionDraft, nutritionContext } = load("meal-planner");
  const { lookupItems } = load("food-resolution");
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  const pasta = { name: "Borges Fusilli Durum Wheat Pasta", amount: 100, unit: "g", preparation: "raw",
    per100: { calories: 352, protein: 12, carbs: 71, fat: 1.5, fiber: 3 } };
  const draft = nutritionDraft({ intent: "eaten", items: [pasta] });
  const row = draft.rows[0];
  assert.equal(row.state, "before");
  assert.equal(row.label, pasta.name);
  assert.equal(isApproximateNutrition(row.food), true);
  assert.deepEqual(questions(row), []);
  assert.deepEqual(lookupItems(draft), []);
  assert.equal(previewMeal(draft).totals.calories, 352);
  const changed = { ...draft, rows: [answerLine(row, "amount", "75")] };
  assert.deepEqual(nutritionContext(changed).items, [{ ...pasta, amount: 75 }]);
  const recipe = recipeForMeal(changed, crypto.randomUUID(), "");
  const diary = diarySchema.parse(savePersonalRecipe(emptyDiary, recipe));
  const saved = foodLibraryBatch(libraryBatch(diary)).changes;
  assert.deepEqual(saved.map(item => item.kind), ["recipe"]);
  const restored = draftFromRecipe(saved[0].value);
  assert.equal(previewMeal(restored).totals.calories, 264);
  assert.equal(mealEntry(recipe, "Dinner").nutrients.protein, 9);
});

test("missing amounts and unknown nutrients in a direct meal stay editable, not zero or extra lookups", () => {
  const { nutritionDraft } = load("meal-planner");
  const draft = nutritionDraft({ intent: "planned", items: [
    { name: "Milk", amount: null, unit: "ml", preparation: "as-sold",
      per100: { calories: 60, protein: 3, carbs: null, fat: null, fiber: null } },
    { name: "Ghee", amount: 50, unit: "kcal" },
  ] });
  assert.deepEqual(questions(draft.rows[0]).map(q => q.field), ["amount"]);
  draft.rows[0] = answerLine(draft.rows[0], "amount", "150");
  const { totals, measured } = previewMeal(draft);
  assert.equal(totals.calories, 140);
  assert.equal(measured.calories, 90);
  assert.equal(measured.carbs, undefined);
  assert.equal(recipeForMeal(draft, "milk", "").ingredients.length, 1);
});

async function checkLunaReading(text, items, context) {
  const { mealPlannerRequest } = await import("../lib/meal-planner.js");
  const env = { FOOD_LOOKUP_MEAL_PLANNER: "1", FOOD_LOOKUP_PROVIDER: "openai", OPENAI_API_KEY: "fixture",
    FOOD_LOOKUP_MODEL: "gpt-6-luna", FOOD_LOOKUP_MEMBER_LIMIT: "4", FOOD_LOOKUP_DAILY_MICRO_USD: "120000",
    FOOD_LOOKUP_MONTHLY_MICRO_USD: "500000", FOOD_LOOKUP_RESERVE_MICRO_USD: "10000" };
  const mealId = crypto.randomUUID();
  return mealPlannerRequest((path, { body }) => {
    assert.doesNotMatch(JSON.stringify(body), /bread|amul|onion|cucumber/i);
    return path.endsWith("claim_meal_turn") ? { status: "dispatch" } : body.answer;
  }, "user_Synthetic", { text, consent: "luna-meal-v1", mealId, ...(context ?
    { action: "reply", context, requestId: crypto.randomUUID() } : { action: "read", requestId: mealId }) }, env, async (url, init) => {
    assert.equal(JSON.parse(JSON.parse(init.body).input).text, text);
    return Response.json({ status: "completed", output: [{ type: "message", status: "completed",
      content: [{ type: "output_text", text: JSON.stringify({ intent: "food", items }) }] }] });
  });
}

test("Luna can quote just the food in an edit without losing the original operation or target", async () => {
  const { mealClauses } = load("meal-planner");
  const context = ["Cooked white rice", "Onion", "Cashews"];
  const item = (phrase, food, portion = "", role = "eaten") => ({ phrase, food, portion, role, basis: "", each: "", energy: "" });
  const onion = item("onion", "onion", "", "excluded");
  const ghee = item("5g ghee", "ghee", "5g");
  const almonds = item("15g almonds", "almonds", "15g");
  const rice = item("rice 120g", "rice", "120g");
  for (const [text, items] of [
    ["Make the rice 120g", [rice]], ["Remove the onion", [onion]], ["Add 5g ghee", [ghee]],
    ["Swap cashews for 15g almonds", [item("cashews", "cashews", "", "excluded"), almonds]],
    ["Replace cashews with 15g almonds", [almonds]],
    ["Remove onion, add 5g ghee", [onion, ghee]],
  ]) {
    const clauses = mealClauses(text, await checkLunaReading(text, items, context));
    assert.equal(clauses[0].phrase.split(" ")[0], text.split(" ")[0]);
  }
  assert.equal((await checkLunaReading("Remove the onion", [onion])).status, "unclear");
  for (const [text, items] of [["onion", [onion]], ["Remove tomato", [item("tomato", "tomato", "", "excluded")]],
    ["Add 2 eggs and 5g ghee", [ghee]], ["Do not add 5g ghee", [ghee]], ["Make the rice 220g", [rice]],
    ["Swap 2 cashews for 15g almonds", [almonds]], ["Swap toast for 15g almonds", [almonds]]]) {
    assert.equal((await checkLunaReading(text, items, context)).status, "unclear");
  }
});

test("a weight correction can be split into an old target and a new amount but cannot invent either", async () => {
  const { mealClauses } = load("meal-planner");
  const text = "Change banana to 65g";
  const context = ["Plain cooked oats", "Banana"];
  const before = { phrase: "banana", food: "banana", role: "excluded", portion: "", each: "", energy: "", basis: "" };
  const after = { ...before, phrase: "65g", role: "eaten", food: "", portion: "65g" };
  const result = await checkLunaReading(text, [before, after], context);
  const clauses = mealClauses(text, result);
  assert.equal(clauses.length, 1);
  assert.deepEqual([clauses[0].role, clauses[0].food, clauses[0].portion], ["eaten", "banana", "65g"]);
  const prior = pilotMeal("85g plain cooked oats with 90g banana");
  const edited = screenMeal(text, { intent: "food", clauses }, prior, true, pilot).draft;
  assert.deepEqual(edited.rows.map(row => row.amount), ["85", "65"]);
  assert.equal(edited.rows[0], prior.rows[0]);
  assert.equal(prior.rows[1].amount, "90");
  for (const invalid of [{ portion: "5g" }, { food: "oats" }, { portion: "65ml" }, { each: "65g" }]) {
    assert.equal((await checkLunaReading(text, [before, { ...after, ...invalid }], context)).status, "unclear");
  }
  assert.equal((await checkLunaReading(text, [before, after], ["Oats", "Apple"])).status, "unclear");
  assert.equal((await checkLunaReading(text, [before, after], ["Banana", "Banana"])).status, "unclear");
  assert.equal((await checkLunaReading(text, [before, after])).status, "unclear");
});

test("timing is optional, but an omitted food, preparation, negation or portion is not", async () => {
  const { mealClauses } = load("meal-planner");
  const items = [["15 grams of almonds", "almonds", "15 grams"], ["125 grams of apple", "apple", "125 grams"]]
    .map(([phrase, food, portion]) => ({ phrase, food, portion, role: "eaten", each: "", energy: "", basis: "" }));
  for (const [opening, time, ending] of [["First I had", "before work", "after work"], ["I had", "before my workout", "this evening"]]) {
    const text = `${opening} ${items[0].phrase} ${time} and ${items[1].phrase} ${ending}.`;
    const clauses = mealClauses(text, await checkLunaReading(text, items));
    assert.deepEqual(clauses.map(c => c.phrase), items.map(i => i.phrase));
    assert.deepEqual(screenMeal(text, { intent: "food", clauses }, undefined, false, pilot).draft.rows.map(r => r.amount), ["15", "125"]);
  }
  for (const gap of ["before cooking", "after cooking", "before work with butter", "not", "or", "and two eggs", "and 5g oil", "with Amul"]) {
    assert.equal((await checkLunaReading(`${items[0].phrase} ${gap} and ${items[1].phrase}`, items)).status, "unclear");
  }
  const exclusion = { ...items[0], phrase: "without ghee", food: "ghee", portion: "", role: "excluded" };
  const text = `${items[0].phrase} without ghee`;
  const clauses = mealClauses(text, await checkLunaReading(text, [items[0], exclusion]));
  assert.deepEqual(screenMeal(text, { intent: "food", clauses }, undefined, false, pilot).draft.rows.map(r => r.label), ["Almonds"]);
  assert.equal((await checkLunaReading(text, [items[0], { ...exclusion, role: "eaten" }])).status, "unclear");
});

test("grounded facts tolerate normalized measures, not swapped units, hidden foods or invented label roles", async () => {
  const { mealClauses } = load("meal-planner");
  const item = { phrase: "15g almonds", food: "almonds", portion: "15g", role: "eaten", each: "", basis: "", energy: "" };
  const text = "15 grams of almonds after my workout";
  const clauses = mealClauses(text, await checkLunaReading(text, [item]));
  assert.equal(clauses[0].portion, "15 grams");
  assert.equal(clauses[0].phrase, "15 grams of almonds");
  for (const phrase of ["15g almonds", "almonds", "15g"]) {
    const entry = "almonds 15 grams before work";
    const result = mealClauses(entry, await checkLunaReading(entry, [{ ...item, phrase }]));
    assert.equal(result[0].phrase, "almonds 15 grams");
  }
  for (const phrase of ["25g almonds", "15g roasted almonds", "almonds 15 ml"]) {
    assert.equal((await checkLunaReading(text, [{ ...item, phrase }])).status, "unclear");
  }
  assert.equal((await checkLunaReading("almonds, 15 grams", [item])).status, "unclear");
  for (const input of ["15 millilitres of almonds", "115 grams of almonds", "15 kg almonds", "15g roasted almonds"]) {
    assert.equal((await checkLunaReading(input, [item])).status, "unclear");
  }
  for (const [phrase, fields] of [
    ["15g almonds and butter", {}], ["15g almonds with honey", {}],
    ["15g almonds, 25g walnuts", { each: "25g" }], ["15g almonds and 125g apple", { portion: "15g almonds and 125g" }],
    ["15g almonds instead of milk", {}], ["15g almonds or banana", {}],
    ["15g almonds with 2 eggs", { portion: "15g almonds with 2 eggs" }],
  ]) {
    assert.equal((await checkLunaReading(phrase, [{ ...item, phrase, ...fields }])).status, "unclear", phrase);
  }
});

test("an explicit per-100 g label cannot be swapped with the amount eaten", async () => {
  const { mealClauses } = load("meal-planner");
  for (const phrase of ["60g bread, 242kcal per 100g", "60g bread 242kcal/100g", "60g bread, per 100g: 242kcal"]) {
    const item = { phrase, food: "bread", portion: "60g", basis: "100g", energy: "242kcal", each: "", role: "eaten" };
    const clauses = mealClauses(phrase, await checkLunaReading(phrase, [item]));
    const draft = screenMeal(phrase, { intent: "food", clauses }, undefined, false, guide).draft;
    assert.equal(previewMeal(draft).totals.calories.toFixed(1), "145.2");
    const swapped = { ...item, portion: "100g", basis: "60g" };
    assert.equal((await checkLunaReading(phrase, [swapped])).status, "unclear");
  }
});

test("an excluded food keeps its own negation and another portion keeps its own measured weight", async () => {
  const { mealClauses } = load("meal-planner");
  const item = { phrase: "120g cooked brown rice", food: "cooked brown rice", portion: "120g", role: "eaten", basis: "", each: "", energy: "" };
  const extra = { ...item, phrase: "40g cooked brown rice", portion: "40g" };
  const excluded = { ...item, phrase: "butter", food: "butter", portion: "", role: "excluded" };
  const text = "I had 120g cooked brown rice and then another 40g cooked brown rice. No butter.";
  const clauses = mealClauses(text, await checkLunaReading(text, [item, extra, excluded]));
  assert.equal(clauses.at(-1).phrase, "No butter");
  const draft = screenMeal(text, { intent: "food", clauses }, undefined, false, pilot).draft;
  assert.deepEqual(draft.rows.map(r => r.amount), ["120", "40"]);
  for (const change of [text.replace("No butter", "butter"), text.replace("another", "another 15g oil and"),
    text.replace("40g", "45g")]) assert.equal((await checkLunaReading(change, [item, extra, excluded])).status, "unclear");
});

test("a conversational proposal preserves the member's four foods, exact counts, brand and vague portion", async () => {
  const { planningPrefix } = load("../../../lib/meal-guard.js");
  const { mealClauses } = load("meal-planner");
  const text = "I am thinking 1 piece bread, with a slice of amul cheese. Some cucumbers and one onion.";
  const items = [
    ["1 piece of bread", "bread", "1 piece"], ["A slice of Amul Cheese", "Amul cheese", "a slice"],
    ["cucumber", "cucumber", "some"], ["one onion", "onion", "one"],
  ].map(([phrase, food, portion]) => ({ phrase, food, portion, each: "", basis: "", energy: "", role: "eaten" }));
  const check = draft => {
    assert.deepEqual(draft.rows.map(row => row.label), ["Bread", "Amul cheese", "Cucumbers", "Onion"]);
    assert.deepEqual(draft.rows.map(row => {
      const portion = portionInput(row)?.serving;
      return portion ? [portion.quantity, portion.unit] : row.reportedPortion;
    }), [[1, "piece"], [1, "slice"], "Some", [1, "piece"]]);
    assert.ok(draft.rows.every(row => !row.amount && !row.unparsed));
    assert.ok(questions(draft.rows[2]).some(q => q.field === "amount"));
  };
  assert.equal(planningPrefix(text), "I am thinking ");
  assert.equal(planningPrefix("I ate one onion"), "");
  check(screenMeal(text, { intent: "unavailable" }, undefined, false, pilot).draft);
  for (const phrase of ["1 piece of bread", "I am thinking 1 piece bread"]) {
    const result = await checkLunaReading(text, [{ ...items[0], phrase }, ...items.slice(1)]);
    const clauses = mealClauses(text, result);
    assert.deepEqual(clauses.map(c => c.phrase), ["1 piece bread", "a slice of amul cheese", "Some cucumbers", "one onion"]);
    assert.equal(clauses[1].food, "amul cheese");
    check(screenMeal(text, { intent: "food", clauses }, undefined, false, pilot).draft);
  }
  const separate = await checkLunaReading(text, [items[0], { ...items[1], phrase: "Amul cheese" },
    items[2], { ...items[3], phrase: "and one onion" }]);
  check(screenMeal(text, { intent: "food", clauses: mealClauses(text, separate) }, undefined, false, guide).draft);
  for (const invalid of [items.slice(0, 3), [items[0], ...items.slice(2)], [...items, items[3]],
    [...items.slice(0, 3), { ...items[3], portion: "" }], [{ ...items[0], each: "1" }, ...items.slice(1)],
    [{ ...items[0], portion: "2 pieces" }, ...items.slice(1)], [{ ...items[0], portion: "" }, ...items.slice(1)],
    [items[0], { ...items[1], food: "Britannia cheese" }, ...items.slice(2)]]) {
    assert.equal((await checkLunaReading(text, invalid)).status, "unclear");
  }
  for (const changed of ["I am thinking not", "I am thinking 5g butter and", "I am thinking 11"]) {
    assert.equal((await checkLunaReading(text.replace("I am thinking", changed), items)).status, "unclear");
  }
});

test("spoken framing can surround a meal, never replace an ingredient, exclusion or quantity", async () => {
  const { mealClauses } = load("meal-planner");
  const items = [["120 g ubla aloo", "ubla aloo", "120 g"], ["80g low fat dahi", "low fat dahi", "80g"]]
    .map(([phrase, food, portion]) => ({ phrase, food, portion, each: "", energy: "", basis: "", role: "eaten" }));
  for (const [prefix, suffix] of [["Aaj maine", "khaya."], ["Lunch mein", "tha"], ["Nashta mein", "khaye"], ["Um, I just had", "for lunch."],
    ["Breakfast was", ""], ["So I had", ""]]) {
    const text = `${prefix} 120 g ubla aloo aur 80g low fat dahi ${suffix}`.trim();
    const clauses = mealClauses(text, await checkLunaReading(text, items));
    assert.deepEqual(clauses.map(c => c.phrase), ["120 g ubla aloo", "80g low fat dahi"]);
    for (const screen of [{ intent: "food", clauses }, { intent: "unavailable" }]) {
      const { draft } = screenMeal(text, screen, undefined, false, guide);
      assert.deepEqual(draft.rows.map(row => [row.clarification?.family.id, row.amount]), [["potato", "120"], ["curd_dahi", "80"]]);
    }
  }
  for (const [prefix, gap, tail] of [["Maine 40g rice aur", "aur", "khaya"], ["I didn't eat", "and", ""],
    ["Lunch mein", "aur 2 roti aur", "tha"], ["Maine", "aur", "nahi khaya"], ["Um, I had", "or", "today"]]) {
    assert.equal((await checkLunaReading(`${prefix} 120 g ubla aloo ${gap} 80g low fat dahi ${tail}`.trim(), items)).status, "unclear");
  }
});

test("spoken portions retain half a vegetable and separate cooking oil without assuming weights", async () => {
  const { mealClauses } = load("meal-planner");
  const text = "Well, I had a two egg omelette with 5 grams of olive oil and half an onion.";
  const items = [["a two egg omelette", "egg omelette", "two"], ["5 grams of olive oil", "olive oil", "5 grams"],
    ["half an onion", "onion", "half"]].map(([phrase, food, portion]) =>
    ({ phrase, food, portion, role: "eaten", each: "", basis: "", energy: "" }));
  const clauses = mealClauses(text, await checkLunaReading(text, items));
  const [eggs, oil, onion] = screenMeal(text, { intent: "food", clauses }, undefined, false, guide).draft.rows;
  assert.deepEqual([eggs.label, eggs.amount, oil.label, oil.amount], ["Omelette eggs", "100", "Olive oil", "5"]);
  assert.equal(portionInput(onion).serving.quantity, .5);
  assert.equal(onion.amount, "");
  assert.deepEqual(questions(onion).map(q => q.field), ["amount"]);
});

test("dictated lists may omit commas only at grounded portion boundaries", async () => {
  const items = [["carrot 60 grams", "carrot", "60 grams"], ["tomato 80 grams", "tomato", "80 grams"]]
    .map(([phrase, food, portion]) => ({ phrase, food, portion, role: "eaten", each: "", basis: "", energy: "" }));
  assert.equal((await checkLunaReading("carrot 60 grams tomato 80 grams", items)).status, "ok");
  assert.equal((await checkLunaReading("carrot tomato 80 grams", [
    { ...items[0], phrase: "carrot", portion: "" }, items[1],
  ])).status, "unclear");
});

test("a quoted food retains its original article and vague portion, never a guessed amount", async () => {
  const { mealClauses } = load("meal-planner");
  const text = "A plain dosa with a little paneer and onions";
  const item = (phrase, food = phrase, portion = "") => ({ phrase, food, portion, each: "", basis: "", energy: "", role: "eaten" });
  const paneer = item("paneer"), onions = item("onions");
  for (const head of [item("plain dosa"), item("plain dosa", "plain dosa", "1"), item("dosa", "dosa", "a"),
    item("1 plain dosa", "plain dosa", "1")]) {
    const clauses = mealClauses(text, await checkLunaReading(text, [head, paneer, onions]));
    assert.deepEqual(clauses.map(c => c.phrase), ["A plain dosa", "a little paneer", "onions"]);
    const { decision, draft } = screenMeal(text, { intent: "food", clauses }, undefined, false, guide);
    assert.equal(decision, "CLARIFY");
    assert.equal(portionInput(draft.rows[0]).serving.quantity, 1);
    assert.equal(draft.rows[0].clarification.answers.preparation, "plain_rice");
    assert.equal(draft.rows[1].reportedPortion, "a little");
    assert.ok(draft.rows.every(row => !row.amount && questions(row).some(q => q.field === "amount")));
  }
  for (const rows of [[item("plain dosa", "plain dosa", "2"), paneer, onions],
    [item("plain dosa"), { ...paneer, portion: "1" }, onions], [item("plain dosa"), onions]]) {
    assert.equal((await checkLunaReading(text, rows)).status, "unclear");
  }
  for (const prefix of ["Two", "Not a", "A 30g", "A masala"]) {
    assert.equal((await checkLunaReading(text.replace("A plain", prefix), [item("dosa"), paneer, onions])).status, "unclear");
  }
});

test("only a bare planned dish title can be singularized; its measured ingredients remain independent", async () => {
  const { mealClauses } = load("meal-planner");
  const text = "I am thinking of making chillas with 55 g besan, 20 g tomato and 4 g olive oil";
  const ingredients = [["55 g", "besan"], ["20 g", "tomato"], ["4 g", "olive oil"]].map(([portion, food]) =>
    ({ phrase: `${portion} ${food}`, food, portion, each: "", energy: "", basis: "", role: "eaten" }));
  const title = { ...ingredients[0], phrase: "chillas", food: "chilla", portion: "" };
  const omitted = mealClauses(text, await checkLunaReading(text, ingredients));
  for (const phrase of ["chillas", "chilla", "I am thinking of making chillas"]) {
    const clauses = mealClauses(text, await checkLunaReading(text, [{ ...title, phrase }, ...ingredients]));
    assert.deepEqual(clauses, omitted);
    const { decision, draft } = screenMeal(text, { intent: "food", clauses }, undefined, false, pilot);
    assert.equal(decision, "CLARIFY");
    assert.equal(draft.rows[0].confirm.kind, "dish");
    assert.deepEqual(draft.rows.map(r => [r.label, r.amount]), [["Chillas", ""], ["Besan", "55"], ["Tomato", "20"], ["Olive oil", "4"]]);
  }
  for (const rows of [[{ ...title, food: "dosa" }, ...ingredients], [{ ...title, portion: "1" }, ...ingredients],
    [title, ...ingredients.slice(1)], [title, title, ...ingredients]]) {
    assert.equal((await checkLunaReading(text, rows)).status, "unclear");
  }
  assert.equal((await checkLunaReading("chillas", [title])).status, "unclear");
});

test("a named planned dish is never silently dropped or counted twice alongside its ingredients", async () => {
  const { mealClauses } = load("meal-planner");
  const text = "I am planning on making rotis with 65g whole wheat atta and 4g ghee";
  const items = [["65g", "whole wheat atta"], ["4g", "ghee"]].map(([portion, food]) => ({
    phrase: `${portion} ${food}`, food, portion, each: "", energy: "", basis: "", role: "eaten",
  }));
  const clauses = mealClauses(text, await checkLunaReading(text, items));
  for (const screen of [{ intent: "food", clauses }, { intent: "unavailable" }]) {
    const { draft, decision } = screenMeal(text, screen, undefined, false, guide);
    assert.notEqual(decision, "ALLOW");
    const [dish, atta, ghee] = draft.rows;
    assert.equal(dish.confirm.kind, "dish");
    assert.deepEqual([dish.amount, atta.amount, ghee.amount], ["", "65", "4"]);
    const separate = answerLine(dish, "confirm", "include");
    assert.ok(questions(separate).some(q => q.field === "amount"));
  }
  for (const prefix of ["making 2 rotis", "making two rotis", "making rotis and rice", "eating rotis"]) {
    assert.equal((await checkLunaReading(text.replace("making rotis", prefix), items)).status, "unclear");
  }
});

test("a Luna meal separates count, each and label basis; it sends only the missing brand for discovery", async () => {
  const { mealClauses } = load("meal-planner");
  const { lookupItems } = load("food-resolution");
  const text = "2 eggs omelette with 5g butter\n2 bread where 1 bread is 30g and 100g bread is 242kcal\nbikaji bhujia 5g";
  const items = [
    ["2 eggs omelette", "eggs omelette", "2"], ["5g butter", "butter", "5g"],
    ["2 bread where 1 bread is 30g and 100g bread is 242kcal", "bread", "2", "1 bread is 30g", "100g", "242kcal"],
    ["bikaji bhujia 5g", "bikaji bhujia", "5g"],
  ].map(([phrase, food, portion, each = "", basis = "", energy = ""]) => ({ phrase, food, portion, each, basis, energy, role: "eaten" }));
  const result = await checkLunaReading(text, items);
  const draft = screenMeal(text, { intent: "food", clauses: mealClauses(text, result) }, undefined, false, pilot).draft;
  assert.deepEqual(draft.rows.map(r => [r.label, r.amount]), [
    ["Omelette eggs", "100"], ["Butter", "5"], ["Bread", "60"], ["Bikaji bhujia", "5"],
  ]);
  const split = [
    { ...items[0], food: "eggs", phrase: "2 eggs" }, { ...items[0], portion: "", food: "omelette", phrase: "omelette" },
    items[1], { ...items[0], food: "bread", phrase: "2 bread" },
    { ...items[2], portion: "", phrase: items[2].phrase.slice("2 bread ".length) },
    { ...items[3], food: "Bikaji", phrase: "Bikaji", portion: "" }, { ...items[3], food: "bhujia", phrase: "bhujia 5g" },
  ];
  const joined = await checkLunaReading(text, split);
  assert.deepEqual(mealClauses(text, joined), mealClauses(text, result));
  for (const [original, replacement] of [["bikaji", "unknown"], ["1 bread is", "1 biscuit is"], ["omelette", "salami"]]) {
    const changed = JSON.parse(JSON.stringify(split).replaceAll(new RegExp(original, "gi"), replacement));
    assert.equal((await checkLunaReading(text.replace(original, replacement), changed)).status, "unclear");
  }
  const foods = await preparedFoods();
  const initial = resolveMeal(draft, foods);
  assert.deepEqual(lookupItems(initial), []);
  const rows = initial.rows.map(row => row.lookup?.choices ? answerLine(row, "product", row.lookup.choices[0].id) : row);
  const resolved = resolveMeal({ ...initial, rows }, foods);
  assert.deepEqual(lookupItems(resolved).map(({ brand, product }) => [brand, product]), [["Bikaji", "bhujia"]]);
  const known = { ...resolved, rows: resolved.rows.slice(0, 3) };
  assert.equal(previewMeal(known).totals.calories.toFixed(2), "324.05");
  const saved = recipeForMeal(known, "example", "");
  assert.deepEqual(saved.ingredients[2].food.nutrients, { calories: 242 });
  assert.equal(saved.ingredients[2].serving.gramsEach, 30);
  assert.equal(rememberFood(emptyDiary, saved.ingredients[2].food), emptyDiary);
  assert.equal(previewMeal(editMeal(draftFromRecipe(saved), "1 piece")).totals.calories.toFixed(2), "251.45");
  for (const invalid of [{ portion: "3" }, { each: "" }, { basis: "30g" }, { energy: "242" }]) {
    assert.equal((await checkLunaReading(text, items.map((item, i) => i === 2 ? { ...item, ...invalid } : item))).status, "unclear");
  }
});

test("a view-only calorie line contributes to the preview but never to a saved meal, recipe or library", async () => {
  const { lookupItems } = load("food-resolution");
  const foods = await preparedFoods();
  const draft = mealFromText("ghee 100 calories, 100 g cooked rice", foods, {
    title: "Rice with ghee", changes: [{ action: "add", phrase: "ghee", ingredient: "Ghee", search: "ghee" }],
  });
  const { totals, measured } = previewMeal(draft);
  assert.equal(totals.calories, 230);
  assert.equal(measured.calories, 130);
  assert.equal(nutrientReading([totals], "protein").complete, false);
  assert.equal(nutrientReading([measured], "protein").complete, true);
  assert.deepEqual(lookupItems(draft), []);
  assert.throws(() => editMeal(draft, "set total to 300 kcal"), /view-only/);
  const recipe = recipeForMeal(draft, "meal", draft.title);
  const entry = mealEntry(recipe, "Lunch");
  assert.equal(entry.nutrients.calories, 130);
  assert.equal(recipe.ingredients.length, 1);
  const diary = diarySchema.parse(savePersonalRecipe(withEntry(emptyDiary, "2026-12-21", entry), recipe));
  assert.doesNotMatch(JSON.stringify([diary, libraryBatch(diary)]), /ghee|previewCalories|100 calories/i);
  assert.equal(editMeal({ ...draft, rows: [draft.rows[1]] }, "set total to 160 kcal").kcal, 160);
});

test("offline bread needs a selected type, a real weight and explicit acceptance; a personal label wins", () => {
  const { lookupItems } = load("food-resolution");
  const draft = pilotMeal("bread");
  const [bread] = draft.rows;
  assert.deepEqual(questions(bread).map(q => q.field), ["choice:variety", "amount"]);
  assert.throws(() => answerLine(bread, "choice:variety", "other"));
  const selected = answerLine(bread, "choice:variety", "multigrain");
  const two = answerLine(selected, "portion", "2");
  assert.equal(two.amount, "");
  assert.deepEqual(questions(two).map(q => q.field), ["amount"]);
  const portion = answerLine(two, "gramsEach", "26.5");
  assert.equal(portion.amount, "53");
  assert.equal(portion.id, bread.id);
  assert.equal(answerLine(portion, "portion", "3").amount, "79.5");
  assert.equal(answerLine(portion, "choice:variety", "white").amount, "");
  const manual = answerLine(portion, "amount", "48");
  assert.equal(manual.clarification.serving.gramsEach, undefined);
  assert.equal(answerLine(manual, "choice:variety", "white").amount, "48");
  const weighed = { ...draft, rows: [manual] };
  assert.deepEqual(lookupItems(weighed), []);
  const estimate = resolveMeal(weighed, []);
  assert.throws(() => recipeForMeal(estimate, "id", ""), /estimate/i);
  const logged = recipeForMeal({ ...estimate, rows: [{ ...estimate.rows[0], accepted: true }] }, "meal", "");
  assert.equal(recipeNutrients(logged).calories.toFixed(1), "127.2");
  assert.match(mealEntry(logged, "Dinner").portion, /48 g.*USDA estimate/);
  const diary = withEntry(emptyDiary, "2026-12-21", mealEntry(logged, "Dinner"));
  assert.equal(pilot.usualChoices(diary.days).get("bread").variety, "multigrain");
  assert.equal(pilot.usualChoices(emptyDiary.days).size, 0);
  assert.deepEqual(pilotMeal("bread").rows[0].clarification.answers, {});
  const personal = { ...catalog[0], name: "Multigrain bread", id: "my-bread", aliases: [], source: "manual", nutrients: { calories: 220 } };
  assert.equal(resolveMeal(weighed, [personal]).rows[0].food.id, personal.id);
  const specific = pilotMeal("2 slices of multigrain bread").rows[0];
  assert.equal(specific.clarification.serving.quantity, 2);
  assert.deepEqual(questions(specific).map(q => q.field), ["amount"]);
  assert.deepEqual(questions(pilotMeal("50 g ब्रेड").rows[0]).map(q => q.field), ["choice:variety"]);
  assert.deepEqual(questions(pilotMeal("50 grams of bread").rows[0]).map(q => q.field), ["choice:variety"]);
  assert.equal(resolveMeal(pilotMeal("50 g atta bread"), []).rows[0].food.name, "Whole wheat bread");
});

test("pilot choices belong to a literal line and all its qualifiers, never to nearby foods or superseded drafts", async () => {
  const foods = await preparedFoods();
  const original = pilotMeal("100 g chawal, 60 g cooked brown rice, 30 g dahi");
  const unseen = new Proxy([], { get() { assert.fail("partial answers consulted the catalogue"); } });
  const rice = answerLine(original.rows[0], "choice:variety", "white");
  const incomplete = { ...original, rows: [rice, ...original.rows.slice(1)] };
  assert.equal(resolveMeal(incomplete, unseen), incomplete);
  const fixed = editMeal(incomplete, "after cooking, low fat dahi", undefined, pilot);
  const result = resolveMeal(fixed, foods);
  assert.deepEqual(result.rows.map(r => r.food?.id), ["usda-169757", "in-brown-rice-long-grain-cooked", "in-plain-low-fat-yogurt"]);
  assert.deepEqual(result.rows.map(r => r.amount), ["100", "60", "30"]);
  const changed = pilotMeal("100 g chawal, 60 g cooked brown rice, 40 g paneer", result);
  assert.equal(changed.rows[0], result.rows[0]);
  assert.equal(changed.rows[2].food, undefined);
  assert.throws(() => editMeal(pilotMeal("30 g bread, 50 g bread"), "white bread", undefined, pilot), /more than one/i);
  const mixed = pilotMeal("50 g bread, 100 g apple");
  const next = editMeal(mixed, "multigrain", undefined, pilot);
  assert.equal(next.rows[1], mixed.rows[1]);
  assert.equal(next.rows[0].amount, "50");
  assert.equal(next.rows[0].label, "Multigrain bread");
  assert.deepEqual(questions(next.rows[0]), []);
  const calories = editMeal(next, "bread 100kcal", undefined, pilot);
  assert.equal(calories.rows[0].previewCalories, 100);
  assert.equal(recipeForMeal(resolveMeal(calories, foods), "meal", "").name, "Apple");
});

test("the pilot separates named dishes, conditional products, estimates and unsupported portions", async () => {
  const { lookupItems } = load("food-resolution");
  const foods = await preparedFoods();
  const result = text => resolveMeal(pilotMeal(text), foods).rows[0];
  for (const text of ["bread pakora", "breadfruit", "Britannia whole wheat bread", "banana bread", "brown bread", "butter chicken"]) {
    assert.equal(result(`100 g ${text}`).clarification, undefined, text);
  }
  assert.equal(result("100 g double roti").clarification.family.id, "bread");
  assert.equal(result("100 g bean curd").clarification.family.id, "tofu");
  assert.equal(result("100 g rice idli").clarification.family.id, "idli");
  assert.equal(result("100 g roti with ghee").clarification.answers.added_ingredients, "ghee");
  assert.equal(result("100 g double toned milk").food.id, "in-double-toned-milk-1-5-fat");
  assert.match(reviewIssue(result("100 g double toned milk")), /estimate/);
  assert.equal(result("100 ml toned milk").food, undefined);
  assert.equal(result("100 g dry oats").lookup.choices.length, 2);
  assert.equal(result("100 g dry kala chana").lookup.choices[0].catalog.method, "label_only");
  assert.equal(result("100 g cooked white rice").food.id, "usda-169757");
  assert.equal(result("100 g dry white rice").food.id, "in-white-rice-long-grain-dry");
  for (const text of ["100 g cooked chana", "150 g milk", "100 g green peas in pods"]) {
    const draft = resolveMeal(pilotMeal(text), foods);
    assert.equal(draft.rows[0].food, undefined, text);
    assert.deepEqual(lookupItems(draft), [], text);
    assert.throws(() => recipeForMeal(draft, "meal", ""));
  }
});

test("plain makhana uses a shared lookup identity, not a packet, a guessed weight or the handbook result", async () => {
  const { lookupItems } = load("food-resolution");
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  const foods = await preparedFoods();
  const bare = pilotMeal("makhana");
  assert.deepEqual(questions(bare.rows[0]).map(question => question.field), ["amount"]);
  assert.deepEqual(lookupItems(bare), []);
  const weighed = { ...bare, rows: [answerLine(bare.rows[0], "amount", "30")] };
  const lookup = { product: "makhana", unit: "g", preparation: "as-sold", market: "IN" };
  assert.deepEqual(lookupItems(resolveMeal(weighed, foods)), [{ key: weighed.rows[0].id, ...lookup }]);
  const first = resolveMeal({ ...weighed, localOnly: true }, foods);
  assert.throws(() => recipeForMeal(first, "first", ""), /estimate/i);
  const accept = meal => recipeForMeal({ ...meal, rows: [{ ...meal.rows[0], accepted: true }] }, "first", "");
  const saved = accept(first);
  assert.equal(first.rows[0].food.discovery.method, "estimate");
  assert.equal(recipeNutrients(saved).calories.toFixed(1), "104.1");
  assert.match(mealEntry(saved, "Dinner").portion, /30 g.*AI estimate/);
  assert.deepEqual(lookupItems(first), []);
  const restored = foodLibraryBatch(libraryBatch(savePersonalRecipe(emptyDiary, saved))).changes[0].value;
  assert.deepEqual(restored.ingredients[0].food.discovery, first.rows[0].food.discovery);
  for (const text of ["50 g phool makhana", "50g fox nuts", "50g मखाना", "50 g plain makhana"]) {
    const standard = mealFromText(text, foods);
    assert.deepEqual(lookupItems(standard), [{ key: standard.rows[0].id, ...lookup }]);
    const signedIn = resolveMeal(pilotMeal(text), foods);
    assert.deepEqual(lookupItems(signedIn), [{ key: signedIn.rows[0].id, ...lookup }]);
    const meal = resolveMeal({ ...signedIn, localOnly: true }, []);
    assert.equal(meal.rows[0].food.id, first.rows[0].food.id);
    assert.equal(recipeNutrients(accept(meal)).calories, 173.5);
    assert.deepEqual(lookupItems(meal), []);
  }
  const mine = { ...catalog[0], id: "my-makhana", source: "manual", name: "Makhana", aliases: [], unit: "g" };
  assert.equal(resolveMeal(weighed, [mine, ...foods]).rows[0].food.id, mine.id);
  const handbook = resolveMeal(weighed, pilot.references);
  assert.equal(handbook.rows[0].food.catalog.reference, "niftem:makhana-table-1-1");
  assert.equal(recipeNutrients(recipeForMeal(handbook, "ref", "")).carbs, undefined);
  for (const text of ["30g roasted makhana", "30g ghee roasted makhana", "30g makhana seeds", "30g Farmley makhana",
    "30g masala makhana", "30 ml makhana", "makhana 100kcal"]) {
    const draft = resolveMeal(pilotMeal(text), foods);
    for (const { key, ...identity } of lookupItems(draft)) assert.notDeepEqual(identity, lookup, text);
    assert.notEqual(resolveMeal({ ...draft, localOnly: true }, foods).rows[0].food?.id, first.rows[0].food.id, text);
  }
});

test("processed cheese uses one local generic reference unless a maker is named", async () => {
  const { lookupItems } = load("food-resolution");
  const personal = { ...catalog[0], source: "manual", name: "Amul · Processed cheese", aliases: ["processed cheese"],
    id: "my-pack", unit: "g", nutrients: { calories: 320 } };
  const saved = [personal, ...await preparedFoods()];
  const draft = pilotMeal("25 g cheese");
  const picked = { ...draft, rows: [answerLine(draft.rows[0], "choice:variety", "processed")] };
  for (const input of [picked, pilotMeal("cheese processed 25g"), pilotMeal("25 g processed dairy cheese"),
    pilotMeal("25 g generic processed cheese"), parseMeal("25 g processed cheese")]) {
    const meal = resolveMeal(input, saved);
    assert.deepEqual(lookupItems(meal), []);
    assert.equal(meal.rows[0].food.sourceId, "171290");
    assert.equal(recipeNutrients(recipeForMeal(meal, "id", "")).calories, 92.75);
  }
  const generic = resolveMeal(picked, saved);
  const byName = editMeal(generic, "Amul", undefined, pilot);
  assert.equal(byName.rows[0].amount, "25");
  assert.equal(byName.rows[0].id, generic.rows[0].id);
  for (const input of [byName, pilotMeal("25 g Amul cheese processed"), pilotMeal("25 g processed cheese by Amul")]) {
    const meal = resolveMeal(input, saved);
    assert.equal(meal.rows[0].food.id, "my-pack");
    assert.equal(recipeNutrients(recipeForMeal(meal, "id", "")).calories, 80);
    assert.deepEqual(lookupItems(meal), []);
  }
  for (const text of ["25 g processed cheese spread", "25 ml processed cheese", "25 g low fat processed cheese"]) {
    assert.notEqual(resolveMeal(pilotMeal(text), saved).rows[0].food?.sourceId, "171290");
  }
});

test("a named loaf or cheese is a package lookup, not a generic estimate, even before the slice weight is known", async () => {
  const { lookupItems } = load("food-resolution");
  const { foodBatch } = await import("../lib/food-resolution.js");
  const foods = await preparedFoods();
  for (const [description, brand, product] of [
    ["50g Moreish Multigrain Bread", "Moreish", "multigrain bread"],
    ["1 slice Moreish Multigrain Bread", "Moreish", "multigrain bread"],
    ["1 slice multigrain bread by Moreish", "Moreish", "multigrain bread"],
    ["1 slice multigrain bread by New Baker", "New baker", "multigrain bread"],
    ["1 slice Amul cheese", "Amul", "cheese slice"],
    ["20g Amul cheese", "Amul", "cheese"],
    ["30g Farmley makhana", "Farmley", "makhana"],
  ]) {
    const draft = resolveMeal(pilotMeal(description), foods);
    const items = lookupItems(draft, undefined, description.startsWith("1 slice"));
    assert.deepEqual(items, [{ key: draft.rows[0].id, brand, product, market: "IN", unit: "g", preparation: "as-sold" }], description);
    const result = foodBatch({ requestId: crypto.randomUUID(), items });
    assert.equal(result.items[0].brand, brand);
  }
  assert.deepEqual(lookupItems(pilotMeal("1 slice bread"), undefined, true), []);
  assert.deepEqual(lookupItems(pilotMeal("Amul cheese 100 kcal")), []);
});

test("a brand miss requests just that product, rejects substitutions and cannot overwrite a changed brand", async () => {
  const { lookupItems, parseReceipt, mergeResolution, markLookup } = load("food-resolution");
  const meal = resolveMeal(pilotMeal("25 g Amul processed cheese, 40 g cheese processed Amul, ghee 100 kcal"), []);
  const items = lookupItems(meal);
  assert.deepEqual(items, [{ key: meal.rows[0].id, product: "processed cheese", brand: "Amul", market: "IN", preparation: "as-sold", unit: "g" }]);
  const { foodBatch } = await import("../lib/food-resolution.js");
  const requestId = crypto.randomUUID();
  assert.doesNotThrow(() => foodBatch({ requestId, items }));
  const pending = markLookup(meal, items, "pending");
  const profile = { name: "Amul processed cheese", aliases: [], source: "catalog", id: crypto.randomUUID(),
    unit: "g", portion: 100, portionLabel: "100 g", category: "Discovery", nutrients: { calories: 300 },
    discovery: { method: "sourced", provider: "openai", preparation: "as-sold", checkedAt: Date.now(),
      url: "https://labels.example.test/cheese", note: "Test package" } };
  const response = food => ({ requestId, revision: 1, items: [{ key: items[0].key, status: "matched", food }] });
  assert.throws(() => parseReceipt(response({ ...profile, name: "Generic processed cheese" }), requestId, items));
  const receipt = parseReceipt(response(profile), requestId, items);
  const resolved = mergeResolution(pending, items, receipt);
  assert.equal(resolved.rows[1].food.id, profile.id);
  assert.equal(isApproximateNutrition(resolved.rows[1].food), false);
  assert.equal(recipeNutrients(recipeForMeal(resolved, "id", "")).calories, 195);
  const single = { ...pending, rows: [pending.rows[0]] };
  const changed = editMeal(single, "Britannia processed cheese", undefined, pilot);
  assert.equal(mergeResolution(changed, items, receipt), changed);
  assert.equal(lookupItems(changed)[0].brand, "Britannia");
  assert.deepEqual(lookupItems({ ...meal, localOnly: true }), []);
  assert.deepEqual(lookupItems(pilotMeal("Amul processed cheese")), []);
  assert.equal(lookupItems(pilotMeal("25 g Amul processed cheese slices"))[0].product, "processed cheese slice");
  assert.equal(lookupItems(pilotMeal("25 g cheese processed Example Dairy"))[0].brand.toLowerCase(), "example dairy");
});

test("local fallback uses complete recipe variants, then sends only eligible unresolved identities", async () => {
  const { lookupItems } = load("food-resolution");
  const foods = await preparedFoods();
  const plain = resolveMeal(pilotMeal("100 g cooked oats"), foods);
  assert.equal(plain.rows[0].food.sourceId, "173905");
  assert.throws(() => recipeForMeal(plain, "id", ""), /estimate/i);
  assert.deepEqual(lookupItems(plain), []);
  const dosa = pilotMeal("100 g plain rice dosa").rows[0];
  const cookedIn = key => resolveMeal({ title: "", rows: [answerLine(dosa, "choice:cooking_medium", key)] }, foods);
  assert.equal(cookedIn("oil").rows[0].food.sourceId, "2343830");
  assert.equal(cookedIn("ghee").rows[0].food, undefined);
  assert.match(lookupItems(cookedIn("ghee"))[0].product, /ghee/);
  const meal = resolveMeal(pilotMeal("25 g processed cheese, 100 g cooked toor dal, 70 g rice idli, ghee 100kcal"), foods);
  assert.deepEqual(lookupItems(meal).map(i => [i.product, i.preparation]), [["toor dal", "cooked"], ["rice urad idli", "cooked"]]);
  assert.throws(() => recipeForMeal(meal, "id", ""));
  assert.deepEqual(lookupItems(pilotMeal("100 g cooked toor dal, milk")), []);
  assert.deepEqual(lookupItems(screenMeal("100 g cooked toor dal", { intent: "unavailable" }, undefined, false, pilot).draft), []);
});

test("failure or unavailability keeps known ingredients local and cannot inherit a lookup grant", async () => {
  const { lookupItems, mergeResolution } = load("food-resolution");
  const prior = parseMeal("100g cooked rice, 50 g multigrain bread");
  const items = lookupItems(prior);
  prior.rows[1].lookup = { status: "needs_permission", requestId: "earlier", key: prior.rows[1].id };
  const result = screenMeal("bread to 70 g", { intent: "unavailable" }, prior, true);
  assert.equal(result.decision, "LOCAL_ONLY");
  const local = resolveMeal(result.draft, await preparedFoods());
  assert.equal(local.rows[0].food.id, "usda-169757");
  assert.equal(local.rows[1].amount, "70");
  assert.equal(local.rows[1].lookup, undefined);
  assert.deepEqual(lookupItems(local), []);
  assert.deepEqual(lookupItems(local, "earlier"), []);
  assert.equal(mergeResolution(local, items, { items: [] }), local);
  assert.deepEqual(lookupItems(screenMeal("add 20g pesto", { intent: "food" }, local, true).draft), []);
});

test("whole-meal preflight never reads even a warm index until every question is answered", () => {
  const unavailable = new Proxy([], { get() { assert.fail("preflight touched food data"); } });
  const text = "100 g chawal, curd and some mustard oil";
  assert.equal(needsInterpretation(text), false);
  const meal = parseMeal(text);
  const issues = m => m.rows.flatMap(row => questions(row).map(q => q.field));
  assert.deepEqual(issues(meal), ["state", "amount", "amount"]);
  assert.equal(resolveMeal(meal, unavailable), meal);
  const partial = editMeal(meal, "after cooking, 30 g dahi");
  assert.deepEqual(issues(partial), ["amount"]);
  assert.equal(resolveMeal(partial, unavailable), partial);
  const fixed = editMeal(partial, "8 g oil");
  assert.deepEqual(issues(fixed), []);
  assert.deepEqual(fixed.rows.map(r => r.amount), ["100", "30", "8"]);
  assert.deepEqual(fixed.rows.map(r => r.id), meal.rows.map(r => r.id));
  assert.ok(fixed.rows.every(row => !row.food));
  assert.throws(() => recipeForMeal(fixed, "r", ""), /match/);
  assert.deepEqual(issues(meal), ["state", "amount", "amount"]);
});

test("preparation belongs to one literal portion; model hints and nearby text cannot fill it", () => {
  const ai = { title: "", changes: [{ action: "add", phrase: "rice 100g", ingredient: "Cooked rice", search: "cooked rice" }] };
  for (const label of ["rice", "chawal", "चावल", "dry cooked rice"]) {
    const [first, second] = parseMeal(`${label} 100g and 50g cooked rice`, ai).rows;
    assert.deepEqual(questions(first).map(q => q.field), ["state"]);
    assert.equal(second.state, "after");
    assert.notEqual(first.id, second.id);
  }
  assert.throws(() => editMeal(parseMeal("100g rice, 50g rice"), "after cooking"), /more than one/i);
  assert.equal(parseMeal("I cooked rice, weighed 100 g before cooking").rows[0].state, "before");
  const chicken = parseMeal("200g raw Licious chicken").rows[0];
  assert.deepEqual(questions(chicken).map(q => q.field), ["cut"]);
  const boneIn = answerLine(chicken, "cut", "curry cut");
  assert.equal(boneIn.amount, "200");
  assert.deepEqual(questions(boneIn), []);
  const corrected = answerLine(boneIn, "amount", "220");
  assert.deepEqual(questions(corrected), []);
  assert.equal(answerLine(corrected, "cut", "breast").amount, "220");
});

test("chicken sausages keep the eaten grams and need a product label, not a cut or a bone-in pack", async () => {
  const foods = await preparedFoods();
  const { lookupItems } = load("food-resolution");
  const draft = parseMeal("10 g chicken sausages, 120 g eggs");
  assert.deepEqual(questions(draft.rows[0]), []);
  assert.deepEqual(questions(draft.rows[1]).map(q => q.field), ["state"]);
  assert.deepEqual(lookupItems(draft), []);
  const meal = reviseMeal(draft, "sausages to 20 g, raw eggs", foods);
  const [sausage, eggs] = meal.rows;
  assert.equal(eggs.food.id, "in-whole-hen-egg-without-shell");
  assert.equal(sausage.pack, undefined);
  assert.equal(sausage.food, undefined);
  assert.equal(sausage.amount, "20");
  assert.deepEqual(lookupItems(meal).map(item => [item.product, item.preparation]), [["chicken sausages", "as-sold"]]);
  assert.match(reviewIssue(sausage), /nutrition/i);
  assert.throws(() => recipeForMeal(meal, "incomplete", ""), /Chicken sausages.*label/i);
  assert.deepEqual(findIngredients(foods, sausage.label).matches, []);
  const label = { ...catalog[0], id: "test-label", name: sausage.label, aliases: [], source: "manual",
    unit: "g", nutrients: { calories: 200, protein: 15 } };
  const matched = replaceLineFood(sausage, label);
  assert.equal(matched.id, sausage.id);
  const saved = recipeForMeal({ ...meal, rows: [matched, eggs] }, "breakfast", "");
  assert.deepEqual(saved.ingredients.map(i => i.amount), [20, 120]);
  assert.equal(saved.ingredients[0].packGrams, undefined);
  assert.equal(Math.round(mealEntry(saved, "Breakfast").nutrients.calories), 212);
  assert.equal(mealFromText("20 g chicken sausages", [label, ...foods]).rows[0].food.id, label.id);
});

test("Log meal keeps known nutrients through a calorie-only label, restore, edit and deletion", async () => {
  const { summarizeDiaryDay } = load("coach-plan");
  const day = "2026-12-21";
  const draft = mealFromText("20 g chicken sausages, 120 g raw eggs", await preparedFoods());
  const [sausage, eggs] = draft.rows;
  const label = { ...catalog[0], id: "sausage-label", name: sausage.label, source: "manual", aliases: [],
    unit: "g", nutrients: { calories: 200 } };
  const matched = { ...draft, rows: [replaceLineFood(sausage, label), eggs] };
  const entry = mealEntry(recipeForMeal(matched, "breakfast", ""), "Breakfast");
  assert.equal(nutrientLabel(entry.nutrients, "protein"), "≥ 15.07 g");
  assert.equal(nutrientLabel(entry.nutrients, "carbs"), "≥ 0.86 g");
  assert.equal(nutrientLabel(entry.nutrients, "fat"), "≥ 11.41 g");
  assert.equal(nutrientLabel(entry.nutrients, "iron"), "≥ 2.1 mg");
  assert.equal(nutrientLabel(entry.nutrients, "fiber"), "≥ 0 g");
  assert.equal(nutrientLabel(label.nutrients, "fiber"), "—");
  const onlyLabel = mealEntry(recipeForMeal({ ...draft, rows: [matched.rows[0]] }, "label", ""), "Snack");
  assert.equal(summarizeDiaryDay(day, [onlyLabel], null).protein, undefined);

  const old = { ...entry, nutrients: { calories: 234 }, meal: { ...entry.meal, calorieOverride: 234 } };
  const stored = withEntry(emptyDiary, day, old);
  const restored = diarySchema.parse(JSON.parse(JSON.stringify(stored)));
  const [saved] = restored.days[day].entries;
  assert.deepEqual(saved.nutrients, { ...entry.nutrients, calories: 234 });
  assert.deepEqual(diarySchema.parse(JSON.parse(JSON.stringify(restored))), restored);
  const extra = { ...saved, id: "extra", meal: undefined, nutrients: { calories: 66, protein: 5, fat: 0, iron: 1 } };
  const summary = summarizeDiaryDay(day, [saved, extra], null);
  assert.equal(summary.calories, 300);
  assert.equal(summary.protein, 20);
  assert.ok(summary.partial.includes("protein"));
  assert.equal(summary.carbs, entry.nutrients.carbs);
  assert.equal(summary.fat, entry.nutrients.fat);
  assert.equal(summary.iron, 3.1);
  const known = replaceLineFood(sausage, { ...label, nutrients: { calories: 200, protein: 15, fat: 0 } });
  const changed = mealEntry(recipeForMeal({ ...draft, rows: [known, eggs] }, "edited", ""), "Breakfast");
  const updated = diarySchema.parse(reviseEntry(restored, day, saved, changed));
  const after = summarizeDiaryDay(day, updated.days[day].entries, null);
  assert.equal(after.protein, 18);
  assert.equal(after.calories, 212);
  assert.ok(!after.partial.includes("protein") && after.partial.includes("carbs"));
  const deleted = reviseEntry(updated, day, updated.days[day].entries[0], null);
  const cleared = summarizeDiaryDay(day, deleted.days[day].entries, null);
  assert.equal(cleared.protein, 0);
  assert.equal(cleared.fat, undefined);
  assert.equal(cleared.partial, undefined);
});

test("processed chicken is distinct from fresh cuts during edits, lookup and ingredient search", async () => {
  const foods = await preparedFoods();
  const { lookupItems } = load("food-resolution");
  for (const name of ["Chicken sausage", "Licious chicken nuggets", "Chicken salami", "Chicken patties"]) {
    const row = parseMeal(name).rows[0];
    assert.deepEqual(questions(row).map(q => q.field), ["amount"], name);
    assert.deepEqual(findIngredients(foods, name).matches, [], name);
  }
  const pair = editMeal(parseMeal("20 g cooked chicken sausages, 150 g raw chicken"), "curry cut");
  assert.equal(pair.rows[0].pack, undefined);
  assert.equal(pair.rows[1].amount, "150");
  assert.equal(lookupItems(pair)[0].preparation, "cooked");
  const corrected = editMeal(pair, "160 g chicken curry cut");
  assert.deepEqual(corrected.rows.map(row => row.amount), ["20", "160"]);
  assert.deepEqual(corrected.rows.flatMap(questions), []);
  for (const text of ["20 g bone-in chicken sausage", "20 g chicken sausages curry cut", "20g chicken salami with bones"]) {
    const item = parseMeal(text).rows[0];
    assert.deepEqual(questions(item), [], text);
    assert.equal(item.amount, "20");
    assert.ok(!item.boneIn && !item.pack);
  }
  const labelled = { ...catalog[0], name: "Chicken sausages", unit: "g", source: "manual", aliases: [] };
  const legacy = draftFromRecipe({ name: "Breakfast", servings: 1, ingredients: [{ food: labelled, amount: 8, packGrams: 10 }] });
  const unblocked = editMeal(legacy, "sausages to 20 g");
  const [correctedItem] = recipeForMeal(unblocked, "update", "").ingredients;
  assert.equal(correctedItem.amount, 20);
  assert.equal(correctedItem.packGrams, undefined);
  assert.equal(correctedItem.estimatedFromPack, undefined);
  assert.throws(() => editMeal(parseMeal("20 g chicken sausages"), "curry cut"), /ingredient/i);
});

test("bone-in or curry cut uses one weight, including after edits, lookup and recipe reuse", async () => {
  const foods = await preparedFoods();
  const { lookupItems } = load("food-resolution");
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  const chicken = parseMeal("200 g raw chicken");
  const selected = answerLine(chicken.rows[0], "cut", "curry cut");
  const combinations = [
    [{ ...chicken, rows: [selected] }, 136],
    [parseMeal("200 g raw chicken curry cut"), 136],
    [parseMeal("200 g raw bone-in chicken breast"), 160],
    [parseMeal("200 g raw chicken drumstick with bones"), 134],
    [parseMeal("200 g raw bone-in chicken wings"), 108],
    [parseMeal("350 g raw bone-in mutton"), 231],
    [parseMeal("350 g raw mutton curry cut"), 231],
  ];
  for (const [draft, accounted] of combinations) {
    const [row] = draft.rows;
    assert.deepEqual(questions(row), [], row.label);
    const matched = resolveMeal(draft, foods);
    assert.deepEqual(lookupItems(matched), []);
    const recipe = recipeForMeal(matched, "portion", "");
    const [ingredient] = recipe.ingredients;
    assert.equal(ingredient.packGrams, Number(row.amount));
    assert.equal(ingredient.amount, accounted);
    const saved = diarySchema.parse(savePersonalRecipe(emptyDiary, recipe));
    const copy = foodLibraryBatch(libraryBatch(saved)).changes[0].value;
    const restored = draftFromRecipe(copy);
    assert.equal(restored.rows[0].amount, row.amount);
    assert.equal(recipeForMeal(restored, "again", "").ingredients[0].amount, accounted);
    assert.equal(recipeForMeal(draftFromRecipe(copy, .5), "half", "").ingredients[0].amount, accounted / 2);
    const entry = mealEntry(recipe, "Lunch");
    assert.equal(entry.nutrients.calories, recipeNutrients(recipe).calories);
    assert.match(entry.portion, /estimat/i);
  }
  const resized = editMeal({ ...chicken, rows: [selected] }, "chicken to 300 g");
  assert.equal(recipeForMeal(resolveMeal(resized, foods), "more", "").ingredients[0].amount, 204);
  const cooked = mealFromText("200 g cooked chicken curry cut", foods);
  assert.equal(cooked.rows[0].food, undefined);
  assert.equal(lookupItems(cooked)[0].preparation, "cooked");
  const [branded] = mealFromText("200 g raw Licious chicken curry cut", foods).rows;
  assert.equal(branded.food, undefined);
  assert.equal(genericAlternative(branded, foods).id, "in-chicken-meat-without-skin-raw");
  const blank = parseMeal("raw bone-in mutton").rows[0];
  assert.deepEqual(questions(blank).map(q => q.field), ["amount"]);
  assert.deepEqual(questions(answerLine(blank, "amount", "350")), []);
  assert.deepEqual(questions(parseMeal("200g bone-in mutton").rows[0]).map(q => q.field), ["state"]);
  assert.deepEqual(lookupItems(parseMeal("350g raw bone-in mutton, some oil")), []);
});

test("bone allowances never alter a product label, boneless portion, or the member’s explicit measurement", async () => {
  const foods = await preparedFoods();
  for (const cut of ["boneless chicken curry cut", "chicken curry cut (boneless)", "chicken curry-cut without bones"]) {
    const raw = mealFromText(`200 g raw ${cut}`, foods);
    const [portion] = recipeForMeal(raw, "plain", "").ingredients;
    assert.equal(portion.amount, 200);
    assert.equal(portion.packGrams, undefined);
  }
  const labelled = { ...catalog[0], name: "Chicken curry cut", unit: "g", source: "manual", aliases: [],
    nutrients: { calories: 150 } };
  const draft = parseMeal("200g raw chicken curry cut");
  const replaced = { ...draft, rows: [replaceLineFood(draft.rows[0], labelled)] };
  assert.equal(recipeNutrients(recipeForMeal(replaced, "label", "")).calories, 300);
  const known = mealFromText("350 g raw bone-in mutton (240 g meat)", foods);
  const saved = recipeForMeal(known, "specified", "");
  assert.equal(saved.ingredients[0].amount, 240);
  const reopened = draftFromRecipe(saved);
  assert.equal(recipeForMeal(reopened, "same", "").ingredients[0].amount, 240);
  const corrected = answerLine(reopened.rows[0], "amount", "380");
  assert.deepEqual(questions(corrected), []);
  assert.equal(recipeForMeal({ ...reopened, rows: [corrected] }, "new", "").ingredients[0].amount, 380);
});

test("the diary and sync validator reject estimates without a valid original gram weight", async () => {
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  const recipe = recipeForMeal(mealFromText("200 g raw chicken curry cut", await preparedFoods()), "portion", "");
  const diary = diarySchema.parse(savePersonalRecipe(emptyDiary, recipe));
  for (const packGrams of [undefined, 10]) {
    const invalid = structuredClone(diary);
    invalid.recipes[0].ingredients[0].packGrams = packGrams;
    assert.equal(diarySchema.safeParse(invalid).success, false);
    assert.throws(() => foodLibraryBatch(libraryBatch(invalid)), /invalid food library/i);
  }
});

test("unweighed, ambiguous, malformed and ungrounded instructions cannot sneak past preflight", () => {
  for (const text of ["rice and curd 100 g", "2 katori curd", "0 g curd", "6 kg oats", "-10g dahi", "100 curd", "1/2kg curd", "1.5.2g curd"]) {
    const meal = parseMeal(text);
    assert.ok(meal.rows.some(row => questions(row).length), text);
    assert.equal(resolveMeal(meal, []), meal);
  }
  assert.throws(() => parseMeal("100 g"), /name/i);
  assert.throws(() => parseMeal(Array(41).fill("10 g curd").join(",")), /40/);
  assert.equal(parseMeal(".5kg curd").rows[0].amount, "500");
  const skipped = parseMeal("100g rice curd 10g almonds", { title: "", changes: [
    { action: "add", phrase: "100g rice", ingredient: "rice", search: "cooked rice" },
    { action: "add", phrase: "10g almonds", ingredient: "almonds", search: "almonds" },
  ] });
  assert.match(skipped.rows.map(r => r.label).join(" "), /curd/i);
});

test("a model omission cannot hide oil or turn a bone-in pack into edible meat", async () => {
  const foods = await decodeCatalog(manifest, payload);
  const text = "I cooked 350g of Licious mutton with bones, 30 g dahi and some mustard oil.";
  const meal = mealFromText(text, foods, { title: "Dahi mutton", changes: [
    { action: "add", ingredient: "Licious mutton with bones", search: "mutton", phrase: "350g of Licious mutton with bones" },
    { action: "set", ingredient: "dahi", search: "curd", phrase: "30 g dahi" },
  ] });
  assert.deepEqual(meal.rows.map(row => row.amount), ["350", "30", ""]);
  assert.deepEqual(questions(meal.rows[0]).map(q => q.field), ["state"]);
  assert.ok(meal.rows.every(row => !row.food));
  assert.match(meal.rows[0].label, /Licious/);
  assert.throws(() => recipeForMeal(meal, "r", ""), /weigh/i);
  const fixed = reviseMeal(meal, "before cooking, 240 g meat without the bones, 10 g oil and actually 40 g curd", foods);
  assert.deepEqual(fixed.rows.map(row => row.amount), ["240", "40", "10"]);
  assert.equal(fixed.rows[0].pack, "350");
  assert.equal(fixed.rows[0].food, undefined, "a brand is not generic goat");
  fixed.rows[0].food = foods.find(f => f.id === "in-goat-meat-raw");
  assert.equal(Math.round(recipeNutrients(recipeForMeal(fixed, "r", "")).calories), 374);
  const revised = reviseMeal(fixed, "Make the meat 360 g", foods);
  assert.equal(reviewIssue(revised.rows[0]), "");
  assert.equal(revised.rows[0].pack, undefined);
  assert.equal(meal.rows[0].amount, "350");
});

test("meal edits honour absolute weights despite a misleading model action and preserve other rows", async () => {
  const foods = await decodeCatalog(manifest, payload);
  const start = mealFromText("350 g raw Licious bone-in mutton curry cut (240 g meat), 40 g curd and 10 g mustard oil", foods);
  const next = reviseMeal(start, "Actually, use 8 g oil and make the curd 35 g.", foods, { title: "", changes: [
    { action: "set", ingredient: "Mustard oil", search: "oil", phrase: "8 g oil" },
    { action: "decrease", ingredient: "Curd", search: "curd", phrase: "35 g" },
  ] });
  assert.deepEqual(next.rows.map(row => row.amount), ["240", "35", "8"]);
  const changed = reviseMeal(next, "Remove curd and add 50 g onion", foods);
  assert.deepEqual(changed.rows.map(row => row.amount), ["240", "8", "50"]);
  assert.equal(reviseMeal(changed, "5 g less oil", foods).rows[1].amount, "3");
  const swap = reviseMeal(next, "Replace mustard oil with ghee", foods);
  assert.equal(swap.rows[2].food.name, "Ghee");
  assert.equal(swap.rows[2].amount, "8");
  assert.throws(() => reviseMeal(start, "Remove curd and change seasoning", foods));
  assert.equal(start.rows.length, 3);
});

test("weighed fallback respects label units and preparation and doesn't invent model amounts", async () => {
  const foods = await decodeCatalog(manifest, payload);
  const rows = mealFromText("50 g oats 120 g milk 10 g almonds", foods).rows;
  assert.deepEqual(rows.map(row => row.amount), ["50", "120", "10"]);
  assert.ok(rows.every(row => !reviewIssue(row)));
  const milk = mealFromText("150 ml whole milk", foods);
  assert.equal(milk.rows[0].amount, "");
  assert.match(reviewIssue(milk.rows[0]), /150 ml/);
  assert.equal(mealFromText("120 g cooked rice", foods).rows[0].food, undefined);
  const personal = { ...foods[0], id: "my-curd", name: "My curd", source: "manual", catalog: undefined, aliases: [] };
  assert.equal(mealFromText("50g my curd", [personal, ...foods]).rows[0].food.id, personal.id);
  assert.equal(mealFromText("Mustard oil", foods, {title:"Oil",changes:[
    { action:"add", phrase:"100 g oil", ingredient:"Mustard oil", search:"mustard oil" },
  ]}).rows[0].amount, "");
});

test("meal snapshot, recipe sync and reuse preserve source, edible basis and custom calories without sharing drafts", async () => {
  const foods = await decodeCatalog(manifest, payload);
  const draft = mealFromText("350 g raw bone-in mutton (240 g meat), 40 g curd and 10 g mustard oil", foods);
  const recipe = recipeForMeal({ ...draft, kcal: 410 }, "meal-1", "Sunday lunch");
  const entry = mealEntry(recipe, "Lunch");
  const saved = diarySchema.parse(savePersonalRecipe(withEntry(emptyDiary, "2026-12-20", entry), recipe));
  const batch = libraryBatch(saved);
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  const copy = foodLibraryBatch(JSON.parse(JSON.stringify(batch))).changes[0].value;
  assert.equal(copy.ingredients[0].packGrams, 350);
  assert.equal(copy.ingredients[0].amount, 240);
  assert.equal(copy.ingredients[0].food.catalog.revision, manifest.sha256);
  assert.equal(recipeNutrients(copy).calories, 410);
  const updated = reviseMeal(draftFromRecipe(copy), "Oil to 8 g", foods);
  assert.equal(Math.round(recipeNutrients(recipeForMeal(updated, "m2", "")).calories), 357);
  assert.equal(saved.days["2026-12-20"].entries[0].nutrients.calories, 410);
  assert.equal(saved.recipes[0].ingredients[2].amount, 10);
  assert.equal(batch.changes.length, 1);
});

test("editing a logged portion replaces only that entry and deleting it leaves the saved recipe alone", async () => {
  const foods = await decodeCatalog(manifest, payload);
  const day = "2026-12-20";
  const recipe = recipeForMeal(mealFromText("40 g curd", foods), "saved", "Lunch");
  const entry = mealEntry(recipe, "Lunch");
  const other = mealEntry(recipe, "Lunch");
  const diary = diarySchema.parse(savePersonalRecipe({ ...emptyDiary, days: { [day]: { entries: [entry, other], complete: true } } }, recipe));
  const changed = recipeForMeal(mealFromText("80 g curd, 10 g mustard oil", foods), "updated", "Bowl");
  const updated = diarySchema.parse(reviseEntry(diary, day, entry, mealEntry(changed, "Dinner")));
  const [current, untouched] = updated.days[day].entries;
  assert.equal(updated.days[day].complete, false);
  assert.equal(current.id, entry.id);
  assert.equal(current.slot, "Dinner");
  assert.equal(current.name, "Bowl");
  assert.equal(current.loggedGrams, undefined);
  assert.deepEqual(current.nutrients, recipeNutrients(changed));
  assert.deepEqual(untouched, diary.days[day].entries[1]);
  assert.match(reviseEntry(updated, day, entry, null), /changed/i);
  const deleted = reviseEntry(updated, day, current, null);
  assert.deepEqual(deleted.days[day].entries, [untouched]);
  assert.deepEqual(deleted.recipes, diary.recipes);
  assert.deepEqual(deleted.foodLibrary, diary.foodLibrary);
  assert.match(reviseEntry(deleted, day, current, entry), /removed/i);
});

test("editing and deleting a swap keeps the original coach evidence until its last entry is gone", async () => {
  const { summarizeDiaryDay, mealLogState } = load("coach-plan");
  const day = "2026-12-20";
  const plan = { meal_id: "lunch-1" };
  const recipe = recipeForMeal(mealFromText("40 g curd", await decodeCatalog(manifest, payload)), "swap", "Curd");
  const swap = { ...mealEntry(recipe, "Lunch"), plannedMeal: "offplan:lunch-1", coachPlanVersion: 8, coachDietVersion: 4 };
  const sibling = { ...swap, id: "second" };
  const diary = withEntry(withEntry(emptyDiary, day, sibling), day, swap);
  const doubled = mealEntry({ ...recipe, id: "edited", ingredients: [{ ...recipe.ingredients[0], amount: 80 }] }, "Snack");
  const updated = reviseEntry(diary, day, swap, doubled);
  const entries = updated.days[day].entries;
  assert.deepEqual(entries.map(e => e.id), [sibling.id, swap.id]);
  assert.equal(entries[1].slot, "Lunch");
  assert.equal(entries[1].nutrients.calories, 2 * swap.nutrients.calories);
  const partial = reviseEntry(updated, day, sibling, null);
  const remaining = partial.days[day].entries;
  assert.equal(mealLogState(remaining, plan), "Swapped");
  assert.deepEqual(summarizeDiaryDay(day, remaining, null).mealEvidence,
    [{ mealID: plan.meal_id, state: "swapped", planVersion: 8, dietVersion: 4 }]);
  const last = reviseEntry(partial, day, remaining[0], null);
  assert.equal(mealLogState(last.days[day].entries, plan), "Planned");
  assert.equal(summarizeDiaryDay(day, last.days[day].entries, null).calories, 0);
});

test("an upgrade queues existing saved recipes once, preserves pending edits and yields to newer cloud copies", () => {
  const recipes = Array.from({ length: 10 }, (_, n) => ({ id: `recipe-${n}`, name: `Lunch ${n}`,
    servings: 1, ingredients: [{ food: catalog[0], amount: 100 + n }] }));
  const edited = savePersonalRecipe({ ...emptyDiary, recipes }, { ...recipes[0], name: "Local edit" });
  const queued = diarySchema.parse(queueSavedRecipes(edited));
  const first = libraryBatch(queued);
  assert.equal(first.changes.length, 8);
  assert.deepEqual(first.changes[0], libraryBatch(edited).changes[0]);
  assert.ok(first.changes.slice(1).every(c => c.kind === "recipe" && c.stamp === 1));
  const winners = first.changes.map(c => c.value.id === "recipe-3"
    ? { ...c, stamp: 2, value: { ...c.value, name: "Updated elsewhere" } } : c);
  const restored = diarySchema.parse(mergeLibrary(queued, first, { items: winners, cursor: 8, more: true }));
  assert.equal(restored.recipes.find(r => r.id === "recipe-3").name, "Updated elsewhere");
  const second = libraryBatch(queueSavedRecipes(restored));
  assert.equal(second.changes.length, 2);
  const done = mergeLibrary(restored, second, { items: second.changes, cursor: 10, more: false });
  assert.deepEqual(libraryBatch(queueSavedRecipes(done)), { changes: [], cursor: 10 });
  assert.equal(done.recipes.length, 10);
});

test("a saved personal recipe restores its labels, not public ingredient copies or another day's entries", async () => {
  const foods = await decodeCatalog(manifest, payload);
  const rice = findFoods(foods, "rice")[0];
  const milk = foodSchema.parse({ id: "my-milk", name: "My milk", category: "Manual", source: "manual",
    unit: "ml", portion: 100, portionLabel: "100 ml", aliases: [], nutrients: { calories: 60 } });
  const recipe = { id: "meal", name: "My breakfast", servings: 1, ingredients: [
    { food: { ...rice, source: "manual", aliases: [] }, amount: 50 }, { food: milk, amount: 125 },
  ] };
  const saved = diarySchema.parse(savePersonalRecipe(emptyDiary, recipe));
  const sent = libraryBatch(saved);
  assert.deepEqual(sent.changes.map(x => x.value.id), [milk.id, recipe.id]);
  const reload = diarySchema.parse(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(libraryBatch(reload), sent);
  const receipt = { cursor: 2, more: false, items: sent.changes };
  const restored = mergeLibrary(emptyDiary, libraryBatch(emptyDiary), receipt);
  assert.deepEqual(restored.personalFoods, [milk]);
  assert.equal(restored.recipes[0].ingredients[0].food.catalog.revision, manifest.sha256);
  assert.deepEqual(nutrientReading([recipeNutrients(restored.recipes[0])], "protein"),
    { amount: rice.nutrients.protein / 2, complete: false });
  assert.deepEqual(restored.days, {});
  assert.equal(rememberFood(restored, milk), restored);
  assert.equal(rememberFood(restored, rice), restored);
  assert.deepEqual(libraryBatch(restored), { cursor: 2, changes: [] });
  assert.equal(recipePlate(restored.recipes[0].name, restored.recipes[0].ingredients.map(i => i.food.name)), "bowl");
  assert.equal(recipePlate("Sunday lunch", ["Licious Mutton Curry Cut", "Curd"]), "curry");
});

test("an incomplete library receipt cannot clear a save, and a late reply cannot overwrite a newer recipe", () => {
  const meal = { id: "meal", name: "Before", servings: 1, ingredients: [{ food: catalog[0], amount: 100 }] };
  const first = savePersonalRecipe(emptyDiary, meal);
  const sent = libraryBatch(first);
  const next = savePersonalRecipe(first, { ...meal, name: "After" });
  assert.throws(() => mergeLibrary(next, sent, { items: [], cursor: 1, more: false }), /Incomplete/);
  assert.throws(() => mergeLibrary(next, sent, { items: sent.changes, cursor: 0, more: true }), /Incomplete/);
  const late = { items: sent.changes, cursor: 1, more: false };
  const merged = mergeLibrary(next, sent, late);
  assert.equal(merged.recipes[0].name, "After");
  const retry = libraryBatch(merged);
  assert.equal(retry.changes.length, 1);
  assert.ok(retry.changes[0].stamp > sent.changes[0].stamp);
  const confirmed = mergeLibrary(merged, retry, { items: retry.changes, cursor: 2, more: false });
  assert.equal(mergeLibrary(confirmed, sent, late), confirmed);
  assert.deepEqual(libraryBatch(confirmed).changes, []);
  const ahead = Date.now() + 60_000;
  const restored = mergeLibrary(confirmed, libraryBatch(confirmed), {
    items: [{ ...retry.changes[0], stamp: ahead }], cursor: 3, more: false,
  });
  assert.ok(libraryBatch(savePersonalRecipe(restored, meal)).changes[0].stamp > ahead);
});

test("confirmed barcode products outrank equal public results without uploading a scaled portion", async () => {
  const foods = await decodeCatalog(manifest, payload);
  const product = productFood("3017620422003", { product: { product_name: "Mustard oil",
    nutriments: { "energy-kcal_100g": 885 } } });
  const saved = rememberFood(emptyDiary, product);
  assert.equal(findIngredients([...foods, ...saved.personalFoods], "Mustard oil").matches[0].id, product.id);
  assert.equal(libraryBatch(saved).changes[0].value.nutrients.calories, 885);
  assert.equal(rememberFood(saved, product), saved);
});

test("the active release ranks individual ingredients without offering cooked dishes or blends", async () => {
  const foods = await decodeCatalog(manifest, payload);
  assert.equal(manifest.scope, "ingredients");
  assert.ok(foods.every(f => f.catalog.kind === "ingredient" && ["raw", "dry", "as-sold"].includes(f.catalog.preparation)));
  for (const query of ["biryani", "aloo paratha", "masala dosa", "butter chicken", "vada pav",
    "chana masala", "cooked rice", "boiled egg", "roasted chicken", "garam masala", "ketchup", "white bread"]) {
    assert.deepEqual(findFoods(foods, query).map(f => f.name), [], query);
  }
  const first = {
    mutton: "in-goat-meat-raw", "raw mutton": "in-goat-meat-raw", "मटन": "in-goat-meat-raw",
    "mustard oil": "in-mustard-oil", "सरसों का तेल": "in-mustard-oil", curd: "usda-171284",
    rice: "in-white-rice-long-grain-dry", "चावल": "in-white-rice-long-grain-dry",
    "চাল": "in-white-rice-long-grain-dry", "toor dal": "in-split-toor-dal-dry",
    egg: "in-whole-hen-egg-without-shell", chicken: "in-chicken-meat-without-skin-raw",
    poha: "product-label-2265565", makhana: "product-maker-raw-phool-makhana",
  };
  for (const [query, id] of Object.entries(first)) {
    const results = findFoods(foods, query);
    assert.equal(results[0]?.id, id, query);
    assert.equal(new Set(results.map(food => food.id)).size, results.length);
  }
  const flakes = findFoods(foods, "அவல்", "Grains and flours")[0];
  assert.equal(flakes.catalog.gtin, "011433115674");
  assert.match(flakes.name, /BANSI/);
  assert.equal(findFoods(foods, "poha dry")[0].id, flakes.id);
  assert.equal(findFoods(foods, "poha", "Breakfast").length, 0);
  for (const query of ["licious mutton", "bone-in mutton"]) {
    const { matches, alternatives } = findIngredients(foods, query);
    assert.equal(alternatives, true);
    assert.equal(matches[0].id, "in-goat-meat-raw");
    assert.equal(matches[0].catalog.preparation, "raw");
    assert.equal(findIngredients(foods, query, "Fruit").matches.length, 0);
  }
  assert.equal(findIngredients(foods, "raw goat").alternatives, false);
});

test("weighed entries keep the release, evidence and nutrient snapshot without mixing carb conventions", async () => {
  const { makeFoodEntry } = load("model");
  const foods = await decodeCatalog(manifest, payload);
  const rice = findFoods(foods, "chawal")[0];
  const logged = makeFoodEntry(rice, 180, "Lunch");
  const saved = diarySchema.parse(withEntry(emptyDiary, "2026-12-19", logged));
  rice.nutrients.calories = 999;
  const snapshot = saved.days["2026-12-19"].entries[0];
  assert.equal(snapshot.nutrients.calories, 657);
  assert.equal(snapshot.loggedGrams, 180);
  assert.equal(snapshot.foodId, rice.id);
  assert.equal(snapshot.catalogRevision, manifest.sha256);
  const estimated = makeFoodEntry(findFoods(foods, "khoya")[0], 150, "Dinner");
  assert.match(estimated.portion, /AI upper estimate/);
  assert.equal(estimated.nutrients.calories, 597);
  assert.equal(estimated.nutrients.sodium, undefined);
  const dal = makeFoodEntry(findFoods(foods, "toor dal")[0], 150, "Lunch");
  assert.equal(dal.nutrients.carbs, undefined);
  assert.ok(dal.reportedCarbs > 0);
  assert.equal(nutrientReading([logged.nutrients, dal.nutrients], "carbs").complete, false);
  const mixed = sumNutrients([logged.nutrients, dal.nutrients]);
  assert.equal(mixed.carbs, logged.nutrients.carbs);
  assert.ok(mixed.partial.includes("carbs"));
  assert.equal(mixed.protein, logged.nutrients.protein + dal.nutrients.protein);
  assert.ok(!mixed.partial.includes("protein"));
});

test("ingredient nutrition follows the edible portion and does not redistribute a manual meal override", async () => {
  const { portionNutrition } = load("model");
  const foods = await decodeCatalog(manifest, payload);
  const draft = mealFromText("350 g raw bone-in mutton (240 g meat), 40 g curd and 10 g mustard oil", foods);
  const recipe = recipeForMeal({ ...draft, kcal: 410 }, "recipe", "Dinner");
  const parts = draftFromRecipe(recipe, .5).rows.map(row => portionNutrition(row.food, Number(row.amount)).nutrients);
  assert.deepEqual(parts.map(part => Math.round(part.calories)), [131, 12, 44]);
  assert.equal(parts[0].protein.toFixed(1), "24.7");
  assert.equal(parts[2].fat, 5);
  assert.equal(parts[2].protein, 0);
  assert.equal(recipeNutrients(recipe, .5).calories, 205);
  const dal = portionNutrition(findFoods(foods, "toor dal")[0], 50);
  assert.equal(dal.nutrients.carbs, undefined);
  assert.equal(dal.reportedCarbs, 29.3);
  const label = portionNutrition({ unit: "ml", nutrients: { calories: 68 } }, 150);
  assert.deepEqual(label.nutrients, { calories: 102 });
});

test("coach ingredient nutrition is already scaled and only complete values add across duplicate components", () => {
  const { flattenMealIngredients } = load("coach-plan");
  const curd = { name: "Curd", amount: 40, unit: "g", kcal: 24.4, protein_g: 1.4, carbs_g: 1.9, fat_g: 1.3 };
  const meal = { items: [{ kind: "recipe", kcal: 550, components: [
    curd, { name: "Herbs", amount: 2, unit: "g" },
  ] }] };
  const [single, herbs] = flattenMealIngredients(meal);
  assert.deepEqual(single.nutrients, { calories: 24.4, protein: 1.4, carbs: 1.9, fat: 1.3 });
  assert.deepEqual(herbs.nutrients, {});
  const [both] = flattenMealIngredients(meal, { items: [
    { ...curd, amount: 0.04, unit: "kg", protein_g: null, fat_g: 0 },
  ] });
  assert.equal(both.amount, 80);
  assert.deepEqual(both.nutrients, { calories: 48.8, carbs: 3.8, fat: 1.3 });
});

test("an incomplete or modified release cannot replace cached food data", async () => {
  await assert.rejects(decodeCatalog(manifest, payload.subarray(0, -1)), /checksum/);
  await assert.rejects(decodeCatalog({ ...manifest, count: manifest.count + 1 }, payload), /Incomplete/);
});

test("a previously cached cooked dish cannot enter search but its diary entry remains readable", async () => {
  const { makeFoodEntry } = load("model");
  const previous = { ...catalog.find(f => f.id === "usda-169757"), source: "catalog",
    catalog: { preparation: "cooked", method: "reference", reference: "usda:169757", carbBasis: "total",
      revision: "a".repeat(64) } };
  const oldBytes = Buffer.from(JSON.stringify([previous]));
  const sha256 = createHash("sha256").update(oldBytes).digest("hex");
  await assert.rejects(decodeCatalog({ ...manifest, count: 1, sha256 }, oldBytes), /ingredient|preparation/);
  const logged = makeFoodEntry(previous, 180, "Lunch");
  const diary = diarySchema.parse(withEntry(emptyDiary, "2026-12-19", logged));
  assert.equal(diary.days["2026-12-19"].entries[0].nutrients.calories, 234);
});

async function preparedFoods() {
  const release = JSON.parse(readFileSync(join(root, "public/foods/v2/catalog.json"), "utf8"));
  return decodeCatalog(release, readFileSync(join(root, `public/foods/v2/india-${release.sha256}.json`)));
}

test("v2 distinguishes weighed states in either order and never promotes an ambiguous family or prepared dish", async () => {
  const foods = await preparedFoods();
  const kcal = (text, list) => mealFromText(text, list).rows[0].food?.nutrients.calories;
  for (const list of [foods, [...foods].reverse()]) {
    for (const text of ["chawal", "चावल", "rice", "homemade dal", "dal", "Licious raw chicken breast", "fried rice", "chicken biryani"]) {
      assert.equal(kcal("100 g " + text, list), undefined, text);
    }
    for (const [name, expected] of [
      ["raw rice", 365], ["uncooked rice", 365], ["kaccha chawal", 365], ["चावल कच्चा", 365],
      ["cooked rice", 130], ["steamed rice", 130], ["paka hua chawal", 130], ["पका हुआ चावल", 130],
      ["boiled egg", 155], ["boiled rajma", 127], ["cooked brown rice", 123], ["raw brown rice", 367],
    ]) assert.equal(kcal(`100 g ${name}`, list), expected, name);
  }
  const personal = { ...catalog[0], id: "mine", aliases: [], source: "manual", name: "Cooked rice", nutrients: { calories: 140 } };
  assert.equal(kcal("100g cooked rice", [...foods, personal]), 140);
  assert.equal(kcal("100g raw rice", [personal, ...foods]), 365);
  assert.equal(kcal("100g rice", [personal]), undefined);
  const cooked = foods.find(f => f.id === "usda-169757");
  const old = Buffer.from(JSON.stringify([{ ...cooked, catalog: { ...cooked.catalog, kind: "ingredient" } }]));
  await assert.rejects(decodeCatalog({ ...manifest, count: 1, sha256: createHash("sha256").update(old).digest("hex") }, old), /raw|cooked|preparation/);
});

test("rice, curd and mustard oil give 219 kcal; edits reuse the snapshot unless identity changes", async () => {
  const foods = await preparedFoods();
  const draft = parseMeal("100 g chawal, curd and some mustard oil");
  const ready = editMeal(draft, "after cooking, 30 g dahi and 8 g oil");
  const meal = resolveMeal(ready, foods);
  assert.deepEqual(meal.rows.map(r => r.food?.id), ["usda-169757", "usda-171284", "in-mustard-oil"]);
  const saved = recipeForMeal(meal, "dinner", "");
  assert.equal(Math.round(recipeNutrients(saved).calories), 219);
  const changed = reviseMeal(meal, "rice to 150 g", []);
  assert.equal(changed.rows[0].food, meal.rows[0].food);
  assert.equal(Math.round(recipeNutrients(recipeForMeal(changed, "dinner", "")).calories), 284);
  const raw = reviseMeal(changed, "actually raw rice 100 g", foods);
  assert.equal(raw.rows[0].food.nutrients.calories, 365);
  const corrected = reviseMeal(draftFromRecipe(saved), "actually raw rice", foods);
  assert.equal(reviewIssue(corrected.rows[0]), "");
  assert.equal(corrected.rows[0].amount, "100");
  assert.equal(corrected.rows[0].food.nutrients.calories, 365);
  assert.equal(Math.round(recipeNutrients(saved).calories), 219);
  const two = mealFromText("100 g cooked rice, 50 g cooked chawal", foods);
  assert.equal(two.rows.length, 2);
  assert.equal(recipeNutrients(recipeForMeal(two, "lunch", "")).calories, 195);
  const incomplete = editMeal(meal, "add banana");
  assert.equal(resolveMeal(incomplete, []), incomplete);
  assert.throws(() => recipeForMeal(incomplete, "bad", ""), /weight missing/i);
});

test("no search after a unit mismatch or an ambiguous edit, and preparation changes replace a stale label", async () => {
  const foods = await preparedFoods();
  const { lookupItems } = load("food-resolution");
  const meal = mealFromText("150ml whole milk, 200 g raw Licious chicken breast", foods);
  assert.deepEqual(lookupItems(meal), []);
  assert.match(reviewIssue(meal.rows[0]), /150 ml/);
  const original = mealFromText("100g cooked rice", foods);
  const changed = reviseMeal(original, "use 80 g raw rice", foods);
  assert.doesNotMatch(changed.rows[0].label, /cooked/i);
  assert.equal(changed.rows[0].food.nutrients.calories, 365);
  assert.equal(parseMeal("120 g raw chicken breast with skin").rows.length, 1);
  assert.equal(mealFromText("120 g raw chicken breast with skin", foods).rows[0].food.nutrients.calories, 172);
  assert.throws(() => editMeal(original, "100g rice to 50 g"), /weight|change/i);
  assert.throws(() => editMeal(original, "remove rice and add 100 g"), /name/i);
  const conflict = parseMeal("100g rice curd");
  assert.match(questions(conflict.rows[0])[0].message, /separate/i);
  const filled = answerLine(answerLine(conflict.rows[0], "amount", "120"), "state", "before");
  assert.equal(lookupItems({ ...conflict, rows: [filled] }).length, 0);
  assert.ok(questions(filled).length);
});

test("conflicting private profiles and package labels require a choice rather than a first-result guess", async () => {
  const foods = await preparedFoods();
  const { lookupItems } = load("food-resolution");
  const personal = ["a", "b"].map((id, i) => ({ ...catalog[0], id, source: "manual", aliases: [],
    name: "My curd", nutrients: { calories: 60 + i } }));
  const row = mealFromText("50g my curd", [...personal, ...foods]).rows[0];
  assert.equal(row.food, undefined);
  assert.equal(row.lookup.choices.length, 2);
  assert.deepEqual(lookupItems({ title: "", rows: [row] }), []);
  assert.equal(mealFromText("50g poha", foods).rows[0].food, undefined);
  assert.equal(mealFromText("50g BANSI thick poha", foods).rows[0].food?.id, "product-label-2265565");
  assert.equal(mealFromText("100g atta", foods).rows[0].food?.id, "usda-168893");
  assert.equal(mealFromText("100g kachcha chawal", foods).rows[0].food?.nutrients.calories, 365);
  assert.equal(mealFromText("100g dry quinoa", foods).rows[0].food?.nutrients.calories, 368);
});

test("only a deliberate, preparation-compatible generic alternative carries the original weight", async () => {
  const foods = await preparedFoods();
  const raw = mealFromText("100g raw Licious boneless chicken breast", foods).rows[0];
  const cooked = mealFromText("100g cooked Licious boneless chicken breast", foods).rows[0];
  assert.equal(raw.food, undefined);
  const generic = genericAlternative(raw, foods);
  assert.equal(generic.id, "in-chicken-breast-skinless-raw");
  assert.equal(genericAlternative(cooked, foods), undefined);
  assert.equal(replaceLineFood(raw, generic).amount, "100");
  assert.equal(replaceLineFood(cooked, generic).amount, "");
  const rice = mealFromText("100g cooked chawal", foods).rows[0];
  const dry = foods.find(f => f.id === "in-white-rice-long-grain-dry");
  assert.equal(replaceLineFood(rice, dry).amount, "");
  assert.equal(replaceLineFood(rice, dry).state, "before");
  assert.equal(findIngredients(foods, "cooked Licious chicken breast").matches.length, 0);
  const saved = { ...catalog[0], id: "my-rice", name: "Cooked chawal", aliases: [], source: "manual", nutrients: { calories: 135 } };
  assert.equal(mealFromText("100g cooked rice", [saved, ...foods]).rows[0].food.id, saved.id);
});

test("retyping only one clause keeps the other answers and scanned labels, but not an old match for a changed clause", async () => {
  const foods = await preparedFoods();
  const answered = editMeal(parseMeal("100 g chawal, curd"), "after cooking, 30g dahi");
  const first = resolveMeal(answered, foods);
  const label = { ...catalog[0], source: "manual", id: "scanned", name: "My snack", aliases: [] };
  const added = { ...replaceLineFood(undefined, label), amount: "40", attached: true };
  const initial = { ...first, rows: [...first.rows, added] };
  const revised = parseMeal("100 g chawal, 50g paneer", undefined, initial);
  assert.equal(revised.rows[0], first.rows[0]);
  assert.equal(revised.rows[1].food, undefined);
  assert.equal(revised.rows[2], added);
  const changed = parseMeal("100 g raw chawal, curd", undefined, initial);
  assert.equal(changed.rows[0].state, "before");
  assert.equal(changed.rows[0].food, undefined);
  assert.equal(changed.rows[1].amount, "30");
  const duplicate = parseMeal("100 g chawal, 100 g chawal", undefined, initial);
  assert.ok(duplicate.rows.slice(0,2).every(r => questions(r).some(q => q.field === "state")));
  const previous = parseMeal("150g homemade dal");
  previous.rows[0].lookup = { status: "pending" };
  const replacement = parseMeal("150g homemade dal and 100g tomato", undefined, previous);
  assert.equal(replacement.rows[0].lookup, undefined);
  assert.notEqual(replacement.rows[0].id, previous.rows[0].id);
  const changedState = editMeal(first, "replace chawal with dry rice");
  assert.equal(changedState.rows.at(-1).amount, "");
});

test("unresolved private phrases, ranges, and shared quantities are not eligible for external lookup", () => {
  const { lookupItems } = load("food-resolution");
  for (const text of ["100 g my family dish", "100 g chicken breast raw phone 123456789", "100 g soup for my diabetes",
    "100 g 1/2 cooked rice", "90–120 g curd", "100 g cooked rice and curd together", "rice and curd 100g"]) {
    const draft = parseMeal(text);
    assert.equal(lookupItems(draft).length, 0, text);
  }
  const ambiguous = parseMeal("rice and curd 100g");
  assert.ok(ambiguous.rows.every(row => questions(row).some(q => q.field === "amount")));
  assert.equal(parseMeal("1 tbsp oil").rows[0].label, "Oil");
});

test("speech parsing accepts grounded names, preserves omitted ingredients and does not guess a dal preparation", async () => {
  const { lookupItems } = load("food-resolution");
  const foods = await preparedFoods();
  const phrase = "I ate 100g cooked rice today it was delicious";
  assert.equal(needsInterpretation(phrase), true);
  assert.deepEqual(lookupItems(parseMeal(phrase)), []);
  const hint = { title: "Rice", changes: [{ action: "add", phrase, ingredient: "cooked rice", search: "rice" }] };
  const parsed = parseMeal(phrase + ", some mustard oil", hint);
  assert.deepEqual(parsed.rows.map(r => [r.label, r.amount]), [["Cooked rice", "100"], ["Mustard oil", ""]]);
  assert.deepEqual(lookupItems(parsed), []);
  const malicious = { title: "", changes: [{ ...hint.changes[0], phrase: "100g raw Licious chicken breast", ingredient: "chicken breast" }] };
  const branded = mealFromText(malicious.changes[0].phrase, foods, malicious);
  assert.equal(branded.rows[0].food, undefined);
  assert.equal(lookupItems(branded)[0].brand, "Licious");
  for (const name of ["dal", "moong dal", "masoor dal", "toor dal", "chana dal"]) {
    const meal = mealFromText(`100g ${name}`, foods);
    assert.deepEqual(questions(meal.rows[0]).map(q => q.field), ["state"], name);
    assert.equal(meal.rows[0].food, undefined);
    assert.equal(lookupItems(meal).length, 0);
  }
  assert.equal(lookupItems(parseMeal("150g homemade dal")).length, 1);
  assert.equal(mealFromText("100g dry masoor dal", foods).rows[0].food.nutrients.calories, 358);
  assert.equal(mealFromText("100g cooked masoor dal", foods).rows[0].food, undefined);
  assert.equal(parseMeal("rice and a little oil").rows[1].label, "Oil");
  assert.equal(mealFromText("I also had 50g of dahi", foods).rows[0].food.id, "usda-171284");
});

test("cloud requests deduplicate only identical food identities and contain no portions, history or prompt", async () => {
  const { lookupItems, markLookup, mergeResolution, parseReceipt } = load("food-resolution");
  const foods = await preparedFoods();
  const meal = parseMeal("200 g raw Licious chicken breast, 150 g raw Licious chicken breast, 100 g cooked rice, curd");
  assert.deepEqual(lookupItems(meal), []);
  const complete = resolveMeal(editMeal(meal, "30 g dahi"), foods);
  const items = lookupItems(complete);
  assert.deepEqual(items, [{ key: complete.rows[0].id, product: "chicken breast", brand: "Licious", unit: "g", market: "IN", preparation: "raw" }]);
  const profile = { name: "Licious chicken breast", aliases: [], unit: "g", portionLabel: "100 g", portion: 100,
    source: "catalog", category: "Discovery", id: crypto.randomUUID(), nutrients: { calories: 127, protein: 21.6, carbs: 0, fat: 4.5 },
    discovery: { method: "sourced", note: "Sample pack", url: "https://example.test/pack", checkedAt: Date.now(), provider: "openai", preparation: "raw" } };
  const id = crypto.randomUUID();
  const response = { requestId: id, revision: 9, items: [{ key: items[0].key, status: "matched", food: profile }] };
  const receipt = parseReceipt(response, id, items);
  const resolved = mergeResolution(complete, items, receipt);
  assert.deepEqual(resolved.rows.map(r => r.amount), ["200", "150", "100", "30"]);
  assert.equal(resolved.rows[1].food.id, profile.id);
  assert.deepEqual(lookupItems(resolved), []);
  assert.equal(rememberFood(emptyDiary, profile), emptyDiary);
  const corrected = { ...complete, rows: complete.rows.map(r => ({ ...r, id: crypto.randomUUID() })) };
  assert.equal(mergeResolution(corrected, items, receipt), corrected);
  const pending = markLookup(complete, items, "pending");
  const changed = editMeal(pending, "remove cooked rice");
  const shifted = { ...changed, rows: changed.rows.slice(1) };
  const row = mergeResolution(shifted, items, receipt).rows[0];
  assert.equal(row.amount, "150");
  assert.equal(row.food.id, profile.id);
  const old = { ...pending, rows: [answerLine(pending.rows[0], "state", "after")] };
  assert.equal(mergeResolution(old, items, receipt), old);
  const failed = markLookup(corrected, items, "unavailable");
  assert.ok(failed.rows.every(r => !r.lookup));
  for (const bad of [{ ...response, requestId: crypto.randomUUID() }, { ...response, items: [] },
    { ...response, items: [{ ...response.items[0], food: { ...profile, unit: "ml" } }] },
    { ...response, items: [{ ...response.items[0], food: { ...profile, discovery: { ...profile.discovery, preparation: "cooked" } } }] },
  ]) assert.throws(() => parseReceipt(bad, id, items));
});

test("generic nutrition stays approximate after weighing and saving, but changing to a label removes the tag", async () => {
  const foods = [...await preparedFoods(), ...pilot.packages];
  const mixed = resolveMeal(pilotMeal("20 g raw chicken breast skinless, 20 g Amul Pure Milk Cheese Slices"), foods);
  assert.deepEqual(mixed.rows.map(row => isApproximateNutrition(row.food)), [true, false]);
  const entry = mealEntry(recipeForMeal(mixed, "meal", ""), "Lunch");
  const saved = diarySchema.parse(withEntry(emptyDiary, "2026-12-22", entry));
  const reopened = draftFromRecipe(saved.days["2026-12-22"].entries[0].meal);
  assert.deepEqual(reopened.rows.map(row => isApproximateNutrition(row.food)), [true, false]);
  const chicken = answerLine(reopened.rows[0], "amount", "25");
  assert.equal(isApproximateNutrition(chicken.food), true);
  for (const source of ["barcode", "manual"]) {
    const label = { ...catalog[0], id: "my-chicken", name: "Chicken breast", source, unit: "g", aliases: [] };
    assert.equal(isApproximateNutrition(replaceLineFood(chicken, label).food), false);
  }
  assert.equal(isApproximateNutrition(resolveMeal(pilotMeal("50 g white bread"), foods).rows[0].food), true);
});

test("a discovered estimate requires approval and keeps its attribution on recipe sync without becoming a personal label", async () => {
  const { lookupItems, mergeResolution } = load("food-resolution");
  const meal = parseMeal("150 g homemade dal");
  const items = lookupItems(meal);
  const food = { name: "Homemade dal", aliases: [], unit: "g", portionLabel: "100 g", portion: 100,
    source: "catalog", category: "Discovery", id: crypto.randomUUID(), nutrients: { calories: 115 },
    discovery: { method: "estimate", note: "Plain lentils", checkedAt: Date.now(), provider: "google", preparation: "as-sold" } };
  const resolved = mergeResolution(meal, items, { items: [{ key: items[0].key, status: "estimate", food }] });
  assert.throws(() => recipeForMeal(resolved, "meal", ""), /estimate/i);
  const accepted = { ...resolved, rows: [{ ...resolved.rows[0], accepted: true }] };
  const recipe = recipeForMeal(accepted, "meal", "");
  const saved = savePersonalRecipe(emptyDiary, recipe);
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  const batch = foodLibraryBatch(libraryBatch(saved));
  assert.equal(batch.changes.length, 1);
  assert.equal(batch.changes[0].value.ingredients[0].food.discovery.method, "estimate");
  assert.equal(isApproximateNutrition(draftFromRecipe(batch.changes[0].value).rows[0].food), true);
  assert.equal(reviewIssue(draftFromRecipe(recipe).rows[0]), "");
  assert.equal(recipeNutrients(recipe).protein, undefined);
});

test("trends evaluate logged days within the 7-day window and never diagnose missing labels", () => {
  const end = "2026-12-01";
  const days = {};
  const add = (offset, nutrients) => {
    days[daysFrom(end, offset)] = { complete: false, entries: [{ nutrients }] };
  };
  for (let i = 0; i < 3; i++) add(-i, { calories: 1600, iron: 2, vitaminC: 100 });
  add(-4, sumNutrients([{ calories: 800, iron: 1 }, { calories: 300 }]));
  add(-5, { calories: 1500 });
  add(-7, { calories: 1600, iron: 0 });
  assert.equal(nutrientTrends(days, end).metrics.find(({ key }) => key === "iron").low, false);
  add(-3, { calories: 1600, iron: 2, vitaminC: 100 });
  const result = nutrientTrends(days, end);
  assert.equal(result.completedDays, 6);
  assert.equal(result.metrics.find(({ key }) => key === "iron").observations, 4);
  assert.deepEqual(result.metrics.filter(({ low }) => low).map(({ key }) => key), ["iron"]);
  assert.equal(result.metrics.find(({ key }) => key === "vitaminC").average, 100);
  assert.equal(result.metrics.find(({ key }) => key === "vitaminD").average, undefined);
});

test("a label scan prefers the printed per-100 column and never takes a missing value from servings or RDA", () => {
  const reading = readNutritionLabel(["Plain Curd", "Nutrition Information", "Serving size 25 g",
    "Nutrients Per serving Per 100 g % RDA per serving", "Energy (kcal) 20 80 1%", "Protein (g) 2 8 4%",
    "Total Fat (g) 0 0 0%", "Total sugars (g) 0.8 3.2", "Added sugars (g) 0 0", "Carbohydrate (g) 3.6 2%",
    "Sodium (mg) 22.5 90 1%", "Saturated fat (g) <0.1 <0.3"]);
  assert.deepEqual(reading, {
    name: "Plain Curd", basis: 100, unit: "g", servingSize: 25,
    values: { calories: 80, protein: 8, fat: 0, sugar: 3.2, addedSugar: 0, sodium: 90 },
  });
});

test("a measured brand with multiple checked packs keeps the weight and only looks up unresolved companions", async () => {
  const { lookupItems } = load("food-resolution");
  const foods = [...await preparedFoods(), ...pilot.packages];
  const draft = resolveMeal(pilotMeal("2 boiled eggs, 54 g chicken salami, 20 g Amul cheese"), foods);
  const [eggs, salami, cheese] = draft.rows;
  assert.equal(cheese.food, undefined);
  assert.deepEqual(questions(cheese).map(q => q.field), ["product"]);
  assert.deepEqual(lookupItems(draft), []);
  const pack = cheese.lookup.choices.find(food => food.name === "Amul Slice-on-Slice");
  const chosen = answerLine(cheese, "product", pack.id);
  assert.equal(chosen.amount, "20");
  assert.equal(chosen.food.id, pack.id);
  assert.equal(chosen.counted, undefined);
  const ready = resolveMeal({ ...draft, rows: [eggs, salami, chosen] }, foods);
  assert.deepEqual(lookupItems(ready).map(item => item.product), ["chicken salami"]);
  const other = resolveMeal(pilotMeal("20 g Amul cheese block"), foods);
  assert.deepEqual(lookupItems(other).map(item => [item.brand, item.product]), [["Amul", "cheese block"]]);
});

test("a reported fruit size offers measured references but does not authorize a weight", async () => {
  const { mealClauses } = load("meal-planner");
  const { portionBases } = load("portion-references");
  for (const [text, name, count, grams] of [["a small banana", "Banana", 1, 101], ["two large apples", "Apples", 2, 223]]) {
    const [row] = pilotMeal(text).rows;
    assert.equal(row.label, name);
    assert.equal(row.amount, "");
    assert.equal(portionInput(row).serving.quantity, count);
    assert.ok(portionBases(row).some(basis => basis.grams === grams));
    assert.deepEqual(questions(row).map(q => q.field), ["amount"]);
    assert.equal(answerLine(row, "basis", String(grams)).amount, String(count * grams));
  }
  assert.equal(pilotMeal("a small banana 95g").rows[0].amount, "95");
  assert.equal(portionBases(pilotMeal("a small banana smoothie").rows[0]).length, 0);
  const text = "a small banana";
  const clauses = mealClauses(text, await checkLunaReading(text, [
    { phrase: "banana", food: "banana", portion: "a", each: "", basis: "", energy: "", role: "eaten" },
  ]));
  assert.equal(clauses[0].phrase, text);
});

test("portion edits prefer an explicit count and let the member resolve a genuine tie", async () => {
  const { mealClauses } = load("meal-planner");
  const edit = "Make that 2 slices";
  const proposed = { phrase: "2 slices", food: "Cheese", portion: "2 slices", each: "", basis: "", energy: "", role: "eaten" };
  const clauses = mealClauses(edit, await checkLunaReading(edit, [proposed], ["Cheese", "Bread"]));
  assert.equal(clauses[0].food, "");
  assert.equal(clauses[0].portion, "2 slices");
  assert.equal((await checkLunaReading(edit, [proposed], ["Apple"])).status, "unclear");
  const { PortionTargetQuestion } = load("meal-input");
  const first = resolvePortions(pilotMeal("1 slice Amul regular cheese, 50 g white bread"), [], pilot.packages);
  const changed = editMeal(first, "Make that 2 slices", undefined, pilot);
  assert.equal(changed.rows[0].amount, "40");
  assert.equal(changed.rows[1], first.rows[1]);
  for (const [draft, text, amounts] of [
    [resolvePortions(pilotMeal("1 slice Amul regular cheese, 1 slice Amul A+ cheese"), [], pilot.packages),
      "Make that 2 slices", ["20", "40"]],
    [pilotMeal("100g apple, 80g banana"), "Make it 120g", ["100", "120"]],
  ]) {
    assert.throws(() => editMeal(draft, text, undefined, pilot), error =>
      error instanceof PortionTargetQuestion && error.rows.every((row, i) => row === draft.rows[i]));
    const result = screenMeal(text, { intent: "food" }, draft, true, pilot, draft.rows[1].id);
    assert.deepEqual(result.draft.rows.map(row => row.amount), amounts);
    assert.equal(result.draft.rows[0], draft.rows[0]);
    assert.throws(() => editMeal(draft, text, undefined, pilot, "stale"), /ingredient changed/);
  }
});

test("package counts use exact SKU facts, never a convenient slice weight; edits and history preserve the basis", async () => {
  const { lookupItems } = load("food-resolution");
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  const resolve = text => resolvePortions(pilotMeal(text), [], pilot.packages);
  const ambiguous = resolve("1 slice Amul cheese");
  const row = ambiguous.rows[0];
  assert.equal(row.amount, "");
  assert.deepEqual(questions(row).map(q => q.field), ["product"]);
  assert.deepEqual(lookupItems(ambiguous, undefined, true), []);
  const chosen = row.lookup.choices.map(food => answerLine(row, "product", food.id));
  assert.deepEqual(chosen.map(r => r.amount), ["20", "20", "15"]);
  assert.deepEqual(chosen.map(r => r.food.nutrients.calories), [311, 316, 358]);
  const two = resolve("two slices of Amul Pure Milk cheese");
  assert.equal(two.rows[0].amount, "40");
  const saved = recipeForMeal(two, "two", "");
  const entry = mealEntry(saved, "Lunch");
  assert.equal(entry.nutrients.calories, 124.4);
  assert.equal(entry.nutrients.cholesterol, 30);
  assert.equal(entry.nutrients.transFat, 0);
  assert.match(entry.portion, /2 slices.*40 g/);
  const batch = libraryBatch(savePersonalRecipe(emptyDiary, saved));
  const copy = foodLibraryBatch(batch).changes[0].value;
  assert.equal(draftFromRecipe(copy).rows[0].fromPack, true);
  assert.equal(draftFromRecipe(copy, .5).rows[0].amount, "20");
  const changed = answerLine(two.rows[0], "amount", "45");
  assert.equal(recipeForMeal({ ...two, rows: [changed] }, "edited", "").ingredients[0].counted, undefined);
  assert.equal(editMeal(two, "make it 3 slices").rows[0].amount, "60");
  assert.throws(() => editMeal({ ...two, rows: [changed] }, "1 slice"), /measured weight/);
  assert.throws(() => editMeal(resolve("1 slice Amul regular cheese, 1 slice Amul A+ cheese"), "2 slices"), /one product/);
  assert.equal(saved.ingredients[0].amount, 40);
  const tampered = structuredClone(batch);
  tampered.changes[0].value.ingredients[0].amount = 42;
  assert.throws(() => foodLibraryBatch(tampered));
  assert.equal(resolve("1 slice Amul A+ cheese").rows[0].food.nutrients.calcium, 950);
  assert.equal(resolve("2 slices Amul Slice-on-Slice cheese").rows[0].amount, "30");
  assert.equal(resolve("1 slice Amul Pure Milk cheese 22 g").rows[0].amount, "22");
  for (const text of ["1 slice cheese", "1 slice Amul lite cheese", "1 packet Amul cheese", "1 slice Amul cheese block"]) {
    assert.equal(resolve(text).rows[0].amount, "", text);
  }
});

test("the inspected Moreish label answers grams in either word order but never treats a serving as one slice", async () => {
  const { lookupItems } = load("food-resolution");
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  for (const name of ["Moreish Multigrain Bread", "multigrain bread by Moreish"]) {
    const draft = resolvePortions(pilotMeal(`1 slice ${name}`), [], pilot.packages);
    const line = draft.rows[0];
    assert.equal(line.food.pack.servingSize, 50);
    assert.equal(line.amount, "");
    assert.match(questions(line)[0].message, /No verified weight per slice/);
    assert.deepEqual(lookupItems(draft, undefined, true), []);
    const weighed = { ...draft, rows: [answerLine(line, "amount", "25")] };
    assert.equal(recipeNutrients(recipeForMeal(weighed, "slice", "")).calories, 69.5);
    const meal = resolveMeal(pilotMeal(`50 g ${name}`), pilot.packages);
    const recipe = recipeForMeal(meal, "weighed", "");
    assert.equal(recipeNutrients(recipe).calories, 139);
    assert.equal(recipeNutrients(recipe).protein, 5);
    assert.deepEqual(lookupItems(meal), []);
    const snapshot = foodLibraryBatch(libraryBatch(savePersonalRecipe(emptyDiary, recipe))).changes[0].value;
    assert.equal(snapshot.ingredients[0].food.pack.fromPhoto, true);
    assert.equal(new URL(snapshot.ingredients[0].food.catalog.sourceUrl).hostname, "blinkit.com");
  }
  assert.equal(resolveMeal(pilotMeal("50 g Moreish Brown Bread"), pilot.packages).rows[0].food, undefined);
});

test("only a screened named package can resolve before grams, and the count never leaves the device", () => {
  const { lookupItems, parseReceipt, mergeResolution } = load("food-resolution");
  const text = "1 scoop of Amul whey, 2 scoops of Amul whey, ghee 100 kcal";
  const draft = pilotMeal(text);
  assert.deepEqual(lookupItems(draft), []);
  const items = lookupItems(draft, undefined, true);
  assert.deepEqual(items, [{ key: draft.rows[0].id, brand: "Amul", product: "whey", preparation: "as-sold", market: "IN", unit: "g" }]);
  assert.deepEqual(lookupItems({ ...draft, localOnly: true }, undefined, true), []);
  for (const input of ["bread", "2 slices of bread", "1 scoop whey", "1 scoop Amul whey, rice", "Amul whey", "1 cup Amul milk"]) {
    assert.deepEqual(lookupItems(pilotMeal(input), undefined, true), [], input);
  }
  const requestId = crypto.randomUUID();
  const profile = { id: crypto.randomUUID(), name: "Amul whey", source: "catalog", category: "Discovery", aliases: [],
    unit: "g", portion: 100, portionLabel: "100 g", nutrients: { calories: 370, protein: 75 },
    discovery: { method: "sourced", provider: "openai", checkedAt: Date.now(), preparation: "as-sold", note: "Fixture", url: "https://labels.example.test/whey" },
    pack: { version: 1, market: "IN", basis: 60, servings: [{ unit: "scoop", count: 2, amount: 60, evidence: "label" }] } };
  const receipt = parseReceipt({ requestId, revision: 1, items: [{ key: items[0].key, status: "matched", food: profile }] }, requestId, items);
  assert.deepEqual(mergeResolution(draft, items, receipt).rows.map(r => r.amount), ["30", "60", ""]);
  const corrected = { ...draft, rows: [answerLine(draft.rows[0], "amount", "28")] };
  assert.equal(mergeResolution(corrected, items, receipt).rows[0].amount, "28");
  const noEvidence = structuredClone(receipt);
  noEvidence.items[0].food.pack.servings = [];
  assert.equal(mergeResolution(draft, items, noEvidence).rows[0].amount, "");
});

test("printed count, nutrition column and barcode serving are separate facts", () => {
  const reading = readNutritionLabel(["Nutrition information", "Serving size: 2 biscuits (30 g)", "Per 100 g",
    "Calories 400", "Total sugars 8 g", "Added sugars 2 g", "Trans fat 0 g", "Cholesterol 9 mg", "Sodium 80 mg"]);
  assert.equal(reading.basis, 100);
  assert.deepEqual(reading.servings, [{ unit: "biscuit", count: 2, amount: 30, evidence: "label" }]);
  assert.equal(reading.values.cholesterol, 9);
  assert.equal(reading.values.addedSugar, 2);
  assert.deepEqual(readNutritionLabel(["Net 100 g (5 slices × 20 g)", "Per 100 g", "Energy 311 kcal"]).servings,
    [{ unit: "slice", count: 1, amount: 20, evidence: "label" }]);
  const pack = readNutritionLabel(["5 slices", "Net weight: 100 g (5U x 20 g)", "Serving size 20 g", "Amount per 100 g", "Energy 311 kcal"]);
  assert.equal(pack.net, 100);
  assert.equal(pack.servings[0].amount, 20);
  assert.equal(readNutritionLabel(["Per 100 g", "Energy 100 kcal", "25 g per sachet"]).servings[0].amount, 25);
  assert.equal(readNutritionLabel(["Net 100 g (5 slices × 30 g)", "Per 100 g", "Energy 311 kcal"]).servings, undefined);
  for (const lines of [["Serving size: 20g"], ["Serving size 1 slice (20 g)", "Serving size 1 slice (25 g)"],
    ["Serving size: 1 sachet (20 ml)"], ["Serving size: about 1 scoop (20 g)"]]) {
    assert.equal(readNutritionLabel(["Per 100 g", "Calories 400", ...lines]).servings, undefined);
  }
  const product = { product_name: "Test crackers", serving_quantity_unit: "g", serving_quantity: 30,
    serving_size: "2 biscuits (30g)", nutriments: { "energy-kcal_100g": 400, cholesterol_100g: .02, "trans-fat_100g": 0, iodine_100g: .000025 } };
  const food = productFood("3017620422003", { product });
  assert.equal(food.nutrients.cholesterol, 20);
  assert.deepEqual(food.pack.other, [{ name: "Iodine", unit: "µg", value: 25 }]);
  assert.equal(resolvePortions(parseMeal("3 biscuits Test crackers"), [food]).rows[0].amount, "45");
  const plain = productFood("3017620422003", { product: { ...product, serving_size: "30 g" } });
  assert.equal(resolvePortions(parseMeal("3 biscuits Test crackers"), [plain]).rows[0].amount, "");
});

test("nutrition labels keep weight, volume, units and missing values distinct", () => {
  const serving = readNutritionLabel(["Nutrition Facts", "Serving size 1 packet (30 g)", "Amount per serving",
    "Calories 120", "Calories from fat 40", "Protein 3.6g", "Dietary fiber 1.8 g", "Sodium 5%", "Iron 0.4 g"]);
  assert.equal(serving.basis, 30);
  assert.deepEqual(serving.values, { calories: 120, protein: 3.6, fiber: 1.8 });
  const per100 = normalizeLabel(serving.values, serving.basis);
  assert.equal(per100.calories, 400);
  assert.equal(per100.protein, 12);
  assert.equal(scaled(per100, 15 / 100).calories, 60);
  const liquid = readNutritionLabel(["Per 100 ml", "Energy 255 kJ / 61 kcal", "Protein 3,2 g", "Total fat 3.1 g"]);
  assert.equal(liquid.unit, "ml");
  assert.deepEqual(liquid.values, { calories: 61, protein: 3.2, fat: 3.1 });
  const missing = readNutritionLabel(["Energy 320 kJ", "Protein 3 g", "Sugar 1g", "Sugar 2g"]);
  assert.equal(missing.basis, undefined);
  assert.equal(missing.unit, undefined);
  assert.deepEqual(missing.values, { protein: 3 });
  assert.throws(() => normalizeLabel(serving.values, 0), /serving/);
  assert.throws(() => readNutritionLabel(["No table", "Energy 400 kJ", "Protein 8%"]), /No clear nutrition/);
});

test("label decimals and micrograms are not inflated into whole grams", () => {
  const label = readNutritionLabel(["Per 100 g", "Total fat .5g", "Protein 50 mcg",
    "Vitamin D (µg) 2", "Vitamin B12 1.5 mcg", "Sugars less than 1 g", "Sodium ? mg"]);
  assert.deepEqual(label.values, { fat: 0.5, vitaminD: 2, vitaminB12: 1.5 });
});

test("barcode lookup validates GTIN digits and uses label units, not estimated nutrients", () => {
  assert.ok(validBarcode("3017620422003"));
  assert.ok(!validBarcode("3017620422004"));
  assert.equal(canonicalBarcode("04252614", true), "042100005264");
  assert.ok(validBarcode(canonicalBarcode("04252614", true)));
  const food = productFood("3017620422003", { product: {
    product_name: "Example beverage", product_quantity_unit: "ml", product_quantity: "500",
    serving_quantity_unit: "ml", serving_quantity: 200,
    nutriments: { "energy-kj_100g": 418.4, sodium_100g: 0.13, "vitamin-b12_100g": 0.0000024, iron_100g: 0 },
    nutriments_estimated: { calcium_100g: 0.13 },
  } });
  assert.equal(food.unit, "ml");
  assert.equal(food.portion, 200);
  const { lineFor } = load("meal-input");
  assert.deepEqual(lineFor(food).market.options, [
    { format: "pack", size: 500, unit: "ml" }, { format: "serving", size: 200, unit: "ml" },
  ]);
  assert.ok(Math.abs(food.nutrients.calories - 100) < 1e-10);
  assert.equal(food.nutrients.sodium, 130);
  assert.equal(food.nutrients.vitaminB12, 2.4);
  assert.equal(food.nutrients.iron, 0);
  assert.equal(food.nutrients.calcium, undefined);
  assert.throws(() => productFood("3017620422003", { product: { product_name: "No label" } }), /No usable nutrition label/);
});

test("a scan offers a single printed net quantity without assuming a multipack or a serving", () => {
  const scan = quantity => productFood("3017620422003", { product: {
    product_name: "Example", brands: "Example, Maker", quantity, nutriments: { "energy-kcal_100g": 40 },
  } });
  assert.equal(scan("400 g e").name, "Example · Maker");
  assert.equal(scan("400 g e").pack.net, 400);
  assert.equal(scan("0,33 L").unit, "ml");
  assert.equal(scan("0,33 L").pack.net, 330);
  assert.equal(scan("6 x 330 ml").pack.net, undefined);
  assert.equal(scan("250 g").pack.servingSize, undefined);
});

test("one or more cans, manual volume and weighed drinks use one consistent saved quantity", async () => {
  const { nutritionDraft, nutritionContext } = load("meal-planner");
  const { chooseMarketPack, weighDrink } = load("meal-input");
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  const { packImageHints } = await import("../lib/food-label-search.js");
  const photo = packImageHints("diet coke").match(/https:\/\/www\.coca-cola\.com\/[^\s]*Diet-coke[^\s]*\.png/)[0];
  const drink = { name: "Diet Coke", unit: "ml", amount: null, preparation: "as-sold",
    per100: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: null, sodium: 8 },
    market: { gramsPer100ml: 100, options: [
      { format: "can", size: 300, unit: "ml" }, { format: "glass bottle", size: 200, unit: "ml" },
      { format: "can", size: 330, unit: "ml" },
    ] } };
  const draft = nutritionDraft({ intent: "eaten", items: [drink] }, [photo]);
  const first = draft.rows[0];
  assert.match(reviewIssue(first), /choose a pack/i);
  const two = chooseMarketPack(first, 0, 2);
  assert.equal(two.amount, "600");
  assert.equal(chooseMarketPack(two, 2).amount, "660");
  const bottle = chooseMarketPack(two, 1);
  assert.equal(bottle.amount, "200");
  assert.notEqual(bottle.imageUrl, photo);
  assert.equal(chooseMarketPack(bottle, 0).imageUrl, photo);
  assert.equal(chooseMarketPack({ ...first, imageUrl: undefined }, 1).imageUrl, undefined);
  const preview = previewMeal({ ...draft, rows: [two] }, { name: "Diet Coke", slot: "Lunch" });
  assert.equal(preview.totals.calories, 0);
  assert.equal(preview.totals.sodium, 48);
  assert.match(preview.entry.portion, /2 cans · 600 ml/);
  const diary = diarySchema.parse(JSON.parse(JSON.stringify(savePersonalRecipe(emptyDiary, preview.entry.meal))));
  const synced = foodLibraryBatch(libraryBatch(diary)).changes[0].value;
  const restored = draftFromRecipe(synced);
  assert.deepEqual(restored.rows[0].market, two.market);
  assert.equal(draftFromRecipe(synced, .5).rows[0].market.selected.count, 1);
  const context = nutritionContext(restored);
  assert.equal(context.items[0].amount, 600);
  assert.ok(!JSON.stringify(context).includes("https://"));
  const manual = answerLine(two, "amount", "235");
  assert.equal(manual.market.selected, undefined);
  assert.equal(manual.amount, "235");
  assert.throws(() => chooseMarketPack(first, 0, 17), /valid pack/);
  const bad = structuredClone(synced);
  bad.ingredients[0].amount = 300;
  assert.throws(() => foodLibraryBatch(libraryBatch(savePersonalRecipe(emptyDiary, bad))), /Invalid food library/);
  const weighed = weighDrink({ ...two, market: { ...two.market, gramsPer100ml: 104 } }, "260");
  assert.equal(weighed.amount, "250");
  assert.equal(weighed.market.selected, undefined);
  assert.equal(weighed.market.weighedGrams, 260);
  assert.equal(chooseMarketPack(weighed, 0).market.weighedGrams, undefined);
  assert.equal(answerLine(weighed, "amount", "130").market.weighedGrams, undefined);
  assert.equal(replaceLineFood(two, catalog[0]).market, undefined);
});

test("packaged solids keep their own gram sizes across replacement, serving changes and manual edits", () => {
  const { nutritionDraft } = load("meal-planner");
  const { chooseMarketPack, weighDrink } = load("meal-input");
  const food = { name: "Example chocolate", amount: 20, unit: "g", preparation: "as-sold",
    per100: { calories: 500, protein: 3, carbs: 40, fat: 17, fiber: null },
    market: { options: [18, 38.5].map(size => ({ format: "bar", size, unit: "g" })) } };
  const draft = nutritionDraft({ intent: "eaten", items: [food] });
  assert.equal(draft.rows[0].amount, "20");
  const bars = chooseMarketPack(draft.rows[0], 1, 2);
  assert.equal(bars.amount, "77");
  assert.equal(previewMeal({ ...draft, rows: [bars] }).totals.calories, 385);
  const measured = answerLine(bars, "amount", "12.5");
  assert.equal(measured.market.selected, undefined);
  assert.equal(previewMeal({ ...draft, rows: [measured] }).totals.calories, 62.5);
  assert.throws(() => weighDrink(bars, "50"), /volume/);
});

test("approved Luna photos survive Save, reopening, portion edits and recipe sync without another lookup", async t => {
  const { productThumbnail } = load("product-thumbnail");
  const { nutritionDraft, nutritionContext } = load("meal-planner");
  const { foodLibraryBatch } = await import("../lib/food-library.js");
  const item = { name: "Amul Cheese Slice", unit: "g", amount: 20, preparation: "as-sold",
    per100: { calories: 311, protein: 20, carbs: 1.5, fat: 25, fiber: null, sugar: 0, calcium: 510, sodium: 1200, vitaminB12: 0.5 } };
  const url = "https://images.openfoodfacts.org/images/products/890/126/202/0015/front_en.17.200.jpg";
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected lookup"); });
  const meal = { intent: "eaten", items: [item] };
  const draft = nutritionDraft(meal, [url]);
  const [row] = draft.rows;
  assert.equal(await productThumbnail(row.food, row.imageUrl), url);
  assert.deepEqual(nutritionContext(draft), meal);
  const preview = previewMeal(draft, { slot: "Lunch", name: "My slice" });
  const recipe = preview.entry.meal;
  assert.equal(recipe.ingredients[0].imageUrl, url);
  assert.equal(preview.totals.calcium, 102);
  assert.equal(preview.totals.vitaminB12, 0.1);
  assert.equal(preview.totals.sugar, 0);
  assert.equal(preview.totals.fiber, undefined);
  const day = "2026-12-23";
  const journal = withEntry(savePersonalRecipe(emptyDiary, recipe), day, preview.entry);
  const restored = diarySchema.parse(JSON.parse(JSON.stringify(journal)));
  assert.equal(restored.days[day].entries[0].name, "My slice");
  assert.deepEqual(restored.days[day].entries[0].nutrients, preview.totals);
  const saved = restored.days[day].entries[0].meal;
  assert.equal(saved.ingredients[0].imageUrl, url);
  const replay = draftFromRecipe(saved);
  assert.equal(replay.rows[0].imageUrl, url);
  const changed = answerLine(replay.rows[0], "amount", "40");
  const updated = recipeForMeal({ ...replay, rows: [changed] }, "edit", "");
  assert.equal(updated.ingredients[0].imageUrl, url);
  assert.equal(mealEntry(updated, "Lunch").nutrients.calories, 124.4);
  assert.equal(mealEntry(updated, "Lunch").nutrients.sodium, 480);
  assert.equal(replaceLineFood(changed, catalog[0]).imageUrl, undefined);
  const batch = foodLibraryBatch(libraryBatch(restored));
  assert.equal(batch.changes[0].value.ingredients[0].imageUrl, url);
  const synced = mergeLibrary(emptyDiary, libraryBatch(emptyDiary), { items: batch.changes, cursor: 1, more: false });
  assert.equal(draftFromRecipe(synced.recipes[0]).rows[0].imageUrl, url);
  assert.ok(!JSON.stringify(nutritionContext(replay)).includes(url));
  const bad = structuredClone(recipe);
  bad.ingredients[0].imageUrl = "https://example.test/wrong.jpg";
  assert.throws(() => foodLibraryBatch(libraryBatch(savePersonalRecipe(emptyDiary, bad))), /Invalid food library/);
  assert.equal(load("model").recipeSchema.parse(bad).ingredients[0].imageUrl, undefined);
  assert.equal(nutritionDraft(meal, [url, null]).rows[0].imageUrl, undefined);
  for (const value of [null, undefined, "", "https://amul.com/product/pure-milk-cheese-slice",
    "https://127.0.0.1/pack.png", "http://cdn.grofers.com/pack.jpg", "data:image/png;base64,AAAA",
    "https://cdn.grofers.com.other.test/pack.jpg", "https://cdn.grofers.com/pack.svg", `${url}?key=1`,
    url.replace("front_en", "ingredients_en")]) {
    assert.equal(await productThumbnail(row.food, value), undefined);
  }
  assert.equal(await productThumbnail({ ...row.food, name: "Borges Fusilli Durum Wheat Pasta" }), undefined);
  assert.equal(network.mock.calls.length, 0);
});

test("non-AI product pictures distinguish the Borges variant and never submit a private label", async t => {
  const { productThumbnail } = load("product-thumbnail");
  const preview = name => ({ name, catalog: { method: "label_only" } });
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected lookup"); });
  const regular = preview("Borges Fusilli Durum Wheat Pasta");
  const before = structuredClone(regular);
  const front = await productThumbnail(regular);
  assert.match(front, /borges1896\.com\/app\/uploads\/DW-Fusilli-Front-/);
  assert.deepEqual(regular, before);
  assert.equal(await productThumbnail(preview("BORGES Italian Durum Wheat Fusilli")), front);
  assert.match(await productThumbnail(preview("Borges Whole-Wheat Fusilli")), /WW-Fusilli-Front-/);
  for (const name of ["Borges pasta", "Borges Spicy Fusilli", "Fusilli", "pasta by someone", "Borges Fusilli and Ghee"]) {
    assert.equal(await productThumbnail(preview(name)), undefined);
  }
  assert.equal(await productThumbnail({ source: "manual", name: "Amul Butter" }), undefined);
  assert.equal(network.mock.calls.length, 0);
});

test("one brand query ignores invalid barcodes but keeps distinct valid packs ambiguous", async t => {
  const { productThumbnail } = load("product-thumbnail");
  const url = "https://images.openfoodfacts.org/images/products/890/126/215/2242/front_en.28.200.jpg";
  const milk = { brands: ["xx:Amul"], product_name: "Kool Badam Flavour", code: "8901262152242", image_front_small_url: url };
  const cheeseUrl = "https://images.openfoodfacts.org/images/products/890/126/202/0015/front_en.17.200.jpg";
  const products = [milk,
    { ...milk, product_name: "Amul Cheese Slices", code: "2000000136641",
      image_front_small_url: "https://images.openfoodfacts.org/images/products/200/000/013/6641/front_en.4.200.jpg" },
    { ...milk, product_name: "Cheese slices", code: "8901262020015", image_front_small_url: cheeseUrl },
    { ...milk, product_name: "Kool Koko" },
    { ...milk, product_name: "Kool Koko", code: "8901262260954" },
    { ...milk, brands: "Another", product_name: "Butter" }];
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ count: products.length, hits: products }));
  const lookup = name => productThumbnail({ name, catalog: { method: "label_only" } });
  assert.deepEqual(await Promise.all([lookup("Amul Kool Badam Flavour"), lookup("amul cheese slice")]), [url, cheeseUrl]);
  assert.equal(await lookup("Amul Kool Koko"), undefined);
  assert.equal(await lookup("Amul Butter"), undefined);
  assert.equal(await lookup("Amul Kool"), undefined);
  assert.equal(request.mock.calls.length, 1);
  const [query, options] = request.mock.calls[0].arguments;
  assert.equal(new URL(query).searchParams.get("q"), 'brands:"xx:Amul" AND countries:"en:india"');
  assert.doesNotMatch(query, /butter|kool|cheese/i);
  assert.equal(options.credentials, "omit");
  assert.equal(options.referrerPolicy, "no-referrer");
});

test("a barcode scan reuses only its own front image and never saves the URL with nutrition", async t => {
  const { productThumbnail, rememberBarcodePhoto } = load("product-thumbnail");
  const { lookupBarcode } = load("catalog");
  const code = "3017620422003";
  const url = "https://images.openfoodfacts.org/images/products/301/762/042/2003/front_en.879.200.jpg";
  const product = { code, product_name: "Nutella", image_front_small_url: url, nutriments: { "energy-kcal_100g": 539 } };
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ product }));
  const food = await lookupBarcode(code, new AbortController().signal);
  assert.equal(await productThumbnail(food), url);
  assert.equal(request.mock.calls.length, 1);
  assert.ok(!JSON.stringify(food).includes(url));
  for (const unsafe of [url.replace("2003/", "2010/"), url.replace("front", "ingredients"),
    url.replace(".org/", ".org.example/"), `${url}?tracking=1`]) {
    rememberBarcodePhoto(code, { ...product, image_front_small_url: unsafe });
    assert.equal(await productThumbnail(food), undefined);
  }
  assert.equal(request.mock.calls.length, 1);
});

test("recipe references only accept real YouTube URL shapes and IDs", () => {
  assert.equal(youtubeVideoId("https://youtu.be/aqz-KE-bpKQ?t=1"), "aqz-KE-bpKQ");
  assert.equal(youtubeVideoId("https://www.youtube.com/shorts/aqz-KE-bpKQ"), "aqz-KE-bpKQ");
  assert.equal(youtubeVideoId("https://www.youtube.com.evil.example/watch?v=aqz-KE-bpKQ"), undefined);
  assert.equal(youtubeVideoId("https://www.youtube.com/playlist?list=aqz-KE-bpKQ"), undefined);
});

test("programme exchange accepts one calendar week and adding food reopens a completed day", () => {
  const monday = "2026-11-30";
  const week = { version: 1, monday, days: Object.fromEntries(Array.from({ length: 7 }, (_, index) =>
    [daysFrom(monday, index), { movement: null, meals: [], directive: "" }])) };
  assert.ok(programmeWeekSchema.safeParse(week).success);
  assert.ok(!programmeWeekSchema.safeParse({ ...week, monday: "2026-12-01" }).success);
  assert.ok(!isDayKey("2026-02-31"));
  const existing = { ...emptyDiary, days: { [monday]: { complete: true, entries: [] } } };
  const next = withEntry(existing, monday, { id: "food", slot: "Lunch", name: "Dal", portion: "100 g", nutrients: { calories: 145 } });
  assert.equal(next.days[monday].complete, false);
  assert.equal(next.days[monday].entries.length, 1);
  assert.equal(existing.days[monday].complete, true);
});

test("importing a coach week records the date without changing diary entries or older plans", () => {
  const monday = "2026-11-30";
  const olderDay = "2026-11-23";
  const week = programmeWeekSchema.parse({
    version: 1, monday, days: Object.fromEntries(Array.from({ length: 7 }, (_, index) =>
      [daysFrom(monday, index), { movement: null, meals: [], directive: "Coach's plan" }])),
  });
  const existing = { ...emptyDiary, plan: { [olderDay]: { movement: null, meals: [], directive: "Older plan" } } };
  const imported = diarySchema.parse(withImportedProgramme(existing, week));
  assert.equal(imported.coachWeekStart, monday);
  assert.deepEqual(imported.days, existing.days);
  assert.equal(imported.plan[olderDay].directive, "Older plan");
  assert.equal(imported.plan[monday].directive, "Coach's plan");
  assert.equal(existing.coachWeekStart, undefined);
  assert.ok(diarySchema.safeParse(existing).success);
});

test("custom workout links safely round-trip the saved routine title", () => {
  const name = "Upper + lower & core";
  const link = workoutLinks(undefined, name);
  assert.equal(new URL(link.native).searchParams.get("name"), name);
  assert.equal(new URL(link.web, "https://www.certain.fit").searchParams.get("name"), name);
  assert.equal(workoutLinks(undefined, "Bad\nname"), undefined);
});

test("coached diary groups extra entries in log order without duplicating planned meals or swaps", () => {
  const { diaryEntryGroups, makeCoachMealDiaryEntry } = load("coach-plan");
  const { makeFoodEntry } = load("model");
  const breakfast = { meal_id: "b", slot: "Breakfast", name: "Oats", links: [],
    totals: { kcal: 280, protein_g: 9, carbs_g: 43, fat_g: 8 } };
  const day = { meals: [breakfast, { ...breakfast, meal_id: "l", slot: "Lunch" }] };
  const planned = makeCoachMealDiaryEntry(breakfast);
  const swap = { ...makeFoodEntry(catalog[0], 100, "Lunch"), plannedMeal: "offplan:l" };
  const lunch = makeFoodEntry(catalog[1], 60, "Lunch");
  const morning = makeFoodEntry(catalog[2], 125, "Breakfast");
  const snack = makeFoodEntry(catalog[3], 30, "Snack");
  assert.deepEqual(diaryEntryGroups(day, [planned, swap]), []);
  assert.deepEqual(diaryEntryGroups(day, [lunch, planned, morning, swap, snack]), [{ entries: [lunch, morning, snack] }]);
  assert.deepEqual(diaryEntryGroups(null, [lunch, morning]).map(group => group.entries),
    [[morning], [lunch], [], []]);
});

test("coach nutrition_plan filters Diary slots strictly to prescribed meals, maps micronutrients, and embeds links", () => {
  const {
    parseCoachNutritionPlan,
    resolveCoachNutritionDay,
    visibleMealSlotsForDay,
    makeCoachMealDiaryEntry,
    classifyMealLink,
    macroCalorieShares,
    formatCompactWeight,
    cleanIngredientName,
    parseLegacyPortionLine,
    buildWeeklyShoppingList,
    flattenMealIngredients,
    parseRecipeSteps,
  } = load("coach-plan");

  const samplePlan = parseCoachNutritionPlan({
    title: "Coaching plan",
    mealsText: "Eat slowly to 80% full.",
    nutritionPlan: {
      schema_version: 1,
      plan_title: "Fat Loss Plan",
      start_date: "2026-12-13",
      template_days_count: 1,
      days: [
        {
          date: "2026-12-13",
          day_index: 0,
          weekday: "Sun",
          label: "Sun, 13 Dec 2026",
          totals: { kcal: 1750, protein_g: 150, carbs_g: 170, fat_g: 52, fiber_g: 28 },
          meals: [
            {
              meal_id: "2026-12-13-breakfast-0",
              slot: "Breakfast",
              name: "Masala Oats & Whey",
              time: "08:30",
              totals: { kcal: 520, protein_g: 42, carbs_g: 54, fat_g: 13, fiber_g: 8.5 },
              items: [
                {
                  name: "Masala Oats",
                  kind: "recipe",
                  amount: 1,
                  unit: "serving",
                  display: "1 serving Masala Oats",
                  kcal: 390,
                  protein_g: 18,
                  carbs_g: 51,
                  fat_g: 11,
                  prep_minutes: 12,
                  instructions: "1. Toast rolled oats.\n2. Simmer in milk for 5 mins.",
                  components: [
                    { name: "Rolled Oats", amount: 60, unit: "g", state: "raw", display: "60 g Rolled Oats" },
                    { name: "Toned Milk", amount: 150, unit: "mL", state: "as sold", display: "150 mL Toned Milk" },
                  ],
                },
                {
                  name: "Whole Eggs",
                  kind: "food",
                  amount: 3,
                  unit: "pcs",
                  state: "raw",
                  display: "3 pcs Whole Eggs",
                  kcal: 210,
                  protein_g: 18,
                  carbs_g: 1,
                  fat_g: 15,
                },
              ],
              micronutrients_map: { iron: 4.2, calcium: 240, vitamin_b12: 1.8, vitamin_d: 3.5 },
              links: [
                { label: "Masala Oats Prep", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
                { label: "Quick Reel", url: "https://www.instagram.com/reel/DD12345abc/" },
                { label: "Written Recipe", url: "https://www.certain.fit/recipes/masala-oats" },
              ],
            },
            {
              meal_id: "2026-12-13-lunch-1",
              slot: "Lunch",
              name: "Chicken Rice Bowl",
              time: "13:30",
              totals: { kcal: 640, protein_g: 56, carbs_g: 68, fat_g: 15, fiber_g: 9.0 },
              items: [
                {
                  name: "Chicken breast, skinless",
                  kind: "food",
                  amount: 200,
                  unit: "g",
                  state: "raw",
                  display: "200 g Chicken breast",
                  kcal: 240,
                  protein_g: 45,
                  carbs_g: 0,
                  fat_g: 5,
                },
              ],
              links: [],
            },
            {
              meal_id: "2026-12-13-dinner-2",
              slot: "Dinner",
              name: "Paneer Tikka & Roti",
              time: "20:30",
              totals: { kcal: 590, protein_g: 52, carbs_g: 48, fat_g: 24, fiber_g: 10.5 },
              links: [],
            },
          ],
        },
      ],
    },
  });

  const resolved = resolveCoachNutritionDay(samplePlan, "2026-12-13");
  assert.ok(resolved);
  // Snack was NOT prescribed -> Snack must NOT be rendered in Diary!
  assert.deepEqual(visibleMealSlotsForDay(resolved, []), ["Breakfast", "Lunch", "Dinner"]);
  // Free users without a coach plan still see all 4 slots
  assert.deepEqual(visibleMealSlotsForDay(null, []), ["Breakfast", "Lunch", "Dinner", "Snack"]);

  // Logging Breakfast carries macros + USDA micronutrients into Diary & Nutrients
  const entry = makeCoachMealDiaryEntry(resolved.meals[0]);
  assert.ok(diarySchema.safeParse(withEntry(emptyDiary, "2026-12-13", entry)).success);
  assert.equal(entry.nutrients.calories, 520);
  assert.equal(entry.nutrients.protein, 42);
  assert.equal(entry.nutrients.fiber, 8.5);
  assert.equal(entry.nutrients.iron, 4.2);
  assert.equal(entry.nutrients.vitaminB12, 1.8);
  assert.equal(entry.nutrients.vitaminD, 3.5);
  assert.equal(entry.videoId, "dQw4w9WgXcQ");

  // Embedded links classify YouTube, Instagram Reels, and generic HTTPS links cleanly
  const yt = classifyMealLink(resolved.meals[0].links[0]);
  assert.equal(yt.kind, "youtube");
  assert.match(yt.embedUrl, /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);

  const ig = classifyMealLink(resolved.meals[0].links[1]);
  assert.equal(ig.kind, "instagram");
  assert.equal(ig.embedUrl, "https://www.instagram.com/reel/DD12345abc/embed/");

  const web = classifyMealLink(resolved.meals[0].links[2]);
  assert.equal(web.kind, "web");
  assert.equal(web.embedUrl, null);

  // Visual macro bar shares & compact ingredient weight pills
  const shares = macroCalorieShares(40, 50, 10);
  assert.ok(Math.abs(shares.pPct + shares.cPct + shares.fPct - 100) < 0.2);
  assert.equal(formatCompactWeight(60, "g"), "60g");
  assert.equal(formatCompactWeight(150, "ml"), "150mL");
  assert.equal(formatCompactWeight(2, "piece"), "2 pcs");
  assert.equal(cleanIngredientName("Chicken breast, skinless (raw)"), "Chicken breast");
  assert.deepEqual(parseLegacyPortionLine("150 g Chicken breast (raw)"), {
    name: "Chicken breast",
    weightLabel: "150g",
    massScore: 150,
    state: "raw",
  });

  // Meal Modal Ingredients flattening & Recipe step parsing
  const flatBf = flattenMealIngredients(resolved.meals[0]);
  assert.deepEqual(flatBf.map((i) => `${i.name}:${i.weightLabel}`), [
    "Rolled Oats:60g",
    "Toned Milk:150mL",
    "Whole Eggs:3 pcs",
  ]);
  assert.deepEqual(parseRecipeSteps("1. Toast rolled oats.\n2. Simmer in milk for 5 mins."), [
    "Toast rolled oats.",
    "Simmer in milk for 5 mins.",
  ]);

  // A one-day publication cannot fill earlier days in the shopping week.
  const weekly = buildWeeklyShoppingList(samplePlan, "2026-12-13");
  assert.equal(weekly.daysCount, 1);
  const byName = Object.fromEntries(weekly.items.map((i) => [i.name, i.quantityLabel]));
  assert.equal(byName["Chicken breast"], "200g");
  assert.equal(byName["Toned Milk"], "150g");
  assert.equal(byName["Whole Eggs"], "150g");
  assert.equal(byName["Rolled Oats"], "60g");
  assert.equal(resolveCoachNutritionDay(samplePlan, "2026-12-12"), null);
  assert.equal(resolveCoachNutritionDay(samplePlan, "2026-12-14"), null);
  assert.equal(buildWeeklyShoppingList(samplePlan, "2026-12-14").items.length, 0);

  const { mealLogState, summarizeDiaryDay } = load("coach-plan");
  const original = resolved.meals[0];
  const second = { ...original, meal_id: "another-breakfast" };
  assert.equal(mealLogState([entry], original), "Logged");
  assert.equal(mealLogState([entry], second), "Planned");
  assert.equal(mealLogState([entry], { ...original, name: "A different dish" }), "Planned");
  const swaps = ["one", "two"].map(id => ({ ...entry, id, plannedMeal: `offplan:${second.meal_id}` }));
  const day = summarizeDiaryDay("2026-12-13", [entry, ...swaps], { ...resolved, meals: [original, second] });
  assert.deepEqual(day.loggedMealIDs, [original.meal_id]);
  assert.deepEqual(day.swappedMealIDs, [second.meal_id]);
  assert.equal(day.offplanMeals, 1);
  assert.equal(summarizeDiaryDay(day.dayKey, [], resolved).calories, 0);
  const saved = makeCoachMealDiaryEntry(original, { version: 9, dietVersion: 4 });
  const later = summarizeDiaryDay(day.dayKey, [saved, ...swaps.map(row => ({ ...row, coachPlanVersion: 8 }))], null);
  assert.deepEqual(later.mealEvidence, [
    { mealID: original.meal_id, state: "logged", planVersion: 9, dietVersion: 4 },
    { mealID: second.meal_id, state: "swapped", planVersion: 8, dietVersion: undefined },
  ]);
  assert.deepEqual(summarizeDiaryDay(day.dayKey, [], resolved).mealEvidence, []);
});
