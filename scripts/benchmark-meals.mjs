// Synthetic weighed meals only. No member data or live API calls in the default run.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "vite";
import { foodService, lookupFood } from "../lib/food-provider.js";

const root = new URL("../public/foods/v2/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("catalog.json", root)));
const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
const load = file => vite.ssrLoadModule(`/src/client-app/nutrition/${file}.ts`);
const { parseMeal, resolveMeal, recipeForMeal } = await load("meal-input");
const { lookupItems } = await load("food-resolution");
const { decodeCatalog } = await load("catalog-cache");
const { recipeNutrients } = await load("model");
await vite.close();
const foods = await decodeCatalog(manifest, readFileSync(new URL(`india-${manifest.sha256}.json`, root)));

// Each row specifies an independent reference ID, not a search result. Vary language and word order.
const mains = [
  ["cooked chawal", "usda-169757", 150], ["raw rice", "in-white-rice-long-grain-dry", 70],
  ["boiled rajma", "usda-173740", 125], ["cooked chana", "usda-173757", 110],
  ["boiled egg", "usda-173424", 100], ["raw chicken breast", "in-chicken-breast-skinless-raw", 180],
  ["raw mutton", "in-goat-meat-raw", 160], ["boiled aloo", "usda-170438", 170],
  ["whole wheat atta", "usda-168893", 75], ["cooked brown rice", "in-brown-rice-long-grain-cooked", 150],
];
const sides = [
  ["dahi", "usda-171284", 60], ["boiled spinach", "usda-168463", 80],
  ["tomato", "usda-170457", 65], ["onion", "usda-170000", 45],
  ["cooked bhindi", "usda-169261", 120], ["boiled carrot", "in-boiled-carrot", 80],
  ["boiled broccoli", "in-boiled-broccoli", 90], ["cooked gobi", "usda-170397", 110],
  ["cooked matar", "usda-170420", 75], ["cooked lentils", "usda-172421", 100],
];
const fats = [["mustard oil", "in-mustard-oil", 8], ["ghee", "usda-2710168", 5], ["olive oil", "in-olive-oil", 7]];
const all = new Map(foods.map(food => [food.id, food]));
const samples = mains.flatMap((main, i) => sides.map((side, j) => {
  const rows = [main, side, fats[(i + j) % fats.length]];
  const text = rows.map(([name, , g], n) => (i + j + n) % 2 ? `${name} ${g}g` : `${g} g ${name}`).join(j % 2 ? ", " : " and ");
  return { text, rows };
}));
const timings = [];
const unique = new Map();
const meals = [];
for (const { text, rows } of samples) {
  const started = performance.now();
  const draft = parseMeal(text);
  const matched = resolveMeal(draft, foods);
  const actual = recipeNutrients(recipeForMeal(matched, "test", ""));
  timings.push(performance.now() - started);
  if (rows.length !== matched.rows.length || rows.some(([, id, grams], i) =>
    matched.rows[i].food?.id !== id || +matched.rows[i].amount !== grams || all.get(id).catalog.method !== "reference")) {
    throw new Error(`Unexpected food or portion in: ${text}`);
  }
  const items = lookupItems(draft);
  if (items.length !== rows.length) throw new Error(`Unexpected benchmark identity in: ${text}`);
  rows.forEach(([, id], i) => {
    const { key, ...item } = items[i];
    unique.set(id, item);
  });
  meals.push({ rows, actual });
}
const percentile = (values, p) => [...values].sort((a,b) => a-b)[Math.ceil(values.length*p)-1];
console.log(`${meals.length} weighed descriptions matched ${unique.size} reference profiles. Node parse, match and arithmetic p95: ${percentile(timings,.95).toFixed(2)} ms (not phone UI).`);

if (process.argv.includes("--live")) {
  const service = foodService();
  if (!service || !Number.isSafeInteger(service.reserve * unique.size) ||
      service.reserve * unique.size > Math.min(service.daily, service.monthly) ||
      process.env.FOOD_BENCHMARK_CONFIRM !== String(unique.size)) {
    throw new Error(`Live benchmark requires a configured provider, isolated budget and FOOD_BENCHMARK_CONFIRM=${unique.size}.`);
  }
  const results = new Map();
  const elapsed = [];
  for (const [id, product] of unique) {
    const start = performance.now();
    const result = await lookupFood({ id: randomUUID(), product, web: false }, service);
    elapsed.push(performance.now() - start);
    if (result.status === "unavailable") throw new Error("Provider unavailable. Stopping without retries.");
    if (result.food) results.set(id, result.food);
  }
  const errors = [];
  for (const { rows, actual } of meals) {
    if (!rows.every(([, id]) => results.has(id))) continue;
    const estimate = recipeNutrients({ servings: 1, ingredients: rows.map(([, id, amount]) => ({ food: results.get(id), amount })) });
    errors.push({ kcal: Math.abs(estimate.calories - actual.calories) / actual.calories, protein: Math.abs(estimate.protein - actual.protein) });
  }
  console.log({ provider: service.name, model: service.model, calls: unique.size, usableProfiles: results.size,
    completed: errors.length, within10Percent: errors.filter(e => e.kcal <= .1).length,
    over20Percent: errors.filter(e => e.kcal > .2).length,
    medianProteinErrorGrams: percentile(errors.map(e => e.protein), .5), p95ms: percentile(elapsed, .95) });
}
