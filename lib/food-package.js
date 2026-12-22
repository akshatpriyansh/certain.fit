import { z } from "zod";

export const countUnits = ["slice", "piece", "scoop", "sachet", "biscuit", "packet"];
const brands = /^(licious|amul|bikaji|moreish|farmley|epigamia|mother dairy|britannia|yogabar|pintola|quaker|saffola|nestle|milky mist|akshayakalpa|whole truth|dlecta|gowardhan|go cheese|kraft|parag|bega|optimum nutrition|muscleblaze|avvatar|nakpro)\s+/;

// Normalized names. "Product by Maker" works even for a brand we haven't seen before.
export function splitBrand(name) {
  const by = name.match(/^(.+?) by (.+)$/);
  const brand = by?.[2] ?? name.match(brands)?.[1];
  return brand ? { brand: brand.charAt(0).toUpperCase() + brand.slice(1), product: by?.[1] ?? name.slice(brand.length).trim() } : { product: name };
}

export const plainMakhanaNames = ["makhana", "makhane", "phool makhana", "phool makhane", "plain makhana",
  "popped makhana", "plain popped makhana", "fox nut", "fox nuts", "foxnut", "foxnuts", "popped fox nuts",
  "मखाना", "मखाने", "फूल मखाना"];

export function lookupProduct(name, asSoldByWeight) {
  if (asSoldByWeight && plainMakhanaNames.includes(name)) return { product: "makhana" };
  return splitBrand(name);
}

const unit = z.enum(countUnits);
const quantity = z.number().finite().min(.001).max(5000);
const measure = z.number().finite().min(.1).max(5000);
export function validBarcode(code) {
  if (!/^(?:\d{8}|\d{12,14})$/.test(code)) return false;
  let sum = 0;
  for (let i = code.length - 2, weight = 3; i >= 0; i--, weight = 4 - weight) sum += Number(code[i]) * weight;
  return (10 - sum % 10) % 10 === Number(code.at(-1));
}
export const portionCount = z.object({ unit, quantity }).strict();
// A member's conversion is a fact about one ingredient, never a printed pack fact.
export const mealServing = z.object({
  quantity, gramsEach: measure,
  unit: z.enum([...countUnits, "egg", "tsp", "tbsp", "cup", "bowl", "katori", "glass", "spoon",
    "fruit", "cube", "fillet", "handful", "mug", "kulhad", "serving", "ounce", "bite"]),
  reference: z.number().int().positive().safe().optional(),
}).strict();

export function amountFromServing(count, gramsEach) {
  if (!quantity.safeParse(count).success || !measure.safeParse(gramsEach).success) return;
  const total = count * gramsEach;
  if (total >= .1 && total <= 5000) return Number(total.toFixed(3));
}

export const portionFact = z.object({
  unit, count: quantity, amount: measure, evidence: z.enum(["label", "net-count"]),
}).strict().refine(fact => fact.amount / fact.count >= .1 && fact.amount / fact.count <= 5000);
export const otherNutrient = z.object({
  name: z.string().trim().min(1).max(64).regex(/^[\p{L}][\p{L}\p{M}\p{N} .()-]*$/u),
  unit: z.enum(["g", "mg", "µg", "kcal", "kJ", "IU"]),
  value: z.number().finite().min(0).max(10_000_000),
}).strict();

// Amounts and the printed nutrition basis use the product's own unit, never an assumed density.
export const packageLabel = z.object({
  version: z.literal(1), market: z.literal("IN"), basis: measure,
  fromPhoto: z.literal(true).optional(),
  gtin: z.string().refine(validBarcode).optional(),
  servingSize: measure.optional(), net: measure.optional(),
  servings: z.array(portionFact).max(countUnits.length),
  other: z.array(otherNutrient).max(32).optional(),
}).strict().refine(pack => {
  const seen = new Set();
  if (pack.net !== undefined && pack.servingSize > pack.net) return false;
  for (const fact of pack.servings) {
    if (seen.has(fact.unit) || (pack.net && fact.amount > pack.net) ||
        (fact.evidence === "net-count" && (!Number.isInteger(fact.count) || fact.amount !== pack.net))) return false;
    seen.add(fact.unit);
  }
  return !pack.other || new Set(pack.other.map(row => row.name.toLowerCase())).size === pack.other.length;
}, "Conflicting package declarations.");

