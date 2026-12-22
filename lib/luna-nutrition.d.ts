import type { ZodType } from "zod";

export const nutritionConsent: "luna-meal-v2";
export const lunaCategory: "Luna estimate";
export type NutritionItem = {
  name: string;
  amount: number | null;
  unit: "g" | "ml";
  preparation: "raw" | "cooked" | "as-sold";
  per100: { calories: number; protein: number | null; carbs: number | null; fat: number | null; fiber: number | null };
} | { name: string; amount: number; unit: "kcal" };
export type NutritionMeal = { intent: "eaten" | "planned"; items: NutritionItem[] };
export const nutritionItem: ZodType<NutritionItem>;
export const nutritionMeal: ZodType<NutritionMeal>;
