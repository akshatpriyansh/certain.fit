import { splitBrand } from "../../../lib/food-package.js";
import { normalize } from "./catalog";
import type { Food } from "./model";

export { splitBrand };

// USDA SR Legacy 171290, pasteurized process American cheese, per 100 g.
export const processedCheese: Food = {
  id: "usda-171290", source: "usda", sourceId: "171290", category: "Dairy", name: "Processed cheese",
  aliases: [], unit: "g", portion: 100, portionLabel: "100 g",
  nutrients: { calories: 371, protein: 18.13, carbs: 3.7, fat: 31.79, fiber: 0, sugar: 2.26, sodium: 1671, saturatedFat: 18.057 },
};

export function processedCheeseIdentity(label: string) {
  const name = normalize(label).replace(/^(?:(?:one|two|three|\d+) )?(?:slices?|cubes?|blocks?) (?:of )?/, "");
  const match = name.match(/^(?:(.+?) )?(?:processed (?:dairy )?cheese|cheese processed|प्रोसेस्ड चीज़)(?: (slices?|cubes?|blocks?))?(?: (by |brand )?(.+))?$/u);
  if (!match) return;
  const [, prefix, form, explicit, suffix] = match;
  if (prefix && suffix) return;
  const maker = prefix || suffix;
  if (!maker || /^(?:plain|generic|unbranded)$/.test(maker)) return { product: "processed cheese", brand: undefined };
  if (!explicit && /\b(?:raw|dry|cooked|fried|grated|sliced|low|fat|reduced|light|free|vegan|smoked|spread|pizza|sandwich|homemade|shredded|burger|sauce|toast|dip|pasta|stuffed|paratha|dosa|with|without)\b/.test(maker)) return;
  const brand = maker.charAt(0).toUpperCase() + maker.slice(1);
  return { product: `processed cheese${form ? ` ${form.replace(/s$/, "")}` : ""}`, brand };
}

export function cheeseBrandEdit(text: string) {
  const key = normalize(text).replace(/^(?:brand |it (?:was )?|cheese (?!processed\b))/, "");
  const named = processedCheeseIdentity(key);
  if (named?.brand) return named;
  const { brand, product } = splitBrand(`${key} processed cheese`);
  if (brand && product === "processed cheese") return { brand, product };
}

export function matchCheeseProduct(foods: Food[], brand: string, product: string) {
  const matches = foods.filter(food => {
    if (food.unit !== "g" || food.discovery) return false;
    if (food.catalog && (food.catalog.method !== "label_only" || food.catalog.preparation !== "as-sold")) return false;
    const named = food.catalog?.brand && food.catalog.product ? `${food.catalog.brand} ${food.catalog.product}` : food.name;
    return [named, ...(!food.catalog ? food.aliases : [])].some(label => {
      const identity = processedCheeseIdentity(label);
      return identity?.brand === brand && identity.product === product;
    });
  });
  const personal = matches.filter(food => !food.catalog);
  return personal.length ? personal : matches;
}
