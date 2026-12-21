import { z } from "zod";
import { findFoods, isProcessedMeat, normalize as words } from "./catalog";
import { ingredientPortion, makeFoodEntry, makeRecipeEntry, number, type DiaryEntry, type Food, type Ingredient, type MealSlot, type Recipe } from "./model";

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
export type WeighingState = "before" | "after";
export type QuestionField = "description" | "amount" | "state" | "cut" | "oil";
export type MealQuestion = { field: QuestionField; message: string };
export const choices = {
  cut: { message: "Which cut did you use?", options: [["breast", "Breast"], ["thigh", "Thigh"], ["curry cut", "Curry cut"]] },
  oil: { message: "Which oil?", options: [["Mustard oil", "Mustard"], ["Olive oil", "Olive"], ["Groundnut oil", "Groundnut"]] },
  state: { message: "When did you weigh it?", options: [["before", "Before cooking"], ["after", "After cooking"]] },
};
export type MealLine = {
  id: string;
  label: string;
  phrase?: string;
  attached?: boolean;
  unparsed?: boolean;
  food?: Food;
  amount: string;
  unit: Food["unit"];
  boneIn?: boolean;
  // Only retained when both weights were volunteered; never a required input.
  pack?: string;
  state?: WeighingState;
  cut?: string;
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
export type MealDraft = { rows: MealLine[]; title: string; kcal?: number; videoId?: string };

const measure = /(?<![\d./-])(-?(?:\d+(?:\.\d+)?|\.\d+))\s*(kilograms?|kgs?|grams?|gms?|g|millilit(?:re|er)s?|ml)\b/gi;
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
const speech = /\b(?:it|they|delicious|enjoyed|except|between|each|together|rest|half|instead|mixed|along|divided|think|around|roughly|about)\b/i;
const title = (label: string) => label.charAt(0).toUpperCase() + label.slice(1);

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
    .replace(/^(?:i|we)\s+(?:just\s+)?cooked\b/i, "")
    .replace(/\b(?:i|we|had|ate|made|ordered|used|added|of|some|a|an|the|for|breakfast|lunch|dinner|snack|actually|please|just|today|change|replace|add|set|make|use|remove|delete|omit|drop|skip|was|is|to|from|only|more|less|another|extra|also|little)\b/gi, " ")
    .replace(/[\s.!?():]+/g, " ").trim();
}

function pieces(text: string) {
  return text.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/,\s*(?=weighed\b)/gi, " ")
    .split(/[,;\n+&]|\b(?:and|plus|then|aur)\b|\bwith\b(?! (?:the )?(?:bones?|skin)\b)/i)
    .map(part => part.trim()).filter(part => {
      const name = clean(part);
      return measured(part).length || /\d/.test(part) || (name && !/^(?:my )?(bowl|meal|dish)$/i.test(name));
    });
}

