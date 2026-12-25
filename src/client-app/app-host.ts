import type { NutrientTotals } from "./nutrition/model";
import { usagePayload } from "../../lib/product-usage.js";

type NativeMessageBridge = { postMessage: (message: unknown) => void };
type FoodLibraryBridge = { postMessage: (batch: string) => Promise<string> };
export type FoodResolutionBridge = { postMessage: (message: {
  action: "resolve" | "status" | "report" | "meal"; payload: string;
}) => Promise<string> };
type MealInputBridge = { postMessage: (message: {
  action: "capabilities" | "preflight" | "dictate" | "scanLabel" | "finish" | "cancel";
  id?: string;
  text?: string;
  items?: string[];
  extract?: false;
  photo?: string;
}) => Promise<unknown> };
type NativeWindow = Window & {
  webkit?: { messageHandlers?: { certainDiary?: NativeMessageBridge; certainFoodLibrary?: FoodLibraryBridge;
    certainDiaryActivity?: FoodLibraryBridge;
    certainMealInput?: MealInputBridge; certainFoodResolution?: FoodResolutionBridge } };
  __certainMemberFeatures?: { mealFeedback: boolean; managedTargets: boolean; mealSheet?: boolean; coachingOffer?: boolean };
  __certainCoachNutritionPlan?: unknown;
  __certainPendingDiaryDestination?: DiaryDestination;
  __certainHomeMeal?: (request: HomeMealRequest) => HomeMealResult;
};

function getBridge(): NativeMessageBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as NativeWindow).webkit?.messageHandlers?.certainDiary;
}

export function foodLibraryBridge(): FoodLibraryBridge | undefined {
  if (typeof window === "undefined" || !getBridge()) return undefined;
  return (window as NativeWindow).webkit?.messageHandlers?.certainFoodLibrary;
}

export function diaryActivityBridge(): FoodLibraryBridge | undefined {
  if (typeof window === "undefined" || !getBridge()) return undefined;
  return (window as NativeWindow).webkit?.messageHandlers?.certainDiaryActivity;
}

function pilotMarker() {
  if (typeof window !== "undefined" && !isEmbeddedClient && window.location?.hostname === "127.0.0.1") {
    return document.querySelector<HTMLMetaElement>('meta[name="certain-food-pilot"]');
  }
}

export function pilotLunaDiagnostics() {
  return !getBridge() && pilotMarker()?.dataset.lunaDiagnostics === "local";
}

async function pilotRequest(action: string, body: string, signal: AbortSignal) {
  const response = await fetch(`/__food-pilot/${action}`, {
    method: "POST", credentials: "omit", redirect: "error", signal,
    headers: { "Content-Type": "application/json", "X-Certain-Pilot": "1",
      ...((action === "meal" || action === "resolve") && pilotLunaDiagnostics() && { "X-Certain-Luna-Diagnostics": "1" }) }, body,
  });
  if (!response.ok) throw new Error(`Local meal request failed (${response.status}).`);
  return response.text();
}

export const pilotFoodBridge: FoodResolutionBridge = {
  postMessage: ({ action, payload }) =>
    pilotRequest(action, action === "status" ? JSON.stringify(payload) : payload, AbortSignal.timeout(40000)),
};

const pendingMeals = new Map<string, AbortController>();
const pilotMealBridge: MealInputBridge = {
  async postMessage({ action, id, text, items }) {
    if (action === "capabilities") return { preflight: true, mealPlanner: true, dictate: false, scanLabel: false };
    if (action === "cancel") {
      pendingMeals.get(id)?.abort();
      return;
    }
    if (action !== "preflight" || !id) throw new Error("Unsupported local meal action.");
    const controller = new AbortController();
    pendingMeals.set(id, controller);
    try {
      return await pilotRequest("preflight", JSON.stringify({ text, items, extract: false }), controller.signal);
    } finally {
      pendingMeals.delete(id);
    }
  },
};

export function foodResolutionBridge(): FoodResolutionBridge | undefined {
  if (typeof window === "undefined") return;
  if (getBridge()) return (window as NativeWindow).webkit?.messageHandlers?.certainFoodResolution;
  if (pilotMarker()) return pilotFoodBridge;
}

