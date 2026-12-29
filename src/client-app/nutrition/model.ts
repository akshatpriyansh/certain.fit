import { z } from "zod";
import { publicPackImage } from "../../../lib/food-label-search.js";
import { marketPortion, validMarketPortion } from "../../../lib/market-packs.js";
import { mealServing, packageLabel, portionCount, validCountedIngredient } from "../../../lib/food-package.js";

export const nutrientInfo = {
  calories: { label: "Calories", unit: "kcal" },
  protein: { label: "Protein", unit: "g" },
  carbs: { label: "Carbs", unit: "g" },
  fat: { label: "Fat", unit: "g" },
  fiber: { label: "Fibre", unit: "g" },
  sugar: { label: "Total sugar", unit: "g" },
  addedSugar: { label: "Added sugar", unit: "g" },
  saturatedFat: { label: "Saturated fat", unit: "g" },
  transFat: { label: "Trans fat", unit: "g" },
  cholesterol: { label: "Cholesterol", unit: "mg" },
  sodium: { label: "Sodium", unit: "mg" },
  calcium: { label: "Calcium", unit: "mg" },
  iron: { label: "Iron", unit: "mg" },
  magnesium: { label: "Magnesium", unit: "mg" },
  potassium: { label: "Potassium", unit: "mg" },
  zinc: { label: "Zinc", unit: "mg" },
  vitaminC: { label: "Vitamin C", unit: "mg" },
  vitaminB12: { label: "Vitamin B12", unit: "µg" },
  vitaminD: { label: "Vitamin D", unit: "µg" },
  folate: { label: "Folate", unit: "µg DFE" },
  vitaminA: { label: "Vitamin A", unit: "µg RAE" },
} as const;

const value = z.number().finite().min(0).max(10_000_000);
export const nutrientsSchema = z.object({
  calories: value, protein: value.optional(), carbs: value.optional(), fat: value.optional(),
  fiber: value.optional(), sugar: value.optional(), addedSugar: value.optional(), saturatedFat: value.optional(),
  transFat: value.optional(), cholesterol: value.optional(), sodium: value.optional(),
  calcium: value.optional(), iron: value.optional(), magnesium: value.optional(), potassium: value.optional(),
  zinc: value.optional(), vitaminC: value.optional(), vitaminB12: value.optional(), vitaminD: value.optional(),
  folate: value.optional(), vitaminA: value.optional(),
});

export type Nutrient = keyof typeof nutrientInfo;
export type Nutrients = z.infer<typeof nutrientsSchema>;
export const nutrientKeys = Object.keys(nutrientInfo) as Nutrient[];
const totalsSchema = nutrientsSchema.extend({
  partial: z.array(nutrientsSchema.keyof()).max(nutrientKeys.length).optional(),
});
export type NutrientTotals = z.infer<typeof totalsSchema>;
export const macros = ["protein", "carbs", "fat"] as const;
export const mealSlots = ["Breakfast", "Lunch", "Dinner", "Snack"] as const;
export type MealSlot = typeof mealSlots[number];
export const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const dateKey = z.string().refine(isDayKey);
const id = z.string().min(1).max(70);
const name = z.string().trim().min(1).max(200);
const amount = z.number().finite().min(0.1).max(5000);
const videoId = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const revision = z.string().regex(/^[0-9a-f]{64}$/);
const method = z.enum(["reference", "recipe_estimate", "secondary_estimate", "ai_upper_estimate", "label_only"]);
const carbBasis = z.enum(["total", "available", "available_monosaccharide", "unspecified"]);
const catalogInfo = z.object({
  preparation: z.string().min(1).max(30), method, carbBasis,
  reference: z.string().regex(/^(usda|cofid|ausnut|mext|niftem|katori|barbell|ai-upper|label|maker):[\w-]+$/).max(70),
  sourceUrl: z.string().max(512).url().startsWith("https://").optional(),
  brand: z.string().trim().min(1).max(80).optional(), product: z.string().trim().min(1).max(100).optional(),
  note: z.string().max(200).optional(), gtin: z.string().regex(/^\d{8,14}$/).optional(),
  excludeFromRecipes: z.literal(true).optional(),
});

export const catalogLabels: Record<z.infer<typeof method>, string> = {
  reference: "Food reference", recipe_estimate: "Recipe estimate", secondary_estimate: "Provisional estimate",
  ai_upper_estimate: "AI upper estimate", label_only: "Package label",
};

