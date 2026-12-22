import { z } from "zod";
import { isLookupName, optionFamilies as families } from "../../../lib/meal-guard.js";
import { normalize } from "./catalog";
import type { MealLine } from "./meal-input";

export type FoodDetail = {
  name: string;
  field: "variety" | "preparation";
  options: string[];
  selected?: string;
};

const reply = z.object({
  field: z.enum(["variety", "preparation", "none"]),
  options: z.array(z.string().trim().min(1).max(32)).max(3),
}).strict();

// Only generic families without a reviewed question are eligible. Never send a
// free-form description, a person's name, or a brand to the suggestion session.
export const foodTypes = new Set([
  ...families, "bread", "toast", "flatbread", "cheese", "butter", "milk", "curd", "yogurt", "yoghurt", "paneer", "tofu", "whey",
  "oats", "granola", "muesli", "rice", "dal", "lentils", "flour", "atta", "roti", "chapati", "phulka", "lassi", "chai",
  "paratha", "idli", "dosa", "poha", "makhana", "pasta", "quinoa", "curry", "chutney", "hummus", "nuts", "seeds",
  "oil", "ghee", "egg", "chicken", "fish", "biscuits", "biscuit", "chocolate", "coffee", "tea", "shake", "bhujia",
]);
const meats = new Set(["chicken", "pork", "turkey", "beef", "mutton", "lamb", "goat"]);
const nonAnswers = new Set(["other", "none", "unknown", "variety", "type", "filling", "crust", "whole", "mixed", "regular"]);
const cache = new Map<string, FoodDetail | null>();

export function detailFor(name: string): FoodDetail | undefined {
  if (cache.has(name)) return cache.get(name) ?? undefined;
  if (name === "salami") return { name, field: "variety", options: ["Chicken", "Pork", "Turkey"] };
}

export function optionName(row: MealLine) {
  const name = normalize(row.label);
  if (families.has(name) && !cache.has(name) && !row.food && !row.clarification && !row.confirm &&
      !row.unparsed && !row.detail?.selected && row.previewCalories === undefined) return name;
}

export function readOptions(name: string, raw: unknown) {
  if (!families.has(name) || typeof raw !== "string") throw new Error("Invalid option request.");
  const { field, options } = reply.parse(JSON.parse(raw));
  const labels = [...new Set(options.map(value => normalize(value).replace(new RegExp(` ${name}$`), "")))];
  if (field === "none" && name !== "salami") {
    cache.set(name, null);
    return;
  }
  if (field === "none" || labels.length < 2 || labels.some(label => label === name || nonAnswers.has(label) ||
      !/^[a-z]+(?: [a-z]+){0,2}$/.test(label) || !isLookupName(label) ||
      (name === "salami" && (field !== "variety" || !meats.has(label))))) {
    throw new Error("Unusable food options.");
  }
  const detail = { name, field, options: labels.map(s => s[0].toUpperCase() + s.slice(1)) };
  cache.set(name, detail);
  return detail;
}

export function detailChoice(row: MealLine, value: string) {
  const detail = row.detail;
  if (!detail) return;
  const key = normalize(value);
  return detail.options.find(option => [normalize(option), normalize(`${option} ${detail.name}`)].includes(key));
}
