type NativeWindow = Window & { webkit?: { messageHandlers?: { certainDiary?: { postMessage: (message: unknown) => void } } } };
const bridge = (window as NativeWindow).webkit?.messageHandlers?.certainDiary;
export const isEmbeddedClient = Boolean(bridge) && new URLSearchParams(window.location.search).get("native") === "1";

export function openNativeDiary(day: string) {
  if (!isEmbeddedClient || !bridge) return false;
  bridge.postMessage({ action: "open", day });
  return true;
}

export function publishNativeTargets(calories: number, protein: number) {
  if (isEmbeddedClient) bridge?.postMessage({ action: "targets", calories, protein });
}

export type NativeDayNutritionSummary = {
  dayKey: string;
  calories: number;
  protein: number;
  entriesCount: number;
  offplanMeals?: number;
};

export function publishNativeDailySummary(
  dayKey: string,
  caloriesLogged: number,
  proteinLogged: number,
  recentDays: NativeDayNutritionSummary[],
) {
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
  if (isEmbeddedClient) bridge?.postMessage({ action: "coachWeek", monday });
}

export function shareNativePlan(name: string, text: string) {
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
  if (!isEmbeddedClient || !bridge) return;
  bridge.postMessage({
    action: "event",
    eventName,
    entityType: entityType ?? "nutrition_diary",
    entityId: entityId ?? null,
    payload,
  });
}
