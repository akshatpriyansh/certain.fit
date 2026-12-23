import { z } from "zod";
import { amountFromServing } from "./food-package.js";

export const packFormats = ["can", "bottle", "glass bottle", "carton", "pouch", "packet", "bag", "box",
  "bar", "piece", "slice", "tub", "cup", "scoop", "sachet", "biscuit", "stick", "jar", "loaf", "pack", "serving"];
export const maxPackChoices = 5;
export const packFormatsFor = unit => packFormats.filter(format =>
  !(unit === "g" ? ["can", "glass bottle"] : ["bar", "slice", "piece", "biscuit", "stick", "loaf", "scoop"]).includes(format));
const measure = z.number().finite().min(0.1).max(5000);
const choice = z.object({ format: z.enum(packFormats), size: measure, unit: z.enum(["g", "ml"]) }).strict();
const density = z.number().finite().min(50).max(200);

export const marketPortion = z.object({
  options: z.array(choice).min(1).max(maxPackChoices),
  gramsPer100ml: density.optional(),
  selected: z.object({ index: z.number().int().nonnegative(), count: z.number().finite().min(.001).max(5000) }).strict().optional(),
  weighedGrams: measure.optional(),
}).strict().refine(value => !value.selected || (!value.weighedGrams && value.selected.index < value.options.length));

export function volumeFromWeight(grams, gramsPer100ml) {
  if (!density.safeParse(gramsPer100ml).success || !measure.safeParse(grams).success) return;
  return amountFromServing(grams, 100 / gramsPer100ml);
}

// Suggestions are not printed pack facts. Discard unusable choices without losing the nutrition.
export function marketChoices(options, unit, gramsPer100ml) {
  if (!Array.isArray(options)) return;
  const choices = [];
  for (const raw of options) {
    const parsed = choice.safeParse(raw);
    if (!parsed.success || parsed.data.unit !== unit || !packFormatsFor(unit).includes(parsed.data.format)) continue;
    const option = parsed.data;
    if (!choices.some(item => item.format === option.format && item.size === option.size)) choices.push(option);
    if (choices.length === maxPackChoices) break;
  }
  if (!choices.length) return;
  return { options: choices, ...(unit === "ml" && density.safeParse(gramsPer100ml).success && { gramsPer100ml }) };
}

export function marketFromResponse(item) {
  const market = marketChoices(item.packOptions, item.unit, item.gramsPer100ml);
  if (!market || item.amount == null || item.packCount == null) return market;
  const index = market.options.findIndex(option => amountFromServing(item.packCount, option.size) === item.amount);
  return index < 0 ? market : { ...market, selected: { index, count: item.packCount } };
}

export function validMarketPortion({ market, food, amount, counted, serving, packGrams }) {
  if (!market) return true;
  if (!food?.unit || !measure.safeParse(amount).success) return false;
  if (market.options.some(item => item.unit !== food.unit || !packFormatsFor(food.unit).includes(item.format)) ||
      (market.gramsPer100ml && food.unit !== "ml")) return false;
  if (market.weighedGrams !== undefined) return !counted && !serving && !packGrams &&
    volumeFromWeight(market.weighedGrams, market.gramsPer100ml) === amount;
  if (!market.selected) return true;
  const option = market.options[market.selected.index];
  return !!option && !counted && !serving && !packGrams &&
    amountFromServing(market.selected.count, option.size) === amount;
}
