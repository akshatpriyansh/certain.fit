type NativeMessageBridge = { postMessage: (message: unknown) => void };
type NativeWindow = Window & {
  webkit?: { messageHandlers?: { certainDiary?: NativeMessageBridge } };
  __certainMemberFeatures?: { mealFeedback: boolean; managedTargets: boolean };
  __certainCoachNutritionPlan?: unknown;
};

function getBridge(): NativeMessageBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as NativeWindow).webkit?.messageHandlers?.certainDiary;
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
    managedTargets: Boolean(features?.managedTargets),
  };
}

export function openMealFeedback(day: string, mealID: string) {
  if (memberFeatures().mealFeedback) getBridge()?.postMessage({ action: "mealFeedback", day, mealID });
}

export type NativeDayNutritionSummary = {
  dayKey: string;
  calories: number;
  protein: number;
  entriesCount: number;
  offplanMeals?: number;
  loggedMealIDs?: string[];
  swappedMealIDs?: string[];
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
  bridge.postMessage({
    action: "event",
    eventName,
    entityType: entityType ?? "nutrition_diary",
    entityId: entityId ?? null,
    payload,
  });
}