export const discoverySchema = z.object({
  method: z.enum(["estimate", "sourced"]), provider: z.enum(["openai", "google"]),
  preparation: z.enum(["raw", "cooked", "as-sold"]), checkedAt: z.number().int().positive(),
  note: z.string().trim().min(1).max(200), url: z.string().max(512).url().startsWith("https://").optional(),
}).refine(value => value.method !== "sourced" || !!value.url);

export const foodSchema = z.object({
  id, name, category: z.string().max(80), aliases: z.array(z.string()),
  unit: z.enum(["g", "ml"]), portion: amount, portionLabel: z.string().max(80),
  source: z.enum(["usda", "barcode", "manual", "catalog"]), sourceId: z.string().max(70).optional(),
  catalog: catalogInfo.extend({ revision }).optional(),
  discovery: discoverySchema.optional(),
  pack: packageLabel.optional(),
  nutrients: nutrientsSchema,
});
export type Food = z.infer<typeof foodSchema>;

export const mealLabelCategory = "Meal label";

// Saved catalogue ingredients can have source "manual". The nutrition evidence
// survives saving, weighing and accepting an estimate.
export function isApproximateNutrition(food: Food) {
  if (food.discovery) return food.discovery.method === "estimate";
  if (food.catalog) return food.catalog.method !== "label_only";
  return food.source === "usda";
}

export const catalogItemSchema = foodSchema.pick({ id: true, name: true, category: true, aliases: true, pack: true }).extend({
  // Historical diary and saved recipe snapshots can still contain prepared dishes.
  catalog: catalogInfo.extend({
    kind: z.literal("ingredient"), preparation: z.enum(["raw", "dry", "as-sold"]),
    method: method.exclude(["recipe_estimate"]),
  }),
  nutrients: nutrientsSchema.required({ protein: true, carbs: true, fat: true }),
});
export const preparedIngredientSchema = catalogItemSchema.extend({
  catalog: z.union([
    catalogItemSchema.shape.catalog.extend({
      preparation: z.enum(["cooked", "boiled"]), method: z.literal("reference"),
      carbBasis: z.literal("total"), reference: z.string().regex(/^usda:\d+$/),
    }),
    catalogItemSchema.shape.catalog.extend({
      preparation: z.literal("cooked"), method: z.literal("label_only"), reference: z.string().regex(/^maker:[a-f0-9]{32}$/),
      carbBasis: z.literal("total"),
    }).required({ sourceUrl: true, brand: true, product: true }),
  ]),
});
const ingredientSchema = z.object({
  food: foodSchema, amount, label: name.optional(), packGrams: amount.optional(),
  imageUrl: z.string().refine(value => !!publicPackImage(value)).optional().catch(undefined),
  market: marketPortion.optional(),
  estimatedFromPack: z.literal(true).optional(), counted: portionCount.optional(), serving: mealServing.optional(),
}).refine(item => !item.estimatedFromPack || (item.food.unit === "g" && item.packGrams >= item.amount))
  .refine(validCountedIngredient).refine(validMarketPortion);
export type Ingredient = z.infer<typeof ingredientSchema>;

export const recipeSchema = z.object({
  id, name, servings: z.number().int().min(1).max(50),
  ingredients: z.array(ingredientSchema).min(1).max(40),
  calorieOverride: value.optional(),
  videoId: videoId.optional(),
});
export type Recipe = z.infer<typeof recipeSchema>;

