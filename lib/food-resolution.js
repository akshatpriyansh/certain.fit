import { createHash } from "node:crypto";
import { z } from "zod";
import { food } from "./food-library.js";
import { lookupProduct, packageLabel } from "./food-package.js";
import { isLookupName } from "./meal-guard.js";

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const normalize = text => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
const productName = z.string().trim().min(1).max(100)
  .regex(/^[\p{L}\p{M}\p{N} .%'’()+-]+$/u).regex(/\p{L}/u)
  .refine(value => !/\d\s*(g|gm|grams?|kg|ml|calories|kcal)\b|\b(?:i ate|i had|my|weighed|breakfast|lunch|dinner|and|with)\b|https?:|\d{7}/i.test(value));
const key = z.string().regex(/^[\w-]{1,64}$/);
const item = z.object({
  key, market: z.literal("IN"),
  product: productName.refine(isLookupName), brand: productName.refine(isLookupName).optional(),
  unit: z.enum(["g", "ml"]), preparation: z.enum(["raw", "cooked", "as-sold"]),
}).strict().refine(value => value.preparation !== "as-sold" ||
  !/^(?:rice|chawal|rajma|chana|egg|chicken|chicken breast|mutton|goat|lentils|pasta|(?:moong |masoor |chana |toor )?dal)$/.test(normalize(value.product)));
const providerName = z.enum(["openai", "google"]);
const uuid = z.string().uuid();
const request = z.object({
  requestId: uuid, items: z.array(item).min(1).max(40),
  mealId: uuid.optional(),
  consent: z.object({ requestId: uuid, provider: providerName }).strict().optional(),
}).strict();
const result = z.object({
  key,
  status: z.enum(["matched", "choice", "estimate", "needs_permission", "pending", "not_found", "unavailable"]),
  food: food.optional(), choices: z.array(food).min(2).max(8).optional(),
}).strict().refine(row => {
  if (row.status === "choice") return !!row.choices && !row.food;
  if (row.status === "matched" || row.status === "estimate") {
    return !!row.food && !row.choices && (row.status === "estimate") === (row.food.discovery?.method === "estimate");
  }
  return !row.food && !row.choices;
});
const receipt = z.object({
  requestId: uuid, revision: z.number().int().nonnegative().safe(), provider: providerName.nullish(),
  items: z.array(result).min(1).max(40),
}).strict();

export function foodIdentity({ market, brand, product, preparation, unit }) {
  return JSON.stringify([market, normalize(brand ?? ""), normalize(product), preparation, unit]);
}

const reviewed = z.object({
  product: productName, brand: productName, market: z.literal("IN"), unit: z.literal("g"),
  preparation: z.enum(["raw", "cooked", "as-sold"]), approvedForReuse: z.literal(true),
  checkedOn: z.string().date(), url: z.string().max(512).url().startsWith("https://"),
  nutrients: food.shape.nutrients.required({ protein: true, fat: true, carbs: true }),
  pack: packageLabel.optional(),
}).strict();
const packageId = (identity, pack) => digestOf(identity + (pack?.gtin ? `:gtin:${pack.gtin}` :
  pack?.net ? `:net:${pack.net}` : "")).slice(0, 32);
const digestOf = value => createHash("sha256").update(value).digest("hex");
export function reviewPackage(input, domains) {
  const label = reviewed.parse(input);
  const { brand, product, preparation, nutrients } = label;
  const source = new URL(label.url);
  const { calories, protein, carbs, fat } = nutrients;
  if (!domains.includes(source.hostname) || source.username || source.password || source.port ||
      brand.length > 80 || protein + carbs + fat > 102 || calories > 950 ||
      Math.abs(calories - 4 * (protein + carbs) - 9 * fat) > Math.max(15, calories * .25)) fail("Check this package and source.");
  const id = packageId(foodIdentity(label), label.pack);
  const row = { id: `product-${id}`, name: `${brand} · ${product}`, category: "Packaged", aliases: [], nutrients,
    ...(label.pack && { pack: label.pack }),
    catalog: { kind: "ingredient", method: "label_only", preparation, carbBasis: "total", reference: `maker:${id}`,
      brand, product, sourceUrl: label.url, ...(label.pack?.gtin && { gtin: label.pack.gtin }), note: `Package checked ${label.checkedOn}` } };
  return publication(row, digestOf(JSON.stringify(row)));
}

export function foodBatch(body) {
  const parsed = request.safeParse(body);
  if (!parsed.success) fail("Invalid food lookup. Send only food identities and units.");
  const { requestId, consent, mealId } = parsed.data;
  const items = parsed.data.items.map(value => {
    // Older clients can send the entire package name in the product field.
    const name = normalize(value.product);
    const named = value.brand ? undefined : lookupProduct(name, value.preparation === "as-sold" && value.unit === "g");
    const product = named && (named.brand || named.product !== name) ? { ...value, ...named } : value;
    if (named?.brand && !item.safeParse(product).success) fail("Invalid branded food lookup.");
    return { ...product, identity: foodIdentity(product) };
  });
  if (new Set(items.map(i => i.key)).size !== items.length || new Set(items.map(i => i.identity)).size !== items.length) {
    fail("Combine duplicate lookup identities and use unique keys.");
  }
  return { requestId, items, consent, mealId };
}

// Called only by the offline publisher. The mobile API never accepts a profile for publication.
export function publication(row, digest) {
  const { kind, ...catalog } = row.catalog;
  const profile = food.parse({ ...row, catalog: { ...catalog, revision: digest }, source: "catalog", unit: "g",
    portion: 100, portionLabel: "100 g" });
  if (catalog.sourceUrl && catalog.method === "label_only" && catalog.brand && catalog.product) {
    const identity = foodIdentity({ market: "IN", brand: catalog.brand, product: catalog.product, preparation: catalog.preparation, unit: "g" });
    if (kind !== "ingredient" || profile.discovery || !["raw", "cooked", "as-sold"].includes(catalog.preparation) ||
        catalog.carbBasis !== "total" || profile.id !== `product-${packageId(identity, profile.pack)}` ||
        (profile.pack?.gtin && profile.pack.gtin !== catalog.gtin) ||
        ["protein", "carbs", "fat"].some(k => profile.nutrients[k] == null)) fail("Invalid reviewed package.");
    return { id: profile.id, profile, identities: [identity] };
  }
  if (kind !== "ingredient" || profile.discovery || profile.pack || !["raw", "dry", "as-sold", "cooked", "boiled"].includes(catalog.preparation) ||
      catalog.method === "recipe_estimate" || ["protein", "carbs", "fat"].some(k => profile.nutrients[k] == null) ||
      (["cooked", "boiled"].includes(catalog.preparation) &&
        (catalog.method !== "reference" || catalog.carbBasis !== "total" || !/^usda:\d+$/.test(catalog.reference)))) {
    fail("Only reviewed ingredients may be published.");
  }
  const state = ["cooked", "boiled"].includes(catalog.preparation) ? "cooked" :
    ["raw", "dry"].includes(catalog.preparation) ? "raw" : "as-sold";
  const names = catalog.method === "label_only" ? [row.name] : [row.name, ...row.aliases];
  const identities = new Set();
  for (const label of names) {
    const product = normalize(label).replace(/\b(?:raw|dry(?! heat)|uncooked|cooked|boiled|steamed)\b/g, " ").trim();
    if (!product || /^(?:oil|dal|meat|vegetable|flour|chicken)$/.test(product)) continue;
    const identity = { market: "IN", product, preparation: state, unit: "g" };
    identities.add(foodIdentity(identity));
    if (state === "raw" && !/\b(rice|chawal|rajma|chana|egg|chicken|mutton|goat|pasta|lentils|dal)\b|चावल|दाल/.test(product)) {
      identities.add(foodIdentity({ ...identity, preparation: "as-sold" }));
    }
  }
  return { id: profile.id, profile, identities: [...identities].sort() };
}

export function publicProjection({ profiles, revision }) {
  if (!Number.isSafeInteger(revision) || revision <= 0 || !Array.isArray(profiles) ||
      !profiles.length || profiles.length > 10000 || new Set(profiles.map(f => f.id)).size !== profiles.length) {
    fail("Incomplete catalogue snapshot.");
  }
  return profiles.map(value => {
    const profile = food.parse(value);
    if (!profile.catalog || profile.discovery || profile.source !== "catalog" || profile.unit !== "g" || profile.portion !== 100) {
      fail("Invalid public food profile.");
    }
    const { id, name, category, aliases, nutrients } = profile;
    const { revision: digest, ...info } = profile.catalog;
    const row = { id, name, category, aliases, nutrients, ...(profile.pack && { pack: profile.pack }), catalog: { kind: "ingredient", ...info } };
    publication(row, digest);
    return row;
  });
}

export async function resolutionRequest(rest, owner, method, route, body, service, requireMeal = false) {
  const rpc = (name, params) => rest(`rpc/${name}`, { method: "POST", body: { owner_id: owner, ...params } });
  if (route === "foods/report") {
    if (method !== "POST") fail("Use POST.", 405);
    const parsed = z.object({ foodId: uuid }).strict().safeParse(body);
    if (!parsed.success) fail("Invalid discovery.");
    if (!await rpc("reject_food_discovery", { food_id: parsed.data.foodId })) fail("Discovery not found.", 404);
    return { reported: true };
  }
  let response, id, items;
  if (route === "foods/resolve") {
    if (method !== "POST") fail("Use POST.", 405);
    const batch = foodBatch(body);
    if (batch.consent && batch.consent.provider !== service?.name) fail("Lookup provider changed. Ask again.", 409);
    id = batch.requestId;
    items = batch.items;
    const packages = service?.name === "openai" && service.domains?.length &&
      items.some(item => item.brand && item.preparation === "as-sold");
    response = await rpc(requireMeal ? "request_meal_foods" : packages ? "request_package_resolution" : "request_food_resolution", {
      batch_id: id, products: items, permission_id: batch.consent?.requestId ?? null, service,
      ...(requireMeal && { flow_id: batch.mealId ?? null, packages: Boolean(packages) }),
    });
  } else {
    if (method !== "GET") fail("Use GET.", 405);
    id = route.slice("foods/resolutions/".length);
    if (!uuid.safeParse(id).success) fail("Invalid request ID.");
    response = await rpc("food_resolution_status", { batch_id: id });
  }
  if (!response) fail("Lookup not found.", 404);
  if (response.conflict) fail("This request or permission is no longer valid.", 409);
  const parsed = receipt.safeParse(response);
  if (!parsed.success || parsed.data.requestId !== id.toLowerCase() ||
      new Set(parsed.data.items.map(i => i.key)).size !== parsed.data.items.length ||
      (items && (items.length !== parsed.data.items.length ||
        items.some((i, n) => i.key !== parsed.data.items[n].key || (parsed.data.items[n].food && parsed.data.items[n].food.unit !== i.unit))))) {
    fail("Incomplete food lookup receipt.", 502);
  }
  return parsed.data;
}
