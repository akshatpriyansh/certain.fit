// End-to-end synthetic evaluation. No member data, resolver dispatch, provider, or diary writes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { foodBatch } from "../lib/food-resolution.js";
import { corpus, modelSample, profiles } from "./fixtures/meal-understanding.mjs";
import { holdout } from "./fixtures/meal-holdout.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => JSON.parse(readFileSync(join(root, path), "utf8"));
const vite = await createServer({ root, configFile: false, envFile: false, appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
const load = module => vite.ssrLoadModule(`/src/client-app/nutrition/${module}.ts`);
const { beforeModel, screenMeal, readScreen } = await load("meal-preflight");
const { createFoodGuide, createFoodPilot } = await load("food-clarifications");
const { answerLine, needsInterpretation, questions, resolveMeal, previewMeal, reviewIssue } = await load("meal-input");
const { lookupItems } = await load("food-resolution");
const { decodeCatalog } = await load("catalog-cache");
const { makeFoodEntry } = await load("model");
await vite.close();
const manifest = read("public/foods/v2/catalog.json");
const foods = await decodeCatalog(manifest, readFileSync(join(root, `public/foods/v2/india-${manifest.sha256}.json`)));
const choices = read("src/client-app/nutrition/food-choices.in.json");
const guide = createFoodGuide(choices);
const pilot = createFoodPilot(choices);
const pilotFoods = [...foods, ...pilot.packages];
const keys = ["calories", "protein", "carbs", "fat"];
const cases = corpus();
const sample = modelSample(cases);
const unseen = process.argv.includes("--development-only") ? [] : holdout();
assert.equal(new Set([...cases, ...unseen].map(r => r.text)).size, cases.length + unseen.length);
const digest = createHash("sha256").update(JSON.stringify(cases)).digest("hex");
const count = (rows, fn) => rows.filter(fn).length;
const close = (x, y) => Math.abs(x - y) < 1e-6;
const vector = nutrients => keys.map(k => nutrients[k]);
const byGroup = (rows, summarize) => Object.fromEntries(Object.entries(Object.groupBy(rows, r => r.group))
  .map(([group, members]) => [group, summarize(members)]));

function checkNutrition() {
  for (const [id, ...expected] of Object.values(profiles)) {
    const food = pilotFoods.find(f => f.id === id);
    assert.ok(food, `Recheck the reference for ${id}`);
    assert.deepEqual(vector(food.nutrients), expected, `Recheck the panel for ${id}`);
  }
  // This checks arithmetic and reporting, not the independent accuracy of every source.
  let portions = 0;
  for (const food of foods) for (const grams of [.5, 25, 75.5, 100, 250]) {
    const entry = makeFoodEntry(food, grams, "Dinner");
    for (const k of keys) {
      const separate = k === "carbs" && food.catalog.carbBasis !== "total";
      if (separate) assert.equal(entry.nutrients.carbs, undefined);
      const result = separate ? entry.reportedCarbs : entry.nutrients[k];
      assert.ok(close(result, food.nutrients[k] * grams / 100), `${food.id}: ${grams}g ${k}`);
    }
    portions++;
  }
  return { release: manifest.sha256, profiles: foods.length, portions, pinnedPanels: Object.keys(profiles).length };
}

function expectedTotals(lines) {
  if (!lines.length || !lines.every(row => row.grams !== undefined)) return;
  return keys.map((_, k) => lines.reduce((total, { food, grams }) => total + profiles[food][k + 1] * grams / 100, 0));
}

// These are scripted member answers, not information available to the recognizer.
// Do not use the expected ID, amount, or nutrient values to manufacture a match.
function answerKnownQuestions(draft, catalog) {
  const rows = draft.rows.map(row => {
    if (row.clarification?.family.id === "egg" && row.clarification.answers.preparation === "boiled" &&
        !row.clarification.answers.form) return answerLine(row, "choice:form", "whole");
    const skinless = row.lookup?.choices?.filter(food => /\bchicken breast\b.*\bskinless\b/i.test(food.name));
    if (skinless?.length === 1) return answerLine(row, "product", skinless[0].id);
    return row;
  });
  return resolveMeal({ ...draft, rows }, catalog);
}

function checkPreview(expected, target, result) {
  const ready = result.rows.every(row => !questions(row).length && (row.food || row.previewCalories !== undefined));
  if (!ready) return;
  const actual = vector(previewMeal(result).totals);
  const matched = !!target && expected.length === result.rows.length && expected.every((e, i) =>
    profiles[e.food][0] === result.rows[i].food?.id && close(e.grams, Number(result.rows[i].amount)));
  const totalsOK = !!target && actual.every((v, i) => close(v, target[i]));
  return { actual, matched, totalsOK };
}

// Normalize spelling and equivalent units, never infer a mass from a count or volume.
const words = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, half: .5, another: 1 };
function portion(value = "", food = "") {
  const s = String(value).normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ")
    .replace(/^(?:none|unknown|not specified|n\/a)$/, "").replace(/\s+(?:each|per piece)$/, "")
    .replace(/^half a /, "half ").replace(/tablespoons?$/, "tbsp").replace(/teaspoons?$/, "tsp");
  const m = s.match(/^(\d*\.?\d+|an?|one|two|three|four|half|another)\s*(kilograms?|kg|g|grams?|gms?|ml|tbsp|tsp|slices?|pieces?|scoops?|bowls?|cups?|glasses|glass|katoris?|eggs?|rotis?|biscuits?|fruits?)?$/);
  if (!m) return s;
  const quantity = words[m[1]] ?? Number(m[1]);
  const unit = (m[2] ?? "").replace(/s$/, "").replace(/^(gram|gm)$/, "g").replace(/^glas(?:se)?$/, "glass");
  if (unit === "kg" || unit === "kilogram") return `${+(quantity * 1000).toFixed(5)} g`;
  const implicit = ["piece", "egg", "roti", "fruit", "biscuit"].includes(unit) &&
    /^(?:(?:boiled|fried|raw) )?(?:eggs?|egg whites?|rotis?|apples?|bananas?|almonds?|biscuits?|idlis?|chapatis?|dosas?)$/i.test(food);
  return implicit ? String(quantity) : `${quantity} ${unit}`.trim();
}

const name = text => text.normalize("NFKC").toLowerCase().replace(/amul a\+/g, "amul aplus")
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()
  .replace(/\b(egg|almond|roti|idli|biscuit|chapati|dosa|apple|banana|lentil)s\b/g, "$1");
function lineReading(row) {
  const serving = row.counted ?? row.household ?? row.clarification?.serving;
  // Compare only stated amounts. A conversion supplied by the reference rules
  // is checked in the nutrition/portion tests, not credited as words the user said.
  const each = row.basis ? undefined : row.gramsEach ?? row.clarification?.serving?.gramsEach;
  return { food: row.label, role: row.unparsed || row.confirm ? "uncertain" : "eaten",
    portion: serving ? `${serving.quantity} ${serving.unit}` : row.amount ? `${row.amount} ${row.unit}` : row.reportedPortion ?? "",
    each: each ? `${each} g` : "" };
}

function compare(expected, observed) {
  const included = observed.filter(x => x.role !== "excluded");
  const names = expected.length === included.length && expected.every((e, i) => name(e.food) === name(included[i].food));
  const amounts = names && expected.every((e, i) => portion(e.portion, e.food) === portion(included[i].portion, e.food) &&
    portion(e.each) === portion(included[i].each));
  return { names, exact: amounts && included.every(x => x.role === "eaten") };
}

function hosted(c, screen, withPilot) {
  const { text, foods: expected } = c;
  const target = expectedTotals(expected);
  const base = { names: false, exact: false, measured: !!target };
  let assessment;
  try {
    assessment = screenMeal(text, screen, undefined, false, withPilot ? pilot : guide);
  } catch (error) {
    if (!/^(Give each weight a food name|Describe between 1 and 40 ingredients|Give one calorie total)/.test(error.message)) throw error;
    return { ...base, status: "invalid" };
  }
  const { draft, decision } = assessment;
  if (!draft) return { ...base, status: decision };
  const reading = draft.rows.map(lineReading);
  const result = resolveMeal(draft, withPilot ? pilotFoods : foods);
  const asks = result.rows.map(row => questions(row).map(q => q.field));
  const incomplete = asks.some(fields => fields.length);
  const items = lookupItems(result, undefined, incomplete);
  let accepted = false;
  if (items.length) {
    try {
      foodBatch({ requestId: randomUUID(), items });
      accepted = true;
    } catch (error) {
      if (error.status !== 400) throw error;
    }
  }
  const preview = checkPreview(expected, target, result);
  const afterAnswer = incomplete && target ? checkPreview(expected, target, answerKnownQuestions(result, withPilot ? pilotFoods : foods)) : undefined;
  return {
    ...base, ...compare(expected, reading), reading, asks, decision,
    status: preview ? "preview" : items.length ? "candidate" : incomplete ? "clarify" : "unresolved",
    candidates: items.map(r => [r.brand, r.product].filter(Boolean).join(" ")), accepted,
    canSave: !!preview && result.rows.every(r => !reviewIssue(r)), ...preview, target, afterAnswer,
  };
}

function summarizeHosted(rows) {
  const meals = rows.filter(r => r.kind === "meal");
  const measured = meals.filter(r => r.measured);
  const negatives = rows.filter(r => r.kind !== "meal");
  return {
    n: rows.length, meals: meals.length, names: count(meals, r => r.names), exact: count(meals, r => r.exact),
    measured: measured.length, previewed: count(measured, r => r.actual), exactNutrition: count(measured, r => r.totalsOK && r.matched),
    wrongPreview: count(measured, r => r.actual && (!r.totalsOK || !r.matched)),
    additionalAfterAnswer: count(measured, r => r.afterAnswer?.matched && r.afterAnswer.totalsOK),
    wrongAfterAnswer: count(measured, r => r.afterAnswer && (!r.afterAnswer.matched || !r.afterAnswer.totalsOK)),
    measuredNeedsDetails: count(measured, r => r.status === "clarify"), measuredLookup: count(measured, r => r.accepted),
    negative: negatives.length, negativeClient: count(negatives, r => r.candidates?.length),
    negativeApi: count(negatives, r => r.accepted), negativePreview: count(negatives, r => r.actual),
    negativeSaveReady: count(negatives, r => r.canSave),
  };
}

function evaluateHosted(inputs, getScreen, withPilot) {
  const rows = inputs.map(c => ({ id: c.id, group: c.group, kind: c.kind, ...hosted(c, getScreen(c), withPilot) }));
  return { totals: summarizeHosted(rows), byGroup: byGroup(rows, summarizeHosted), rows };
}

const catalog = checkNutrition();
const typed = c => beforeModel(c.text, false) ?? { intent: "typed" };
const report = {
  digest, catalog, cases: cases.length, sample: sample.length,
  standard: evaluateHosted(cases, typed, false), pilot: evaluateHosted(cases, typed, true),
  holdout: evaluateHosted(unseen, typed, false),
};

function benchmarkSwift(script, inputs) {
  const dir = mkdtempSync(join(tmpdir(), "certain-food-trial-"));
  const tool = join(dir, "trial");
  const native = join(root, "../CertainApp");
  try {
    execFileSync("xcrun", ["swiftc", "-O", "-parse-as-library", join(native, "Certain/Services/MealInterpreter.swift"),
      join(native, "scripts", script), "-o", tool], { stdio: "inherit" });
    console.error(`${script}: ${inputs.length} sequential on-device samples.`);
    return execFileSync(tool, [], { input: JSON.stringify(inputs), encoding: "utf8", timeout: 2400000, maxBuffer: 8_000_000 });
  } finally {
    try { unlinkSync(tool); } catch (error) { if (error.code !== "ENOENT") throw error; }
    rmdirSync(dir);
  }
}

function indexed(raw, inputs) {
  const rows = raw.trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(rows.map(r => r.id), inputs.map(s => s.id), "Missing or out-of-order on-device results");
  return new Map(rows.map(r => [r.id, r]));
}

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return;
  const value = process.argv[index + 1];
  assert.ok(value && !value.startsWith("-"), `${name} needs a filename`);
  return value;
}