export function mealInputBridge(): MealInputBridge | undefined {
  if (typeof window === "undefined") return;
  if (getBridge()) return (window as NativeWindow).webkit?.messageHandlers?.certainMealInput;
  if (pilotMarker()?.dataset.apple === "local") return pilotMealBridge;
}

export const isEmbeddedClient =
  typeof window !== "undefined" &&
  (new URLSearchParams(window.location.search).get("native") === "1" || Boolean(getBridge()));

export function openNativeDiary(day: string) {
  const bridge = getBridge();
  if (!isEmbeddedClient || !bridge) return false;
  bridge.postMessage({ action: "open", day });
  return true;
}

export type DiaryDestination = { day: string; mealID?: string; planVersion?: number };

export type HomeMealRequest = {
  day: string; mealID: string; planVersion: number; dietVersion?: number;
  action: "log" | "undo"; entryID: string;
};
export type HomeMealResult = { saved: true } | { saved: false; error: string };

export function listenForHomeMeals(save: (request: HomeMealRequest) => HomeMealResult) {
  if (!isEmbeddedClient || memberFeatures().mealSheet) return;
  const host = window as NativeWindow;
  host.__certainHomeMeal = request => {
    if (!getBridge() || memberFeatures().mealSheet || !request ||
        !["log", "undo"].includes(request.action) || typeof request.mealID !== "string" ||
        typeof request.entryID !== "string" || !/^[\da-f-]{36}$/i.test(request.entryID) ||
        !Number.isSafeInteger(request.planVersion)) {
      return { saved: false, error: "Reopen this meal in Nutrition." };
    }
    return save(request);
  };
  return () => { delete host.__certainHomeMeal; };
}

export function listenForDiaryDestination(open: (destination: DiaryDestination) => void) {
  function receive(event: Event) {
    const data: unknown = (event as CustomEvent).detail;
    if (!getBridge() || !data || typeof data !== "object" || !("day" in data) || typeof data.day !== "string") return;
    const mealID = "mealID" in data && typeof data.mealID === "string" ? data.mealID : undefined;
    const planVersion = "planVersion" in data && typeof data.planVersion === "number" ? data.planVersion : undefined;
    event.preventDefault();
    open({ day: data.day, mealID, planVersion });
  }
  window.addEventListener("certain:open-diary", receive);
  const host = window as NativeWindow;
  if (getBridge() && host.__certainPendingDiaryDestination) {
    const pending = host.__certainPendingDiaryDestination;
    delete host.__certainPendingDiaryDestination;
    open(pending);
  }
  return () => window.removeEventListener("certain:open-diary", receive);
}

export function publishNativeTargets(calories: number, protein: number) {
  if (isEmbeddedClient) getBridge()?.postMessage({ action: "targets", calories, protein });
}

export function nativePlan() {
  return typeof window === "undefined" ? undefined : (window as NativeWindow).__certainCoachNutritionPlan;
}

export function memberFeatures() {
  const features = typeof window === "undefined" ? undefined : (window as NativeWindow).__certainMemberFeatures;
  return {
    mealFeedback: Boolean(getBridge() && features?.mealFeedback),
    mealSheet: Boolean(getBridge() && features?.mealSheet),
    coachingOffer: Boolean(getBridge() && features?.coachingOffer === true && !features.mealSheet),
    managedTargets: Boolean(features?.managedTargets),
  };
}

export function coachingOfferAction(intent: "explore" | "hide") {
  if (memberFeatures().coachingOffer) getBridge()?.postMessage({ action: "coachingOffer", intent });
}

export function closeNativeMealSheet() {
  if (memberFeatures().mealSheet) getBridge()?.postMessage({ action: "closeHomeMeal" });
}

export function setDiarySheetVisible(visible: boolean) {
  if (isEmbeddedClient && !memberFeatures().mealSheet) {
    getBridge()?.postMessage({ action: "mealSheetVisibility", visible });
  }
}

export function openMealFeedback(day: string, mealID: string) {
  if (memberFeatures().mealFeedback) getBridge()?.postMessage({ action: "mealFeedback", day, mealID });
}

export type NativeDayNutritionSummary = NutrientTotals & {
  dayKey: string;
  entriesCount: number;
  offplanMeals?: number;
  loggedMealIDs?: string[];
  swappedMealIDs?: string[];
  mealEvidence?: { mealID: string; state: "logged" | "swapped"; planVersion?: number; dietVersion?: number }[];
};

