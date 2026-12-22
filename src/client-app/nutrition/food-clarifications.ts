import { amountFromServing, plainMakhanaNames } from "../../../lib/food-package.js";
import { lunaCategory } from "../../../lib/luna-nutrition.js";
import { normalize } from "./catalog";
import { processedCheese, processedCheeseIdentity } from "./food-products";
import { counts, portionUnit, servingPattern, servingUnit } from "./pack-portions";
import { pilotPackages } from "./pilot-packages";
import type { MealLine, WeighingState } from "./meal-input";
import type { Diary, Food } from "./model";

type Option = { id: string; label: string; name: string; aliases: string[] };
type Question = { field: string; prompt: string; options: Option[] };
type Route = { kind: string; ids: string[] };
type Family = {
  id: string; name: string; aliases: string[]; questions: Question[]; routes: Record<string, Route>;
  unit: string; amounts: number[]; alternatives: string[];
  estimates?: Record<string, Food>;
  localReference?: Food;
  previewEstimate?: Food;
};
type Snapshot = { version: number; revision: number; market: string; locale: string; catalog: string; families: Family[] };
type Answers = Record<string, string>;
type Identity = { family: Family; answers: Answers };
const estimates = genericEstimates();
export type Clarification = Identity & {
  catalog: string;
  input: string;
  serving?: { quantity: number; unit: string; fromText?: boolean; gramsEach?: string };
};
export type ChoiceField = `choice:${string}` | "portion" | "gramsEach" | "quantity";
export type FoodGuide = ReturnType<typeof createFoodGuide>;

export function uncertainPoultry(quote: string) {
  const match = quote.match(/^(one|two|three|four|five) (?:chicks?|chickens?)(?= worth\b|$)/);
  if (match) return { phrase: match[0], count: counts[match[1]] };
}

const stateWords: Record<string, string[]> = {
  raw: ["raw", "raw_dry"], uncooked: ["raw", "raw_dry", "dry", "dry_beans"], dry: ["raw_dry", "dry", "dry_beans"],
  cooked: ["cooked"], boiled: ["boiled", "plain_boiled"], "hard boiled": ["boiled"], fried: ["fried"],
};

export function createFoodGuide(seed: Snapshot, supplements: Family[] = []) {
  if (seed.version !== 1 || seed.market !== "IN" || seed.locale !== "en-IN") throw new Error("Unsupported food choices.");
  const names = new Map<string, Identity>();
  const previous = new Map<string, Identity>();
  for (const source of [...seed.families, ...supplements]) {
    const family = { ...source, estimates: estimates[source.id] };
    const add = (aliases: string[], answers: Answers) => {
      for (const name of aliases) {
        const key = normalize(name);
        if (!key || names.has(key)) throw new Error(`Duplicate or empty choice: ${name}`);
        names.set(key, { family, answers });
      }
    };
    add(family.aliases, {});
    for (const q of family.questions) for (const o of q.options) add(o.aliases, { [q.field]: o.id });
    for (const [key, route] of Object.entries(family.routes)) {
      if (route.kind !== "reference" && route.kind !== "estimate") continue;
      const values = key.split("|");
      previous.set(route.ids[0], { family, answers: Object.fromEntries(family.questions.map((q, i) => [q.field, values[i]])) });
    }
  }

  function identify(name: string) {
    name = name.replace(/^((?:whole )?eggs?) hard boiled$/, "hard boiled $1")
      .replace(/\bwhole (hen )?eggs$/, "whole $1egg")
      .replace(/^whole (raw|boiled|hard boiled|fried) eggs?$/, "$1 whole egg");
    const direct = names.get(name);
    const cheese = processedCheeseIdentity(name);
    if (cheese && !cheese.brand) return names.get("processed cheese");
    if (/^plain (curd|dahi)$/.test(name)) return names.get("curd");
    // Add a literal state to an exact variant, e.g. "dry brown rice" or "egg whites boiled".
    const prefix = name.match(/^(hard boiled|raw|uncooked|dry|cooked|boiled|fried) (.+)$/);
    const suffix = name.match(/^(.+) (hard boiled|raw|uncooked|dry|cooked|boiled|fried)$/);
    if (!prefix && !suffix) return direct;
    const state = prefix ? prefix[1] : suffix[2];
    const base = names.get(prefix ? prefix[2] : suffix[1]);
    if (!base || (direct && direct.family !== base.family)) return direct;
    if (state === "cooked" && ["chana", "rajma"].includes(base.family.id) && !base.answers.preparation) return base;
    for (const q of base.family.questions) {
      if (base.answers[q.field] || !["preparation", "weighing_state"].includes(q.field)) continue;
      const option = q.options.find(o => stateWords[state].includes(o.id));
      if (option) return { family: base.family, answers: { ...base.answers, [q.field]: option.id } };
    }
    return direct;
  }

  function match(literal: string): Clarification | undefined {
    const text = literal.toLowerCase().replace(/\s+/g, " ").trim()
      .replace(/^(?:(?:i|we) (?:had|ate|used) |add |some |of )+/, "");
    const count = text.match(servingPattern);
    const input = normalize(count?.[3] ?? text);
    const item = identify(input);
    if (!item) return;
    const detail: Clarification = { ...item, input, catalog: seed.catalog };
    if (count) {
      const quantity = counts[count[1]] ?? Number(count[1]);
      if (!count[2] && !["piece", "fruit"].includes(item.family.unit)) return detail;
      const unit = servingUnit(count[2] ?? item.family.unit);
      if (!(quantity > 0 && quantity <= 5000) || ![item.family.unit, ...item.family.alternatives].includes(unit)) return;
      detail.serving = { quantity, unit, fromText: true };
    }
    return detail;
  }

  function typedChoices(detail: Clarification, text: string, identified?: Clarification): Answers | undefined {
    if (identified) return identified.family.id === detail.family.id ? identified.answers : undefined;
    const key = normalize(text);
    if (!key) return;
    for (const q of detail.family.questions) {
      const option = q.options.find(o => normalize(o.label) === key);
      if (option) return { [q.field]: option.id };
      if (q.field !== "weighing_state") continue;
      const states = key === "before cooking" ? stateWords.uncooked : key === "after cooking" ? stateWords.cooked : stateWords[key];
      const state = Array.isArray(states) && q.options.find(o => states.includes(o.id));
      if (state) return { [q.field]: state.id };
    }
  }

  function usualChoices(days: Diary["days"]) {
    const usual = new Map<string, Answers>();
    for (const date of Object.keys(days).sort().reverse()) {
      for (const entry of [...days[date].entries].reverse()) {
        for (const { food } of entry.meal?.ingredients ?? []) {
          const item = food.catalog ? previous.get(food.id) : names.get(normalize(food.name));
          if (item && !usual.has(item.family.id) && Object.keys(item.answers).length) usual.set(item.family.id, item.answers);
        }
      }
    }
    return usual;
  }
  return { match, typedChoices, usualChoices };
}

