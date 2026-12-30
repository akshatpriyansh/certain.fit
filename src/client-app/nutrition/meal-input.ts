import { z } from "zod";
import { amountFromPack, amountFromServing, lookupProduct, mealServing, portionCount, type MealServing, type PortionCount } from "../../../lib/food-package.js";
import { publicPackImage, selectedPackImage } from "../../../lib/food-label-search.js";
import { lunaCategory } from "../../../lib/luna-nutrition.js";
import { volumeFromWeight, type MarketPortion } from "../../../lib/market-packs.js";
import { isLookupName, mealEnding, mealOpening, mealTextRisk, mealTiming, needsFoodClarification, plannedDish, planningPrefix, unreadableFood } from "../../../lib/meal-guard.js";
import { groundedPhrases, literalPhrases, statedUnitWeight, type Reading } from "./meal-reading";
import type { MealClause } from "./meal-planner";
import { normalizeLabel } from "./nutrition-label";
import { detailChoice, detailFor, foodTypes, type FoodDetail } from "./meal-options";
import { portionBases, withStandardEgg, type PortionBasis } from "./portion-references";
import { findFoods, isProcessedMeat, normalize as words } from "./catalog";
import { chooseDetail, exactEstimate, isGenericEstimate, needsAcceptance, portionInput, resolveChoice, uncertainPoultry,
  type ChoiceField, type Clarification, type FoodGuide } from "./food-clarifications";
import { cheeseBrandEdit, matchCheeseProduct, processedCheese, processedCheeseIdentity } from "./food-products";
import { countAdjustment, counts, packageIdentity, portionUnit, printedPackChoices, readCountedPortion, readPortionWords, resolvePortions, selectPackage, setCount, withPackageAmount } from "./pack-portions";
import { ingredientPortion, makeFoodEntry, makeRecipeEntry, mealLabelCategory, number, portionLabel, recipeNutrients, sumNutrients, type DiaryEntry, type Food, type Ingredient, type MealSlot, type Recipe } from "./model";

export const interpretationSchema = z.object({
  title: z.string().trim().max(100),
  changes: z.array(z.object({
    action: z.enum(["add", "set", "remove", "increase", "decrease"]),
    phrase: z.string().trim().min(1).max(1200),
    ingredient: z.string().trim().min(1).max(200),
    search: z.string().trim().max(200),
  })).min(1).max(40),
});
export type Interpretation = z.infer<typeof interpretationSchema>;
export const mentionsSchema = z.array(z.object({
  quote: z.string().trim().min(1).max(200),
  label: z.string().trim().min(1).max(80),
  role: z.enum(["ingredient", "possible", "unclear"]),
}).strict()).max(8);
export type WeighingState = "before" | "after";
export type QuestionField = "description" | "amount" | "state" | "cut" | "oil" | "bread" | "egg" | "detail" | "product" | "confirm" | "basis" | ChoiceField;
export type MealQuestion = { field: QuestionField; message: string };
export const choices = {
  cut: { message: "Which cut did you use?", options: [["breast", "Breast"], ["thigh", "Thigh"], ["curry cut", "Curry cut"]] },
  oil: { message: "Which oil?", options: [["Mustard oil", "Mustard"], ["Olive oil", "Olive"], ["Groundnut oil", "Groundnut"]] },
  bread: { message: "Which bread?", options: [["White bread", "White"], ["Whole wheat bread", "Whole wheat"],
    ["Multigrain bread", "Multigrain"], ["Bread", "Other"]] },
  egg: { message: "How were the eggs prepared?", options: [["Boiled eggs", "Hard-boiled"], ["Fried eggs", "Fried"], ["Raw eggs", "Raw"]] },
  state: { message: "When did you weigh it?", options: [["before", "Before cooking"], ["after", "After cooking"]] },
};
export type MealLine = {
  id: string;
  label: string;
  imageUrl?: string;
  market?: MarketPortion;
  phrase?: string;
  reportedPortion?: string;
  unitHint?: string;
  household?: { quantity: number; unit: string };
  basis?: PortionBasis;
  standardEgg?: boolean;
  attached?: boolean;
  unparsed?: boolean;
  food?: Food;
  amount: string;
  unit: Food["unit"];
  counted?: PortionCount;
  gramsEach?: string;
  fromPack?: boolean;
  manualAmount?: boolean;
  previewCalories?: number;
  clarification?: Clarification;
  detail?: FoodDetail;
  confirm?: { kind: "poultry"; count: number } | { kind: "included" | "meaning" | "identity" | "dish" };
  confirmedIdentity?: string;
  boneIn?: boolean;
  // Only retained when both weights were volunteered; never a required input.
  pack?: string;
  state?: WeighingState;
  cut?: string;
  bread?: string;
  ask?: QuestionField[];
  note?: string;
  accepted?: boolean;
  lookup?: {
    status: "pending" | "needs_permission" | "choice" | "not_found" | "unavailable" | "declined" | "cached" | "matched";
    requestId?: string;
    provider?: "openai" | "google";
    choices?: Food[];
    key?: string;
  };
};
export type MealDraft = { rows: MealLine[]; title: string; kcal?: number; videoId?: string; localOnly?: boolean; typedOnly?: boolean;
  lunaIntent?: "eaten" | "planned" };

const measure = /(?<![\d./-])(-?(?:\d+(?:\.\d+)?|\.\d+))\s*(kilograms?|kgs?|grams?|gms?|g|millilit(?:re|er)s?|ml)\b/gi;
const calorieUnit = /(?<![\p{L}\p{M}])(?:kcals?|calories?|cals?)\b/iu;
const calorieValue = /(?<![\p{L}\d./+-])(\d+(?:\.\d+)?|\.\d+)\s*(?:kcals?|calories?|cals?)\b/iu;
const bone = /\b(?:bone[ -]in|with (?:the )?bones?|including (?:the )?bones?)\b/i;
const boneless = /\b(?:bone[ -]?less|deboned|without (?:the )?bones?|meat only)\b/i;
const edible = /\(((?=[^()]*\d)[^()]*(?:meat|edible|boneless|without bone)[^()]*)\)/i;
const contains = (text: string, term: string) => !!term && ` ${words(text)} `.includes(` ${words(term)} `);
const measured = (text: string) => [...text.matchAll(measure)].map(m => ({
  unit: /^m/i.test(m[2]) ? "ml" as const : "g" as const,
  amount: String(Number(m[1]) * (/^k/i.test(m[2]) ? 1000 : 1)),
}));
const valid = (value: string) => Number.isFinite(+value) && +value >= 0.1 && +value <= 5000;
const before = /\b(?:raw|dry(?! heat)|uncooked|kac+ha|kachcha|before(?: cooking)?)\b|कच्च[ाीे]/i;
const after = /\b(?:cooked|pakk?a hua|after(?: cooking)?|steamed|boiled|ubla|grilled|fried|baked|roasted|stewed|simmered|dry heat|pan browned)\b|पका(?: हुआ)?|उबला/i;
const weighing = /\b(rice|chawal|chaval|bhaat|bhat|rajma|kidney beans?|chana|chickpeas?|lentils?|daal|dal|quinoa|pasta|moong|urad|lobia|millet|pearl barley|eggs?|anda|chicken|goat|mutton|lamb)\b|चावल|राजमा|अंडा|दाल/i;
const cutPattern = /\b(breasts?|thighs?|curry[ -]cut|drumsticks?|wings?|liver|mince|keema)\b/i;
const oil = /^(oil|tel)$/i;
const bread = /^(?:bread|ब्रेड)$/iu;
const speech = /\b(?:it|they|delicious|enjoyed|except|between|each|together|rest|half|instead|mixed|along|divided|think|around|roughly|about|trying|taste|flavou?r|smell|aroma)\b/i;
const title = (label: string) => label.charAt(0).toUpperCase() + label.slice(1);

function conversational(label: string) {
  // "Mixed nuts" names one food; "nuts mixed in" still needs context.
  return needsFoodClarification(label) || speech.test(label.replace(/^mixed\s+(?=\p{L})/iu, ""));
}

function weighingState(text: string): WeighingState | undefined {
  const weighed = text.match(/weighed\s*(?:[\d.]+\s*(?:kg|g)\s*)?(before|after) cooking/i);
  if (weighed) return weighed[1].toLowerCase() === "before" ? "before" : "after";
  const raw = before.test(text);
  return raw === after.test(text) ? undefined : raw ? "before" : "after";
}

function requiresState(label: string) {
  return weighing.test(label) && !isProcessedMeat(label) &&
    !/\b(flour|powder|bran oil|puffed|flakes|butter chicken|fried rice|curd rice|biryani|curry(?![ -]cut)|homemade|dal makhani|dal tadka)\b/i.test(label);
}

function takesChickenCut(label: string) {
  return /\bchicken\b/i.test(label) && !isProcessedMeat(label) && !/\b(butter chicken|biryani|chicken curry(?![ -]cut))\b/i.test(label);
}

function includesBones(text: string, cut?: string) {
  return !isProcessedMeat(text) && !boneless.test(text) && (bone.test(text) || cut === "curry cut");
}

function chickenCut(text: string) {
  return isProcessedMeat(text) ? undefined : text.match(cutPattern)?.[0].toLowerCase().replace("-", " ").replace(/s$/, "");
}

