import { z } from "zod";
import { isLookupName, mealTextRisk } from "../../../lib/meal-guard.js";
import { foodResolutionBridge, pilotFoodBridge } from "../app-host";
import { catalogRevision, refreshIfDue } from "./catalog-cache";
import { choiceLookup } from "./food-clarifications";
import { processedCheeseIdentity } from "./food-products";
import { productIdentity, matchesState, missingPackWeight, questions, type MealDraft, type MealLine } from "./meal-input";
import { typedFood } from "./meal-preflight";
import { packageIdentity, withPackageAmount } from "./pack-portions";
import { foodSchema, type Food } from "./model";

const itemSchema = z.object({
  key: z.string().uuid(), product: z.string().min(1).max(100), brand: z.string().min(1).max(100).optional(),
  market: z.literal("IN"), preparation: z.enum(["raw", "cooked", "as-sold"]), unit: z.enum(["g", "ml"]),
});
export type LookupItem = z.infer<typeof itemSchema>;
const receiptSchema = z.object({
  requestId: z.string().uuid(), revision: z.number().int().nonnegative().safe(), provider: z.enum(["openai", "google"]).nullish(),
  items: z.array(z.object({
    key: z.string().uuid(),
    status: z.enum(["matched", "choice", "estimate", "pending", "needs_permission", "not_found", "unavailable"]),
    food: foodSchema.optional(), choices: z.array(foodSchema).min(2).max(8).optional(),
  })).min(1).max(40),
});
type Receipt = z.infer<typeof receiptSchema>;
export type Consent = { requestId: string; provider: "openai" | "google" };
const ticketSchema = z.object({ requestId: z.string().uuid(), items: z.array(itemSchema).min(1).max(40),
  createdAt: z.number(), mealId: z.string().uuid().optional() });
type Ticket = z.infer<typeof ticketSchema>;
const storedSchema = z.object({ food: foodSchema, revision: z.number(), expiresAt: z.number() });
const identity = (item: LookupItem) => JSON.stringify([item.market, item.brand ?? "", item.product, item.preparation, item.unit]);

function itemFor(row: MealLine): LookupItem | undefined {
  // Do not turn an unparsed sentence, recipe or personal label into a remote search term.
  if (row.previewCalories !== undefined || row.food || row.unparsed || row.confirm || !row.phrase ||
      /[@/\\:]|\d{7}|\bdoctor\b/i.test(row.phrase) || mealTextRisk(row.phrase)) return;
  const pack = packageIdentity(row);
  if (pack) {
    if (!isLookupName(pack.brand) || !isLookupName(pack.product)) return;
    return { key: row.id, ...pack, unit: row.unit, market: "IN", preparation: "as-sold" };
  }
  if (row.clarification) {
    const choice = choiceLookup(row.clarification, row.unit);
    if (!choice || row.boneIn || !isLookupName(choice.product)) return;
    return { key: row.id, market: "IN", unit: row.unit, ...choice };
  }
  if (/[,@/\\:;?!]|\b(?:katori|tablespoons?|cups?)\b/i.test(row.label)) return;
  const cheese = processedCheeseIdentity(row.label);
  if (cheese && (!cheese.brand || row.unit !== "g" || row.state)) return;
  const { product, brand } = productIdentity(row);
  if (!isLookupName(product) || (brand && !isLookupName(brand))) return;
  return {
    key: row.id, product, ...(brand && { brand }),
    unit: row.unit, market: "IN", preparation: row.state === "before" ? "raw" : row.state === "after" ? "cooked" : "as-sold",
  };
}

function servingOnly(row: MealLine) {
  return missingPackWeight(row) && !!itemFor(row);
}

export function lookupItems(draft: MealDraft, permission?: string, portionsOnly = false): LookupItem[] {
  if (draft.localOnly || !draft.rows.length || draft.rows.length > 40 ||
      (draft.typedOnly && !draft.rows.every(typedFood)) ||
      draft.rows.some(r => questions(r).length && !(portionsOnly && servingOnly(r)))) return [];
  const misses = new Map<string, LookupItem>();
  for (const row of draft.rows) {
    if (portionsOnly && !servingOnly(row)) continue;
    if (permission ? row.lookup?.status !== "needs_permission" || row.lookup.requestId !== permission : !!row.lookup) continue;
    const item = itemFor(row);
    if (!item) continue;
    if (permission) item.key = row.lookup.key;
    if (!misses.has(identity(item))) misses.set(identity(item), item);
  }
  return [...misses.values()];
}