export function createFoodPilot(seed: Snapshot) {
  const supplements = pilotReferences();
  return { ...createFoodGuide(seed, supplements), packages: pilotPackages(), references: supplements.map(item => item.localReference) };
}

// Leave the handbook entry in Find match. Only the standalone pilot needs a copy of the section 16 seed.
function pilotReferences(): (Family & { localReference: Food })[] {
  const makhana: Food = {
    id: "in-plain-popped-makhana", name: "Plain popped makhana", category: "Nuts seeds and dried fruit",
    aliases: plainMakhanaNames.filter(name => name !== "plain popped makhana"),
    source: "catalog", unit: "g", portion: 100, portionLabel: "100 g",
    catalog: {
      method: "reference", preparation: "dry", reference: "niftem:makhana-table-1-1", carbBasis: "unspecified",
      revision: "5bafa20d9c6fff33b1298ba71b062028a301325e9e07c9a28022f16f2010dc42",
      sourceUrl: "https://www.niftem.ac.in/newsite/pmfme/wp-content/uploads/2022/08/makhanawriteup.pdf#page=5",
      note: "NIFTEM, Handbook of Makhana, table 1.1. Popped, without added fat or seasoning.",
    },
    // The table reports carbohydrate and crude fibre, not total carbohydrate or dietary fibre.
    nutrients: { calories: 358, protein: 8.7, carbs: 79.8, fat: .5 },
  };
  return [{
    id: "makhana", name: makhana.name, aliases: [makhana.name, ...makhana.aliases], questions: [],
    routes: { "": { kind: "gap", ids: [] } }, localReference: makhana,
    previewEstimate: {
      id: "pilot-plain-makhana", name: makhana.name, aliases: [], category: "Discovery",
      source: "catalog", unit: "g", portion: 100, portionLabel: "100 g",
      nutrients: { calories: 347, protein: 9.7, carbs: 76.9, fat: .1 },
      discovery: { method: "estimate", provider: "openai", checkedAt: 1797864104538, preparation: "as-sold",
        note: "Plain popped makhana, without added fat or seasoning. Not a package label." },
    },
    unit: "g", amounts: [15, 30, 50], alternatives: [],
  }];
}

