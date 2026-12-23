import { z } from "zod";
import { marketPortion } from "./market-packs.js";

export const nutritionConsent = "luna-meal-v2";
export const lunaCategory = "Luna estimate";
export const defaultMealImage = "https://www.certain.fit/foods/meal-default.png";
export const extraNutrientUnits = {
  sugar: "g", addedSugar: "g", saturatedFat: "g", transFat: "g",
  cholesterol: "mg", sodium: "mg", calcium: "mg", iron: "mg", magnesium: "mg", potassium: "mg",
  zinc: "mg", vitaminC: "mg", vitaminB12: "mcg", vitaminD: "mcg", folate: "mcg DFE", vitaminA: "mcg RAE",
};

const name = z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f]+$/u);
const amount = z.number().finite().min(0.1).max(5000);
const nutrient = z.number().finite().min(0).max(10000);
const extraNutrient = z.number().finite().min(0).max(10_000_000).nullish();
const per100 = z.object({
  calories: nutrient,
  protein: nutrient.nullable(),
  carbs: nutrient.nullable(),
  fat: nutrient.nullable(),
  fiber: nutrient.nullable(),
  ...Object.fromEntries(Object.keys(extraNutrientUnits).map(key => [key, extraNutrient])),
}).strict();

export const nutritionItem = z.discriminatedUnion("unit", [
  z.object({
    name, amount: amount.nullable(), unit: z.enum(["g", "ml"]),
    preparation: z.enum(["raw", "cooked", "as-sold"]), per100, market: marketPortion.optional(),
  }).strict(),
  z.object({ name, amount: z.number().finite().min(0).max(100000), unit: z.literal("kcal") }).strict(),
]);

export const nutritionMeal = z.object({
  intent: z.enum(["eaten", "planned"]),
  items: z.array(nutritionItem).min(1).max(40),
}).strict();