// Deciding whether to ask Apple must not depend on a loaded food index.
export function needsInterpretation(text: string) {
  return pieces(text).flatMap(splitWeights).some(phrase => {
    const label = clean(phrase);
    return label.split(/\s+/).length > 5 || speech.test(label)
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
function instructions(text: string, ai?: Interpretation) {
  const compact = (s: string) => words(s).replace(/ /g, "");
  const unused = new Set(ai?.changes);
  return pieces(text).flatMap(part => {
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
  return { id: crypto.randomUUID(), label: food.name, food, unit: food.unit, state: foodState(food), amount };
}

export function suggestedName(rows: MealLine[]) {
  const names = rows.map(row => alias(row.label)).join(" ");
  if (/\brice\b/.test(names) && /\bdal\b/.test(names)) return "Dal chawal";
  if (/\brice\b/.test(names) && /\brajma\b/.test(names)) return "Rajma chawal";
  if (/\b(mutton|goat)\b/.test(names) && /\b(curd|dahi)\b/.test(names)) return "Dahi mutton";
  if (/\boats?\b/.test(names) && /\bbanana\b/.test(names)) return "Banana oat bowl";
  if (/\bpaneer\b/.test(names) && /\btomato\b/.test(names)) return "Paneer bhurji";
  if (/\brice\b/.test(names) && /\bchicken\b/.test(names)) return "Chicken & rice";
  if (/\brice\b/.test(names) && /\bcurd\b/.test(names)) return "Curd rice";
  return rows.slice(0, 2).map(row => row.label).join(" & ").slice(0, 100) || "My meal";
}

export function questions(row: MealLine): MealQuestion[] {
  if (row.unparsed) return [{ field: "description", message: "Separate each ingredient and its weight with a comma." }];
  const items: MealQuestion[] = [];
  if (!row.food) {
    if (!row.cut && takesChickenCut(row.label)) {
      items.push({ field: "cut", message: choices.cut.message });
    }
    if (oil.test(row.label)) items.push({ field: "oil", message: choices.oil.message });
    if (requiresState(row.label) && !row.state) items.push({ field: "state", message: choices.state.message });
  }
  if (!valid(row.amount)) {
    const unit = row.unit;
    items.push({ field: "amount", message: row.note || (row.amount ? `Use 0.1 to 5,000 ${unit}.` :
      unit === "ml" ? "Volume missing" : "Weight missing") });
  }
  return items;
}

export function answerLine(row: MealLine, field: QuestionField, value: string): MealLine {
  if (field === "amount") return { ...row, amount: value, note: undefined,
    pack: row.pack && +value <= +row.pack ? row.pack : undefined };
  if (field === "description") throw new Error("Edit the meal description instead.");
  const next = { ...row, food: undefined, note: undefined, lookup: undefined, accepted: undefined };
  if (field === "state") {
    if (value !== "before" && value !== "after") throw new Error("Choose when you weighed this ingredient.");
    if (row.state && row.state !== value && !row.ask?.includes("state")) {
      next.label = title(`${value === "before" ? "raw" : "cooked"} ${plainName(row.label)}`);
    }
    next.state = value;
  } else if (field === "cut") {
    if (!takesChickenCut(row.label)) throw new Error("This ingredient doesn’t need a chicken cut.");
    next.label = `${row.label.replace(cutPattern, "").trim()} ${value}`;
    next.cut = value;
    next.boneIn = !row.pack && includesBones(row.phrase ?? next.label, value);
  } else next.label = title(value);
  return next;
}

function parseLine(phrase: string, hint?: Interpretation["changes"][number]): MealLine {
  const cleaned = clean(phrase);
  let raw = cleaned.replace(/\bweighed\s*/i, "").trim().replace(/^\d+\s+|\s+\d+$/g, "");
  // A model may trim conversational filler, never a brand, qualifier or another ingredient.
  if (hint && speech.test(raw) && contains(raw, hint.ingredient)) {
    const remainder = words(raw).replace(words(hint.ingredient), "").trim();
    if (remainder.split(" ").filter(Boolean).every(word => /^(?:it|they|delicious|enjoyed|tasty|really|very)$/.test(word))) {
      raw = hint.ingredient;
    }
  }
  if (!/\p{L}/u.test(raw) || !plainName(raw) || raw.length > 200) throw new Error("Give each weight a food name (up to 200 characters).");
  const primary = phrase.replace(edible, "");
  const amounts = measured(primary);
  const cut = chickenCut(raw);
  const boneIn = includesBones(primary, cut);
  const weight = amounts.length === 1 ? amounts[0] : undefined;
  const meat = measured(phrase.match(edible)?.[1] ?? "");
  const supplied = boneIn && meat.length === 1 && meat[0].unit === "g" && valid(meat[0].amount) &&
    (!weight || +meat[0].amount <= +weight.amount) ? meat[0] : undefined;
  const actual = supplied ?? weight;
  const pack = supplied && weight?.unit === "g" && valid(weight.amount) ? weight.amount : undefined;
  const row: MealLine = {
    id: crypto.randomUUID(), label: title(raw), phrase, pack, cut, boneIn: boneIn && !supplied,
    state: weighingState(cleaned), amount: actual?.amount ?? "", unit: actual?.unit ?? "g",
  };
  if (hasUnsplitFoods(raw) || speech.test(raw) || amounts.length > 1 || /\d[./]\d+[./]\d|\d\s*\/\s*\d|\d\s*[-–]\s*\d/.test(phrase)) {
    row.amount = "";
    row.unparsed = true;
  }
  row.ask = questions(row).map(question => question.field);
  return row;
}

export function parseMeal(text: string, ai?: Interpretation, prior?: MealDraft): MealDraft {
  if (text.length > 1200) throw new Error("Use up to 1,200 characters for one meal.");
  const parts = instructions(text, ai);
  const rows = parts.map(({ phrase, hint }) => {
    // A repeated phrase cannot identify which previous portion the person meant.
    const same = prior?.rows.filter(r => !r.attached && r.phrase === phrase);
    if (same?.length === 1 && parts.filter(p => p.phrase === phrase).length === 1) {
      const row = same[0];
      // The previous request may have completed while the description was being edited.
      if (row.lookup?.status === "pending" || row.lookup?.status === "needs_permission") {
        return { ...row, id: crypto.randomUUID(), lookup: undefined };
      }
      return row;
    }
    return parseLine(phrase, hint);
  });
  // A trailing amount after two names might refer to either ingredient or their combined weight.
  if (rows.length === 2 && !measured(parts[0].phrase).length && /\band\b/i.test(text) &&
      /^[^\d]+\s+\d+(?:\.\d+)?\s*(?:g|grams?|kg|ml)\b/i.test(parts[1].phrase)) {
    rows[1] = { ...rows[1], amount: "", note: "Confirm this ingredient’s own weight." };
  }
  rows.push(...prior?.rows.filter(r => r.attached) ?? []);
  if (!rows.length || rows.length > 40) throw new Error("Describe between 1 and 40 ingredients, with weights in grams.");
  return { rows, title: ai?.title || suggestedName(rows) };
}

export function lookupName(row: MealLine) {
  return alias(row.label) || words(row.label);
}

export function productIdentity(row: MealLine) {
  const name = lookupName(row);
  const brand = name.match(/^(licious|amul|epigamia|mother dairy|britannia|yogabar|pintola|quaker|saffola|nestle|milky mist|akshayakalpa|whole truth)\s+/)?.[1];
  const product = brand ? name.slice(brand.length).trim() : name;
  return brand ? { product, brand: title(brand) } : { product };
}

function foodState(food: Food): WeighingState | undefined {
  const preparation = food.catalog?.preparation ?? food.discovery?.preparation;
  if (!preparation) return weighingState(food.name);
  return ["raw", "dry"].includes(preparation) ? "before" : ["cooked", "boiled"].includes(preparation) ? "after" : undefined;
}

export function matchesState(row: Pick<MealLine, "state">, food: Food) {
  const state = foodState(food);
  return row.state ? state === row.state : state !== "after";
}

export function replaceLineFood(row: MealLine | undefined, food: Food): MealLine {
  if (!row) return lineFor(food);
  const state = foodState(food);
  const conflict = row.state && state && state !== row.state;
  const portion = !conflict && row.unit === food.unit ? row.amount : "";
  const sameBasis = food.unit === "g" && !conflict && !isProcessedMeat(food.name);
  return { ...lineFor(food, portion), id: row.id, phrase: row.phrase, attached: row.attached,
    pack: sameBasis ? row.pack : undefined, boneIn: sameBasis && row.boneIn,
    note: conflict ? `Enter the weight ${state} cooking for this match.` : undefined };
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
  const name = lookupName(row);
  const qualified = row.state ? `${row.state === "before" ? "raw" : "cooked"} ${name}` : name;
  const exact = (food: Food) => [food.name, ...food.aliases].some(value =>
    [words(row.label), qualified].includes(words(value)) || (row.state && alias(value) === name));
  const personal = foods.filter(food => !food.catalog && !food.discovery && matchesState(row, food) && exact(food));
  if (personal.length) {
    const compatible = personal.filter(f => f.unit === row.unit);
    return compatible.length ? compatible : personal;
  }
  if (/^(?:oil|meat|flour|dal|fruit|vegetable|nuts|seeds)$/.test(name) || /\b(homemade|biryani|kebab|curry(?! cut))\b/.test(name)) return [];
  const catalog = findFoods(foods, name).filter(food => food.catalog && matchesState(row, food) &&
    (food.catalog.method !== "label_only" || words(food.name) === words(row.label) ||
      (food.catalog.brand && words(`${food.catalog.brand} ${food.catalog.product}`) === name)));
  const hits = catalog.filter(exact);
  if (hits.length) return hits;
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

export function resolveMeal(draft: MealDraft, foods: Food[]): MealDraft {
  if (draft.rows.some(row => questions(row).length)) return draft;
  const matches = new Map<string, Food[]>();
  const rows = draft.rows.map(row => {
    if (row.food || row.lookup?.status === "choice") return row;
    const key = JSON.stringify([lookupName(row), row.state, row.unit]);
    if (!matches.has(key)) matches.set(key, matchFoods(foods, row));
    const options = matches.get(key);
    if (options.length > 1) return { ...row, lookup: { status: "choice" as const, choices: options } };
    const [food] = options;
    if (!food) return row;
    if (row.unit !== food.unit) return { ...row, food, lookup: undefined, amount: "", unit: food.unit,
      note: `You said ${row.amount} ${row.unit}. Enter ${food.unit} for this label.` };
    return { ...row, food, lookup: undefined };
  });
  return rows.every((row, i) => row === draft.rows[i]) ? draft : { ...draft, rows };
}

export function editMeal(draft: MealDraft, text: string, ai?: Interpretation): MealDraft {
  if (text.length > 1200) throw new Error("Use up to 1,200 characters for one edit.");
  const kcal = text.match(/^(?:set (?:the )?(?:total )?(?:to )?)?(\d+(?:\.\d+)?)\s*(?:kcal|calories)$/i);
  if (kcal) return { ...draft, kcal: Number(kcal[1]) };
  const next = draft.rows.slice();
  const replacement = text.match(/^(?:swap|replace)\s+(.+?)\s+(?:for|with)\s+(.+)$/i);
  const changes = instructions(replacement ? `remove ${replacement[1]}, add ${replacement[2]}` : text, ai);
  let removed: MealLine | undefined;
  const unclear = "Name the ingredient and weight, or tap the row to edit it.";
  if (!changes.length) throw new Error(unclear);
  for (const { phrase, hint } of changes) {
    const key = clean(phrase).replace(/^(?:no|leave out|take out)\s+/i, "")
      .replace(/\b(?:meat )?without (?:the )?bones?\b/i, "meat").trim();
    const state = weighingState(key);
    const cut = chickenCut(key);
    const hits = (query: string) => next.filter(row =>
      contains(alias(row.label), alias(query)) || contains(row.food?.name ?? "", query) ||
      (oil.test(row.label) && /\boil$/i.test(query)) ||
      (query.toLowerCase() === "meat" && /\b(mutton|goat|chicken|lamb)\b/i.test(row.label)));
    const adding = /^add\b/i.test(phrase);
    let targets = adding ? [] : hits(key);
    if (!adding && !targets.length && !alias(key) && state) targets = next.filter(row => !row.state && requiresState(row.label));
    if (!adding && !targets.length && cut) targets = next.filter(row => !row.cut && takesChickenCut(row.label));
    if (!adding && !targets.length && hint && contains(phrase, hint.ingredient)) targets = hits(hint.ingredient);
    if (!adding && !key && !targets.length) targets = next.filter(row => !row.amount);
    if (targets.length > 1 && state && targets.some(row => row.state === state)) targets = targets.filter(row => row.state === state);
    if (targets.length > 1) throw new Error("More than one ingredient matches. Tap the row you want to change.");
    let row = targets[0];
    if (/^(?:please )?(?:remove|delete|skip|drop|no|omit|leave out|take out)\b/i.test(phrase) ||
        (hint?.action === "remove" && !measured(phrase).length && /\b(?:leave out|take out|without)\b/i.test(text))) {
      if (!row) throw new Error(unclear);
      [removed] = next.splice(next.indexOf(row), 1);
      continue;
    }
    const weights = measured(phrase);
    if (weights.length > 1 && !edible.test(phrase) && !/\bfrom\b.+\bto\b/i.test(phrase)) throw new Error(unclear);
    const weight = weights[weights.length - 1];
    if (!row) {
      if (!adding) throw new Error(unclear);
      const added = parseLine(phrase);
      if (replacement && !weight && removed && removed.unit === added.unit &&
          (!added.state || !removed.state || added.state === removed.state)) {
        added.amount = removed.amount;
      }
      next.push(added);
      continue;
    }
    const index = next.indexOf(row);
    if (state && (requiresState(row.label) || isProcessedMeat(row.label)) && state !== row.state) row = answerLine(row, "state", state);
    if (cut && takesChickenCut(row.label) && cut !== row.cut) row = answerLine(row, "cut", cut);
    if (oil.test(row.label) && !oil.test(key) && /\boil$/i.test(key)) row = answerLine(row, "oil", key);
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
  return { ...draft, rows: next, kcal: undefined };
}

export function reviewIssue(row: MealLine) {
  const [issue] = questions(row);
  if (issue) return issue.message;
  if (row.food?.discovery?.method === "estimate" && !row.accepted) return "Review the estimate before saving.";
  if (!row.food && row.lookup?.status === "pending") return "Checking nutrition…";
  if (!row.food && row.lookup?.status === "needs_permission") return "Choose whether to look up nutrition.";
  if (!row.food && row.lookup?.status === "choice") return "Choose the product you used.";
  if (!row.food && row.lookup?.status === "unavailable") return "Nutrition lookup unavailable. Retry or enter a label.";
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

export function recipeForMeal(draft: MealDraft, id: string, name: string): Recipe {
  if (!draft.rows.length) throw new Error("Add an ingredient.");
  const ingredients = draft.rows.map(row => {
    const issue = reviewIssue(row);
    if (!row.food || issue) throw new Error(`${row.label}: ${issue}`);
    const food: Food = row.food.catalog ? { ...row.food, source: "manual", aliases: [] } : row.food;
    return { food, ...mealPortion(row), label: row.label !== food.name ? row.label : undefined };
  });
  return { id, name: name.trim() || draft.title, ingredients, servings: 1, calorieOverride: draft.kcal, videoId: draft.videoId };
}

export function draftFromRecipe(recipe: Recipe, servings = 1): MealDraft {
  const scale = (n: number) => Number((n * servings / recipe.servings).toFixed(3));
  return {
    title: recipe.name, videoId: recipe.videoId,
    kcal: recipe.calorieOverride !== undefined ? scale(recipe.calorieOverride) : undefined,
    rows: recipe.ingredients.map(({ food, amount, label, packGrams, estimatedFromPack }) => ({
      ...lineFor(food, String(scale(estimatedFromPack ? packGrams : amount))), label: label ?? food.name,
      boneIn: estimatedFromPack, pack: !estimatedFromPack && packGrams ? String(scale(packGrams)) : undefined,
      accepted: food.discovery?.method === "estimate",
    })),
  };
}

export function mealEntry(recipe: Recipe, slot: MealSlot): DiaryEntry {
  const first = recipe.ingredients[0];
  const single = recipe.ingredients.length === 1;
  const entry = single ? makeFoodEntry(first.food, first.amount, slot) : makeRecipeEntry(recipe, 1, slot);
  const portion = single && first.estimatedFromPack ? ingredientPortion(first) : entry.portion;
  return { ...entry, meal: recipe, name: recipe.name, videoId: recipe.videoId,
    portion: single ? portion : `${number(recipe.ingredients.length, 0)} ingredients`,
    nutrients: recipe.calorieOverride === undefined ? entry.nutrients : { ...entry.nutrients, calories: recipe.calorieOverride } };
}