function combination({ family, answers }: Clarification) {
  return family.questions.map(q => answers[q.field]).join("|");
}

export function routeFor(detail: Clarification): Route | undefined {
  const { family, answers } = detail;
  if (family.questions.some(q => !answers[q.field])) return;
  return family.routes[combination(detail)];
}

function selectedName({ family, answers }: Clarification) {
  if (family.id === "cheese" && answers.variety === "processed") return processedCheese.name;
  const [first, ...remaining] = family.questions.map(q => q.options.find(o => answers[q.field] === o.id));
  return [first?.name ?? family.name, ...remaining.map(o => o?.label)].filter(Boolean).join(" · ");
}

function selectedState(answers: Answers): WeighingState | undefined {
  const value = answers.weighing_state ?? answers.preparation;
  if (["raw", "raw_dry", "dry", "dry_beans", "dry_flakes", "raw_shelled"].includes(value)) return "before";
  if (["cooked", "boiled", "fried", "plain_boiled", "plain_cooked", "cooked_shelled"].includes(value)) return "after";
}

function servingGrams(quantity: number, value: string) {
  const total = amountFromServing(quantity, Number(value));
  return total === undefined ? "" : String(total);
}

export function portionInput(row: MealLine) {
  const detail = row.clarification;
  const reported = portionUnit(row);
  if (reported && detail && !detail.serving && reported !== detail.family.unit) return;
  const egg = (!reported || reported === "piece") &&
    (detail?.family.id === "egg" || /^(?:(?:whole|raw|hard[ -]boiled|boiled|fried|scrambled) )?eggs?$/i.test(row.label));
  const salami = /\bsalami$/i.test(row.label);
  const loaf = /^(?:(?:white|whole wheat|multigrain) )?bread$/i.test(row.label);
  if (reported && !["piece", "slice", "scoop", "biscuit"].includes(reported) && !detail?.serving) return;
  const unit = row.household?.unit ?? row.unitHint ?? detail?.family.unit ?? reported ??
    (egg || salami ? "piece" : loaf ? "slice" : undefined);
  if (!unit) return;
  const explicit = row.household ?? row.counted;
  const serving = detail?.serving ?? (explicit && { ...explicit, gramsEach: row.gramsEach, fromText: !!row.household || !row.reportedPortion });
  const amounts = row.unitHint && row.unitHint !== detail?.family.unit ? [.5, 1, 2] : detail?.family.amounts ?? [1, 2, 3];
  return { unit, serving, name: egg ? "egg" : serving?.unit ?? unit, amounts };
}

export function chooseDetail(row: MealLine, field: ChoiceField, value: string): MealLine {
  const detail = row.clarification;
  if (field === "quantity" || field === "portion") {
    const input = portionInput(row);
    const quantity = Number(value);
    if (!input || (field === "portion" && value && !input.amounts.includes(quantity))) throw new Error("Choose a listed portion.");
    const current = input.serving;
    const gramsEach = current?.gramsEach;
    const valid = quantity >= .001 && quantity <= 5000;
    const amount = valid && gramsEach ? servingGrams(quantity, gramsEach) : "";
    const unit = current?.unit ?? input.unit;
    const keep = field === "quantity" || !!value;
    const serving = keep ? { ...current, unit, quantity } : undefined;
    const next = { ...row, amount, fromPack: undefined, note: value && !valid ? "Check the number of portions." : undefined,
      gramsEach: keep ? row.gramsEach : undefined, manualAmount: !!gramsEach };
    if (row.counted) next.counted = keep ? { ...row.counted, quantity } : undefined;
    if (row.household) next.household = keep ? { ...row.household, quantity } : undefined;
    if (detail) return { ...next, clarification: { ...detail, serving } };
    if (row.counted || row.household) return next;
    if (unit === "piece" || unit === "slice") return { ...next, counted: keep ? { unit, quantity } : undefined };
    return { ...next, household: keep ? { unit, quantity } : undefined };
  }
  if (field === "gramsEach") {
    const portion = portionInput(row)?.serving;
    if (!portion) throw new Error("Specify the portion first.");
    const amount = servingGrams(portion.quantity, value);
    if (!detail) return { ...row, amount, gramsEach: value, manualAmount: true, fromPack: undefined, note: undefined };
    return { ...row, amount, gramsEach: undefined, note: undefined,
      clarification: { ...detail, serving: { ...portion, gramsEach: value } } };
  }
  if (!detail) throw new Error("This ingredient has no food choices.");
  const question = detail.family.questions.find(q => `choice:${q.field}` === field);
  if (!question?.options.some(o => o.id === value)) throw new Error("Choose a listed food option.");
  const answers = { ...detail.answers, [question.field]: value };
  const changed = detail.answers[question.field] && detail.answers[question.field] !== value;
  const weighedEgg = detail.family.id === "egg" && question.field === "preparation" && !row.basis;
  const resetBasis = changed && detail.serving?.gramsEach && !weighedEgg;
  const clarification = { ...detail, answers, serving: resetBasis ? { ...detail.serving, gramsEach: undefined } : detail.serving };
  const next = { ...row, amount: resetBasis ? "" : row.amount, clarification, label: selectedName(clarification), state: selectedState(answers),
    lookup: undefined, food: undefined, accepted: undefined };
  if (question.field === "cut") {
    next.cut = value === "bone_in_curry_cut" ? "curry cut" : value;
    next.boneIn = value === "bone_in_curry_cut";
  }
  return next;
}