function plainName(label: string) {
  return words(label).replace(/\b(?:weighed|before cooking|after cooking|raw|dry(?! heat)|uncooked|kac+ha|kachcha|cooked|pakk?a hua|boiled|steamed|ubla)\b|कच्च[ाीे]|पका(?: हुआ)?|उबला/gi, " ")
    .replace(/\s+/g, " ").trim();
}

function alias(label: string) {
  return plainName(label).replace(/\b(?:chawal|chaval|bhaat|bhat)\b|चावल/g, "rice")
    .replace(/\b(breast|thigh|drumstick|wing)s\b/g, "$1")
    .replace(/\b(?:dahi|yogh?urt)\b|दही/g, "curd").replace(/\b(?:anda|eggs)\b|अंडा/g, "egg")
    .replace(/\bkidney beans?\b|राजमा/g, "rajma").replace(/\bchickpeas?\b/g, "chana");
}

function clean(text: string) {
  return text.replace(edible, "").replace(measure, " ").replace(bone, " ")
    .replace(/\b(?:\d+(?:\.\d+)?\s*)?(?:katoris?|bowls?|cups?|tablespoons?|teaspoons?|tbsp|tsp|pieces?|servings?)\b/gi, " ")
    .replace(/^(?:i|we) think (?=(?:i|we) (?:had|ate|used)\b)/i, "")
    .replace(/^(?:i|we)\s+(?:just\s+)?cooked\b/i, "")
    .replace(/\b(?:i|we|had|ate|made|ordered|used|added|of|some|a|an|the|for|breakfast|lunch|dinner|snack|actually|please|just|today|change|replace|add|set|make|use|remove|delete|omit|drop|skip|was|is|to|from|only|more|less|another|extra|also|little)\b/gi, " ")
    .replace(/[\s.!?():]+/g, " ").trim();
}

const filler = /^(?:(?:hm+|um+|uh+|well|so)[\s,.!]+)+(?=(?:i|we) )/i;
const mealSlot = /^(?:(?:for |my )?(?:breakfast|lunch|dinner|snack)(?: was|:)?) /i;
const mealIntro = /^(?:(?:i|we) (?:think |believe ))?(?:(?:i|we) )?(?:(?:just|also) )?(?:had|ate|used|drank|enjoyed) /i;
const mealContext = / (?:for (?:breakfast|lunch|dinner|a snack)|on the side|to (?:get|meet|hit|reach|complete) (?:(?:my|some|enough|daily|more) )*(?:protein|fibre|fiber)(?: goal| target)?)$/i;

// Preserve the member's portion words for review, separately from both identity and measured amount.
function foodPhrase(phrase: string) {
  const source = statedUnitWeight(phrase)?.literal ?? phrase;
  const literal = source.replace(edible, "").replace(measure, " ").replace(mealTiming, " ").replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "")
    .replace(/^(?:i|we) (fried|boiled|scrambled|grilled) (\d+|one|two|three|four|five|some|a few) /i, "$2 $1 ")
    .replace(mealOpening, "").replace(filler, "").replace(mealSlot, "").replace(mealIntro, "").replace(/^(?:(?:add|also|of|just|today) )+/i, "")
    .replace(mealIntro, "").replace(mealContext, "").replace(mealEnding, "")
    .replace(/^half an? (?=\p{L})/iu, "half ")
    .replace(/^((?:whole )?eggs?)\s*:?\s+(\d+)$/i, "$2 $1");
  return readPortionWords(literal);
}

function explicitCalories(phrase: string) {
  if (!calorieUnit.test(phrase)) return;
  const match = phrase.match(calorieValue);
  const rest = phrase.replace(calorieValue, " ");
  if (!match || Number(match[1]) > 100000 || /[\d/±–—]|\b(?:per|each|between|about|roughly|around)\b/i.test(rest) ||
      calorieUnit.test(rest) || /[-+]\s*$/.test(phrase.slice(0, match.index))) {
    throw new Error("Give one calorie total per item, separate from weights or label values.");
  }
  const label = clean(rest);
  if (label.length > 200 || (label && (!/\p{L}/u.test(label) || hasUnsplitFoods(label)))) {
    throw new Error("Name one ingredient for each calorie amount.");
  }
  return { label, calories: Number(match[1]) };
}

function calorieLine(phrase: string, name: string, calories: number, id: string = crypto.randomUUID()): MealLine {
  return { id, phrase, label: name ? title(name) : "Quick calories", previewCalories: calories, amount: "", unit: "g" };
}

// A label describes a basis, not another serving. Never turn "bread" in one
// meal into a reusable personal product or infer macros from energy alone.
function labelLine(part: MealClause): MealLine {
  const problem = "Check the amount eaten, weight per piece and calories per label serving.";
  const name = title(part.food);
  const [basis] = measured(part.basis);
  const kcal = part.energy.match(calorieValue);
  if (!isLookupName(name) || !basis || !valid(basis.amount) || measured(part.basis).length !== 1 ||
      !kcal || kcal[0] !== part.energy || Number(kcal[1]) > 100000) throw new Error(problem);
  const food: Food = { id: crypto.randomUUID(), source: "manual", category: mealLabelCategory, name, aliases: [],
    unit: basis.unit, portion: 100, portionLabel: `100 ${basis.unit}`,
    nutrients: normalizeLabel({ calories: Number(kcal[1]) }, Number(basis.amount)) };
  if (food.nutrients.calories > 950) throw new Error(problem);
  const line = { ...lineFor(food), phrase: part.phrase };
  const [total] = measured(part.portion);
  if (total) {
    if (part.each || total.unit !== basis.unit || !valid(total.amount) || measured(part.portion).length !== 1) throw new Error(problem);
    return { ...line, amount: total.amount };
  }
  if (!part.portion && !part.each) return line;
  const count = part.portion.toLowerCase().match(/^(\d+(?:\.\d+)?|[\p{L}\p{M}]+)(?:\s+(slices?|pieces?|scoops?|biscuits?|packets?))?(?:\s+of)?(?:\s+(.+))?$/u);
  if (!count || (count[3] && words(count[3]) !== words(name))) throw new Error(problem);
  const counted = portionCount.safeParse({ unit: count[2]?.replace(/s$/, "") ?? "piece",
    quantity: counts[count[1]] ?? Number(count[1]) });
  if (!counted.success) throw new Error(problem);
  if (!part.each) return { ...line, counted: counted.data, ask: ["amount"] };
  const [weight] = measured(part.each);
  if (basis.unit !== "g" || weight?.unit !== "g" || measured(part.each).length !== 1) throw new Error(problem);
  const reference = words(part.each.replace(measure, " ").replace(/\b(?:1|one|a|each|per|is|weighs|of)\b/gi, " "));
  if (reference && reference !== words(name) && reference !== counted.data.unit) throw new Error(problem);
  const amount = amountFromServing(counted.data.quantity, +weight.amount);
  if (amount === undefined) throw new Error(problem);
  return { ...line, amount: String(amount), counted: counted.data, gramsEach: weight.amount, manualAmount: true };
}

function literalChoice(phrase: string, guide?: FoodGuide) {
  if (!guide || calorieUnit.test(phrase) || measured(phrase).length > 1) return;
  const { literal, exact } = foodPhrase(phrase);
  return (exact && guide.match(exact)) || guide.match(literal.replace(/\bweighed\s*$/i, ""));
}

function pieces(text: string, guide?: FoodGuide, editing = false) {
  return literalPhrases(text, part => !!literalChoice(part, guide), editing).filter(part => {
      if (/^(?:hm+|um+|uh+|well|so)$/i.test(part)) return false;
      if (/^(?:it was|they were) (?:really |very )?(?:delicious|tasty)[.!]*$/i.test(part)) return false;
      const name = clean(part);
      return measured(part).length || /\d/.test(part) || (name && !/^(?:my )?(bowl|meal|dish)$/i.test(name));
    });
}

export function inputSizeOK(text: string) {
  return text.length <= 1200 && pieces(text, undefined, true).flatMap(splitWeights).length <= 40;
}

export type MealChoice = { phrase: string; end: number; prompt: string; options: string[] };

const commonVariants = new Map<string, string[]>([
  ["sausage", ["Chicken", "Pork", "Vegetarian"]], ["sausages", ["Chicken", "Pork", "Vegetarian"]],
  ["sandwich", ["Vegetable", "Cheese", "Chicken"]], ["soup", ["Clear", "Creamy", "Lentil"]],
  ["salad", ["Vegetable", "Fruit", "Chicken"]], ["pizza", ["Margherita", "Vegetable", "Chicken"]],
  ["burger", ["Vegetable", "Chicken", "Beef"]], ["wrap", ["Vegetable", "Paneer", "Chicken"]],
  ["noodles", ["Instant", "Rice", "Wheat"]], ["juice", ["Orange", "Apple", "Mixed fruit"]],
  ["smoothie", ["Fruit", "Yogurt", "Protein"]], ["milkshake", ["Banana", "Chocolate", "Vanilla"]],
  ["cereal", ["Corn flakes", "Muesli", "Granola"]], ["kebab", ["Chicken", "Mutton", "Paneer"]],
  ["biryani", ["Chicken", "Mutton", "Vegetable"]], ["sauce", ["Tomato", "Soy", "Chilli"]],
]);

