import { z } from "zod";
import { catalogItemSchema, preparedIngredientSchema, type Food } from "./model";

const manifestSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]), scope: z.literal("ingredients"), basisGrams: z.literal(100),
  count: z.number().int().positive().max(10000), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.number().int().positive().safe().optional(),
});
const savedSchema = manifestSchema.extend({ checkedAt: z.number().finite(), bytes: z.instanceof(ArrayBuffer) });
type Manifest = z.infer<typeof manifestSchema>;
type Saved = z.infer<typeof savedSchema>;
type Catalog = { saved: Saved; foods: Food[] };
const refreshInterval = 15 * 60 * 1000;
const cacheKey = "ingredients-v2";
const listeners = new Set<(foods: Food[]) => void>();
let active: Catalog | undefined;
let loading: Promise<Food[]> | undefined;
let refreshing: Promise<void> | undefined;
let retryAfter = 0;

// Only public food data belongs here. A single transaction replaces the entire previous release.
async function cache(write?: Saved, key = cacheKey): Promise<unknown> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("certain-public-foods", 1);
    const timeout = setTimeout(() => {
      request.onsuccess = () => request.result.close();
      reject(new Error("Food cache did not open in time."));
    }, 2000);
    request.onupgradeneeded = () => request.result.createObjectStore("releases");
    request.onsuccess = () => {
      clearTimeout(timeout);
      resolve(request.result);
    };
    request.onerror = () => { clearTimeout(timeout); reject(request.error); };
  });
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction("releases", write ? "readwrite" : "readonly");
      const store = tx.objectStore("releases");
      const request = write ? store.put(write, key) : store.get(key);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error("Food cache update interrupted."));
    });
  } finally {
    db.close();
  }
}

export async function decodeCatalog(manifest: Manifest, bytes: ArrayBuffer): Promise<Food[]> {
  manifestSchema.parse(manifest);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  if (digest !== manifest.sha256) throw new Error("Food catalogue checksum mismatch.");
  const rows: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(rows) || rows.length !== manifest.count) throw new Error("Incomplete food catalogue.");
  const ids = new Set<string>();
  const foods: Food[] = [];
  let start = performance.now();
  for (const row of rows) {
    const cooked = ["cooked", "boiled"].includes(row?.catalog?.preparation);
    const food = manifest.schemaVersion === 2 && cooked ? preparedIngredientSchema.parse(row) : catalogItemSchema.parse(row);
    if (ids.has(food.id)) throw new Error("Duplicate food in catalogue.");
    ids.add(food.id);
    foods.push({
      ...food, unit: "g", portion: 100, portionLabel: "100 g", source: "catalog",
      catalog: { ...food.catalog, revision: digest },
    });
    // Avoid a long validation task on older phones while the diary is rendering.
    if (foods.length % 50 === 0 && performance.now() - start > 6) {
      await new Promise(resolve => setTimeout(resolve, 0));
      start = performance.now();
    }
  }
  return foods;
}

async function download(previous?: Catalog): Promise<Catalog> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch("/foods/v2/catalog.json", { signal: controller.signal, cache: "no-cache" });
    if (!response.ok) throw new Error(`Food manifest unavailable (${response.status}).`);
    const manifest = manifestSchema.parse(await response.json());
    if (manifest.schemaVersion !== 2 || (manifest.revision ?? 0) < (previous?.saved.revision ?? 0)) {
      throw new Error("Unexpected food catalogue version.");
    }
    let foods: Food[], bytes: ArrayBuffer;
    if (previous && manifest.sha256 === previous.saved.sha256 && manifest.count === previous.foods.length) {
      foods = previous.foods;
      bytes = previous.saved.bytes;
    } else {
      const payload = await fetch(`/foods/v2/india-${manifest.sha256}.json`, { signal: controller.signal });
      if (!payload.ok) throw new Error(`Food catalogue unavailable (${payload.status}).`);
      bytes = await payload.arrayBuffer();
      foods = await decodeCatalog(manifest, bytes);
    }
    const saved = { ...manifest, bytes, checkedAt: Date.now() };
    await cache(saved).catch(error => console.warn("Food catalogue available for this session only.", error));
    return { foods, saved };
  } finally {
    clearTimeout(timeout);
  }
}

function isFresh(saved: Saved) {
  const age = Date.now() - saved.checkedAt;
  return saved.schemaVersion === 2 && age >= 0 && age < refreshInterval;
}

async function restore(freshOnly = false): Promise<Catalog | undefined> {
  try {
    const record = await cache() ?? (freshOnly ? undefined : await cache(undefined, "ingredients"));
    if (record === undefined) return;
    const saved = savedSchema.parse(record);
    if (freshOnly && !isFresh(saved)) return;
    return { saved, foods: await decodeCatalog(saved, saved.bytes) };
  } catch (error) {
    console.warn("Food cache unavailable or unreadable; requesting a fresh catalogue.", error);
  }
}

async function update(previous?: Catalog, revision = 0) {
  if (!navigator.locks) return download(previous);
  // The Home sheet and Nutrition tab share storage but have separate JS runtimes.
  const waiting = new AbortController();
  const timeout = setTimeout(() => waiting.abort(), 5000);
  try {
    return await navigator.locks.request("certain-public-foods:update", { signal: waiting.signal }, async () => {
      clearTimeout(timeout);
      const saved = await restore(true);
      return saved && (saved.saved.revision ?? 0) >= revision ? saved : download(previous);
    });
  } catch (error) {
    if (!waiting.signal.aborted) throw error;
    // A parked WebView can suspend while holding a lock.
    return download(previous);
  } finally {
    clearTimeout(timeout);
  }
}

export function catalogRevision() {
  return active?.saved.revision ?? 0;
}

export function refreshIfDue(revision = 0) {
  if (!active || refreshing || Date.now() < retryAfter || navigator.onLine === false ||
      (isFresh(active.saved) && revision <= catalogRevision())) return;
  refreshing = update(active, revision).then(next => {
    const changed = active?.foods !== next.foods;
    active = next;
    if (revision > catalogRevision()) retryAfter = Date.now() + 60_000;
    if (changed) listeners.forEach(listener => listener(next.foods));
  }).catch(error => {
    retryAfter = Date.now() + 60_000;
    console.warn("Keeping the saved food catalogue; update failed.", error);
  }).finally(() => { refreshing = undefined; });
}

async function start(): Promise<Food[]> {
  active = await restore() ?? await update();
  refreshIfDue();
  return active.foods;
}

export function loadCatalog(): Promise<Food[]> {
  if (active) {
    refreshIfDue();
    return Promise.resolve(active.foods);
  }
  loading ??= start().finally(() => { loading = undefined; });
  return loading;
}

export function watchCatalog(listener: (foods: Food[]) => void) {
  listeners.add(listener);
  const check = () => { if (!document.hidden) refreshIfDue(); };
  document.addEventListener("visibilitychange", check);
  window.addEventListener("online", check);
  return () => {
    listeners.delete(listener);
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("online", check);
  };
}
