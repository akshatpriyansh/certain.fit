import { z } from "zod";
import { publicPackImage } from "../../../lib/food-label-search.js";
import { lunaCategory, nutritionConsent, nutritionMeal, type NutritionItem, type NutritionMeal } from "../../../lib/luna-nutrition.js";
import { foodResolutionBridge } from "../app-host";
import type { MealDraft, MealLine } from "./meal-input";
import { nutrientKeys, type Food } from "./model";

const index = z.number().int().min(0).max(1200);
const range = z.tuple([index, index]);
const span = z.object({
  start: index, end: index, food: range, role: z.enum(["eaten", "excluded", "uncertain"]),
  portion: range.optional(), each: range.optional(), basis: range.optional(), energy: range.optional(),
}).strict();
const balance = z.object({
  remaining: z.number().int().min(0).max(5), limit: z.literal(5), resetAt: z.string().datetime({ offset: true }),
});
const receipt = balance.partial().extend({
  status: z.enum(["ready", "disabled", "ok", "closed", "pending", "conflict", "limit", "expired",
    "unavailable", "budget", "context_limit", "unclear", "rejected"]),
  spans: z.array(span).min(1).max(40).optional(),
  choices: z.object({ field: z.enum(["none", "variety", "preparation"]), options: z.array(z.string()).max(3) }).optional(),
  nutrition: nutritionMeal.optional(),
  imageUrls: z.array(z.string().max(512).nullable()).max(40).optional().catch(undefined),
}).strict();
export type MealAllowance = z.infer<typeof balance>;
type Receipt = z.infer<typeof receipt>;
type Turn = { mealId: string; requestId: string; retryKey: string; text: string };
type Request = { action: "balance" } | { action: "close"; mealId: string } |
  (Turn & ({ action: "read" } | { action: "reply"; context: NutritionMeal; replace: boolean }));

export function newTurn() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return { requestId: crypto.randomUUID(), retryKey: Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("") };
}

export async function plannerRequest(body: Request): Promise<Receipt> {
  const bridge = foodResolutionBridge();
  if (!bridge) throw new Error("Meal planning is unavailable.");
  const payload = JSON.stringify("requestId" in body ?
    { ...body, consent: nutritionConsent, includeImageUrl: true, fullNutrition: true, includePacks: true } : body);
  return receipt.parse(JSON.parse(await bridge.postMessage({ action: "meal", payload })));
}

export function allowanceOf(result: Receipt) {
  const credits = balance.safeParse(result);
  if (credits.success) return credits.data;
}

export function plannerNotice(status: Receipt["status"]) {
  switch (status) {
    case "rejected": return "Enter only the foods, portions and preparation for this meal.";
    case "unclear": return "Luna couldn’t identify a food. Try another description or log manually.";
    case "limit": return "You’ve used all 5 AI meal credits. More at midnight IST. You can still log manually.";
    case "expired": return "This AI meal session has ended. Your draft is still here. Continue manually.";
    case "context_limit": return "This meal has reached its AI follow-up limit. Use the ingredient controls to finish.";
    case "budget": return "AI service capacity reached. Your draft is still here. Continue manually.";
    case "pending": return "This meal is still being checked. Retry in a moment.";
    default: return "Luna couldn’t finish this meal. Retry or continue manually.";
  }
}

export function nutritionDraft(meal: NutritionMeal, imageUrls?: (string | null)[]): MealDraft {
  const rows = meal.items.map((item, index): MealLine => {
    const id = crypto.randomUUID();
    if (item.unit === "kcal") return { id, label: item.name, amount: "", unit: "g", previewCalories: item.amount };
    const nutrients: Food["nutrients"] = { calories: item.per100.calories };
    for (const key of nutrientKeys) {
      const value = item.per100[key];
      if (value != null) nutrients[key] = value;
    }
    const food: Food = {
      id, name: item.name, category: lunaCategory, aliases: [], source: "catalog",
      unit: item.unit, portion: 100, portionLabel: `100 ${item.unit}`,
      nutrients,
      discovery: { provider: "openai", method: "estimate", preparation: item.preparation, checkedAt: Date.now(), note: "Luna" },
    };
    return { id, label: food.name, amount: item.amount?.toString() ?? "", unit: item.unit, food, market: item.market,
      imageUrl: imageUrls?.length === meal.items.length ? publicPackImage(imageUrls[index]) : undefined,
      state: item.preparation === "raw" ? "before" : item.preparation === "cooked" ? "after" : undefined };
  });
  return { rows, title: rows.slice(0, 2).map(row => row.label).join(" & ").slice(0, 100),
    lunaIntent: meal.intent, localOnly: true };
}

export function nutritionContext(draft: MealDraft): NutritionMeal {
  const items = draft.rows.map((row): NutritionItem => {
    if (row.previewCalories !== undefined) return { name: row.label, unit: "kcal", amount: row.previewCalories };
    if (!row.food) throw new Error("Finish the ingredient edit before asking Luna.");
    const { calories, protein, carbs, fat, fiber } = row.food.nutrients;
    return { name: row.label, amount: row.amount ? Number(row.amount) : null, unit: row.unit,
      ...(row.market && { market: row.market }),
      preparation: row.state === "before" ? "raw" : row.state === "after" ? "cooked" : "as-sold",
      per100: { ...row.food.nutrients, calories, protein: protein ?? null, carbs: carbs ?? null, fat: fat ?? null, fiber: fiber ?? null } };
  });
  return { intent: draft.lunaIntent ?? "eaten", items };
}

export function mealClauses(text: string, result: Receipt) {
  if (result.status !== "ok" || !result.spans) throw new Error(plannerNotice(result.status));
  let cursor = 0;
  return result.spans.map(item => {
    const { start, end, role } = item;
    if (start < cursor || end <= start || end > text.length) throw new Error("Check the meal description.");
    cursor = end;
    function quote(pos?: z.infer<typeof range>) {
      if (!pos) return "";
      if (pos[0] < start || pos[1] > end || pos[1] < pos[0]) throw new Error("Check the portion details.");
      return text.slice(pos[0], pos[1]);
    }
    return { phrase: text.slice(start, end), role, food: quote(item.food), portion: quote(item.portion),
      each: quote(item.each), basis: quote(item.basis), energy: quote(item.energy) };
  });
}

export type MealClause = ReturnType<typeof mealClauses>[number];
