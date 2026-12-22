import { z } from "zod";
import { isLookupName, mealTextRisk, unreadableFood } from "../../../lib/meal-guard.js";
import type { FoodGuide } from "./food-clarifications";
import type { MealClause } from "./meal-planner";
import { readingSchema, sensoryMentions } from "./meal-reading";
import { foodTypes } from "./meal-options";
import { editMeal, inputSizeOK, interpretationSchema, mentionsSchema, parseMeal, productIdentity, questions,
  reviewMentions, type MealDraft, type MealLine } from "./meal-input";

const response = z.object({
  intent: z.enum(["food", "unclear", "sensitive", "unrelated", "unsafe"]),
  meal: interpretationSchema.optional(),
  mentions: mentionsSchema.optional(),
  reading: readingSchema.optional(),
}).strict();

export type Screen = (z.infer<typeof response> & { clauses?: MealClause[] }) | { intent: "limit" | "unavailable" | "typed" };
type Assessment = {
  decision: "ALLOW" | "CLARIFY" | "LOCAL_ONLY" | "BLOCK";
  message?: string;
  draft?: MealDraft;
};

export function beforeModel(text: string, editing: boolean): Screen | undefined {
  if (!inputSizeOK(text)) return { intent: "limit" };
  const risk = mealTextRisk(text);
  if (risk) return { intent: risk };
  if (unreadableFood(text) || (!editing && !/\p{L}/u.test(text))) return { intent: "unclear" };
  if (/^(?:\d+(?:\.\d+)?|\.\d+)\s*(?:kcals?|calories?|cals?)[.!]?$/i.test(text.trim())) return { intent: "food" };
  if (!text.trim() || (!editing &&
      /^(?:(?:make|set|change|add|remove|use|it|that|this|to|more|less|please)\s+)*[\d./ ]+\s*(?:g|gm|grams?|kg|ml|kcal|calories)?[.!]?$/i.test(text.trim()))) {
    return { intent: "unclear" };
  }
}

export function readScreen(raw: unknown): Screen {
  if (typeof raw !== "string") throw new Error("Missing on-device classification.");
  return response.parse(JSON.parse(raw));
}

// Hosts without an on-device model can check literal food names, not arbitrary prose.
// A failed, timed-out or rejected model response never enters this path.
export function typedFood(row: MealLine) {
  if (row.food || row.previewCalories !== undefined) return true;
  if (row.unparsed || !row.phrase || mealTextRisk(row.phrase) ||
      /[?!:;]|\.(?!\d)|\b(?:i have|we have|i am|my|me|his|her|our|their|for|because|please|doctor)\b/i.test(row.phrase)) return false;
  if (row.clarification) return true;
  const { product, brand } = productIdentity(row);
  const category = product.replace(/ (?:slices?|pieces?|packets?|blocks?|scoops?)$/, "").split(" ").at(-1);
  return isLookupName(product) && (!brand || isLookupName(brand)) && foodTypes.has(category);
}

export function screenMeal(text: string, screen: Screen, prior?: MealDraft, editing = false, guide?: FoodGuide, targetId?: string): Assessment {
  const result = beforeModel(text, editing) ?? screen;
  switch (result.intent) {
    case "limit":
      return { decision: "BLOCK", message: "Use up to 1,200 characters and 40 ingredients." };
    case "sensitive":
      return { decision: "LOCAL_ONLY", message: "Leave out personal or medical details. Enter just the foods and portions." };
    case "unsafe":
    case "unrelated":
      return { decision: "BLOCK", message: "Use this field only to log food or change your meal." };
    case "unclear":
      return { decision: "CLARIFY", message: "Which food or drink? Include its name and portion." };
  }
  const ai = result.intent === "food" ? result.meal : undefined;
  const clauses = result.intent === "food" ? result.clauses : undefined;
  const mentions = !clauses && !editing && !prior?.rows.length ?
    (result.intent === "food" && result.mentions) || sensoryMentions(text) : undefined;
  const suggested = mentions ? reviewMentions(text, mentions, guide) : undefined;
  const parsed = editing ? editMeal(prior, text, ai, guide, targetId) :
    suggested ?? parseMeal(text, ai, prior, guide, result.intent === "food" ? result.reading : undefined, clauses);
  const draft = result.intent === "typed" ? { ...parsed, typedOnly: true } : parsed;
  if ((result.intent !== "food" && result.intent !== "typed") || draft.localOnly) {
    // Never carry an in-flight lookup or permission grant into an unscreened revision.
    return { decision: "LOCAL_ONLY", draft: { ...draft, localOnly: true, rows: draft.rows.map(row =>
      !row.food && row.lookup ? { ...row, lookup: undefined } : row) } };
  }
  return { decision: draft.rows.some(row => questions(row).length) ? "CLARIFY" : "ALLOW", draft };
}
