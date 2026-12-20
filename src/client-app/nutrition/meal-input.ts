import { z } from "zod";
import { findIngredients } from "./catalog";
import { makeFoodEntry, makeRecipeEntry, number, type DiaryEntry, type Food, type MealSlot, type Recipe } from "./model";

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
export type MealLine = {
  label: string;
  food?: Food;
  amount: string;
  unit?: "g" | "ml";
  pack?: string;
  note?: string;
};
export type MealDraft = { rows: MealLine[]; title: string; kcal?: number; videoId?: string };

const measure = /(-?\d+(?:\.\d+)?)\s*(kilograms?|kgs?|grams?|gms?|g|millilit(?:re|er)s?|ml)\b/gi;
const bone = /\b(?:bone[ -]in|with (?:the )?bones?|including (?:the )?bones?)\b/i;
const edible = /\(([^()]*(?:meat|edible|boneless|without bone)[^()]*)\)/i;
const words = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
const contains = (text: string, term: string) => !!term && ` ${words(text)} `.includes(` ${words(term)} `);
const measured = (text: string) => [...text.matchAll(measure)].map(m => ({
  unit: /^m/i.test(m[2]) ? "ml" : "g",
  amount: String(Number(m[1]) * (/^k/i.test(m[2]) ? 1000 : 1)),
}));
const valid = (value: string) => Number(value) >= 0.1 && Number(value) <= 5000;

function clean(text: string) {
  return text.replace(edible, "").replace(measure, " ").replace(bone, " ")
    .replace(/^(?:i|we)\s+(?:just\s+)?cooked\b/i, "")
    .replace(/\b(?:i|we|had|ate|made|ordered|used|added|of|some|a|an|the|for|breakfast|lunch|dinner|snack|actually|please|just|today|change|replace|add|set|make|use|remove|delete|omit|drop|skip|was|is|to|from|only|more|less|another|extra)\b/gi, " ")
    .replace(/[\s.!?():]+/g, " ").trim();
}

function pieces(text: string) {
  return text.replace(/(\d),(?=\d{3}\b)/g, "$1")
    .split(/[,;\n+&]|\b(?:and|plus|then)\b|\bwith\b(?! (?:the )?bones?\b)/i)
    .map(part => part.trim()).filter(part => {
      const name = clean(part);
      return measured(part).length || (name && !/^(?:my )?(bowl|meal|dish)$/i.test(name));
    });
}

function splitWeights(part: string) {
  const amounts = [...part.matchAll(measure)];
  if (amounts.length < 2 || edible.test(part) || /\bfrom\b.*\bto\b/i.test(part)) return [part];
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

function matchFood(foods: Food[], label: string, search: string) {
  const original = findIngredients(foods, label);
  const direct = original.matches[0];
  if (direct && !original.alternatives && (words(direct.name) === words(label) ||
      direct.aliases.some(alias => words(alias) === words(label)))) return direct;
  // Never turn a cooked weight into a raw one, or guess an unspecified oil or cut.
  if (/\b(cooked|boiled|fried|roasted|grilled|baked|steamed|prepared)\b/i.test(label)) return;
  if (/^(?:oil|meat|flour|dal|fruit|vegetable|nuts|seeds)$/i.test(label)) return;
  if (/\b(curry|biryani|kebab)\b/i.test(label) && !/\bcurry cut\b/i.test(label)) return;
  if (direct && /\bmince\b/i.test(direct.name) && !/\b(mince|keema|ground)\b/i.test(label)) return;
  if (original.alternatives && /\b(?:goat|mutton)\b/i.test(label)) {
    return findIngredients(foods, "raw goat").matches.find(f => f.catalog?.preparation === "raw");
  }
  if (direct && !original.alternatives && direct.catalog?.method !== "label_only" &&
      words(label).split(" ").every(word => contains(direct.name, word) || direct.aliases.some(a => contains(a, word)))) return direct;
  if (search && words(search) !== words(label)) {
    const generic = findIngredients(foods, search);
    const candidate = generic.matches.find(f => f.source === "catalog" && f.catalog?.method !== "label_only");
    if (candidate && (words(candidate.name) === words(search) ||
        candidate.aliases.some(a => words(a) === words(search)) || contains(candidate.name, search))) return candidate;
  }
}

export function lineFor(food: Food, amount = ""): MealLine {
  return { label: food.name, food, amount };
}

export function suggestedName(rows: MealLine[]) {
  const names = rows.map(row => words(row.label)).join(" ");
  if (/\b(mutton|goat)\b/.test(names) && /\b(curd|dahi)\b/.test(names)) return "Dahi mutton";
  if (/\boats?\b/.test(names) && /\bbanana\b/.test(names)) return "Banana oat bowl";
  if (/\bpaneer\b/.test(names) && /\btomato\b/.test(names)) return "Paneer bhurji";
  return rows.slice(0, 2).map(row => row.label).join(" & ").slice(0, 100) || "My meal";
}

export function mealFromText(text: string, foods: Food[], ai?: Interpretation): MealDraft {
  const rows: MealLine[] = instructions(text, ai).map(({ phrase, hint }) => {
    const raw = clean(phrase);
    const label = (raw || hint?.ingredient || phrase).trim().slice(0, 200);
    const food = matchFood(foods, label, hint?.search ?? "");
    const [weight] = measured(phrase.replace(edible, ""));
    const boneIn = bone.test(phrase);
    const pack = boneIn ? (weight?.unit === "g" ? weight.amount : "") : undefined;
    const actual = boneIn ? measured(phrase.match(edible)?.[1] ?? "")[0] : weight;
    const mismatch = actual && food && actual.unit !== food.unit;
    return {
      label: label.charAt(0).toUpperCase() + label.slice(1), food, pack,
      amount: mismatch ? "" : actual?.amount ?? "", unit: actual?.unit === "ml" ? "ml" : "g",
      note: mismatch ? `You said ${actual.amount} ${actual.unit}. Enter ${food.unit} for this label.` : undefined,
    };
  });
  if (!rows.length || rows.length > 40) throw new Error("Describe between 1 and 40 ingredients, with weights in grams.");
  return { rows, title: ai?.title || suggestedName(rows) };
}

export function reviseMeal(draft: MealDraft, text: string, foods: Food[], ai?: Interpretation): MealDraft {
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
    const hits = (query: string) => next.filter(row =>
      contains(row.label, query) || contains(row.food?.name ?? "", query) ||
      row.food?.aliases.some(alias => words(alias) === words(query)) ||
      (query.toLowerCase() === "meat" && /\b(mutton|goat|chicken|lamb)\b/i.test(row.label)));
    let targets = hits(key);
    if (!targets.length && hint) targets = hits(hint.ingredient);
    if (!key && !targets.length) targets = next.filter(row => !row.amount);
    if (targets.length > 1) throw new Error("More than one ingredient matches. Tap the row you want to change.");
    const row = targets[0];
    if (/^(?:please )?(?:remove|delete|skip|drop|no|omit|leave out|take out)\b/i.test(phrase) ||
        (hint?.action === "remove" && !measured(phrase).length && /\b(?:leave out|take out|without)\b/i.test(text))) {
      if (!row) throw new Error(unclear);
      [removed] = next.splice(next.indexOf(row), 1);
      continue;
    }
    const weights = measured(phrase);
    const weight = weights[weights.length - 1];
    if (!row) {
      const added = mealFromText(phrase, foods, hint ? { title: "", changes: [hint] } : undefined).rows[0];
      if (replacement && !weight && removed?.food && added.food?.unit === removed.food.unit && added.pack === undefined) {
        added.amount = removed.amount;
      }
      if (!added.food && !/^add\b/i.test(phrase)) throw new Error(unclear);
      next.push(added);
      continue;
    }
    if (!weight || !valid(weight.amount)) throw new Error(unclear);
    if (row.food && row.food.unit !== weight.unit) throw new Error(`Use ${row.food.unit} for ${row.label}.`);
    const relative = /\b(less|decrease by|reduce by)\b/i.test(phrase) ? -1 :
      /\b(more|another|extra|increase by)\b/i.test(phrase) ? 1 : 0;
    const field = row.pack !== undefined && (bone.test(phrase) || /\bpack\b/i.test(phrase)) ? "pack" : "amount";
    if (relative && !valid(row[field])) throw new Error(unclear);
    const amount = relative ? String(Number(row[field]) + relative * Number(weight.amount)) : weight.amount;
    if (!valid(amount)) throw new Error("Enter a weight from 0.1 to 5,000 or explicitly remove the ingredient.");
    next[next.indexOf(row)] = { ...row, [field]: amount, note: undefined };
  }
  if (!next.length || next.length > 40) throw new Error("Keep between 1 and 40 ingredients in the meal.");
  return { ...draft, rows: next, kcal: undefined };
}