// Ask from the original words, not a model's already-specific estimate. Keep portions and exclusions intact.
export function mealChoices(text: string, guide: FoodGuide): MealChoice[] {
  if (!inputSizeOK(text) || mealTextRisk(text)) return [];
  const choicesToAsk: MealChoice[] = [];
  const prefix = planningPrefix(text);
  let cursor = prefix.length;
  for (const { phrase } of instructions(text.slice(prefix.length), undefined, guide)) {
    const start = text.indexOf(phrase, cursor);
    if (start < 0) continue;
    cursor = start + phrase.length;
    if (calorieUnit.test(phrase) || /^(?:remove|delete|skip|omit|no|not|without)\b/i.test(phrase)) continue;
    const food = phrase.replace(/^(?:change|switch|replace|make)(?: .+?)? (?:to|with)\s+/i, "");
    const detail = literalChoice(food, guide);
    if (detail) {
      for (const q of detail.family.questions) {
        if (!detail.answers[q.field]) choicesToAsk.push({
          phrase, end: cursor, prompt: q.prompt, options: q.options.map(o => o.label),
        });
      }
    } else {
      const name = words(foodPhrase(food).literal);
      const variants = detailFor(name)?.options ?? commonVariants.get(name);
      if (variants) choicesToAsk.push({ phrase, end: cursor, prompt: `Which kind of ${name}?`, options: variants });
      if (requiresState(name) && !weighingState(name) && !conversational(name))
        choicesToAsk.push({ phrase, end: cursor, prompt: choices.state.message, options: choices.state.options.map(([, label]) => label) });
    }
  }
  return choicesToAsk;
}

export function clarifiedMeal(text: string, prompts: MealChoice[], answers: string[]) {
  const groups = new Map<number, string[]>();
  prompts.forEach(({ end, options }, i) => {
    if (!options.includes(answers[i])) throw new Error("Choose the missing food details first.");
    groups.set(end, [...(groups.get(end) ?? []), answers[i]]);
  });
  for (const [end, selected] of [...groups].reverse())
    text = `${text.slice(0, end)} (${selected.join(", ")})${text.slice(end)}`;
  if (text.length > 1200) throw new Error("Shorten the meal description to include your choices.");
  return text;
}

// Used by the historical extraction benchmark, not the live intent classifier.
export function needsInterpretation(text: string) {
  if (filler.test(text) || /[.!?]\s+\p{L}|\b(?:along(?:side)?|each|i (?:ate|had|drank|fried)|we (?:had|ate)|had a|few|several|without|not|skipped)\b/iu.test(text)) return true;
  return pieces(text).flatMap(splitWeights).some(phrase => {
    const label = clean(foodPhrase(phrase).literal);
    return label.split(/\s+/).length > 5 || conversational(label)
      || (measured(phrase).length > 1 && !edible.test(phrase)) || hasUnsplitFoods(label);
  });
}

function hasUnsplitFoods(label: string) {
  const names = words(label).replace(/\b(?:(?:rice bran|mustard|olive|groundnut|coconut|sunflower) oil|chicken breast|egg white|curd rice|(?:rice|almond|oat|coconut) milk)\b/g, "food");
  return (names.match(/\b(?:food|curd|dahi|rice|chawal|rajma|chana|oil|almonds?|ghee|milk|oats|banana|mutton|paneer|tomato|onion|chicken|eggs?)\b/g) ?? []).length > 1;
}

function splitWeights(part: string) {
  const amounts = [...part.matchAll(measure)];
  if (amounts.length < 2 || edible.test(part) || /\bto\b/i.test(part)) return [part];
  const cuts = clean(part.slice(0, amounts[0].index))
    ? amounts.slice(0, -1).map(m => m.index + m[0].length)
    : amounts.slice(1).map(m => m.index);
  const rows = [0, ...cuts].map((start, i) => part.slice(start, cuts[i]).trim());
  return rows.every(clean) ? rows : [part];
}

// Model phrases must be grounded in the actual message. Keep clauses it skipped, including unweighed oil.
function instructions(text: string, ai?: Interpretation, guide?: FoodGuide, editing = false) {
  const compact = (s: string) => words(s).replace(/ /g, "");
  const unused = new Set(ai?.changes);
  const parts = pieces(text, guide, editing);
  if (!editing) {
    for (let i = parts.length - 2; i > 0; i--) {
      if (/^(?:sorry|i mean|correction)$/i.test(parts[i]) && measured(parts[i + 1]).length === 1 &&
          words(clean(parts[i - 1])) === words(clean(parts[i + 1]))) parts.splice(i - 1, 2);
    }
  }
  return parts.flatMap(part => {
    // A literal calorie entry is never a food to infer, scale, or split into lookup terms.
    if (calorieUnit.test(part) || literalChoice(part, guide) ||
        (measured(part).length <= 1 && readCountedPortion(foodPhrase(part).literal))) return [{ phrase: part, hint: undefined }];
    const matches = [...unused].filter(change => compact(part).includes(compact(change.phrase)));
    for (const match of matches) unused.delete(match);
    const literal = splitWeights(part);
    if (matches.length > 1 && !edible.test(part) && !bone.test(part) &&
        compact(matches.map(m => m.phrase).join(" ")) === compact(part) &&
        JSON.stringify(matches.flatMap(m => measured(m.phrase))) === JSON.stringify(measured(part)) &&
        matches.length >= literal.length) {
      return matches.map(hint => ({ phrase: hint.phrase, hint }));
    }
    return literal.map(phrase => ({
      phrase,
      hint: matches.find(change => compact(phrase).includes(compact(change.phrase))),
    }));
  });
}

export function lineFor(food: Food, amount = ""): MealLine {
  return { id: crypto.randomUUID(), label: food.name, food, unit: food.unit, state: foodState(food), amount,
    market: printedPackChoices(food) };
}

export function suggestedName(rows: MealLine[]) {
  if (!rows.length) return "My meal";
  rows = rows.filter(row => row.previewCalories === undefined);
  if (!rows.length) return "Calorie preview";
  const names = rows.map(row => alias(row.label)).join(" ");
  if (/\brice\b/.test(names) && /\bdal\b/.test(names)) return "Dal chawal";
  if (/\brice\b/.test(names) && /\brajma\b/.test(names)) return "Rajma chawal";
  if (/\b(mutton|goat)\b/.test(names) && /\b(curd|dahi)\b/.test(names)) return "Dahi mutton";
  if (/\boats?\b/.test(names) && /\bbanana\b/.test(names)) return "Banana oat bowl";
  if (/\bpaneer\b/.test(names) && /\btomato\b/.test(names)) return "Paneer bhurji";
  if (/\brice\b/.test(names) && /\bchicken\b/.test(names)) return "Chicken & rice";
  if (/\brice\b/.test(names) && /\bcurd\b/.test(names)) return "Curd rice";
  return rows.slice(0, 2).map(row => row.clarification?.family.id === "egg" && row.clarification.answers.form === "whole" ?
    "Eggs" : row.label).join(" & ").slice(0, 100) || "My meal";
}

export function questions(row: MealLine): MealQuestion[] {
  if (row.previewCalories !== undefined) return [];
  if (row.confirm?.kind === "dish") return [{ field: "confirm", message: "Is this the dish made from the ingredients below, or a separate food?" }];
  if (row.confirm) return [{ field: "confirm", message: row.confirm.kind === "included" ?
    "Did you eat this, or just mention the flavour?" : row.confirm.kind === "identity" ?
      "Is this the exact food name?" : "What did you mean?" }];
  if (row.unparsed) return [{ field: "description", message: needsFoodClarification(row.label) ?
    "Edit the description to name just what you ate." : "Separate each ingredient and its weight with a comma." }];
  if (row.lookup?.choices) return [{ field: "product", message: row.lookup.choices.every(f => f.pack) ?
    "Which pack?" : "Which food matches what you ate?" }];
  const items: MealQuestion[] = [];
  if (!row.food && row.clarification) {
    const { family, answers } = row.clarification;
    for (const q of family.questions) {
      if (!answers[q.field]) items.push({ field: `choice:${q.field}`, message: q.prompt });
    }
  } else if (!row.food) {
    if (row.detail && !row.detail.selected) items.push({ field: "detail", message:
      row.detail.field === "preparation" ? `How was the ${row.detail.name} prepared?` : `Which kind of ${row.detail.name}?` });
    if (!row.cut && takesChickenCut(row.label)) {
      items.push({ field: "cut", message: choices.cut.message });
    }
    if (oil.test(row.label)) items.push({ field: "oil", message: choices.oil.message });
    if (!row.bread && bread.test(row.label)) items.push({ field: "bread", message: choices.bread.message });
    if ((!row.amount || row.ask?.includes("egg") || row.reportedPortion || row.counted) && /^(?:whole )?eggs?$/i.test(row.label) && row.state !== "before") {
      items.push({ field: "egg", message: choices.egg.message });
    } else if (requiresState(row.label) && !row.state) items.push({ field: "state", message: choices.state.message });
  }
  if (!valid(row.amount)) {
    const unit = row.unit;
    const input = unit === "g" && portionInput(row);
    const portion = input && input.name;
    items.push({ field: "amount", message: row.note || (row.counted && row.lookup?.status === "pending" ? "Checking the pack…" :
      row.counted && row.lookup?.status === "needs_permission" ? "Review the package lookup below." :
      row.counted && row.lookup?.status === "not_found" ? "Pack not verified. Add the exact variety or use the pack label." :
      row.amount ? `Use 0.1 to 5,000 ${unit}.` :
      row.market ? `Choose a pack or enter ${row.market.gramsPer100ml ? "ml or grams" : unit}.` :
      row.standardEgg ? "Check the number of eggs." :
      portion === "egg" ? input.serving ? "Enter the weight of the part you ate." : "Number of eggs or edible weight" :
      portion === "slice" ? input.serving ? "Check the slice size or give the total" : "Slices or total weight" :
      portion === "piece" ? input.serving ? "Weight per piece or total" : "Pieces or total weight" :
      input?.serving ? `Check the amount per ${portion} or give the total` :
      unit === "ml" ? "Volume missing" : "Weight missing") });
  }
  return items;
}