function compatible(item: LookupItem, food: Food) {
  if (food.unit !== item.unit || food.source !== "catalog" || food.portion !== 100) return false;
  if (food.discovery) return !food.catalog && food.discovery.preparation === item.preparation &&
    (food.discovery.method === "sourced") === !!item.brand &&
    food.name.toLowerCase() === [item.brand, item.product].filter(Boolean).join(" ").toLowerCase();
  if (!food.catalog) return false;
  if (item.brand && (food.catalog.method !== "label_only" || food.catalog.preparation !== item.preparation ||
    food.catalog.brand?.toLowerCase() !== item.brand.toLowerCase() ||
    food.catalog.product?.toLowerCase() !== item.product.toLowerCase())) return false;
  return matchesState({ state: item.preparation === "raw" ? "before" : item.preparation === "cooked" ? "after" : undefined }, food);
}

export function parseReceipt(raw: unknown, requestId: string, items: LookupItem[]): Receipt {
  const receipt = receiptSchema.parse(raw);
  if (receipt.requestId !== requestId || items.length !== receipt.items.length || receipt.items.some((line, i) => {
    if (line.key !== items[i].key) return true;
    if (line.status === "matched" || line.status === "estimate") {
      return !line.food || !compatible(items[i], line.food) || (line.status === "estimate") !== (line.food.discovery?.method === "estimate");
    }
    if (line.status === "choice") return !line.choices?.every(food => !food.discovery && compatible(items[i], food));
    return !!line.food || !!line.choices || (line.status === "needs_permission" && !receipt.provider);
  })) throw new Error("Invalid food lookup receipt.");
  return receipt;
}

export function mergeResolution(draft: MealDraft, items: LookupItem[], receipt: Receipt, cached = false): MealDraft {
  if (draft.localOnly) return draft;
  const valid = new Map<string, number>();
  items.forEach((item, i) => {
    const current = draft.rows.some(row => {
      if (row.id !== item.key && row.lookup?.key !== item.key) return false;
      const live = itemFor(row);
      return live && identity(live) === identity(item);
    });
    if (current) valid.set(identity(item), i);
  });
  if (!valid.size) return draft;
  const rows = draft.rows.map(row => {
    const item = itemFor(row);
    const index = item && valid.get(identity(item));
    if (index == null || (row.lookup && row.lookup.status !== "pending" && row.lookup.status !== "needs_permission")) return row;
    const result = receipt.items[index];
    if (result.food) return withPackageAmount({ ...row, food: result.food, accepted: false,
      lookup: { status: cached ? "cached" : "matched" } }, result.food);
    if (result.status === "estimate" || result.status === "matched") throw new Error("Food profile missing.");
    return { ...row, lookup: { status: result.status, requestId: receipt.requestId,
      key: result.key, provider: receipt.provider, choices: result.choices } };
  });
  return { ...draft, rows };
}

export function markLookup(draft: MealDraft, items: LookupItem[], status: "pending" | "declined" | "unavailable") {
  if (draft.localOnly) return draft;
  const keys = new Map(items.map(item => [identity(item), item.key]));
  const rows = draft.rows.map(row => {
    const item = itemFor(row);
    const key = item && keys.get(identity(item));
    if (status === "unavailable" && (row.lookup?.status !== "pending" || row.lookup.key !== key)) return row;
    return key ? { ...row, lookup: { status, key } } : row;
  });
  return { ...draft, rows };
}

// Each signed-in account already has its own native WKWebsiteDataStore. Never open this database in a standalone browser.
async function storage<T>(store: "profiles" | "tickets", mode: IDBTransactionMode, operation: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("certain-food-discoveries", 1);
    const timer = window.setTimeout(() => {
      request.onsuccess = () => request.result.close();
      reject(new Error("Food discovery storage did not open in time."));
    }, 2000);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("profiles");
      request.result.createObjectStore("tickets");
    };
    request.onsuccess = () => { window.clearTimeout(timer); resolve(request.result); };
    request.onerror = () => { window.clearTimeout(timer); reject(request.error); };
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = operation(tx.objectStore(store));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error("Could not update food lookup storage."));
    });
  } finally { db.close(); }
}

async function cachedFood(item: LookupItem) {
  const value = await storage("profiles", "readonly", store => store.get(identity(item)));
  if (!value) return;
  const parsed = storedSchema.safeParse(value);
  if (!parsed.success) {
    console.warn("Removing an invalid food discovery.");
    await storage("profiles", "readwrite", store => store.delete(identity(item)));
    return;
  }
  const entry = parsed.data;
  if (entry.expiresAt <= Date.now() || entry.revision < catalogRevision() ||
      !compatible(item, entry.food)) {
    await storage("profiles", "readwrite", store => store.delete(identity(item)));
    return;
  }
  return entry.food;
}

