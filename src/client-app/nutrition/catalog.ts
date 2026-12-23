import { z } from "zod";
import { printedServings, validBarcode, type OtherNutrient } from "../../../lib/food-package.js";
import { foodSchema, type Food, type Nutrients } from "./model";
import { photoFields, rememberBarcodePhoto } from "./product-thumbnail";

export { validBarcode };

// Combining marks carry vowels and other distinctions in Indian scripts.
export function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/\bamul\s+a\s*\+/g, "amul aplus")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

function makeIndex(foods: Food[]) {
  const rows = foods.map(food => {
    const name = normalize(food.name);
    const aliases = food.aliases.map(normalize);
    const primary = `${name} ${normalize(food.catalog?.preparation ?? "")}`.trim().split(" ");
    return { food, name, aliases, primary, other: aliases.flatMap(alias => alias.split(" ")) };
  });
  rows.sort((a, b) => Number(!!a.food.catalog) - Number(!!b.food.catalog) ||
    a.food.name.length - b.food.name.length || a.name.localeCompare(b.name));
  return rows;
}

const indexes = new WeakMap<Food[], ReturnType<typeof makeIndex>>();

export function findFoods(foods: Food[], query: string, category = "All") {
  let index = indexes.get(foods);
  if (!index) {
    index = makeIndex(foods);
    indexes.set(foods, index);
  }
  const text = normalize(query);
  if (!text) return category === "All" ? foods : foods.filter(food => food.category === category);
  const terms = [...new Set(text.split(" "))];
  const buckets: Food[][] = [];
  // Each food enters one bucket, even when several of its aliases match.
  nextFood: for (const { food, name, aliases, primary, other } of index) {
    if (category !== "All" && food.category !== category) continue;
    let rank = name === text ? 0 : aliases.includes(text) ? 1 : 2;
    if (rank === 2) {
      for (const term of terms) {
        if (primary.includes(term)) continue;
        if (other.includes(term) || primary.some(word => word.startsWith(term))) rank++;
        else if (other.some(word => word.startsWith(term))) rank += 2;
        else continue nextFood;
      }
    }
    (buckets[rank] ??= []).push(food);
  }
  return buckets.flat();
}

export function isProcessedMeat(name: string) {
  return /\b(?:sausages?|salami|frankfurters?|hot[ -]?dogs?|nuggets?|patt(?:y|ies)|meatballs?|cold cuts?|pepperoni|bacon|ham)\b/i.test(name);
}

export function findIngredients(foods: Food[], query: string, category = "All") {
  const matches = findFoods(foods, query, category);
  if (matches.length) return { matches, alternatives: false };
  // A brand or bone-in cut isn't an alias for a specific edible-meat profile.
  if (isProcessedMeat(query) || /\b(cooked|fried|roasted|boiled|stewed|grilled|baked|after cooking)\b/i.test(query)) {
    return { matches: [], alternatives: false };
  }
  const meat = normalize(query).split(" ").find(term => ["mutton", "goat", "lamb", "chicken"].includes(term));
  const alternatives = meat ? findFoods(foods, meat, category).filter(food =>
    food.category === "Meat and poultry" && food.catalog?.preparation === "raw" &&
    food.catalog.method === "reference") : [];
  return { matches: alternatives, alternatives: alternatives.length > 0 };
}

export function canonicalBarcode(text: string, compressed: boolean) {
  if (!compressed) return text;
  if (!/^[01]\d{7}$/.test(text)) return "";
  const [system, a, b, c, d, e, f, checksum] = text;
  if ("012".includes(f)) return `${system}${a}${b}${f}0000${c}${d}${e}${checksum}`;
  if (f === "3") return `${system}${a}${b}${c}00000${d}${e}${checksum}`;
  if (f === "4") return `${system}${a}${b}${c}${d}00000${e}${checksum}`;
  return `${system}${a}${b}${c}${d}${e}0000${f}${checksum}`;
}

const productSchema = z.object({
  status: z.string().optional(),
  product: z.object({
    product_name: z.string().optional(),
    product_name_en: z.string().optional(),
    brands: z.string().optional(),
    quantity: z.string().max(100).optional().catch(undefined),
    product_quantity: z.union([z.number(), z.string().regex(/^\d+(?:\.\d+)?$/).transform(Number)]).optional().catch(undefined),
    product_quantity_unit: z.string().optional(),
    serving_quantity_unit: z.string().optional(),
    serving_quantity: z.number().optional(),
    serving_size: z.string().max(200).optional(),
    nutriments: z.record(z.unknown()).optional(),
  }).optional(),
});

function measured(data: Record<string, unknown>, key: string, factor = 1) {
  const raw = data[`${key}_100g`];
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return undefined;
  return raw * factor;
}

function printedQuantity(text?: string) {
  const match = text?.trim().match(/^(\d+(?:[.,]\d+)?)\s*(g|kg|ml|cl|dl|l)(?:\s*[e℮])?$/i);
  if (!match) return;
  const unit = match[2].toLowerCase();
  const factor = unit === "kg" || unit === "l" ? 1000 : unit === "dl" ? 100 : unit === "cl" ? 10 : 1;
  return { unit: unit.endsWith("g") ? "g" : "ml", amount: Number(match[1].replace(",", ".")) * factor };
}