export function answerLine(row: MealLine, field: QuestionField, value: string): MealLine {
  const next = applyAnswer(row, field, value);
  if (field === "amount" || field === "basis" || field === "gramsEach") return { ...next, standardEgg: undefined };
  return withStandardEgg(next);
}

export function packChoiceCount(row: MealLine, index: number) {
  const selected = row.market?.selected;
  return selected && row.market.options[selected.index].format === row.market.options[index]?.format ? selected.count : 1;
}

export function chooseMarketPack(row: MealLine, index: number, count = packChoiceCount(row, index)): MealLine {
  const option = row.market?.options[index];
  const amount = option && amountFromServing(count, option.size);
  if (!amount || option.unit !== row.unit) throw new Error("Choose a valid pack and quantity.");
  const next = answerLine(row, "amount", String(amount));
  return { ...next, imageUrl: selectedPackImage(row.imageUrl, option), market: { ...next.market, selected: { index, count } } };
}

export function weighDrink(row: MealLine, grams: string): MealLine {
  if (row.unit !== "ml" || !row.market?.gramsPer100ml) throw new Error("This drink needs a volume in ml.");
  const amount = volumeFromWeight(Number(grams), row.market.gramsPer100ml);
  const next = answerLine(row, "amount", amount ? String(amount) : "");
  return amount ? { ...next, market: { ...next.market, weighedGrams: Number(grams) } } : next;
}

function applyAnswer(row: MealLine, field: QuestionField, value: string): MealLine {
  if (row.previewCalories !== undefined) throw new Error("Edit the calorie amount in your description.");
  if (field === "confirm") {
    if (row.confirm?.kind === "poultry" && (value === "pieces" || value === "whole")) {
      const whole = value === "whole";
      const next = parseLine(whole ? "Whole chicken" : "Chicken");
      next.id = row.id;
      if (whole) next.cut = "whole";
      next.note = whole ? "Enter total meat weight without bones." :
        `Enter the total weight of ${row.confirm.count} ${row.confirm.count === 1 ? "piece" : "pieces"}.`;
      next.ask = questions(next).map(q => q.field);
      return next;
    }
    if (!row.confirm || row.confirm.kind === "poultry" || value !== "include") throw new Error("Confirm the ingredient first.");
    return { ...row, confirm: undefined, confirmedIdentity: row.confirm.kind === "identity" ? words(row.label) : undefined };
  }
  if (field === "product") {
    const food = row.lookup?.choices?.find(option => option.id === value);
    if (!food) throw new Error("Choose one of the matching foods.");
    return row.counted && food.pack ? selectPackage(row, food) : replaceLineFood(row, food);
  }
  if (field === "amount") {
    const serving = row.clarification?.serving;
    return { ...row, amount: value, note: undefined, fromPack: undefined, basis: undefined, gramsEach: undefined,
      market: row.market && { ...row.market, selected: undefined, weighedGrams: undefined },
      manualAmount: row.counted || row.household || serving ? true : undefined,
      clarification: serving ? { ...row.clarification, serving: { ...serving, gramsEach: undefined } } : row.clarification,
      pack: row.pack && +value <= +row.pack ? row.pack : undefined };
  }
  if (field === "description") throw new Error("Edit the meal description instead.");
  if (field === "basis") {
    const basis = portionBases(row).find(option => String(option.grams) === value);
    if (!basis) throw new Error("Choose a portion for this food and unit.");
    return { ...chooseDetail(row, "gramsEach", value), basis };
  }
  if (field === "detail") {
    const selected = detailChoice(row, value);
    if (!selected) throw new Error("Choose a listed option for this food.");
    const label = `${selected} ${row.detail.name}`;
    return { ...row, label, detail: { ...row.detail, selected }, state: weighingState(label),
      lookup: undefined, food: undefined, accepted: undefined };
  }
  if (field !== "state" && field !== "bread" && field !== "egg" && field !== "cut" && field !== "oil") {
    const next = chooseDetail(row, field, value);
    return field === "gramsEach" || !next.amount ? { ...next, basis: undefined } : next;
  }
  if (row.clarification) throw new Error("Choose one of the listed options for this ingredient.");
  const next = { ...row, food: undefined, note: undefined, lookup: undefined, accepted: undefined };
  if (row.gramsEach && ((field === "bread" && row.bread && row.bread !== value) ||
      (field === "egg" && row.state && row.label !== value))) {
    next.amount = "";
    next.gramsEach = undefined;
    next.basis = undefined;
  }
  if (field === "state") {
    if (value !== "before" && value !== "after") throw new Error("Choose when you weighed this ingredient.");
    if (row.state && row.state !== value && !row.ask?.includes("state")) {
      next.label = title(`${value === "before" ? "raw" : "cooked"} ${plainName(row.label)}`);
    }
    next.state = value;
  } else if (field === "egg") {
    if ((!/^(?:whole )?eggs?$/i.test(row.label) && !row.ask?.includes("egg")) ||
        !choices.egg.options.some(([option]) => option === value)) throw new Error("Choose how the eggs were prepared.");
    next.label = value;
    next.state = weighingState(value);
  } else if (field === "cut") {
    if (!takesChickenCut(row.label)) throw new Error("This ingredient doesn’t need a chicken cut.");
    next.label = `${row.label.replace(cutPattern, "").trim()} ${value}`;
    next.cut = value;
    next.boneIn = !row.pack && includesBones(row.phrase ?? next.label, value);
  } else if (field === "bread") {
    if ((!bread.test(row.label) && !row.ask?.includes("bread")) ||
        !choices.bread.options.some(([option]) => option === value)) throw new Error("Choose a listed bread type.");
    next.bread = value;
    next.label = value;
  } else next.label = title(value);
  return next;
}

function parseLine(phrase: string, hint?: Interpretation["changes"][number], guide?: FoodGuide, part?: MealClause): MealLine {
  if (part?.basis && part.energy) return labelLine(part);
  // Price the explicitly counted input eggs. A prepared fried profile already
  // includes cooking fat, so it would double-count the butter in an omelette.
  const omelette = phrase.trim().replace(mealOpening, "").replace(mealIntro, "").match(/^(?:an? )?(\d+(?:\.\d+)?|[a-z]+)[ -]+(?:whole )?eggs? (?:omelet(?:te)?|omlette|omeltte)(?: (?:cooked|made))?$/i);
  if (omelette && (Number(omelette[1]) > 0 || counts[omelette[1].toLowerCase()])) {
    const eggs = parseLine(`${omelette[1]} raw whole eggs`, undefined, guide);
    return { ...eggs, phrase, label: "Omelette eggs" };
  }
  const entry = explicitCalories(phrase);
  if (entry) return calorieLine(phrase, entry.label, entry.calories);
  const { literal, reportedPortion, household, unitHint } = foodPhrase(phrase);
  const clarification = literalChoice(phrase, guide);
  const portion = readCountedPortion(literal);
  const cleaned = clean(literal);
  let raw = clarification?.input ?? portion?.label ?? cleaned.replace(/\bweighed\s*/i, "").trim().replace(/^\d+\s+|\s+\d+$/g, "");
  // A model may trim conversational filler, never a brand, qualifier or another ingredient.
  if (hint && conversational(raw) && contains(raw, hint.ingredient)) {
    const remainder = words(raw).replace(words(hint.ingredient), "").trim();
    if (remainder.split(" ").filter(Boolean).every(word => /^(?:it|they|delicious|enjoyed|tasty|really|very)$/.test(word))) {
      raw = hint.ingredient;
    }
  }
  if (!/\p{L}/u.test(raw) || !plainName(raw) || raw.length > 200) throw new Error("Give each weight a food name (up to 200 characters).");
  const cheese = processedCheeseIdentity(raw);
  if (cheese) raw = [cheese.brand, cheese.product].filter(Boolean).join(" ");
  const primary = phrase.replace(edible, "");
  const amounts = measured(primary);
  const slicedBread = raw.match(/^(?:(?:one|two|three|four)\s+)?slices?\s+((?:(?:white|whole wheat|multi[- ]?grain|brown) )?bread)$/i);
  if (slicedBread) raw = slicedBread[1];
  const cut = chickenCut(raw);
  const boneIn = includesBones(primary, cut);
  const weight = amounts.length === 1 ? amounts[0] : undefined;
  const meat = measured(phrase.match(edible)?.[1] ?? "");
  const supplied = boneIn && meat.length === 1 && meat[0].unit === "g" && valid(meat[0].amount) &&
    (!weight || +meat[0].amount <= +weight.amount) ? meat[0] : undefined;
  const actual = supplied ?? weight;
  const pack = supplied && weight?.unit === "g" && valid(weight.amount) ? weight.amount : undefined;
  const row: MealLine = {
    id: crypto.randomUUID(), label: title(raw), phrase, reportedPortion, household, unitHint, pack, cut, boneIn: boneIn && !supplied,
    clarification, detail: clarification ? undefined : detailFor(words(raw)), counted: portion?.counted,
    state: weighingState(cleaned), amount: actual?.amount ?? "", unit: actual?.unit ?? "g",
  };
  if (slicedBread && !actual) row.note = "Enter the total weight of the bread in grams.";
  if (!actual && reportedPortion && /^(?:small|medium|large)$/i.test(reportedPortion)) {
    row.note = `You said ${reportedPortion.toLowerCase()}. Confirm a reference weight or enter the total grams.`;
  }
  const each = statedUnitWeight(phrase);
  const serving = portionInput(row)?.serving ?? row.counted;
  if (each && serving && amounts.length === 1 && amounts[0].unit === "g" && +amounts[0].amount === +each.grams &&
      (!each.unit || each.unit === serving.unit || (each.unit === "egg" && /\beggs?\b/i.test(raw)))) {
    const total = amountFromServing(serving.quantity, Number(each.grams));
    row.gramsEach = each.grams;
    row.amount = total === undefined ? "" : String(total);
    row.manualAmount = true;
    if (clarification?.serving) clarification.serving = { ...clarification.serving, gramsEach: each.grams };
  }
  if (unreadableFood(raw) || (each && !row.manualAmount) || (!clarification && (hasUnsplitFoods(raw) || conversational(raw))) || amounts.length > 1 ||
      /\d[./]\d+[./]\d|\d\s*(?:\/|[-–]|to)\s*\d/i.test(phrase)) {
    row.amount = "";
    row.unparsed = true;
  }
  const result = withStandardEgg(row);
  result.ask = questions(result).map(question => question.field);
  return result;
}