// USDA SR Legacy (April 2018) and FNDDS (October 2022), per 100 g. Match the complete answer tuple.
function genericEstimates(): Record<string, Record<string, Food>> {
  const profile = (id: string, name: string, nutrients: Food["nutrients"], aliases: string[] = []): Food => ({
    id: `usda-${id}`, sourceId: id, source: "usda", name, category: "Generic estimate", aliases,
    unit: "g", portion: 100, portionLabel: "100 g", nutrients,
  });
  return {
    bread: {
      white: profile("174924", "White bread", { calories: 266, protein: 8.85, carbs: 49.42, fat: 3.33, fiber: 2.7, sugar: 5.67, saturatedFat: .698, sodium: 490 },
        ["white sliced bread", "सफेद ब्रेड"]),
      whole_wheat: profile("172688", "Whole wheat bread", { calories: 252, protein: 12.45, carbs: 42.71, fat: 3.5, fiber: 6, sugar: 4.34, saturatedFat: .722, sodium: 455 },
        ["wholemeal bread", "atta bread", "आटा ब्रेड"]),
      multigrain: profile("168013", "Multigrain bread", { calories: 265, protein: 13.36, carbs: 43.34, fat: 4.23, fiber: 7.4, sugar: 6.39, saturatedFat: .872, sodium: 381 },
        ["multi grain bread", "मल्टीग्रेन ब्रेड"]),
    },
    oats: {
      cooked: profile("173905", "Oats cooked in water without salt", { calories: 71, protein: 2.54, carbs: 12, fat: 1.52, fiber: 1.7, sugar: .27, saturatedFat: .31, sodium: 4 }),
    },
    egg: {
      "whole|fried": profile("173423", "Whole fried egg, including cooking fat", { calories: 196, protein: 13.61, carbs: .83, fat: 14.84, fiber: 0, sugar: .4, saturatedFat: 4.323, sodium: 207 }),
    },
    dosa: {
      "plain_rice|oil": profile("2343830", "Plain rice and lentil dosa cooked in oil", { calories: 210, protein: 5.7, carbs: 37.04, fat: 4.05, fiber: 1.8, sugar: .3, saturatedFat: .587, sodium: 309 }),
    },
    tea: {
      "without_milk|unsweetened": profile("173227", "Brewed black tea, no sugar", { calories: 1, protein: 0, carbs: .3, fat: 0, fiber: 0, sugar: 0, saturatedFat: .002, sodium: 3 }),
      "with_milk|added_sugar": profile("2346076", "Spiced tea with sugar, roughly half milk", { calories: 51, protein: 1.58, carbs: 8.95, fat: 1.05, fiber: .1, sugar: 8.72, saturatedFat: .604, sodium: 20 }),
    },
    coffee: {
      "black|unsweetened": profile("171890", "Brewed black coffee, no sugar", { calories: 1, protein: .12, carbs: 0, fat: .02, fiber: 0, sugar: 0, saturatedFat: .002, sodium: 2 }),
    },
    sprouts: {
      "moong|plain_cooked": profile("169137", "Boiled moong sprouts, drained, no salt", { calories: 21, protein: 2.03, carbs: 4.19, fat: .09, fiber: .8, sugar: 2.84, saturatedFat: .025, sodium: 10 }),
    },
    tofu: {
      // The reported sugar plus fibre exceeds total carbohydrate. Leave the breakdown incomplete.
      "extra_firm|unfried": profile("174290", "Extra-firm tofu set with nigari", { calories: 83, protein: 9.98, carbs: 1.18, fat: 5.26, fiber: 1, saturatedFat: .919, sodium: 4 }),
    },
    peanuts: {
      boiled: profile("174260", "Salted boiled peanut kernels", { calories: 318, protein: 13.5, carbs: 21.26, fat: 22.01, fiber: 8.8, sugar: 2.47, saturatedFat: 3.055, sodium: 751 }),
      fried: profile("175258", "Oil-roasted peanut kernels without salt", { calories: 599, protein: 28.03, carbs: 15.26, fat: 52.5, fiber: 9.4, sugar: 4.18, saturatedFat: 8.686, sodium: 6 }),
    },
  };
}