export function productFood(code: string, payload: unknown): Food {
  const parsed = productSchema.safeParse(payload);
  if (!parsed.success) throw new Error("The barcode service returned an unreadable label.");
  const product = parsed.data.product;
  const data = product?.nutriments;
  if (!product || !data) throw new Error("No usable nutrition label was found for this barcode. You can enter the label manually.");
  const name = product.product_name_en?.trim() || product.product_name?.trim();
  const calories = measured(data, "energy-kcal") ?? measured(data, "energy-kj", 1 / 4.184);
  if (!name || calories === undefined) throw new Error("This product is missing a name or calories. Use the package label to add it manually.");
  const printed = printedQuantity(product.quantity);
  const quantityUnit = product.product_quantity_unit?.toLowerCase() || printed?.unit;
  const unit = ["ml", "cl", "dl", "l"].includes(quantityUnit ?? "") ||
    product.serving_quantity_unit?.toLowerCase() === "ml" ? "ml" : "g";
  const portion = product.serving_quantity_unit?.toLowerCase() === unit && product.serving_quantity > 0
    ? Math.min(product.serving_quantity, 5000) : 100;
  const quantity = product.product_quantity_unit?.toLowerCase() === unit && product.product_quantity
    ? product.product_quantity : printed?.unit === unit ? printed.amount : undefined;
  const net = quantity >= 0.1 && quantity <= 5000 && !(product.serving_quantity > quantity) ? quantity : undefined;
  const servings = printedServings([product.serving_size ?? ""], unit).filter(fact =>
    !product.serving_quantity || (product.serving_quantity_unit?.toLowerCase() === unit && product.serving_quantity === fact.amount));
  const other: OtherNutrient[] = [];
  for (const [key, name, unit, factor] of [
    ["phosphorus", "Phosphorus", "mg", 1000], ["copper", "Copper", "mg", 1000],
    ["selenium", "Selenium", "µg", 1_000_000], ["iodine", "Iodine", "µg", 1_000_000],
    ["vitamin-a", "Vitamin A", "µg", 1_000_000], ["vitamin-e", "Vitamin E", "mg", 1000],
    ["vitamin-k", "Vitamin K", "µg", 1_000_000], ["vitamin-b1", "Vitamin B1", "mg", 1000],
    ["vitamin-b2", "Vitamin B2", "mg", 1000], ["vitamin-b6", "Vitamin B6", "mg", 1000],
    ["vitamin-b9", "Vitamin B9", "µg", 1_000_000], ["salt", "Salt", "g", 1],
    ["monounsaturated-fat", "Monounsaturated fat", "g", 1], ["polyunsaturated-fat", "Polyunsaturated fat", "g", 1],
  ] as const) {
    const value = measured(data, key, factor);
    if (value !== undefined) other.push({ name, unit, value });
  }
  // Open Food Facts normalises mass-based *_100g values to grams, regardless of the label unit.
  const nutrients: Nutrients = {
    calories, protein: measured(data, "proteins"), carbs: measured(data, "carbohydrates"),
    fat: measured(data, "fat"), fiber: measured(data, "fiber"), sugar: measured(data, "sugars"),
    saturatedFat: measured(data, "saturated-fat"), sodium: measured(data, "sodium", 1000),
    addedSugar: measured(data, "added-sugars"), transFat: measured(data, "trans-fat"), cholesterol: measured(data, "cholesterol", 1000),
    calcium: measured(data, "calcium", 1000), iron: measured(data, "iron", 1000),
    magnesium: measured(data, "magnesium", 1000), potassium: measured(data, "potassium", 1000),
    zinc: measured(data, "zinc", 1000), vitaminC: measured(data, "vitamin-c", 1000),
    vitaminB12: measured(data, "vitamin-b12", 1_000_000), vitaminD: measured(data, "vitamin-d", 1_000_000),
  };
  const brands = product.brands?.split(",").map(brand => brand.trim()).filter(brand => normalize(brand) !== normalize(name)).join(", ");
  const food = foodSchema.safeParse({
    id: `barcode-${code}`, name: [name, brands].filter(Boolean).join(" · ").slice(0, 100),
    category: "Packaged", aliases: product.brands && !normalize(name).startsWith(`${normalize(product.brands)} `)
      ? [`${product.brands} ${name}`.slice(0, 200)] : [], unit, portion, portionLabel: `${portion} ${unit}`,
    source: "barcode", sourceId: code, nutrients,
    pack: { version: 1, market: "IN", gtin: code, basis: 100, servings, ...(other.length && { other }),
      ...(net && servings.every(fact => fact.amount <= net) && { net }),
      servingSize: product.serving_quantity_unit?.toLowerCase() === unit && product.serving_quantity > 0 ? product.serving_quantity : undefined },
  });
  if (!food.success) throw new Error("This package label contains unsupported nutrition values.");
  return food.data;
}

export async function lookupBarcode(code: string, signal: AbortSignal) {
  if (!validBarcode(code)) throw new Error("Enter a valid EAN or UPC number from the package.");
  const fields = `product_name,product_name_en,brands,quantity,product_quantity,product_quantity_unit,serving_quantity_unit,serving_quantity,serving_size,nutriments,${photoFields}`;
  const response = await fetch(`https://world.openfoodfacts.org/api/v3/product/${code}?fields=${fields}`, {
    credentials: "omit", referrerPolicy: "no-referrer",
    headers: { "X-User-Agent": "CertainNutrition/1.0 (https://www.certain.fit/)" },
    signal,
  });
  if (response.status === 404) throw new Error("This barcode wasn't found. You can add the item from its package label instead.");
  if (!response.ok) throw new Error("Barcode lookup is temporarily unavailable. Try again or enter the label manually.");
  const data = await response.json();
  const food = productFood(code, data);
  rememberBarcodePhoto(code, data.product);
  return food;
}