// A mention can isolate a food or raise a question, never supply a weight or erase a qualifier.
export function reviewMentions(text: string, mentions: z.infer<typeof mentionsSchema>, guide?: FoodGuide): MealDraft | undefined {
  if (!mentions.length || measured(text).length || calorieUnit.test(text) || /\d/.test(text)) return;
  const rows: MealLine[] = [];
  const unused = new Set(mentions);
  for (const part of pieces(text, guide)) {
    const source = ` ${words(part)} `;
    let cursor = 0;
    const spans = [];
    for (const mention of unused) {
      const phrase = words(mention.quote);
      const name = words(mention.label);
      const start = source.indexOf(` ${phrase} `, cursor);
      if (!phrase || !name || start < 0 || !contains(phrase, name)) continue;
      unused.delete(mention);
      cursor = start + phrase.length + 1;
      spans.push({ ...mention, phrase, name, start, end: cursor });
    }
    // Fall back to the complete literal list rather than silently dropping a clause.
    if (!spans.length || /\b(?:or|maybe|might|instead|except|without)\b/i.test(part)) return;
    for (const { quote, phrase, name, role, start, end } of spans) {
      const poultry = uncertainPoultry(phrase);
      if (poultry) {
        const row = parseLine(poultry.phrase);
        row.confirm = { kind: "poultry", count: poultry.count };
        rows.push(row);
        continue;
      }
      const at = source.indexOf(` ${name} `, start);
      const after = source.slice(at + name.length + 1);
      const before = source.slice(0, at);
      const flavour = after.match(/^ (?:which |that )?(?:is|was) (spicy|hot|mild|sweet|sour|smoky|tangy)\b/)?.[1];
      if (flavour && spans.length === 1 && !after.endsWith(` ${flavour} `)) return;
      const comparison = /^ (?:taste|flavou?r|smell|aroma)\b/.test(after) ||
        /\b(?:taste[ds]?|smell(?:s|ed)?|flavou?r|aroma) (?:of|like)$/.test(before);
      const standalone = spans.length === 1 && !comparison && !flavour;
      const onlyContext = /^(?:(?:i|we) (?:just )?(?:ate|had|used|drank)|it was|there (?:was|were))?$/.test(source.slice(0, start).trim()) &&
        /^(?:for (?:breakfast|lunch|dinner)|today|(?:it was )?(?:really )?(?:delicious|tasty))?$/.test(source.slice(end).trim());
      const throughName = source.slice(0, at + name.length + 1).trim();
      const literal = comparison ? name : flavour && start === spans[0].start ? throughName : standalone && !onlyContext ? part : quote;
      const row = parseLine(literal, undefined, guide);
      if (standalone) row.phrase = part;
      if (flavour && !row.clarification && !productIdentity(row).brand && words(row.label) === name) {
        row.label = title(`${flavour} ${name}`);
      }
      if (comparison || (role === "possible" && !contains(text, `with ${phrase}`))) row.confirm = { kind: "included" };
      else if (role === "unclear") row.confirm = { kind: "meaning" };
      rows.push(row);
    }
  }
  if (rows.length) return { rows, title: suggestedName(rows) };
}

export function parseMeal(text: string, ai?: Interpretation, prior?: MealDraft, guide?: FoodGuide, reading?: Reading,
  clauses?: MealClause[]): MealDraft {
  if (text.length > 1200) throw new Error("Use up to 1,200 characters for one meal.");
  const description = text.slice(planningPrefix(text).length);
  const source = reading ? description.replace(/\s+(?:it was|they were) (?:really |very )?(?:delicious|tasty)[.!]*$/i, "") : description;
  const grounded = !calorieUnit.test(text) && !literalChoice(source, guide) && groundedPhrases(source, reading);
  const included = clauses?.filter(part => part.role !== "excluded");
  const parts = included ? included.map(({ phrase }) => ({ phrase, hint: undefined })) :
    grounded && JSON.stringify(grounded.flatMap(measured)) === JSON.stringify(measured(text)) &&
    grounded.every(phrase => pieces(phrase, guide).length === 1) ?
    grounded.map(phrase => ({ phrase, hint: undefined })) : instructions(source, ai, guide);
  const clause = (phrase: string) => phrase.replace(filler, "").replace(mealIntro, "").trim();
  const rows = parts.map(({ phrase, hint }, index) => {
    // A repeated phrase cannot identify which previous portion the person meant.
    const same = prior?.rows.filter(r => !r.attached && r.phrase && clause(r.phrase) === clause(phrase));
    if (same?.length === 1 && parts.filter(p => clause(p.phrase) === clause(phrase)).length === 1) {
      const row = same[0];
      // The previous request may have completed while the description was being edited.
      if (row.lookup?.status === "pending" || row.lookup?.status === "needs_permission") {
        return { ...row, id: crypto.randomUUID(), lookup: undefined };
      }
      return row;
    }
    const part = included?.[index];
    const row = parseLine(phrase, hint, guide, part);
    if (!index && parts.length > 1 && plannedDish(text)?.name === phrase) row.confirm = { kind: "dish" };
    else if (part?.role === "uncertain") row.confirm = { kind: "included" };
    return row;
  });
  // A trailing amount after two names might refer to either ingredient or their combined weight.
  if (rows.length === 2 && rows[0].previewCalories === undefined && !rows[0].counted && !rows[0].clarification?.serving &&
      !measured(parts[0].phrase).length && /\b(?:and|aur)\b|\s(?:और|एवं)\s/i.test(text) &&
      /^[^\d]+\s+\d+(?:\.\d+)?\s*(?:g|grams?|kg|ml)\b/i.test(parts[1].phrase)) {
    rows[1] = { ...rows[1], amount: "", note: "Confirm this ingredient’s own weight." };
  }
  rows.push(...prior?.rows.filter(r => r.attached) ?? []);
  if (!rows.length || rows.length > 40) throw new Error("Describe between 1 and 40 ingredients, with weights in grams.");
  return { rows, title: rows.some(row => row.previewCalories !== undefined) ? suggestedName(rows) : ai?.title || suggestedName(rows) };
}

export function lookupName(row: MealLine) {
  return alias(row.label) || words(row.label);
}

export function productIdentity(row: MealLine) {
  return processedCheeseIdentity(row.label) ?? lookupProduct(lookupName(row), !row.state && row.unit === "g");
}

function foodState(food: Food): WeighingState | undefined {
  const preparation = food.catalog?.preparation ?? food.discovery?.preparation;
  if (!preparation) return weighingState(food.name);
  return ["raw", "dry"].includes(preparation) ? "before" : ["cooked", "boiled"].includes(preparation) ? "after" : undefined;
}

function confirmedServing(row: MealLine): MealServing | undefined {
  if (row.fromPack || row.boneIn || row.pack || row.unit !== "g") return;
  const input = portionInput(row);
  const serving = input?.serving ?? (row.counted && { ...row.counted, gramsEach: row.gramsEach });
  if (!serving?.gramsEach || !valid(row.amount)) return;
  const gramsEach = Number(serving.gramsEach);
  if (amountFromServing(serving.quantity, gramsEach) !== Number(row.amount)) {
    throw new Error("Check the count and weight per portion.");
  }
  return mealServing.parse({ unit: input?.name ?? serving.unit, quantity: serving.quantity, gramsEach, reference: row.basis?.reference });
}

function servingFields(portion?: MealServing) {
  if (!portion) return {};
  return {
    household: { quantity: portion.quantity, unit: portion.unit },
    gramsEach: String(portion.gramsEach),
    basis: portion.reference ? { reference: portion.reference, grams: portion.gramsEach } : undefined,
  };
}

export function matchesState(row: Pick<MealLine, "state">, food: Food) {
  const state = foodState(food);
  return row.state ? state === row.state : state !== "after";
}