export function amountFromPack(pack, portion) {
  const fact = pack?.servings.find(item => item.unit === portion.unit);
  if (!fact || !quantity.safeParse(portion.quantity).success) return;
  const amount = portion.quantity * fact.amount / fact.count;
  if (amount >= .1 && amount <= 5000) return Number(amount.toFixed(3));
}

export function validCountedIngredient(item) {
  if (item.serving) {
    const { reference, quantity, gramsEach } = item.serving;
    if (reference && item.food?.catalog?.reference?.startsWith("usda:") &&
        item.food.catalog.reference !== `usda:${reference}`) return false;
    if (reference && item.food?.source === "usda" && item.food.sourceId !== String(reference)) return false;
    return !item.counted && !item.estimatedFromPack && item.packGrams === undefined && item.food?.unit === "g" &&
      amountFromServing(quantity, gramsEach) === item.amount;
  }
  if (!item.counted) return true;
  return !!item.food && !item.estimatedFromPack && item.packGrams === undefined && item.food.discovery?.method !== "estimate" &&
    amountFromPack(item.food.pack, item.counted) === item.amount;
}

// Serving size alone is not a named unit. Keep only explicit, consistent count-to-mass pairs.
export function printedServings(lines, basisUnit) {
  const collected = new Map();
  const normalized = lines.map(raw => raw.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim());
  for (const line of normalized) {
    if (/[~≈<>%]|\b(?:about|estimated|approximately|approx|per 100|up to)\b|\d\s*[-–/]\s*\d/.test(line)) continue;
    let multiple = line.match(/(?:^|[ :=(])(\d+)\s*(slices?|pieces?|scoops?|sachets?|biscuits?|packets?)\s*[×x]\s*(\d+(?:[.,]\d+)?)\s*(g|grams?|ml)\b/i);
    // Some fronts say "5 slices" and the back says "100 g (5 U x 20 g)".
    const units = line.match(/(\d+(?:[.,]\d+)?)\s*(g|ml)\s*\((\d+)\s*(?:u|units?)\s*[×x]\s*(\d+(?:[.,]\d+)?)\s*(g|ml)\)/);
    if (units && units[2] === units[5] && Number(units[1].replace(",", ".")) === Number(units[3]) * Number(units[4].replace(",", "."))) {
      const options = normalized.map(text => text.match(/^(\d+) (slices?|pieces?|scoops?|sachets?|biscuits?|packets?)$/))
        .filter(match => match && match[1] === units[3]);
      if (options.length === 1) multiple = [line, units[3], options[0][2], units[4], units[5]];
    }
    const forward = line.match(/(?:^|[ :=(])(\d+(?:[.,]\d+)?|one|a)\s*(slices?|pieces?|scoops?|sachets?|biscuits?|packets?)\s*(?:=|:|\()?\s*(\d+(?:[.,]\d+)?)\s*(g|grams?|ml)\b/i);
    const reverse = line.match(/(?:^|[ :=])(\d+(?:[.,]\d+)?)\s*(g|grams?|ml)\s*(?:=|\()\s*(\d+(?:[.,]\d+)?)\s*(slices?|pieces?|scoops?|sachets?|biscuits?|packets?)\b/i);
    const each = line.match(/(?:^|[ :=])(\d+(?:[.,]\d+)?)\s*(g|grams?|ml)\s*(?:per |\/)(slice|piece|scoop|sachet|biscuit|packet)\b/i);
    if (!multiple && !forward && !reverse && !each) continue;
    const [, n, name, amount, mass] = multiple ?? forward ?? (reverse
      ? [null, reverse[3], reverse[4], reverse[1], reverse[2]] : [null, "1", each[3], each[1], each[2]]);
    const key = name.replace(/s$/, "");
    const parsed = portionFact.safeParse({
      unit: key, count: multiple || n === "one" || n === "a" ? 1 : Number(n.replace(",", ".")),
      amount: Number(amount.replace(",", ".")), evidence: "label",
    });
    const prior = collected.get(key);
    if (!parsed.success || (mass === "ml" ? "ml" : "g") !== basisUnit || prior === null ||
        (multiple && (!Number(n) || (reverse && Number(reverse[1].replace(",", ".")) !== Number(n) * parsed.data.amount))) ||
        (prior && prior.amount * parsed.data.count !== parsed.data.amount * prior.count)) {
      collected.set(key, null);
    } else collected.set(key, parsed.data);
  }
  return [...collected.values()].filter(Boolean);
}
