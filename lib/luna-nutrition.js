import { z } from "zod";

export const nutritionConsent = "luna-meal-v2";
export const lunaCategory = "Luna estimate";

const name = z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f]+$/u);
const amount = z.number().finite().min(0.1).max(5000);
const nutrient = z.number().finite().min(0).max(10000);
const per100 = z.object({
  calories: nutrient,
  protein: nutrient.nullable(),
  carbs: nutrient.nullable(),
  fat: nutrient.nullable(),
  fiber: nutrient.nullable(),
}).strict();

export const nutritionItem = z.discriminatedUnion("unit", [
  z.object({
    name, amount: amount.nullable(), unit: z.enum(["g", "ml"]),
    preparation: z.enum(["raw", "cooked", "as-sold"]), per100,
  }).strict(),
  z.object({ name, amount: z.number().finite().min(0).max(100000), unit: z.literal("kcal") }).strict(),
]);

export const nutritionMeal = z.object({
  intent: z.enum(["eaten", "planned"]),
  items: z.array(nutritionItem).min(1).max(40),
}).strict();