export function replaceLineFood(row: MealLine | undefined, food: Food): MealLine {
  if (!row) return lineFor(food);
  const state = foodState(food);
  const pods = row.clarification?.answers.weighing_state === "raw_in_pods";
  const conflict = pods || (row.state && state && state !== row.state);
  const changedBasis = row.basis && food.catalog?.reference !== `usda:${row.basis.reference}` &&
    food.sourceId !== String(row.basis.reference);
  const portion = !conflict && !changedBasis && row.unit === food.unit && !row.fromPack ? row.amount : "";
  const sameBasis = food.unit === "g" && !conflict && !isProcessedMeat(food.name);
  const replacement = { ...lineFor(food, portion), id: row.id, phrase: row.phrase, attached: row.attached,
    counted: row.counted, manualAmount: changedBasis ? undefined : row.manualAmount,
    ...servingFields(portion ? confirmedServing(row) : undefined),
    pack: sameBasis ? row.pack : undefined, boneIn: sameBasis && row.boneIn,
    note: pods ? "Enter the shelled weight, without pods." : conflict ? `Enter the weight ${state} cooking for this match.` : undefined };
  return conflict ? replacement : withPackageAmount(replacement, food);
}

export function genericAlternative(row: MealLine, foods: Food[]) {
  if (row.food || row.state !== "before" || row.unit !== "g") return;
  const { brand, product } = productIdentity(row);
  if (!brand) return;
  const name = product.replace(/\bboneless\s+/g, "").replace(/\s+curry cut$/, "");
  if (!/^(chicken (breast|thigh)|mutton|goat)$/.test(name) && !(name === "chicken" && row.cut === "curry cut")) return;
  const [generic] = matchFoods(foods, { ...row, label: name });
  return generic?.catalog?.method === "reference" ? generic : undefined;
}

// Exact identities only. Search results that merely resemble a food belong in the picker.
function matchFoods(foods: Food[], row: MealLine): Food[] {
  const cheese = processedCheeseIdentity(row.label);
  if (cheese) {
    if (row.unit !== "g" || row.state || row.boneIn) return [];
    return cheese.brand ? matchCheeseProduct(foods, cheese.brand, cheese.product) : [processedCheese];
  }
  const { brand, product } = productIdentity(row);
  const name = brand ? words(`${brand} ${product}`) : lookupName(row);
  const qualified = row.state ? `${row.state === "before" ? "raw" : "cooked"} ${name}` : name;
  const exact = (food: Food) => [food.name, ...food.aliases].some(value =>
    [words(row.label), qualified].includes(words(value)) || (row.state && alias(value) === name));
  const personal = foods.filter(food => !food.catalog && !food.discovery && matchesState(row, food) && exact(food));
  if (personal.length) {
    const compatible = personal.filter(f => f.unit === row.unit);
    return compatible.length ? compatible : personal;
  }
  if (/^(?:oil|meat|flour|dal|fruit|vegetable|nuts|seeds)$/.test(name) || /\b(homemade|biryani|kebab|curry(?! cut))\b/.test(name)) return [];
  const candidates = findFoods(foods, name);
  const catalog = candidates.filter(food => food.catalog && matchesState(row, food) &&
    (food.catalog.method !== "label_only" || words(food.name) === words(row.label) ||
      (food.catalog.brand && words(`${food.catalog.brand} ${food.catalog.product}`) === name)));
  const hits = catalog.filter(exact);
  if (hits.length) return hits;
  // An alias shared by several checked packs can offer choices, never pick a variant.
  if (brand && !row.state && !row.counted && valid(row.amount)) {
    const variants = candidates.filter(food => food.pack && food.unit === row.unit && food.catalog?.method === "label_only" &&
      food.catalog.preparation === "as-sold" && words(food.catalog.brand ?? "") === words(brand) &&
      food.aliases.some(label => words(label) === name));
    if (variants.length > 1) return variants;
  }
  const estimate = !brand && exactEstimate(row);
  if (estimate) return [estimate];
  if (row.state === "before") {
    const mixed = name.replace(boneless, "").replace(/\s+/g, " ").trim().match(/^(chicken|mutton|goat) curry cut$/);
    if (mixed) {
      const id = mixed[1] === "chicken" ? "in-chicken-meat-without-skin-raw" : "in-goat-meat-raw";
      return foods.filter(food => food.id === id && food.catalog?.preparation === "raw");
    }
  }
  const equivalents: Record<string, string> = {
    oats: "in-rolled-oats-dry", "whole milk": "usda-172217", atta: "usda-168893",
    "chicken breast": "in-chicken-breast-skinless-raw", "chicken thigh": "in-chicken-thigh-skinless-raw",
    "chicken drumstick": "in-chicken-drumstick-skinless-raw", "chicken wing": "in-chicken-wing-meat-skinless-raw",
    "brown rice": "in-brown-rice-long-grain-dry", rajma: "in-rajma-dry", chana: "in-kabuli-chana-dry",
  };
  return catalog.filter(food => food.id === equivalents[name]);
}

const foodVocabulary = new WeakMap<Food[], Set<string>>();
const culinaryTerms = new Set([...foodTypes, "sourdough", "rye", "multigrain", "makhane", "phool", "fox", "eggs",
  "pork", "turkey", "beef", "masoor", "moong", "toor", "chana", "basmati", "tadka"]);
const modifiers = new Set(("homemade home style fresh plain processed spicy mild hot popped scrambled smoked slices slice " +
  "cut boneless skin skinless outer without in water unsalted salted sweet unsweetened dark light free sugar " +
  "fortified overnight whole grain long extra low high fat").split(" "));

function familiarIdentity(row: MealLine, foods: Food[]) {
  if (row.confirmedIdentity === words(row.label) || productIdentity(row).brand || row.detail?.selected) return true;
  let vocabulary = foodVocabulary.get(foods);
  if (!vocabulary) {
    vocabulary = new Set(culinaryTerms);
    for (const food of foods) {
      if (!food.catalog) continue;
      for (const name of [food.name, ...food.aliases]) {
        for (const term of words(name).split(" ")) vocabulary.add(term);
      }
    }
    foodVocabulary.set(foods, vocabulary);
  }
  const terms = lookupName(row).split(" ").map(term => term.replace(/(potato|tomato)es$/, "$1"));
  return terms.some(term => vocabulary.has(term)) && terms.every(term =>
    vocabulary.has(term) || modifiers.has(term) || after.test(term) || /^(?:b\d{1,2}|\d{1,2})$/.test(term));
}

export function missingPackWeight(row: MealLine) {
  if (!row.counted || !(row.counted.quantity >= .001 && row.counted.quantity <= 5000) ||
      row.amount || row.manualAmount || row.food || !packageIdentity(row)) return false;
  const issues = questions(row);
  return issues.length === 1 && issues[0].field === "amount";
}

export function resolveMeal(draft: MealDraft, foods: Food[]): MealDraft {
  if (draft.rows.some(row => row.counted && !row.food)) draft = resolvePortions(draft, foods);
  // Only a named pack can still need a weight here. Resolve measured companions
  // locally before the typed-food gate decides whether to check the pack.
  if (draft.rows.some(row => questions(row).length && !missingPackWeight(row))) return draft;
  const matches = new Map<string, Food[]>();
  const rows = draft.rows.map(row => {
    if (row.food || row.previewCalories !== undefined || row.lookup?.status === "choice" || missingPackWeight(row)) return row;
    if (row.clarification && !processedCheeseIdentity(row.label)) return resolveChoice(row, foods, draft.localOnly);
    const key = JSON.stringify([lookupName(row), row.state, row.unit]);
    if (!matches.has(key)) matches.set(key, matchFoods(foods, row));
    const options = matches.get(key);
    if (options.length > 1) return { ...row, lookup: { status: "choice" as const, choices: options } };
    const [food] = options;
    if (!food) return familiarIdentity(row, foods) ? row : { ...row, confirm: { kind: "identity" as const } };
    const market = printedPackChoices(food);
    if (row.unit !== food.unit) return { ...row, food, market, lookup: undefined, amount: "", unit: food.unit,
      note: `You said ${row.amount} ${row.unit}. Enter ${food.unit} for this label.` };
    return { ...row, food, market, lookup: undefined };
  });
  return rows.every((row, i) => row === draft.rows[i]) ? draft : { ...draft, rows };
}

export class PortionTargetQuestion extends Error {
  constructor(readonly rows: MealLine[], readonly portion: string) {
    super(`Name one product to change to ${portion}.`);
  }
}

function countTargets(rows: MealLine[], unit: string) {
  const possible = rows.filter(row => (portionInput(row)?.name ?? portionUnit(row)) === unit);
  // "2 slices" refers to a reported slice, not every food that can be sliced.
  const reported = possible.filter(row => portionInput(row)?.serving || portionUnit(row) || row.unitHint);
  return reported.length ? reported : possible;
}

function updateCount(row: MealLine, unit: string, quantity: number) {
  const input = portionInput(row);
  const sameUnit = input?.name === unit || input?.serving?.unit === unit || (unit === "piece" && input?.name === "egg");
  if (sameUnit && input?.serving?.gramsEach) {
    const updated = answerLine(row, "quantity", String(quantity));
    if (!valid(updated.amount)) throw new Error("Check the count and total weight.");
    return updated;
  }
  const counted = portionCount.safeParse({ unit: unit === "egg" ? "piece" : unit, quantity });
  if (counted.success) return withStandardEgg(setCount(row, counted.data));
  if (row.amount) throw new Error("Edit the measured weight instead.");
  return answerLine(row, "quantity", String(quantity));
}