const entrySchema = z.object({
  id, slot: z.enum(mealSlots), name, portion: z.string().max(90),
  nutrients: totalsSchema, videoId: videoId.optional(), barcode: z.string().regex(/^\d{8,14}$/).optional(), plannedMeal: id.optional(),
  coachPlanVersion: z.number().int().positive().optional(), coachDietVersion: z.number().int().positive().optional(),
  foodId: id.optional(), catalogRevision: revision.optional(), loggedGrams: amount.optional(),
  catalogMethod: method.optional(), carbBasis: carbBasis.optional(), reportedCarbs: value.optional(),
  meal: recipeSchema.optional(),
  loggedServings: z.number().positive().finite().optional(),
  plannedIngredients: z.array(z.object({
    name, amount: value, unit: z.string().max(48), preparation: z.string().max(80).optional(),
    recipe: name.optional(), nutrients: nutrientsSchema.partial().optional(),
  })).max(500).optional(),
  plannedPortions: z.array(z.string().max(512)).max(100).optional(),
}).transform(entry => {
  // Older meals dropped an entire nutrient if one ingredient omitted it. Use only the saved portions.
  if (!entry.meal || entry.meal.ingredients.length < 2 || entry.nutrients.partial) return entry;
  const recovered = recipeNutrients(entry.meal, entry.loggedServings);
  if (!recovered.partial) return entry;
  return { ...entry, nutrients: { ...recovered, ...entry.nutrients } };
});
export type DiaryEntry = z.infer<typeof entrySchema>;
const daySchema = z.object({
  entries: z.array(entrySchema).max(150),
  complete: z.boolean(),
});
export type DiaryDay = z.infer<typeof daySchema>;

const movement = z.enum(["push", "pull", "legs"]);
const plannedMealSchema = z.object({
  id, slot: z.enum(mealSlots), recipe: recipeSchema, servings: z.number().finite().min(0.1).max(50).default(1),
});
export type PlannedMeal = z.infer<typeof plannedMealSchema>;
const planDaySchema = z.object({
  movement: movement.nullable(), meals: z.array(plannedMealSchema).max(10), directive: z.string().max(500),
  movementNote: z.string().max(300).optional(),
  routineName: z.string().trim().min(1).max(100).optional(),
}).refine((day) => !day.movement || !day.routineName, "Choose one workout for this day.");
export type PlanDay = z.infer<typeof planDaySchema>;
export type Movement = z.infer<typeof movement>;

export const programmeWeekSchema = z.object({
  version: z.literal(1),
  monday: dateKey,
  days: z.record(dateKey, planDaySchema),
}).superRefine(({ monday, days }, ctx) => {
  const allowed = Array.from({ length: 7 }, (_, index) => daysFrom(monday, index));
  if (new Date(`${monday}T12:00:00`).getDay() !== 1 ||
    allowed.some((day) => !Object.prototype.hasOwnProperty.call(days, day)) || Object.keys(days).length !== 7) {
    ctx.addIssue({ code: "custom", message: "Include every date from Monday through Sunday, with no other dates." });
  }
});

export const diarySchema = z.object({
  version: z.literal(1),
  days: z.record(dateKey, daySchema),
  lastHomeMeal: z.object({
    entryID: id, day: dateKey, mealID: id, action: z.enum(["log", "undo"]),
    planVersion: z.number().int(), dietVersion: z.number().int().optional(),
  }).optional(),
  activity: z.object({
    through: z.string().nullable(), plansThrough: z.string().nullable().optional(),
    lastStamp: z.number().int().safe().nonnegative(),
    pending: z.array(z.object({
      mutation_id: z.string().uuid(), at: z.number().int().safe().positive(), day: dateKey, id,
      action: z.enum(["import","create","edit","remove"]), snapshot: entrySchema.optional(),
      observation: z.object({
        action_id: z.string().uuid(), surface: z.enum(["diary", "home_sheet", "home_shortcut", "programme"]),
      }).optional(),
      removedName: name.optional(),
      schedule: z.object({ name: z.string().trim().min(1).max(100), scheduled: z.enum(["push","pull","legs","custom"]) }).optional(),
    })),
  }).optional(),
  recipes: z.array(recipeSchema).max(120),
  personalFoods: z.array(foodSchema).optional(),
  foodLibrary: z.object({
    savedRecipesQueued: z.literal(true).optional(),
    cursor: z.number().int().safe().nonnegative(),
    refreshedAt: z.number().int().safe().nonnegative(),
    lastStamp: z.number().int().safe().nonnegative(),
    pending: z.array(z.object({
      kind: z.enum(["food", "recipe"]), id, stamp: z.number().int().safe().positive(),
    })),
  }).optional(),
  plan: z.record(dateKey, planDaySchema),
  coachWeekStart: dateKey.optional(),
  targets: z.object({
    calories: z.number().int().min(1).max(10000),
    protein: z.number().int().min(1).max(1000),
    fat: z.number().int().min(1).max(600).optional(),
    carbs: z.number().int().min(0).max(2000).optional(),
    fiber: z.number().int().min(1).max(100).optional(),
  }),
});
export type Diary = z.infer<typeof diarySchema>;
export const emptyDiary: Diary = { version: 1, days: {}, recipes: [], plan: {}, targets: { calories: 2100, protein: 130 } };
export const blankDay: DiaryDay = { entries: [], complete: false };

