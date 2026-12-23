import { z } from "zod";
import { labelWords } from "../../../lib/food-label-search.js";
import { splitBrand, validBarcode } from "../../../lib/food-package.js";
import { lunaCategory } from "../../../lib/luna-nutrition.js";
import type { Food } from "./model";

// Front images from https://borges1896.com/in-en/products/pasta-india/.
// Match a complete variant, not just a pasta shape or a word in a recipe.
const pasta = new Map([
  ["spaghetti", "Spaghetti-Front-1-300x73.png"],
  ["farfalle", "Farfelle-Front-300x262.png"],
  ["fusilli", "DW-Fusilli-Front-300x262.png"],
  ["penne rigate", "Penne-Rigate-300x262.png"],
  ["whole wheat fusilli", "WW-Fusilli-Front-300x262.png"],
  ["whole wheat penne rigate", "Penne-Rigate-Front-300x262.png"],
  ["tricolor fusilli", "web_3D_PQ_F_PA_FS_TRI_BG_500G_FL_IND_SAP_8410179009889_ED3_1-300x262.png"],
  ["mini fusilli for kids", "web_3D_F_P_MFS_BG_350G_IND_ENG_1-300x262.png"],
  ["mini penne rigate for kids", "web_3D_F_P_MPR_BG_350G_IND_ENG_1-300x262.png"],
]);

function borgesImage(product: string) {
  const variant = product.replace(/\b(?:italian|pasta|raw|dry|uncooked)\b/g, " ")
    .replace(/\bdurum wheat(?: semolina)?\b/, " ").replace(/\btricolou?r\b/, "tricolor")
    .replace(/\s+/g, " ").trim();
  const file = pasta.get(variant);
  return file && `https://borges1896.com/app/uploads/${file}`;
}

const listing = z.object({
  code: z.string(), brands: z.union([z.string(), z.array(z.string())]).optional(),
  product_name: z.string().optional(), product_name_en: z.string().optional(),
  image_front_small_url: z.string().optional(), image_front_thumb_url: z.string().optional(),
});
type Listing = z.infer<typeof listing>;
const pageSize = 400;
const brandPage = z.object({ count: z.number(), hits: z.array(listing).max(pageSize) });
export const photoFields = "code,image_front_small_url,image_front_thumb_url";

function frontImage(product: Listing, code: string) {
  if (product.code !== code || !validBarcode(code)) return;
  for (const src of [product.image_front_small_url, product.image_front_thumb_url]) {
    const match = src?.match(/^https:\/\/images\.openfoodfacts\.org\/images\/products\/((?:\d{3}\/){3}\d{3,5}|\d{8})\/front(?:_[a-z]{2})?\.\d+\.(?:100|200)\.jpg$/);
    if (match && match[1].replace(/\//g, "").replace(/^0+/, "") === code.replace(/^0+/, "")) return src;
  }
}

function matchPhoto(products: Listing[], brand: string, product: string) {
  const matches = new Map<string, Listing>();
  for (const row of products) {
    const brands = Array.isArray(row.brands) ? row.brands : row.brands?.split(",");
    if (!brands?.some(value => labelWords(value.replace(/^xx:/, "")) === brand)) continue;
    const name = labelWords(row.product_name_en || row.product_name || "");
    if (name === product || name === `${brand} ${product}` || name === `${product} by ${brand}`) matches.set(row.code, row);
  }
  if (matches.size !== 1) return;
  const [row] = matches.values();
  return frontImage(row, row.code);
}

// Only public barcode or brand records are cached, never the member's description.
type Entry = { until: number; request: Promise<Listing[]> };
const cache = new Map<string, Entry>();
const hour = 60 * 60 * 1000;
function remember(key: string, entry: Entry) {
  if (!cache.has(key) && cache.size >= 64) cache.delete(cache.keys().next().value);
  cache.set(key, entry);
}

export function rememberBarcodePhoto(code: string, product: unknown) {
  const result = listing.safeParse(product);
  const rows = result.success && result.data.code === code ? [result.data] : [];
  remember(code, { until: Date.now() + (rows.length ? 24 * hour : hour), request: Promise.resolve(rows) });
}

async function readListings(url: string, barcode: boolean): Promise<Listing[]> {
  const response = await fetch(url, {
    credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: AbortSignal.timeout(6000),
    headers: { "X-User-Agent": "CertainNutrition/1.0 (https://www.certain.fit/)" },
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`Product catalogue HTTP ${response.status}`);
  const data = await response.json();
  if (barcode) return [listing.parse(data.product)];
  const page = brandPage.parse(data);
  // A truncated page cannot establish that a product is unique.
  return page.count === page.hits.length ? page.hits : [];
}

function listings(key: string, url: string, barcode: boolean) {
  const cached = cache.get(key);
  if (cached && cached.until > Date.now()) return cached.request;
  const entry: Entry = {
    until: Date.now() + 24 * hour,
    request: readListings(url, barcode).then(rows => {
      if (!rows.length) entry.until = Date.now() + hour;
      return rows;
    }).catch(error => {
      entry.until = Date.now() + 5 * 60_000;
      console.warn("Product photo unavailable; keeping the food icon.", error.name);
      return [];
    }),
  };
  remember(key, entry);
  return entry.request;
}

export async function productThumbnail(food: Food): Promise<string | undefined> {
  const code = food.source === "barcode" ? food.sourceId : food.pack?.gtin ?? food.catalog?.gtin;
  if (code && validBarcode(code)) {
    const [row] = await listings(code, `https://world.openfoodfacts.org/api/v3/product/${code}?fields=${photoFields}`, true);
    return row && frontImage(row, code);
  }
  if (food.category !== lunaCategory && food.catalog?.method !== "label_only" && food.discovery?.method !== "sourced") return;
  const name = labelWords(food.name);
  if (name.startsWith("borges ")) return borgesImage(name.slice(7));
  // Free-form "by <maker>" is valid for logging, not for sending to an external catalogue.
  if (name.includes(" by ")) return;
  const identity = splitBrand(name);
  if (!identity.brand) return;
  const brand = identity.brand.toLowerCase();
  const tag = brand.replace(/\b[a-z]/g, letter => letter.toUpperCase());
  const params = new URLSearchParams({ q: `brands:"xx:${tag}" AND countries:"en:india"`,
    fields: `brands,product_name,product_name_en,${photoFields}`, page_size: String(pageSize) });
  const products = await listings(brand, `https://search.openfoodfacts.org/search?${params}`, false);
  return matchPhoto(products, brand, identity.product);
}
