import type { ZodType } from "zod";
import type { MarketPortion } from "./market-packs.js";

export const nutritionConsent: "luna-meal-v2";
export const lunaCategory: "Luna estimate";
export const defaultMealImage: string;
type ExtraNutrient = "sugar" | "addedSugar" | "saturatedFat" | "transFat" | "cholesterol" | "sodium" |
  "calcium" | "iron" | "magnesium" | "potassium" | "zinc" | "vitaminC" | "vitaminB12" | "vitaminD" | "folate" | "vitaminA";
export const extraNutrientUnits: Record<ExtraNutrient, string>;
export type NutritionItem = {
  name: string;
  amount: number | null;
  unit: "g" | "ml";
  preparation: "raw" | "cooked" | "as-sold";
  market?: MarketPortion;
  per100: { calories: number; protein: number | null; carbs: number | null; fat: number | null; fiber: number | null } &
    Partial<Record<ExtraNutrient, number | null>>;
} | { name: string; amount: number; unit: "kcal" };
export type NutritionMeal = { intent: "eaten" | "planned"; items: NutritionItem[] };
export const nutritionItem: ZodType<NutritionItem>;
export const nutritionMeal: ZodType<NutritionMeal>;
