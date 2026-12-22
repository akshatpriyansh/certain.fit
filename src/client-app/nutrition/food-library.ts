import { z } from "zod";
import { foodSchema, mealLabelCategory, recipeSchema, type Diary, type Food, type Recipe } from "./model";

type Library = NonNullable<Diary["foodLibrary"]>;
type Edit = Library["pending"][number];
const initial: Library = { cursor: 0, refreshedAt: 0, lastStamp: 0, pending: [] };
const stamp = z.number().int().safe().positive();
const item = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("food"), stamp, value: foodSchema }),
  z.object({ kind: z.literal("recipe"), stamp, value: recipeSchema }),
]);
const receiptSchema = z.object({
  items: z.array(item).max(16), cursor: z.number().int().safe().nonnegative(), more: z.boolean(),
});

function latestFirst<T extends { id?: string }>(list: T[], value: T) {
  return [value, ...list.filter(row => row.id !== value.id)];
}

function enqueue(diary: Diary, kind: Edit["kind"], id: string): Diary {
  const library = diary.foodLibrary ?? initial;
  const pending = library.pending.filter(edit => edit.kind !== kind || edit.id !== id);
  // An edit of a restored recipe must supersede the previously observed phone's clock.
  const lastStamp = Math.max(Date.now(), library.lastStamp + 1);
  pending.push({ kind, id, stamp: lastStamp });
  return { ...diary, foodLibrary: { ...library, lastStamp, pending } };
}

export function rememberFood(diary: Diary, food: Food): Diary {
  // V1 recipe snapshots also use source "manual" for catalog ingredients.
  if (food.catalog || food.discovery || food.category === mealLabelCategory ||
      (food.source !== "manual" && food.source !== "barcode")) return diary;
  const foods = diary.personalFoods ?? [];
  if (foods.some(row => row.id === food.id)) return diary;
  return enqueue({ ...diary, personalFoods: [food, ...foods] }, "food", food.id);
}

export function savePersonalRecipe(diary: Diary, recipe: Recipe): Diary {
  const next = recipe.ingredients.reduce((state, ingredient) => rememberFood(state, ingredient.food), diary);
  return enqueue({ ...next, recipes: latestFirst(next.recipes, recipe) }, "recipe", recipe.id);
}

export function queueSavedRecipes(diary: Diary): Diary {
  const library = diary.foodLibrary ?? initial;
  if (library.savedRecipesQueued) return diary;
  const pending = [...library.pending];
  const queued = new Set(pending.filter(edit => edit.kind === "recipe").map(edit => edit.id));
  // Pre-sync recipes have no edit time. Seed missing IDs without superseding any real edits.
  for (const recipe of diary.recipes) {
    if (queued.has(recipe.id)) continue;
    pending.push({ kind: "recipe", id: recipe.id, stamp: 1 });
    queued.add(recipe.id);
  }
  return { ...diary, foodLibrary: { ...library, pending, savedRecipesQueued: true } };
}

export function libraryBatch(diary: Diary) {
  const { cursor, pending } = diary.foodLibrary ?? initial;
  const changes = pending.slice(0, 8).map(({ kind, id, stamp }) => {
    const list = kind === "food" ? diary.personalFoods : diary.recipes;
    const value = list?.find(row => row.id === id);
    if (!value) throw new Error("A saved food or recipe is missing from this device.");
    return { kind, stamp, value };
  });
  return { cursor, changes };
}

export function mergeLibrary(diary: Diary, sent: ReturnType<typeof libraryBatch>, raw: unknown): Diary {
  const library = diary.foodLibrary ?? initial;
  // The Home sheet and the Nutrition tab may both receive a reply for the same page.
  if (library.cursor !== sent.cursor) return diary;
  const parsed = receiptSchema.safeParse(raw);
  if (!parsed.success) throw new Error("Unreadable food library response.");
  const { cursor, items, more } = parsed.data;
  const key = (kind: Edit["kind"], id: string) => `${kind}:${id}`;
  const winners = new Map(items.map(row => [key(row.kind, row.value.id), row.stamp]));
  if (winners.size !== items.length || cursor < sent.cursor || (more && cursor === sent.cursor) ||
      (cursor > sent.cursor && !items.length) || sent.changes.some(change =>
        !(winners.get(key(change.kind, change.value.id)) >= change.stamp))) {
    throw new Error("Incomplete food library response.");
  }
  const pending = library.pending.filter(edit => !sent.changes.some(change =>
    edit.kind === change.kind && edit.id === change.value.id && edit.stamp === change.stamp));
  let personalFoods = diary.personalFoods ?? [];
  let recipes = diary.recipes;
  for (const row of items) {
    // A newer local edit made in flight still owns the item until its own acknowledgement.
    if (pending.some(edit => edit.kind === row.kind && edit.id === row.value.id)) continue;
    if (row.kind === "food") personalFoods = latestFirst(personalFoods, row.value);
    else recipes = latestFirst(recipes, row.value);
  }
  const lastStamp = Math.max(library.lastStamp, ...items.map(row => row.stamp));
  return { ...diary, personalFoods, recipes, foodLibrary: { ...library, cursor, pending, lastStamp, refreshedAt: more ? 0 : Date.now() } };
}
