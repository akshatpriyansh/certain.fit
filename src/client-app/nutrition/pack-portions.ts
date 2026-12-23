import { amountFromPack, countUnits, portionCount, type CountUnit, type PortionCount } from "../../../lib/food-package.js";
import { marketChoices } from "../../../lib/market-packs.js";
import { portionCounts, vaguePortion } from "../../../lib/meal-guard.js";
import { normalize } from "./catalog";
import { processedCheeseIdentity, splitBrand } from "./food-products";
import type { MealDraft, MealLine } from "./meal-input";
import { number, portionLabel, type Food } from "./model";

export const counts: Record<string, number> = portionCounts;
const countPattern = `(\\d+(?:\\.\\d+)?|${Object.keys(counts).join("|")})`;
const sizedFruit = new RegExp(`^(?:${countPattern} )?(small|medium|large)(?:[ -]sized)? (bananas?|apples?)$`, "i");
const householdUnits = "cups?|bowls?|katoris?|glasses|glass|tsp|tbsp|teaspoons?|tablespoons?|spoons?|fruits?|cubes?|fillets?|handfuls?|mugs?|kulhads?|servings?|ounces?|bites?";
export const servingPattern = new RegExp(`^${countPattern} (?:(?:an? )?(slices?|pieces?|scoops?|${householdUnits}) (?:of )?)?(.+)$`, "i");
const rough = new RegExp(`^((?:${vaguePortion})(?: (?:of )?(?:slices?|pieces?|scoops?|packets?|${householdUnits}))?|(?:an? )?(?:handful|pinch|dash|splash|spoonful)) (?:of )?(.+)$`, "i");
const unitOnly = /^(tbsp|tsp|tablespoons?|teaspoons?|cups?|bowls?|katoris?|slices?|pieces?|scoops?) (?:of )?(.+)$/i;
const unit = `(${countUnits.join("|")})s?`;
const prefix = new RegExp(`^${countPattern} (?:an? )?${unit} (?:of )?(.+)$`, "i");
const suffix = new RegExp(`^(.+?) ${countPattern} ${unit}$`, "i");
const named = new RegExp(`^${countPattern} (.+?) ${unit}$`, "i");
const pieces = new RegExp(`^${countPattern} ((?:(?:whole|raw|hard[ -]boiled|boiled|fried|scrambled) ){0,2}(?:eggs?|egg whites?|egg yolks?|anda|ande|अंडे|अंडा|रोटी|rotis?|chapatis?|idlis?|dosas?|biscuits?|omelettes?|bananas?|apples?|almonds?|cashews?|chicken breasts?))$`, "i");
const adjustment = new RegExp(`^(?:(?:make|change|set) (?:it|that|this) (?:to )?)?${countPattern} (eggs?|(?:${countUnits.join("|")})s?|${householdUnits})[.!]?$`, "i");
const reportedUnit = new RegExp(`(?:^| )${unit}$`, "i");

export function portionUnit(row: MealLine) {
  return row.counted?.unit ?? row.reportedPortion?.toLowerCase().match(reportedUnit)?.[1];
}

export function servingUnit(unit: string) {
  return unit.toLowerCase().replace(/^glasses$/, "glass").replace(/(?<!s)s$/, "")
    .replace(/^teaspoon$/, "tsp").replace(/^tablespoon$/, "tbsp");
}

export function readPortionWords(text: string) {
  const fruit = text.match(sizedFruit);
  if (fruit) return { literal: [fruit[1], fruit[3]].filter(Boolean).join(" "), reportedPortion: fruit[2] };
  const match = text.match(rough);
  if (match) return { literal: match[2], reportedPortion: match[1] };
  const missing = text.match(unitOnly);
  if (missing) return { literal: missing[2], reportedPortion: missing[1], unitHint: servingUnit(missing[1]) };
  const serving = text.match(servingPattern);
  if (serving?.[2] && !/^(?:slices?|pieces?|scoops?)$/i.test(serving[2])) {
    const quantity = counts[serving[1].toLowerCase()] ?? Number(serving[1]);
    const household = quantity > 0 && quantity <= 5000 ? { quantity, unit: servingUnit(serving[2]) } : undefined;
    return { literal: serving[3], reportedPortion: text.slice(0, -serving[3].length).replace(/\s+of\s*$/i, "").trim(), exact: text, household };
  }
  return { literal: text };
}

export function setCount(row: MealLine, counted: PortionCount): MealLine {
  if (row.amount && !row.fromPack) throw new Error("Edit the measured weight instead.");
  const detail = row.clarification;
  const next = { ...row, counted, amount: "", gramsEach: undefined, fromPack: undefined, manualAmount: undefined,
    clarification: detail ? { ...detail, serving: { ...counted, fromText: true } } : undefined };
  return row.food ? withPackageAmount(next, row.food) : next;
}

export function countAdjustment(text: string) {
  const edit = text.toLowerCase().trim().replace(/\s+/g, " ").match(adjustment);
  if (!edit) return;
  const quantity = counts[edit[1]] ?? Number(edit[1]);
  if (!(quantity >= .001 && quantity <= 5000)) throw new Error("Check the portion count.");
  return { unit: servingUnit(edit[2]), quantity };
}

