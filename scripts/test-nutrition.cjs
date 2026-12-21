const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const root = join(__dirname, "..");
const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const file = join(root, "src/client-app/nutrition", `${name}.ts`);
  const compiled = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)((name) =>
    name.startsWith("./") ? load(name.slice(2)) : name === "../app-host" ? load(name) : require(name), module, module.exports);
  modules.set(name, module.exports);
  return module.exports;
}

const { foodSchema, scaled, sumNutrients, nutrientReading, nutrientLabel, recipeNutrients, daysFrom, isDayKey,
  youtubeVideoId, programmeWeekSchema, withEntry, reviseEntry, withImportedProgramme, diarySchema, emptyDiary, workoutLinks } = load("model");
const { nutrientTrends } = load("trends");
const { mealCardLook, mealCardTheme, recipePlate } = load("meal-card");
const { rememberFood, savePersonalRecipe, queueSavedRecipes, libraryBatch, mergeLibrary } = load("food-library");
const { parseMeal, editMeal, answerLine, questions, needsInterpretation, resolveMeal, genericAlternative, replaceLineFood,
  reviewIssue, draftFromRecipe, recipeForMeal, mealEntry } = load("meal-input");
const mealFromText = (text, foods, ai) => resolveMeal(parseMeal(text, ai), foods);
const reviseMeal = (draft, text, foods, ai) => resolveMeal(editMeal(draft, text, ai), foods);
const { readNutritionLabel, normalizeLabel } = load("nutrition-label");
const { findFoods, findIngredients, validBarcode, canonicalBarcode, productFood } = load("catalog");
const catalog = JSON.parse(readFileSync(join(root, "public/foods/indian-foods.json"), "utf8")).map((item) => foodSchema.parse(item));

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
    name: "Plain Curd", basis: 100, unit: "g",
    values: { calories: 80, protein: 8, fat: 0, sugar: 3.2, sodium: 90 },
  });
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
    product_name: "Example beverage", product_quantity_unit: "ml",
    serving_quantity_unit: "ml", serving_quantity: 200,
    nutriments: { "energy-kj_100g": 418.4, sodium_100g: 0.13, "vitamin-b12_100g": 0.0000024, iron_100g: 0 },
    nutriments_estimated: { calcium_100g: 0.13 },
  } });
  assert.equal(food.unit, "ml");
  assert.equal(food.portion, 200);
  assert.ok(Math.abs(food.nutrients.calories - 100) < 1e-10);
  assert.equal(food.nutrients.sodium, 130);
  assert.equal(food.nutrients.vitaminB12, 2.4);
  assert.equal(food.nutrients.iron, 0);
  assert.equal(food.nutrients.calcium, undefined);
  assert.throws(() => productFood("3017620422003", { product: { product_name: "No label" } }), /No usable nutrition label/);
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
