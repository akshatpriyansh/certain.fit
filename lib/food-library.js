import { z } from "zod";
import { publicPackImage } from "./food-label-search.js";
import { lunaCategory } from "./luna-nutrition.js";
import { marketPortion, validMarketPortion } from "./market-packs.js";
import { mealServing, packageLabel, portionCount, validCountedIngredient } from "./food-package.js";

const text = max => z.string().max(max).refine(value => value.trim().length > 0 && !value.includes("\0"));
const id = text(70);
const amount = z.number().min(0.1).max(5000);
const nutrient = z.number().min(0).max(10_000_000);
const nutrients = z.object({
  calories: nutrient, protein: nutrient, carbs: nutrient, fat: nutrient, fiber: nutrient,
  sugar: nutrient, addedSugar: nutrient, saturatedFat: nutrient, transFat: nutrient, cholesterol: nutrient,
  sodium: nutrient, calcium: nutrient, iron: nutrient,
  magnesium: nutrient, potassium: nutrient, zinc: nutrient, vitaminC: nutrient, vitaminB12: nutrient,
  vitaminD: nutrient, folate: nutrient, vitaminA: nutrient,
}).partial().required({ calories: true }).strict();

// Only structured, saved label data belongs here. Never store a transcript, image or day log.
const gtin = z.string().regex(/^\d{8,14}$/);
export const food = z.object({
  id, name: text(200), category: text(80), aliases: z.array(text(200)).max(64),
  portion: amount, portionLabel: text(80), unit: z.enum(["g", "ml"]), nutrients, pack: packageLabel.optional(),
  source: z.enum(["manual", "barcode", "catalog", "usda"]), sourceId: id.optional(),
  discovery: z.object({
    method: z.enum(["estimate", "sourced"]), provider: z.enum(["openai", "google"]),
    preparation: z.enum(["raw", "cooked", "as-sold"]), checkedAt: z.number().int().positive().safe(),
    note: text(200), url: z.string().max(512).url().startsWith("https://").optional(),
  }).strict().refine(value => value.method !== "sourced" || !!value.url).optional(),
  catalog: z.object({
    preparation: text(30),
    method: z.enum(["reference", "recipe_estimate", "secondary_estimate", "ai_upper_estimate", "label_only"]),
    reference: z.string().max(70).regex(/^(usda|cofid|ausnut|mext|niftem|katori|barbell|ai-upper|label|maker):[\w-]+$/),
    sourceUrl: z.string().max(512).url().startsWith("https://").optional(),
    brand: text(80).optional(), product: text(100).optional(),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    carbBasis: z.enum(["total", "available", "available_monosaccharide", "unspecified"]),
    gtin: gtin.optional(), note: text(200).optional(), excludeFromRecipes: z.literal(true).optional(),
  }).strict().optional(),
}).strict();
const personalFood = food.refine(value => !value.catalog && !value.discovery && (value.source === "manual" ||
  (value.source === "barcode" && gtin.safeParse(value.sourceId).success && value.id === `barcode-${value.sourceId}`)));
const ingredient = z.object({
  food, amount, label: text(200).optional(), packGrams: amount.optional(),
  imageUrl: z.string().refine(value => !!publicPackImage(value)).optional(),
  market: marketPortion.optional(),
  estimatedFromPack: z.literal(true).optional(), counted: portionCount.optional(), serving: mealServing.optional(),
}).strict().refine(item => !item.imageUrl || item.food.category === lunaCategory)
  .refine(item => !item.estimatedFromPack || (item.food.unit === "g" && item.packGrams >= item.amount))
  .refine(validCountedIngredient).refine(validMarketPortion);
const recipe = z.object({
  id, name: text(200), servings: z.number().int().min(1).max(50),
  ingredients: z.array(ingredient).min(1).max(40),
  calorieOverride: nutrient.optional(),
  videoId: z.string().regex(/^[\w-]{11}$/).optional(),
}).strict();
const stamp = z.number().int().positive().safe();
const cursor = z.number().int().nonnegative().safe();
const item = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("food"), stamp, value: personalFood }).strict(),
  z.object({ kind: z.literal("recipe"), stamp, value: recipe }).strict(),
]);
const key = change => `${change.kind}:${change.value.id}`;
const items = limit => z.array(item).max(limit).refine(rows => new Set(rows.map(key)).size === rows.length);
const request = z.object({ cursor, changes: items(8) }).strict();
const response = z.object({ cursor, items: items(16), more: z.boolean() }).strict();

export function foodLibraryBatch(body) {
  const parsed = request.safeParse(body);
  if (!parsed.success || parsed.data.changes.some(change =>
    change.stamp > Date.now() + 86400000 || Buffer.byteLength(JSON.stringify(change)) > 128 * 1024)) {
    throw Object.assign(new Error("Invalid food library changes."), { status: 400 });
  }
  return { after_revision: parsed.data.cursor, changes: parsed.data.changes };
}

export function confirmsFoodLibrary(batch, result) {
  const parsed = response.safeParse(result);
  if (!parsed.success || result.cursor < batch.after_revision ||
      (result.cursor === batch.after_revision && result.more) ||
      (result.cursor > batch.after_revision && !result.items.length)) return false;
  const winners = new Map(result.items.map(row => [key(row), row.stamp]));
  return batch.changes.every(change => winners.get(key(change)) >= change.stamp);
}