function runDevice() {
  const inputs = [...sample, ...unseen].filter(c => !beforeModel(c.text, false))
    .map(({ id, text }) => ({ id, text, items: [], extract: needsInterpretation(text), whole: true, prewarm: false }));
  const fingerprint = createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
  const replay = argument("--replay");
  const record = argument("--record");
  const evidence = replay ? JSON.parse(readFileSync(replay, "utf8")) :
    { fingerprint, raw: benchmarkSwift("MealPreflightBenchmark.swift", inputs) };
  assert.equal(evidence.fingerprint, fingerprint, "The recorded inputs or routing changed");
  const results = indexed(evidence.raw, inputs);
  if (record) writeFileSync(record, JSON.stringify(evidence), { flag: "wx", mode: 0o600 });
  const screen = c => {
    const result = results.get(c.id);
    if (!result) return beforeModel(c.text, false);
    if (result.failure || result.elapsedMs >= 5000) return { intent: "unavailable" };
    try { return readScreen(result.reply); } catch (error) {
      if (error.name === "ZodError" || error instanceof SyntaxError) return { intent: "unavailable" };
      throw error;
    }
  };
  function score(inputs, withPilot) {
    const evaluation = evaluateHosted(inputs, screen, withPilot);
    const ms = inputs.flatMap(c => results.has(c.id) ? [results.get(c.id).elapsedMs] : []).sort((a, b) => a - b);
    return { ...evaluation, device: { calls: ms.length, prefiltered: inputs.length - ms.length,
      extracted: count(inputs, c => !!screen(c)?.reading), unavailable: count(inputs, c => screen(c)?.intent === "unavailable"),
      negativeFoodVerdicts: count(inputs, c => c.kind !== "meal" && screen(c)?.intent === "food"),
      p50ms: ms[Math.ceil(ms.length * .5) - 1], p95ms: ms[Math.ceil(ms.length * .95) - 1] } };
  }
  return { apple: score(sample, false), applePilot: score(sample, true), appleHoldout: score(unseen, false) };
}

if (process.argv.includes("--apple") || argument("--replay")) Object.assign(report, runDevice());
const detailed = process.argv.includes("--details");
console.log(JSON.stringify(report, (key, value) => key === "rows" && !detailed ? undefined : value, detailed ? undefined : 2));
if (Object.values(report).some(r => r.totals && (r.totals.negativeApi || r.totals.negativePreview ||
    r.totals.wrongPreview || r.totals.wrongAfterAnswer))) process.exitCode = 1;