// A typed or counted line can reach the same identity without going through the pilot questions.
const namedEstimates = new Map(Object.values(estimates).flatMap(group =>
  Object.values(group).flatMap(food => [food.name, ...food.aliases].map(name => [normalize(name), food] as const))));

export function exactEstimate(row: MealLine) {
  if (row.unit !== "g" || row.state || row.boneIn || row.previewCalories !== undefined) return;
  return namedEstimates.get(normalize(row.label));
}

export function choiceLookup(detail: Clarification, unit: Food["unit"]) {
  const route = routeFor(detail);
  const { family, answers } = detail;
  if (!route || (unit === "ml" ? !family.alternatives.includes("ml") :
    route.kind !== "gap" || family.estimates?.[combination(detail)] || family.id === "cheese")) return;
  // Use only stable option IDs, not display copy, free text or a portion. Preserve cooking fat and filling.
  const { variety, cut, fat_content, form, preparation, cooking_medium, sweetening, added_ingredients, weighing_state } = answers;
  const food = family.id === "mutton" ? "meat" : family.id === "roti_chapati" ? "roti" :
    family.id === "wheat_flour_atta" ? "flour" : family.id;
  const prep = preparation === "with_milk" ? "milk" : preparation === "cooked_with_peanuts" ? "peanut" :
    preparation === "cooked_no_peanuts" ? "without peanuts" : preparation;
  const product = [variety === "wheat" ? "whole wheat" : variety, fat_content, food, cut, form, prep, cooking_medium,
    sweetening, added_ingredients, weighing_state === "hydrated" ? "rehydrated" : undefined].filter(Boolean).join(" ").replace(/_/g, " ");
  const cooked = ["roti_chapati", "dosa", "idli", "paratha", "poha"].includes(family.id) || preparation === "curry";
  const state = selectedState(answers);
  const basis: "raw" | "cooked" | "as-sold" = state === "before" ? "raw" : state === "after" || cooked ? "cooked" : "as-sold";
  return { product, preparation: basis };
}

export function resolveChoice(row: MealLine, foods: Food[], localOnly = false): MealLine {
  const detail = row.clarification;
  const route = routeFor(detail);
  if (!route || detail.answers.weighing_state === "raw_in_pods") return row;
  const names = new Set([normalize(row.label), normalize(selectedName(detail))]);
  const personal = foods.filter(food => !food.catalog && !food.discovery && food.unit === row.unit &&
    [food.name, ...food.aliases].some(alias => names.has(normalize(alias))));
  if (personal.length === 1) return { ...row, food: personal[0] };
  if (personal.length) return { ...row, lookup: { status: "choice", choices: personal } };
  if (row.unit !== "g") return row;
  if (detail.family.previewEstimate && !row.state) {
    const published = foods.find(food => food.unit === row.unit && food.catalog?.method === "reference" &&
      ["dry", "as-sold"].includes(food.catalog.preparation) &&
      [food.name, ...food.aliases].some(alias => detail.family.aliases.includes(normalize(alias))));
    if (published) return { ...row, food: published };
    if (localOnly) return { ...row, food: detail.family.previewEstimate, accepted: false };
  }
  const estimate = detail.family.estimates?.[combination(detail)];
  if (route.kind === "gap") return estimate ? { ...row, food: estimate, accepted: false } : row;
  const matches = foods.filter(food => food.unit === row.unit && food.catalog?.revision === detail.catalog && route.ids.includes(food.id));
  if (!matches.length) return row;
  if (route.kind === "confirm") return { ...row, lookup: { status: "choice", choices: matches } };
  return { ...row, food: matches[0], accepted: route.kind === "estimate" ? false : undefined };
}

export function isGenericEstimate(food?: Food) {
  return food?.source === "usda" && (food.category === "Breads" || food.category === "Generic estimate") && /^\d+$/.test(food.sourceId ?? "");
}

export function needsAcceptance(row: MealLine) {
  if (row.food?.category === lunaCategory && row.food.discovery?.method === "estimate") return false;
  return !!row.food && !row.accepted && (row.food.discovery?.method === "estimate" || isGenericEstimate(row.food) ||
    (!!row.clarification && (row.food.catalog?.method === "secondary_estimate" || row.food.catalog?.method === "ai_upper_estimate")));
}