const running = new Set<string>();
async function receive(ticket: Ticket, send: boolean, update?: (items: LookupItem[], receipt: Receipt) => void, consent?: Consent) {
  const { requestId, items } = ticket;
  if (running.has(requestId)) return;
  running.add(requestId);
  try {
    for (let attempt = 0; attempt < 12; attempt++) {
      const host = foodResolutionBridge();
      if (!host) throw new Error("Food lookup unavailable.");
      const submit = send && !attempt;
      const json = await host.postMessage(submit ? { action: "resolve", payload: JSON.stringify({ requestId, items, consent, mealId: ticket.mealId }) } :
        { action: "status", payload: requestId });
      const receipt = parseReceipt(JSON.parse(json), requestId, items);
      if (!foodResolutionBridge()) throw new Error("Food lookup connection closed.");
      update?.(items, receipt);
      refreshIfDue(receipt.revision);
      if (host !== pilotFoodBridge) await Promise.all(receipt.items.map(async (line, i) => {
        if (!line.food) return;
        const discovery = line.food.discovery;
        // A durable OpenAI estimate can be older than its new, account-local receipt.
        const expiresAt = !discovery ? Date.now() + 900000 : discovery.method === "sourced" ?
          discovery.checkedAt + 30 * 86400000 : (discovery.provider === "openai" ? Date.now() : discovery.checkedAt) + 7 * 86400000;
        await storage("profiles", "readwrite", store => store.put({ food: line.food, revision: receipt.revision, expiresAt }, identity(items[i])));
      }));
      if (receipt.items.every(line => line.status !== "pending")) {
        if (host !== pilotFoodBridge) await storage("tickets", "readwrite", store => store.delete(requestId));
        return;
      }
      await new Promise(resolve => window.setTimeout(resolve, Math.min(4000, 450 * 2 ** attempt)));
    }
    throw new Error("Food lookup is taking longer than expected.");
  } finally { running.delete(requestId); }
}

export async function resolveMisses(items: LookupItem[], update: (items: LookupItem[], receipt: Receipt, cached?: boolean) => void,
  consent: Consent | undefined, active: () => boolean, mealId?: string) {
  const host = foodResolutionBridge();
  if (!items.length) return;
  if (!host) throw new Error("Food lookup unavailable.");
  const requestId = crypto.randomUUID();
  if (host === pilotFoodBridge) {
    if (!active()) throw new Error("The draft changed before lookup.");
    return receive({ requestId, items, createdAt: Date.now(), mealId }, true, update, consent);
  }
  const missing: LookupItem[] = [];
  const cached = await Promise.all(items.map(cachedFood));
  items.forEach((item, index) => {
    const food = cached[index];
    if (food) update([item], { requestId, revision: catalogRevision(), items: [{ key: item.key, food,
      status: food.discovery?.method === "estimate" ? "estimate" : "matched" }] }, true);
    else missing.push(item);
  });
  if (!missing.length) return;
  if (!navigator.onLine || !active()) throw new Error("Food lookup is no longer available.");
  const ticket = { requestId, items: missing, createdAt: Date.now(), ...(mealId && { mealId }) };
  await storage("tickets", "readwrite", store => store.put(ticket, requestId));
  if (!active()) {
    await storage("tickets", "readwrite", store => store.delete(requestId));
    throw new Error("The draft changed before lookup.");
  }
  await receive(ticket, true, update, consent);
}

export async function resumeDiscoveries() {
  const host = foodResolutionBridge();
  if (!host || host === pilotFoodBridge || !navigator.onLine || document.hidden) return;
  const saved = await storage("tickets", "readonly", store => store.getAll());
  for (const value of saved) {
    const ticket = ticketSchema.parse(value);
    if (Date.now() - ticket.createdAt > 86400000) await storage("tickets", "readwrite", store => store.delete(ticket.requestId));
    else await receive(ticket, false).catch(() => console.warn("A previous food lookup could not be confirmed."));
  }
}

export async function reportMatch(row: MealLine) {
  const host = foodResolutionBridge();
  const item = itemFor({ ...row, food: undefined });
  if (!host || !item || !row.food?.discovery) throw new Error("Food lookup unavailable.");
  const response = await host.postMessage({ action: "report", payload: JSON.stringify({ foodId: row.food.id }) });
  z.object({ reported: z.literal(true) }).parse(JSON.parse(response));
  if (host !== pilotFoodBridge) await storage("profiles", "readwrite", store => store.delete(identity(item)));
}