export function editMeal(draft: MealDraft, text: string, ai?: Interpretation, guide?: FoodGuide, targetId?: string): MealDraft {
  if (text.length > 1200) throw new Error("Use up to 1,200 characters for one edit.");
  const kcal = text.match(/^(?:set (?:the )?)?total (?:to )?(\d+(?:\.\d+)?)\s*(?:kcal|calories)$/i);
  if (kcal) {
    if (draft.rows.some(row => row.previewCalories !== undefined)) throw new Error("Edit the view-only calories separately.");
    if (Number(kcal[1]) > 100000) throw new Error("Use a total of up to 100,000 kcal.");
    return { ...draft, kcal: Number(kcal[1]) };
  }
  const next = draft.rows.slice();
  const replacement = text.match(/^(?:swap|replace)\s+(.+?)\s+(?:for|with)\s+(.+)$/i);
  const changes = instructions(replacement ? `remove ${replacement[1]}, add ${replacement[2]}` : text, ai, guide, true);
  let removed: MealLine | undefined;
  const unclear = "Name the ingredient and weight, or tap the row to edit it.";
  if (!changes.length) throw new Error(unclear);
  function selectPortion(rows: MealLine[], portion: string) {
    if (changes.length !== 1) return rows;
    if (targetId) {
      const chosen = rows.find(row => row.id === targetId);
      if (!chosen) throw new Error("This ingredient changed. Choose the portion again.");
      return [chosen];
    }
    if (rows.length > 1) throw new PortionTargetQuestion(rows, portion);
    return rows;
  }
  for (const { phrase, hint } of changes) {
    const adjustment = countAdjustment(phrase);
    if (adjustment) {
      const matches = selectPortion(countTargets(next, adjustment.unit), portionLabel(adjustment.quantity, adjustment.unit));
      if (matches.length !== 1) throw new Error("Name one product to change its portion.");
      const [item] = matches;
      next[next.indexOf(item)] = updateCount(item, adjustment.unit, adjustment.quantity);
      continue;
    }
    const { literal, household, reportedPortion } = foodPhrase(phrase);
    const count = readCountedPortion(literal);
    const each = statedUnitWeight(phrase);
    const key = (count?.label ?? clean(household || each ? literal : phrase)).replace(/^(?:no|leave out|take out)\s+/i, "")
      .replace(/\b(?:meat )?without (?:the )?bones?\b/i, "meat").trim();
    const state = weighingState(key);
    const cut = chickenCut(key);
    const weights = measured(phrase);
    const hits = (query: string) => next.filter(row =>
      contains(alias(row.label), alias(query)) || contains(row.food?.name ?? "", query) ||
      (oil.test(row.label) && /\boil$/i.test(query)) ||
      (query.toLowerCase() === "meat" && /\b(mutton|goat|chicken|lamb)\b/i.test(row.label)));
    const adding = /^add\b/i.test(phrase);
    const specified = guide?.match(key);
    const selected = (item: MealLine) => item.clarification && guide?.typedChoices(item.clarification, key, specified);
    const entry = explicitCalories(phrase);
    if (entry) {
      const named = entry.label && !/^(it|that|this)$/i.test(entry.label);
      const family = named && guide?.match(entry.label)?.family.id;
      const matches = adding ? [] : named ? next.filter(item => alias(item.label) === alias(entry.label) ||
        (family && family === item.clarification?.family.id)) : next.filter(item => item.previewCalories === undefined && !item.amount);
      if (matches.length > 1 || (!named && !adding && !matches.length && next.length > 1)) {
        throw new Error("Name the ingredient for those calories.");
      }
      const target = matches[0] ?? (!adding && !named && next.length === 1 ? next[0] : undefined);
      const line = calorieLine(target?.phrase ?? phrase, named ? entry.label : target?.label ?? "", entry.calories, target?.id);
      if (target) next[next.indexOf(target)] = line;
      else next.push(line);
      continue;
    }
    const removing = /^(?:please )?(?:remove|delete|skip|drop|no|omit|leave out|take out)\b/i.test(phrase);
    const brandEdit = !adding && !removing && cheeseBrandEdit(key);
    let targets = adding ? [] : hits(key);
    if (!adding && !targets.length) targets = next.filter(item => detailChoice(item, key));
    if (brandEdit && !targets.length) targets = next.filter(item => item.previewCalories === undefined &&
      (processedCheeseIdentity(item.label) || (processedCheeseIdentity(key) && item.clarification?.family.id === "cheese")));
    if (!adding && !targets.length && guide) {
      targets = next.filter(selected);
      if (!specified && !weights.length && targets.length > 1) {
        const unanswered = targets.filter(item => Object.keys(selected(item)).some(field => !item.clarification.answers[field]));
        if (unanswered.length) targets = unanswered;
      }
    }
    if (!adding && !targets.length && !alias(key) && state) targets = next.filter(row => !row.state && requiresState(row.label));
    if (!adding && !targets.length && cut) targets = next.filter(row => !row.cut && takesChickenCut(row.label));
    const variety = choices.bread.options.find(([name]) => name !== "Bread" &&
      (words(name) === words(key) || words(name).replace(/ bread$/, "") === words(key)));
    if (!adding && !targets.length && variety) targets = next.filter(row => bread.test(row.label) || row.bread);
    const egg = choices.egg.options.find(([name]) => words(key).replace(/ eggs?$/, "") === words(name).replace(/ eggs$/, ""));
    if (!adding && !targets.length && egg) targets = next.filter(row => row.ask?.includes("egg"));
    if (!adding && (!key || /^(it|that|this)$/i.test(key)) && weights.length === 1) {
      targets = next.length === 1 ? next : next.filter(row => !row.amount);
      if (!targets.length && !removing) targets = next.filter(row => row.unit === weights[0].unit && row.previewCalories === undefined);
    }
    if (!adding && !targets.length && hint && contains(phrase, hint.ingredient)) targets = hits(hint.ingredient);
    if (targets.length > 1 && state && targets.some(row => row.state === state)) targets = targets.filter(row => row.state === state);
    if (!adding && !removing && weights.length === 1 && valid(weights[0].amount)) {
      targets = selectPortion(targets, `${weights[0].amount} ${weights[0].unit}`);
    }
    if (targets.length > 1) throw new Error("More than one ingredient matches. Tap the row you want to change.");
    let row = targets[0];
    if (removing ||
        (hint?.action === "remove" && !weights.length && /\b(?:leave out|take out|without)\b/i.test(text))) {
      if (!row) throw new Error(unclear);
      [removed] = next.splice(next.indexOf(row), 1);
      continue;
    }
    if (weights.length > 1 && !edible.test(phrase) && !/\bfrom\b.+\bto\b/i.test(phrase)) throw new Error(unclear);
    const weight = weights[weights.length - 1];
    if (!row) {
      if (!adding) throw new Error(unclear);
      const added = parseLine(phrase, undefined, guide);
      if (replacement && !weight && removed && removed.unit === added.unit &&
          (!added.state || !removed.state || added.state === removed.state)) {
        if (!removed.fromPack) added.amount = removed.amount;
      }
      next.push(added);
      continue;
    }
    const index = next.indexOf(row);
    if (brandEdit && (processedCheeseIdentity(row.label) || row.clarification?.family.id === "cheese")) {
      const product = `${brandEdit.brand} ${brandEdit.product}`;
      if (words(row.label) !== words(product)) {
        row = { ...parseLine(product), id: row.id, counted: row.counted, amount: row.fromPack ? "" : row.amount, unit: row.unit };
      }
    }
    if (row.previewCalories !== undefined && weight) {
      if (row.label === "Quick calories") throw new Error("Name the food before entering a weight.");
      row = { ...parseLine(row.label, undefined, guide), id: row.id };
    }
    if (count && (!weight || each)) row = updateCount(row, count.counted.unit, count.counted.quantity);
    if (household && !weight) {
      if (portionInput(row)?.serving?.unit === household.unit) {
        row = updateCount(row, household.unit, household.quantity);
      } else {
        if (row.amount) throw new Error("Edit the measured weight instead.");
        row = { ...row, household, reportedPortion, gramsEach: undefined, note: undefined,
          clarification: row.clarification && { ...row.clarification, serving: { ...household, fromText: true } } };
      }
    }
    if (row.clarification) {
      for (const [field, id] of Object.entries(selected(row) ?? {})) {
        if (row.clarification.answers[field] !== id) row = answerLine(row, `choice:${field}`, id);
      }
    } else {
      const detail = detailChoice(row, key);
      if (detail) row = answerLine(row, "detail", detail);
      if (variety && (bread.test(row.label) || row.bread)) row = answerLine(row, "bread", variety[0]);
      if (egg && row.ask?.includes("egg")) row = answerLine(row, "egg", egg[0]);
      if (state && (requiresState(row.label) || isProcessedMeat(row.label)) && state !== row.state) row = answerLine(row, "state", state);
      if (cut && takesChickenCut(row.label) && cut !== row.cut) row = answerLine(row, "cut", cut);
      if (oil.test(row.label) && !oil.test(key) && /\boil$/i.test(key)) row = answerLine(row, "oil", key);
    }
    if (each) {
      if (weights.length !== 1 || weight.unit !== "g" || Number(weight.amount) !== Number(each.grams)) throw new Error(unclear);
      const input = portionInput(row);
      if (!input?.serving || (each.unit && each.unit !== input.name && each.unit !== input.serving.unit)) {
        throw new Error("Give the number of portions before the weight of each one.");
      }
      next[index] = answerLine(row, "gramsEach", each.grams);
      if (!valid(next[index].amount)) throw new Error("Check the weight per portion and total weight.");
      continue;
    }
    if (!weight && row !== next[index]) {
      next[index] = row;
      continue;
    }
    if (!weight || !valid(weight.amount)) throw new Error(unclear);
    const unit = row.food?.unit ?? (row.boneIn || row.pack ? "g" : undefined);
    if (unit && unit !== weight.unit) throw new Error(`Use ${unit} for ${row.label}.`);
    const relative = /\b(less|decrease by|reduce by)\b/i.test(phrase) ? -1 :
      /\b(more|another|extra|increase by)\b/i.test(phrase) ? 1 : 0;
    if (relative && !valid(row.amount)) throw new Error(unclear);
    const amount = relative ? String(Number(row.amount) + relative * Number(weight.amount)) : weight.amount;
    if (!valid(amount)) throw new Error("Enter a weight from 0.1 to 5,000 or explicitly remove the ingredient.");
    if (row.boneIn && (boneless.test(phrase) || /^meat$/i.test(key) || edible.test(phrase))) {
      row = { ...row, pack: valid(row.amount) ? row.amount : undefined, boneIn: false };
    } else if (bone.test(phrase) && !isProcessedMeat(row.label)) {
      row = { ...row, pack: undefined, boneIn: true };
    }
    next[index] = { ...answerLine(row, "amount", amount), unit: weight.unit,
      lookup: row.unit !== weight.unit ? undefined : row.lookup };
  }
  if (!next.length || next.length > 40) throw new Error("Keep between 1 and 40 ingredients in the meal.");
  const renamed = [...draft.rows, ...next].some(row => row.previewCalories !== undefined) ||
    (guide && draft.title === suggestedName(draft.rows));
  return { ...draft, rows: next, title: renamed ? suggestedName(next) : draft.title, kcal: undefined };
}