export function publishNativeDailySummary(
  dayKey: string,
  caloriesLogged: number,
  proteinLogged: number,
  recentDays: NativeDayNutritionSummary[],
) {
  const bridge = getBridge();
  if (!isEmbeddedClient || !bridge) return;
  bridge.postMessage({
    action: "dailySummary",
    dayKey,
    caloriesLogged: Math.max(0, Math.round(caloriesLogged)),
    proteinLogged: Math.max(0, Math.round(proteinLogged)),
    recentDaysJson: JSON.stringify(recentDays),
  });
}

export function publishNativeCoachWeek(monday: string | null) {
  if (isEmbeddedClient) getBridge()?.postMessage({ action: "coachWeek", monday });
}

export function shareNativePlan(name: string, text: string) {
  const bridge = getBridge();
  if (!isEmbeddedClient || !bridge) return false;
  bridge.postMessage({ action: "share", name, text });
  return true;
}

export function publishNativeEvent(
  eventName: string,
  payload: Record<string, unknown> = {},
  entityType?: string,
  entityId?: string,
) {
  const bridge = getBridge();
  if (!isEmbeddedClient || !bridge) return;
  // The server records the event and its saved version in one transaction on new hosts.
  if (diaryActivityBridge() && ["nutrition.diary_food_added","nutrition.diary_food_edited",
    "nutrition.diary_food_removed","nutrition.offplan_swap_logged","nutrition.meal_completed",
    "nutrition.meal_uncompleted"].includes(eventName)) return;
  bridge.postMessage({
    action: "event",
    eventName,
    entityType: entityType ?? "nutrition_diary",
    entityId: entityId ?? null,
    payload,
  });
}

export type MealMethod = "describe" | "luna" | "dictation" | "recipe" | "scan" | "barcode" | "label" | "search" | "manual" | "planned" | "edit";
export type MealSurface = "diary" | "home_sheet" | "home_shortcut" | "programme";
export type MealFlow = { action_id: string; surface: MealSurface; method: MealMethod };
export type MealChange = MealFlow & { action: "log" | "edit" | "swap" | "replace" | "undo" | "remove"; parent_id?: string };
type WebSignal = "meal_logger_opened" | "meal_method" | "meal_result" | "meal_reviewed" | "meal_corrected" |
  "meal_discarded" | "meal_exited" | "meal_feedback" | "meal_detail" | "meal_requested" | "meal_saved" |
  "meal_removed" | "meal_failed" | "meal_confirmed" | "nutrition_section" | "nutrient_detail" | "shopping_item" |
  "shopping_share_requested" | "shopping_share_result" | "programme_action";
type WebObservation = {
  surface: MealSurface | "shopping" | "nutrition";
  action_id?: string;
  parent_id?: string;
  elapsed_ms?: number;
  method?: MealMethod;
  action?: MealChange["action"] | "open" | "check" | "uncheck" | "save" | "export" | "import" | "day" | "week" | "select";
  outcome?: "shared" | "copied" | "cancelled" | "failed" | "unavailable" | "invalid" | "no_result" | "matched" |
    "preview" | "ready" | "saved" | "confirmed" | "pending" | "denied" | "rejected" | "limited";
  section?: "shopping" | "diary" | "nutrients" | "ingredients" | "recipe";
};

export function observe(signal: WebSignal, fields: WebObservation) {
  if (!isEmbeddedClient || !getBridge()) return;
  const name = `usage.${signal}`;
  const script = typeof document !== "undefined" && document.querySelector('script[type="module"][src^="/assets/app-"]');
  const webBuild = script && /^\/assets\/app-([a-zA-Z0-9_-]{8})\.js$/.exec(script.getAttribute("src"))?.[1];
  const payload = usagePayload(name, { ...fields, schema: 1, producer: "web", web_build: webBuild,
    action_id: fields.action_id ?? crypto.randomUUID() });
  if (!payload) {
    console.warn("Invalid diary observation.");
    return;
  }
  try {
    publishNativeEvent(name, payload, "feature");
  } catch {
    console.warn("Diary observation could not reach the native queue.");
  }
}