export function readCountedPortion(text: string) {
  const words = text.toLowerCase().trim().replace(/\s+/g, " ")
    .replace(/^(?:(?:i|we) (?:had|ate|used) |add |some )+/, "").replace(/[.!?]+$/, "");
  const piece = words.match(pieces);
  if (piece) {
    const result = portionCount.safeParse({ unit: "piece", quantity: counts[piece[1]] ?? Number(piece[1]) });
    if (result.success) return { counted: result.data, label: piece[2] };
  }
  const first = words.match(prefix);
  const last = !first && words.match(suffix);
  const middle = !first && !last && words.match(named);
  if (!first && !last && !middle) return;
  const [value, unit, label] = first ? first.slice(1) : last ? [last[2], last[3], last[1]] : [middle[1], middle[3], middle[2]];
  const result = portionCount.safeParse({ unit, quantity: counts[value] ?? Number(value) });
  if (!result.success || !/\p{L}/u.test(label)) return;
  return { counted: result.data, label };
}

function key(label: string, count: CountUnit) {
  const name = normalize(label);
  return `${count}:${name.endsWith("slice on slice") ? name : name.replace(new RegExp(` ${count}s?$`), "")}`;
}

const indexes = new WeakMap<Food[], Map<string, Food[]>>();
const empty: Food[] = [];

function index(foods: Food[]) {
  const cached = indexes.get(foods);
  if (cached) return cached;
  const entries = new Map<string, Food[]>();
  for (const food of foods) {
    if (!food.pack || food.discovery ||
        (food.catalog && (food.catalog.preparation !== "as-sold" || food.catalog.method !== "label_only"))) continue;
    const names = [food.name, ...food.aliases];
    if (food.catalog?.brand && food.catalog.product) names.push(`${food.catalog.brand} ${food.catalog.product}`);
    const keys = new Set(food.pack.servings.flatMap(fact => names.map(name => key(name, fact.unit))));
    keys.add(`exact:${normalize(food.name)}`);
    for (const label of keys) {
      const list = entries.get(label) ?? [];
      if (!list.some(item => item.id === food.id)) list.push(food);
      entries.set(label, list);
    }
  }
  indexes.set(foods, entries);
  return entries;
}

export function packageIdentity(row: MealLine) {
  const shape = portionUnit(row);
  if (!shape || row.previewCalories !== undefined || row.boneIn || row.state || row.unparsed || row.confirm) return;
  const { brand, product } = processedCheeseIdentity(row.label) ?? splitBrand(normalize(row.label));
  if (!brand || !product) return;
  const form = shape === "slice" && /\bcheese$/.test(product) ? " slice" :
    shape === "biscuit" && !/\bbiscuits?$/.test(product) ? " biscuit" : "";
  return { brand, product: product + form };
}

export function packPortionLabel(counted: PortionCount, food: Food) {
  const fact = food.pack?.servings.find(item => item.unit === counted.unit);
  if (!fact) return;
  return `${portionLabel(counted.quantity, counted.unit)} · ${number(fact.amount / fact.count, 3)} ${food.unit} each · ${
    fact.evidence === "net-count" ? "Pack average" : "From pack"}`;
}

export function printedPackChoices(food: Food) {
  const { pack, unit } = food;
  if (!pack) return;
  return marketChoices([
    ...pack.servings.map(fact => ({ format: fact.unit, size: Number((fact.amount / fact.count).toFixed(3)), unit })),
    ...(pack.net ? [{ format: "pack", size: pack.net, unit }] : []),
    ...(pack.servingSize ? [{ format: "serving", size: pack.servingSize, unit }] : []),
  ], unit);
}

export function withPackageAmount(row: MealLine, food: Food): MealLine {
  if (food.pack && !row.market) row = { ...row, market: printedPackChoices(food) };
  if (!row.counted || row.amount || row.manualAmount || row.boneIn || food.discovery?.method === "estimate") return row;
  const amount = amountFromPack(food.pack, row.counted);
  if (amount === undefined) {
    const measure = food.unit === "g" ? "weight" : "volume";
    return { ...row, note: `No verified ${measure} per ${row.counted.unit}. Enter the total ${measure} in ${food.unit}.` };
  }
  return { ...row, unit: food.unit, amount: String(amount), fromPack: true, note: undefined };
}

export function selectPackage(row: MealLine, food: Food): MealLine {
  const matched = { ...row, food, label: food.name, unit: food.unit, lookup: undefined, note: undefined, accepted: undefined,
    market: printedPackChoices(food), imageUrl: undefined };
  return withPackageAmount(matched, food);
}

// An exact pack without a printed conversion still supplies nutrition. Ask only for the weight.
export function resolvePortions(draft: MealDraft, foods: Food[], bundled: Food[] = empty): MealDraft {
  const rows = draft.rows.map(row => {
    if (!row.counted || row.food || row.lookup || row.unparsed || row.confirm || row.boneIn || row.state || row.manualAmount ||
        row.previewCalories !== undefined || (row.clarification && row.clarification.family.questions.some(q => !row.clarification.answers[q.field]))) return row;
    const { brand, product } = splitBrand(normalize(row.label));
    const name = brand ? normalize(`${brand} ${product}`) : product;
    const target = key(name, row.counted.unit);
    const compatible = (food: Food) => !row.amount || row.unit === food.unit;
    const find = (list: Food[]) => (index(list).get(target) ?? index(list).get(`exact:${name}`) ?? []).filter(compatible);
    const matches = find(foods);
    const personal = matches.filter(food => !food.catalog);
    const options = personal.length ? personal : matches.length ? matches : find(bundled);
    if (!options.length) return row;
    if (options.length > 1) return { ...row, lookup: { status: "choice" as const, choices: options } };
    return selectPackage(row, options[0]);
  });
  return rows.every((row, i) => row === draft.rows[i]) ? draft : { ...draft, rows };
}