export function reviewIssue(row: MealLine) {
  if (row.previewCalories !== undefined) return "";
  const [issue] = questions(row);
  if (issue) return issue.message;
  if (needsAcceptance(row)) return "Review the estimate before saving.";
  if (!row.food && row.lookup?.status === "pending") return "Checking nutrition…";
  if (!row.food && row.lookup?.status === "needs_permission") return "Choose whether to look up nutrition.";
  if (!row.food && row.lookup?.status === "choice") return row.clarification ? "Confirm the exact match or enter a label." : "Choose the product you used.";
  if (!row.food && row.lookup?.status === "unavailable") return "Nutrition lookup unavailable. Retry or enter a label.";
  if (!row.food && row.clarification?.answers.weighing_state === "raw_in_pods") return "Weigh the shelled peas, not the pods.";
  if (!row.food && row.lookup?.status === "not_found") return productIdentity(row).brand ?
    "We couldn't verify this pack. Add the exact variety or use the pack label." :
    "No verified match. Check the product name or choose a saved food.";
  if (!row.food && processedCheeseIdentity(row.label)?.brand) return "No exact package found locally. Check the brand and product name.";
  if (!row.food && row.clarification) return row.unit === "ml" ? "Use a label per 100 ml or enter a measured weight in grams." :
    "No local match for this preparation. Edit the food name or choose a match.";
  if (!row.food) return "Nutrition missing. Find a match or add a label.";
  return "";
}

// Apply once to the measured portion, never to the shared food or a package label.
// Sources and cut assumptions: docs/meal-resolution.md#bone-in-portions.
const boneInYields: Record<string, number> = {
  "usda:171052": .68, // Mixed chicken
  "usda:171077": .80, "usda:171474": .80, "usda:171478": .82, // Breast
  "usda:173627": .73, "usda:173614": .67, "usda:172377": .64, // Thigh and drumstick
  "usda:173632": .54, // Wing
  "usda:175303": .66, // Goat
};

export function mealPortion(row: MealLine): Pick<Ingredient, "amount" | "packGrams" | "estimatedFromPack"> {
  const amount = Number(row.amount);
  const info = row.food?.catalog;
  const fraction = row.boneIn && row.unit === "g" && info?.method === "reference" && boneInYields[info.reference];
  if (fraction && valid(row.amount)) {
    return { amount: Math.max(.1, Number((amount * fraction).toFixed(3))), packGrams: amount, estimatedFromPack: true };
  }
  return { amount, packGrams: row.pack && valid(row.pack) && +row.pack >= amount ? +row.pack : undefined };
}

function buildMeal(draft: MealDraft, id: string, name: string, preview: boolean): Recipe {
  const rows = draft.rows.filter(row => row.previewCalories === undefined);
  if (!rows.length) throw new Error("Add a measured ingredient to save a meal.");
  const mixed = rows.length !== draft.rows.length;
  const ingredients = rows.map(row => {
    const issue = preview && needsAcceptance(row) ? questions(row)[0]?.message : reviewIssue(row);
    if (!row.food || issue) throw new Error(`${row.label}: ${issue}`);
    const food: Food = row.food.catalog ? { ...row.food, source: "manual", aliases: [] } : row.food;
    const serving = confirmedServing(row);
    const imageUrl = !preview && food.category === lunaCategory && publicPackImage(row.imageUrl);
    return { food, ...mealPortion(row), label: row.label !== food.name ? row.label : undefined,
      ...(imageUrl && { imageUrl }),
      ...(row.market && { market: row.market }),
      ...(serving && { serving }),
      ...(row.fromPack && row.counted && { counted: row.counted }) };
  });
  return { id, name: mixed ? suggestedName(rows) : name.trim() || draft.title,
    ingredients, servings: 1, calorieOverride: mixed ? undefined : draft.kcal, videoId: draft.videoId };
}

export function recipeForMeal(draft: MealDraft, id: string, name: string): Recipe {
  return buildMeal(draft, id, name, false);
}

export function previewMeal(draft: MealDraft, ready?: { name: string; slot: MealSlot }) {
  const temporary = draft.rows.filter(row => row.previewCalories !== undefined);
  const hasMeasured = temporary.length < draft.rows.length;
  const entry = ready && hasMeasured ? mealEntry(recipeForMeal(draft, crypto.randomUUID(), ready.name), ready.slot) : undefined;
  const measured = entry?.nutrients ?? (hasMeasured ? recipeNutrients(buildMeal(draft, "preview", "", true)) : undefined);
  const totals = temporary.length ? sumNutrients([
    ...(measured ? [measured] : []), ...temporary.map(row => ({ calories: row.previewCalories })),
  ]) : measured;
  return { totals, measured, ...(entry && { entry }) };
}

export function draftFromRecipe(recipe: Recipe, servings = 1): MealDraft {
  const scale = (n: number) => Number((n * servings / recipe.servings).toFixed(3));
  return {
    title: recipe.name, videoId: recipe.videoId,
    kcal: recipe.calorieOverride !== undefined ? scale(recipe.calorieOverride) : undefined,
    rows: recipe.ingredients.map(({ food, amount, label, imageUrl, market, packGrams, estimatedFromPack, counted, serving }) => {
      const portion = counted && { ...counted, quantity: scale(counted.quantity) };
      const fromPack = portion && amountFromPack(food.pack, portion) === scale(amount);
      const scaledServing = serving && { ...serving, quantity: serving.quantity * servings / recipe.servings };
      const selected = market?.selected && { ...market.selected, count: scale(market.selected.count) };
      const weighed = market?.weighedGrams && scale(market.weighedGrams);
      return {
        ...lineFor(food, String(scale(estimatedFromPack ? packGrams : amount))), label: label ?? food.name, imageUrl,
        ...(market && { market: { ...market,
          selected: selected && amountFromServing(selected.count, market.options[selected.index].size) === scale(amount) ? selected : undefined,
          weighedGrams: weighed && volumeFromWeight(weighed, market.gramsPer100ml) === scale(amount) ? weighed : undefined,
        } }),
        ...servingFields(scaledServing && amountFromServing(scaledServing.quantity, scaledServing.gramsEach) === scale(amount)
          ? scaledServing : undefined),
        boneIn: estimatedFromPack, pack: !estimatedFromPack && packGrams ? String(scale(packGrams)) : undefined,
        counted: fromPack ? portion : undefined, fromPack, accepted: food.discovery?.method === "estimate" || isGenericEstimate(food),
      };
    }),
  };
}

export type MealEntry = DiaryEntry & { meal: Recipe };

export function mealEntry(recipe: Recipe, slot: MealSlot): MealEntry {
  const first = recipe.ingredients[0];
  const single = recipe.ingredients.length === 1;
  const entry = single ? makeFoodEntry(first.food, first.amount, slot) : makeRecipeEntry(recipe, 1, slot);
  const portion = single && (first.estimatedFromPack || first.counted || first.serving || first.market?.selected ||
    first.market?.weighedGrams) ? ingredientPortion(first) : entry.portion;
  const estimate = recipe.ingredients.some(item => item.food.discovery?.method === "estimate") ? " · AI estimate" :
    recipe.ingredients.some(item => isGenericEstimate(item.food)) ? " · USDA estimate" : "";
  return { ...entry, meal: recipe, name: recipe.name, videoId: recipe.videoId,
    portion: (single ? portion : `${number(recipe.ingredients.length, 0)} ingredients`) + estimate,
    nutrients: recipe.calorieOverride === undefined ? entry.nutrients : { ...entry.nutrients, calories: recipe.calorieOverride } };
}