export function reviewIssue(row: MealLine) {
  if (!row.food) return "Choose a match or enter a label.";
  if (row.pack !== undefined && (!valid(row.pack) || Number(row.amount) > Number(row.pack))) return "Check the pack and edible weights.";
  if (!valid(row.amount)) return row.note || (row.pack !== undefined ? "Enter meat weight without bones." :
    row.food.unit === "ml" ? "Enter volume in ml." : "Enter weight in grams.");
  return "";
}

export function recipeForMeal(draft: MealDraft, id: string, name: string): Recipe {
  if (!draft.rows.length) throw new Error("Add an ingredient.");
  const ingredients = draft.rows.map(row => {
    const issue = reviewIssue(row);
    if (!row.food || issue) throw new Error(`${row.label}: ${issue}`);
    const food: Food = row.food.catalog ? { ...row.food, source: "manual", aliases: [] } : row.food;
    return { food, amount: Number(row.amount), label: row.label !== food.name ? row.label : undefined,
      packGrams: row.pack !== undefined ? Number(row.pack) : undefined };
  });
  return { id, name: name.trim() || draft.title, ingredients, servings: 1, calorieOverride: draft.kcal, videoId: draft.videoId };
}

export function draftFromRecipe(recipe: Recipe, servings = 1): MealDraft {
  const scale = (n: number) => Number((n * servings / recipe.servings).toFixed(3));
  return {
    title: recipe.name, videoId: recipe.videoId,
    kcal: recipe.calorieOverride !== undefined ? scale(recipe.calorieOverride) : undefined,
    rows: recipe.ingredients.map(({ food, amount, label, packGrams }) => ({
      food, label: label ?? food.name, amount: String(scale(amount)), pack: packGrams ? String(scale(packGrams)) : undefined,
    })),
  };
}

export function mealEntry(recipe: Recipe, slot: MealSlot): DiaryEntry {
  const first = recipe.ingredients[0];
  const single = recipe.ingredients.length === 1;
  const entry = single ? makeFoodEntry(first.food, first.amount, slot) : makeRecipeEntry(recipe, 1, slot);
  return { ...entry, meal: recipe, name: recipe.name, videoId: recipe.videoId,
    portion: single ? entry.portion : `${number(recipe.ingredients.length, 0)} ingredients`,
    nutrients: recipe.calorieOverride === undefined ? entry.nutrients : { ...entry.nutrients, calories: recipe.calorieOverride } };
}