export function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function isDayKey(day: string | null): day is string {
  if (!day || !dayPattern.test(day)) return false;
  const date = new Date(`${day}T12:00:00`);
  return Number.isFinite(date.getTime()) && dayKey(date) === day;
}

export function daysFrom(day: string, offset: number) {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + offset);
  return dayKey(date);
}

export function formatDay(day: string, options: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) {
  return new Date(`${day}T12:00:00`).toLocaleDateString("en-IN", options);
}

const numberFormats = new Map<number, Intl.NumberFormat>();
export function number(value: number, precision = 1) {
  if (!numberFormats.has(precision)) numberFormats.set(precision, new Intl.NumberFormat("en-IN", { maximumFractionDigits: precision }));
  return numberFormats.get(precision).format(value);
}

export function ingredientPortion(item: Ingredient, servings = 1) {
  const weight = item.estimatedFromPack ? item.packGrams : item.amount;
  if (item.market?.selected) {
    const { index, count } = item.market.selected;
    return `${portionLabel(count / servings, item.market.options[index].format)} · ${number(weight / servings, 3)} ${item.food.unit}`;
  }
  if (item.market?.weighedGrams) return `${number(item.market.weighedGrams / servings, 3)} g · ≈ ${number(weight / servings, 3)} ml`;
  const portion = item.counted ?? item.serving;
  const count = portion && portionLabel(portion.quantity / servings, portion.unit);
  return `${count ? `${count} · ` : ""}${number(weight / servings, 3)} ${item.food.unit}${item.estimatedFromPack ? " · Bone-in estimate" : ""}`;
}

export function portionLabel(quantity: number, unit: string) {
  const plural = quantity <= 1 || ["g", "tsp", "tbsp"].includes(unit) ? unit :
    unit === "glass" || unit === "box" || unit === "pouch" ? `${unit}es` : unit === "loaf" ? "loaves" : `${unit}s`;
  return `${number(quantity, 3)} ${plural}`;
}

export function nutrientLabel(totals: Partial<NutrientTotals>, key: Nutrient, precision = 2) {
  const amount = totals[key];
  if (amount === undefined) return "—";
  return `${totals.partial?.includes(key) ? "≥ " : ""}${number(amount, precision)} ${nutrientInfo[key].unit}`;
}

export function scaled(nutrients: NutrientTotals, factor: number): NutrientTotals {
  const result: NutrientTotals = { calories: nutrients.calories * factor };
  if (nutrients.partial) result.partial = nutrients.partial;
  for (const key of nutrientKeys) {
    if (key !== "calories" && nutrients[key] !== undefined) result[key] = nutrients[key] * factor;
  }
  return result;
}

export function sumNutrients(rows: NutrientTotals[]): NutrientTotals {
  const result: NutrientTotals = { calories: rows.reduce((total, row) => total + row.calories, 0) };
  for (const key of nutrientKeys) {
    if (key === "calories") continue;
    const reading = nutrientReading(rows, key);
    if (reading.amount === undefined) continue;
    result[key] = reading.amount;
    if (!reading.complete) (result.partial ??= []).push(key);
  }
  return result;
}

export function nutrientReading(rows: NutrientTotals[], nutrient: Nutrient) {
  let amount: number | undefined;
  let complete = rows.length > 0;
  for (const row of rows) {
    const value = row[nutrient];
    if (value === undefined || row.partial?.includes(nutrient)) complete = false;
    if (value !== undefined) amount = (amount ?? 0) + value;
  }
  return { amount, complete };
}

export function portionNutrition(food: Food, amount: number) {
  const nutrients = scaled(food.nutrients, amount / 100);
  // Available and unspecified carbohydrate aren't interchangeable with total carbs in the diary.
  if (food.catalog && food.catalog.carbBasis !== "total") {
    const { carbs: reportedCarbs, ...totals } = nutrients;
    return { nutrients: totals, reportedCarbs };
  }
  return { nutrients };
}

