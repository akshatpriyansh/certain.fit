import { Parser } from "htmlparser2";
import { approvedImage, labelWords, matchesTitle } from "./food-label-search.js";

const maxBytes = 1_500_000;

const fieldNames = new Map(Object.entries({
  energy: "calories", "total fat": "fat", "total carbohydrates": "carbs", carbohydrate: "carbs",
  "total carbohydrate": "carbs", "saturated fat": "saturatedFat", "trans fat": "transFat",
  "dietary fibre": "fiber", "dietary fiber": "fiber", "total sugars": "sugar", "total sugar": "sugar",
  "added sugars": "addedSugar", "added sugar": "addedSugar", "serving size": "servingSize",
  "vitamin c": "vitaminC", "vitamin a": "vitaminA", "vitamin d": "vitaminD", "vitamin b12": "vitaminB12",
}));
const units = { calories: "kcal", cholesterol: "mg", calcium: "mg", sodium: "mg", iron: "mg",
  magnesium: "mg", potassium: "mg", zinc: "mg", vitaminC: "mg", vitaminA: "µg", vitaminD: "µg", vitaminB12: "µg", folate: "µg" };

function addFact(facts, name, value) {
  const cell = typeof value === "string" && value.trim().match(/^(\d+(?:\.\d+)?)\s*(kcal|mg|g|ml|µg|μg)$/i);
  if (!cell) return;
  const label = labelWords(name);
  const key = `${fieldNames.get(label) ?? label}:${cell[2].toLowerCase().replace("μ", "µ")}`;
  const number = Number(cell[1]);
  facts.set(key, facts.has(key) && facts.get(key) !== number ? null : number);
}

export function confirmsFact(facts, key, value, unit = units[key] ?? "g") {
  const reference = facts.get(`${key}:${unit}`);
  return reference != null && Math.abs(reference - value) < 0.0001;
}

function structuredPanel(metadata, page, { brand, product, unit }) {
  const items = Array.isArray(metadata) ? metadata : metadata?.["@graph"] ?? [metadata];
  if (!Array.isArray(items)) return;
  const matches = items.filter(item => item?.["@type"] === "Product" && typeof item.name === "string" &&
    matchesTitle(item.name, brand, product) && (!item.url || item.url === page.href));
  if (matches.length !== 1) return;
  const { image, nutrition } = matches[0];
  if (labelWords(String(nutrition?.servingSize)).replace(/ /g, "") !== `100${unit}`) return;
  const facts = new Map();
  for (const [name, value] of Object.entries(nutrition)) {
    if (name === "servingSize") continue;
    addFact(facts, name.replace(/Content$/, "").replace(/[A-Z]/g, c => ` ${c}`), value);
  }
  const images = (Array.isArray(image) ? image : [image]).map(item => typeof item === "string" ? item : item?.url);
  return { images, facts };
}

// Read only the selected SKU's JSON. The rest of the page includes different products and pack sizes.
function blinkitPanel(state, page, { brand, unit }) {
  const data = state?.ui?.pdp?.bffPdp?.bffData;
  const sku = data?.tracking?.le_meta?.custom_data?.seo;
  const id = page.pathname.match(/\/prid\/(\d+)\/?$/)?.[1];
  if (!id || String(data?.productId) !== id || String(sku?.id) !== id ||
      typeof sku.brand !== "string" || labelWords(sku.brand) !== labelWords(brand) || !Array.isArray(sku.attributes)) return;
  const facts = new Map();
  for (const row of sku.attributes) {
    if (typeof row?.name !== "string" || typeof row.value !== "string") continue;
    const column = row.name.match(/^(.+) per 100\s*(g|ml)$/i);
    if (column?.[2].toLowerCase() === unit) addFact(facts, column[1], row.value);
    if (row.name === "Nutrition Information") {
      const [heading, ...lines] = row.value.split("\n");
      if (labelWords(heading).replace(/ /g, "") !== `per100${unit}`) continue;
      for (const line of lines) {
        const [name, value] = line.split(":");
        addFact(facts, name, value);
      }
    }
  }
  return { facts, images: Array.isArray(sku.images) ? sku.images : [] };
}

// A page without independent energy and macros cannot corroborate a photo read.
export async function retailerPanel(evidence, product, send, signal) {
  const page = new URL(evidence.url);
  const response = await send(page.href, {
    method: "GET", credentials: "omit", redirect: "error", headers: { Accept: "text/html" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
  });
  const type = response.headers.get("content-type");
  if (!response.ok || !response.body || (type && !/^text\/html\b/i.test(type)) ||
      Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    return { status: response.status === 429 || response.status >= 500 ? "unavailable" : "not_found" };
  }
  const blinkit = page.hostname === "blinkit.com";
  const panels = [];
  let json;
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (tag === "script" && (blinkit ? !attrs.src : attrs.type === "application/ld+json")) json = "";
    },
    ontext(text) {
      if (json !== undefined) json += text;
    },
    onclosetag(tag) {
      if (tag !== "script" || json === undefined) return;
      const raw = blinkit ? json.match(/window\.grofers\.PRELOADED_STATE\s*=\s*(\{.*?\})\s*;(?:\s*window\.grofers\.|\s*$)/s)?.[1] : json;
      json = undefined;
      if (!raw) return;
      let data;
      try {
        data = JSON.parse(raw);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        console.warn("Ignoring malformed product gallery metadata.");
        return;
      }
      const panel = blinkit ? blinkitPanel(data, page, product) : structuredPanel(data, page, product);
      if (panel) panels.push(panel);
    },
  });
  let bytes = 0, prefix = "";
  let html = !!type;
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) return { status: "not_found" };
    const text = decoder.decode(chunk, { stream: true });
    if (html) parser.write(text);
    else {
      prefix += text;
      if (!/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(prefix)) {
        if (prefix.length > 128) return { status: "not_found" };
        continue;
      }
      html = true;
      parser.write(prefix);
      prefix = "";
    }
  }
  parser.end(decoder.decode());
  if (panels.length !== 1) return { status: "not_found" };
  const { facts, images } = panels[0];
  if (["calories:kcal", "protein:g", "carbs:g", "fat:g"].some(key => facts.get(key) == null)) return { status: "not_found" };
  const gallery = images.filter(image => approvedImage(image, page));
  const candidates = [...new Set(gallery.length ? gallery : evidence.images)].slice(0, 3);
  if (!candidates.length) return { status: "not_found" };
  return { url: page.href, facts, images: candidates };
}