export function recipeNutrients(recipe: Recipe, servings = 1) {
  const total = sumNutrients(recipe.ingredients.map(({ food, amount }) => portionNutrition(food, amount).nutrients));
  if (recipe.calorieOverride !== undefined) total.calories = recipe.calorieOverride;
  return scaled(total, servings / recipe.servings);
}

export function makeFoodEntry(food: Food, amount: number, slot: MealSlot): DiaryEntry {
  const entry: DiaryEntry = {
    id: crypto.randomUUID(), slot, name: food.name, portion: `${number(amount)} ${food.unit}`,
    ...portionNutrition(food, amount), barcode: food.source === "barcode" ? food.sourceId : food.catalog?.gtin,
  };
  if (!food.catalog) return entry;
  const { method, revision, carbBasis } = food.catalog;
  if (method !== "reference") entry.portion += ` · ${catalogLabels[method]}`;
  return { ...entry, foodId: food.id, catalogRevision: revision, loggedGrams: amount, catalogMethod: method, carbBasis };
}

export function makeRecipeEntry(recipe: Recipe, servings: number, slot: MealSlot): DiaryEntry {
  return {
    id: crypto.randomUUID(), slot, name: recipe.name,
    portion: `${number(servings)} ${servings === 1 ? "serving" : "servings"}`,
    nutrients: recipeNutrients(recipe, servings), videoId: recipe.videoId, meal: recipe, loggedServings: servings,
  };
}

export function youtubeVideoId(input: string) {
  try {
    const url = new URL(input.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return undefined;
    let id: string | null = null;
    if (url.hostname === "youtu.be") id = url.pathname.split("/")[1];
    if (["www.youtube.com", "youtube.com", "m.youtube.com"].includes(url.hostname)) {
      if (url.pathname === "/watch") id = url.searchParams.get("v");
      else if (url.pathname.startsWith("/shorts/") || url.pathname.startsWith("/embed/") || url.pathname.startsWith("/live/")) id = url.pathname.split("/")[2];
    }
    const result = videoId.safeParse(id);
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

export function planForDay(diary: Diary, date: string, fallback: Movement | null): PlanDay {
  return diary.plan[date] ?? { movement: fallback, meals: [], directive: "" };
}

export function withImportedProgramme(diary: Diary, week: z.infer<typeof programmeWeekSchema>): Diary {
  return { ...diary, plan: { ...diary.plan, ...week.days }, coachWeekStart: week.monday };
}

export function withEntry(diary: Diary, date: string, entry: DiaryEntry): Diary {
  const day = diary.days[date] ?? blankDay;
  return {
    ...diary,
    days: { ...diary.days, [date]: { entries: [...day.entries, entry], complete: false } },
  };
}

export function reviseEntry(diary: Diary, date: string, original: DiaryEntry, replacement: DiaryEntry | null): Diary | string {
  const entries = diary.days[date]?.entries.slice() ?? [];
  const index = entries.findIndex(entry => entry.id === original.id);
  if (index < 0) return "This entry was removed. Reopen the diary to log it again.";
  const saved = entries[index];
  // Home and Nutrition share the diary. Each save gives the meal snapshot a new ID.
  if (saved.meal?.id !== original.meal?.id || saved.plannedMeal !== original.plannedMeal) {
    return "This meal has changed. Reopen it before making another change.";
  }
  if (replacement) {
    entries[index] = {
      ...replacement, id: saved.id, slot: saved.plannedMeal ? saved.slot : replacement.slot,
      plannedMeal: saved.plannedMeal, coachPlanVersion: saved.coachPlanVersion, coachDietVersion: saved.coachDietVersion,
    };
  } else {
    entries.splice(index, 1);
  }
  return { ...diary, days: { ...diary.days, [date]: { entries, complete: false } } };
}

export function savedRoutineName(value: string | null) {
  const name = value?.trim();
  return name && name.length <= 100 && !/\p{Cc}/u.test(name) ? name : undefined;
}

export function workoutLinks(id?: Movement, savedName?: string) {
  if (id) return { web: `/app/workouts?routine=${id}`, native: `certainfitness://workouts/${id}` };
  const name = savedRoutineName(savedName ?? null);
  if (!name) return undefined;
  const query = `name=${encodeURIComponent(name)}`;
  return { web: `/app/workouts?${query}`, native: `certainfitness://workouts/saved?${query}` };
}
