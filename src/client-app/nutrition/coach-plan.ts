import { daysFrom, isDayKey, mealSlots, sumNutrients, youtubeVideoId, type Diary, type DiaryEntry, type MealSlot, type Nutrients } from "./model";
import type { NativeDayNutritionSummary } from "../app-host";

export type CoachMealLink = {
  label: string;
  url: string;
  thumbnail_url?: string | null;
};

export type CoachMealComponent = {
  name: string;
  amount: number;
  unit: string;
  state?: string | null;
  role?: string | null;
  note?: string | null;
  display: string;
  kcal?: number | null;
  protein_g?: number | null;
  carbs_g?: number | null;
  fat_g?: number | null;
};

export type CoachMealItem = {
  name: string;
  kind: string;
  amount: number;
  unit: string;
  state?: string | null;
  display: string;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g?: number | null;
  prep_minutes?: number | null;
  difficulty?: string | null;
  diet_type?: string | null;
  instructions?: string | null;
  components?: CoachMealComponent[] | null;
};

export type CoachMacroTotals = {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g?: number | null;
};

export type CoachPlanMeal = {
  meal_id: string;
  dietVersion?: number;
  planVersion?: number;
  slot: MealSlot;
  name: string;
  time?: string | null;
  totals: CoachMacroTotals;
  items?: CoachMealItem[] | null;
  portions?: string[] | null;
  nutrition?: string | null;
  micronutrients?: string[] | null;
  micronutrients_map?: Record<string, number | null> | null;
  links: CoachMealLink[];
};

export type CoachScheduledDay = {
  date: string;
  day_index: number;
  weekday: string;
  label: string;
  template_index?: number | null;
  template_name?: string | null;
  template_count?: number | null;
  is_repeated?: boolean;
  totals: CoachMacroTotals;
  meals: CoachPlanMeal[];
};

export type CoachNutritionEnvelope = {
  version?: number;
  dietVersion?: number;
  planTitle: string;
  startDate: string;
  endDate: string;
  repeats: boolean;
  mealsText?: string | null;
  notesText?: string | null;
  templateCount: number;
  templateDays: Array<{
    template_index: number;
    name: string;
    totals: CoachMacroTotals;
    meals: CoachPlanMeal[];
  }>;
  days: CoachScheduledDay[];
};

export type ClassifiedMealLink = {
  kind: "youtube" | "instagram" | "vimeo" | "web";
  label: string;
  url: string;
  host: string;
  embedUrl: string | null;
  posterUrl: string | null;
  videoId?: string;
};

export function normalizeSlotName(rawSlot?: string | null, mealName?: string | null, time?: string | null, index = 0): MealSlot {
  const s = (rawSlot || "").trim().toLowerCase();
  if (s === "breakfast") return "Breakfast";
  if (s === "lunch") return "Lunch";
  if (s === "dinner") return "Dinner";
  if (s === "snack" || s === "snacks") return "Snack";

  const n = (mealName || "").toLowerCase();
  if (n.includes("breakfast") || n.includes("morning")) return "Breakfast";
  if (n.includes("lunch")) return "Lunch";
  if (n.includes("dinner") || n.includes("supper")) return "Dinner";
  if (n.includes("snack") || n.includes("pre-workout") || n.includes("post-workout")) return "Snack";

  if (time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time.trim())) {
    const [hh, mm] = time.trim().split(":").map(Number);
    const mins = hh * 60 + mm;
    if (mins >= 240 && mins < 660) return "Breakfast";
    if (mins >= 660 && mins < 930) return "Lunch";
    if (mins >= 930 && mins < 1110) return "Snack";
    return "Dinner";
  }

  return mealSlots[Math.min(Math.max(index, 0), 3)];
}

export function formatTime12h(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return trimmed || null;
  const hr = Number(match[1]);
  const min = match[2];
  const period = hr >= 12 ? "PM" : "AM";
  const hr12 = hr === 0 ? 12 : hr > 12 ? hr - 12 : hr;
  return `${hr12}:${min} ${period}`;
}

function normalizeMeal(raw: Record<string, unknown>, datePrefix: string, index: number): CoachPlanMeal | null {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name || "").trim();
  if (!name) return null;
  const time = typeof raw.time === "string" && raw.time.trim() ? raw.time.trim() : null;
  const slot = normalizeSlotName(typeof raw.slot === "string" ? raw.slot : null, name, time, index);

  const rawTotals = (raw.totals && typeof raw.totals === "object" ? raw.totals : {}) as Record<string, unknown>;
  const nutStr = typeof raw.nutrition === "string" ? raw.nutrition : "";
  const parsedKcal = Number(rawTotals.kcal ?? (nutStr.match(/(\d+)\s*kcal/i)?.[1] ?? 0));
  const parsedProt = Number(rawTotals.protein_g ?? (nutStr.match(/protein\s+(\d+(?:\.\d+)?)\s*g/i)?.[1] ?? nutStr.match(/(\d+(?:\.\d+)?)\s*g\s*protein/i)?.[1] ?? 0));
  const parsedCarbs = Number(rawTotals.carbs_g ?? (nutStr.match(/carbs\s+(\d+(?:\.\d+)?)\s*g/i)?.[1] ?? 0));
  const parsedFat = Number(rawTotals.fat_g ?? (nutStr.match(/fat\s+(\d+(?:\.\d+)?)\s*g/i)?.[1] ?? 0));
  const parsedFiber = rawTotals.fiber_g !== undefined && rawTotals.fiber_g !== null ? Number(rawTotals.fiber_g) : null;

  const linksRaw = Array.isArray(raw.links) ? raw.links : [];
  const links: CoachMealLink[] = linksRaw
    .map((lnk): CoachMealLink | null => {
      if (!lnk || typeof lnk !== "object") return null;
      const obj = lnk as Record<string, unknown>;
      const url = typeof obj.url === "string" ? obj.url.trim() : "";
      if (!url.startsWith("https://")) return null;
      return {
        label: typeof obj.label === "string" ? obj.label.trim() : "",
        url,
        thumbnail_url: typeof obj.thumbnail_url === "string" ? obj.thumbnail_url : null,
      };
    })
    .filter((item): item is CoachMealLink => Boolean(item));

  const items = Array.isArray(raw.items) ? (raw.items as CoachMealItem[]) : null;
  const portions = Array.isArray(raw.portions) ? (raw.portions.map(String)) : null;
  const micronutrients = Array.isArray(raw.micronutrients) ? raw.micronutrients.map(String) : null;
  const micronutrientsMap =
    raw.micronutrients_map && typeof raw.micronutrients_map === "object"
      ? (raw.micronutrients_map as Record<string, number | null>)
      : null;

  const rawMealId = typeof raw.meal_id === "string" && raw.meal_id.trim()
    ? raw.meal_id.trim()
    : `${datePrefix}-${slot.toLowerCase()}-${index}`;

  return {
    meal_id: rawMealId,
    slot,
    name,
    time,
    totals: {
      kcal: Number.isFinite(parsedKcal) ? Math.max(0, Math.round(parsedKcal)) : 0,
      protein_g: Number.isFinite(parsedProt) ? Math.max(0, parsedProt) : 0,
      carbs_g: Number.isFinite(parsedCarbs) ? Math.max(0, parsedCarbs) : 0,
      fat_g: Number.isFinite(parsedFat) ? Math.max(0, parsedFat) : 0,
      fiber_g: parsedFiber !== null && Number.isFinite(parsedFiber) ? Math.max(0, parsedFiber) : null,
    },
    items,
    portions,
    nutrition: nutStr || null,
    micronutrients,
    micronutrients_map: micronutrientsMap,
    links,
  };
}

export function parseCoachNutritionPlan(rawInput: unknown): CoachNutritionEnvelope | null {
  if (!rawInput || typeof rawInput !== "object") return null;
  const root = rawInput as Record<string, unknown>;
  const version = typeof root.version === "number" && Number.isSafeInteger(root.version) ? root.version : undefined;

  const npObj = (
    (root.nutritionPlan && typeof root.nutritionPlan === "object" ? root.nutritionPlan : null) ||
    (root.nutrition_plan && typeof root.nutrition_plan === "object" ? root.nutrition_plan : null) ||
    (Array.isArray(root.days) && typeof root.start_date === "string" ? root : null)
  ) as Record<string, unknown> | null;

  const mealsText = typeof (root.mealsText ?? root.meals_text) === "string"
    ? String(root.mealsText ?? root.meals_text).trim() || null
    : null;
  const notesText = typeof (root.notesText ?? root.notes_text) === "string"
    ? String(root.notesText ?? root.notes_text).trim() || null
    : null;

  if (npObj && Array.isArray(npObj.days) && npObj.days.length > 0) {
    const startDate = String(npObj.start_date ?? (npObj.days[0] as Record<string, unknown>)?.date ?? "");
    if (!isDayKey(startDate)) return null;
    const planTitle = String(npObj.plan_title || root.title || "Coach Meal Plan").trim();
    const rawTemplates = Array.isArray(npObj.template_days) ? npObj.template_days : [];
    const templateDays = rawTemplates
      .map((td, idx) => {
        if (!td || typeof td !== "object") return null;
        const tObj = td as Record<string, unknown>;
        const tIndex = typeof tObj.template_index === "number" ? tObj.template_index : idx;
        const meals = (Array.isArray(tObj.meals) ? tObj.meals : [])
          .map((m, mIdx) => normalizeMeal(m as Record<string, unknown>, `template-${tIndex}`, mIdx))
          .filter((m): m is CoachPlanMeal => Boolean(m));
        const totObj = (tObj.totals && typeof tObj.totals === "object" ? tObj.totals : {}) as Record<string, unknown>;
        return {
          template_index: tIndex,
          name: String(tObj.name || `Day ${tIndex + 1}`),
          totals: {
            kcal: Number(totObj.kcal ?? meals.reduce((s, m) => s + m.totals.kcal, 0)),
            protein_g: Number(totObj.protein_g ?? meals.reduce((s, m) => s + m.totals.protein_g, 0)),
            carbs_g: Number(totObj.carbs_g ?? meals.reduce((s, m) => s + m.totals.carbs_g, 0)),
            fat_g: Number(totObj.fat_g ?? meals.reduce((s, m) => s + m.totals.fat_g, 0)),
            fiber_g: totObj.fiber_g != null ? Number(totObj.fiber_g) : null,
          },
          meals,
        };
      })
      .filter((t): t is NonNullable<typeof t> => Boolean(t && t.meals.length > 0));

    const templateCount = Number(npObj.template_days_count || templateDays.length || 1);
    const days: CoachScheduledDay[] = npObj.days
      .map((d, dIdx): CoachScheduledDay | null => {
        if (!d || typeof d !== "object") return null;
        const dObj = d as Record<string, unknown>;
        const date = String(dObj.date || "");
        if (!isDayKey(date)) return null;
        const meals = (Array.isArray(dObj.meals) ? dObj.meals : [])
          .map((m, mIdx) => normalizeMeal(m as Record<string, unknown>, date, mIdx))
          .filter((m): m is CoachPlanMeal => Boolean(m));
        if (meals.length === 0) return null;
        const totObj = (dObj.totals && typeof dObj.totals === "object" ? dObj.totals : {}) as Record<string, unknown>;
        const tIdx = typeof dObj.template_index === "number" ? dObj.template_index : null;
        const tName = tIdx !== null ? templateDays.find((t) => t.template_index === tIdx)?.name ?? null : null;
        return {
          date,
          day_index: typeof dObj.day_index === "number" ? dObj.day_index : dIdx,
          weekday: String(dObj.weekday || ""),
          label: String(dObj.label || date),
          template_index: tIdx,
          template_name: tName,
          template_count: templateCount,
          is_repeated: Boolean(dObj.is_repeated),
          totals: {
            kcal: Number(totObj.kcal ?? meals.reduce((s, m) => s + m.totals.kcal, 0)),
            protein_g: Number(totObj.protein_g ?? meals.reduce((s, m) => s + m.totals.protein_g, 0)),
            carbs_g: Number(totObj.carbs_g ?? meals.reduce((s, m) => s + m.totals.carbs_g, 0)),
            fat_g: Number(totObj.fat_g ?? meals.reduce((s, m) => s + m.totals.fat_g, 0)),
            fiber_g: totObj.fiber_g != null ? Number(totObj.fiber_g) : null,
          },
          meals,
        };
      })
      .filter((d): d is CoachScheduledDay => Boolean(d));

    if (days.length > 0) {
      const endDate = String(npObj.end_date ?? days.map(d => d.date).sort().at(-1));
      if (!isDayKey(endDate) || endDate < startDate) return null;
      const dietVersion = typeof npObj.diet_version === "number" && Number.isSafeInteger(npObj.diet_version) &&
        npObj.diet_version > 0 ? npObj.diet_version : undefined;
      return { version, dietVersion, planTitle, startDate, endDate, repeats: npObj.repeats_for_month === true,
        mealsText, notesText, templateCount, templateDays, days };
    }
    return null;
  }

  // Legacy dietDays / diet_days fallback
  const legacyDaysRaw = Array.isArray(root.dietDays)
    ? root.dietDays
    : Array.isArray(root.diet_days)
      ? root.diet_days
      : [];
  if (legacyDaysRaw.length > 0) {
    const startDate = String(root.planDate ?? root.plan_date ?? "");
    if (!isDayKey(startDate)) return null;
    const templateDays = legacyDaysRaw
      .map((ld, idx) => {
        if (!ld || typeof ld !== "object") return null;
        const lObj = ld as Record<string, unknown>;
        const meals = (Array.isArray(lObj.meals) ? lObj.meals : [])
          .map((m, mIdx) => normalizeMeal(m as Record<string, unknown>, `legacy-${idx}`, mIdx))
          .filter((m): m is CoachPlanMeal => Boolean(m));
        if (meals.length === 0) return null;
        return {
          template_index: idx,
          name: String(lObj.label || `Day ${idx + 1}`),
          totals: {
            kcal: meals.reduce((s, m) => s + m.totals.kcal, 0),
            protein_g: meals.reduce((s, m) => s + m.totals.protein_g, 0),
            carbs_g: meals.reduce((s, m) => s + m.totals.carbs_g, 0),
            fat_g: meals.reduce((s, m) => s + m.totals.fat_g, 0),
            fiber_g: null,
          },
          meals,
        };
      })
      .filter((t): t is NonNullable<typeof t> => Boolean(t));

    if (templateDays.length > 0) {
      return {
        version,
        planTitle: String(root.title || "Coach Meal Plan"),
        startDate,
        endDate: daysFrom(startDate, templateDays.length - 1),
        repeats: false,
        mealsText,
        notesText,
        templateCount: templateDays.length,
        templateDays,
        days: [],
      };
    }
  }

  return null;
}

function dayDiffUTC(startKey: string, targetKey: string): number {
  const [sy, sm, sd] = startKey.split("-").map(Number);
  const [ty, tm, td] = targetKey.split("-").map(Number);
  const sMs = Date.UTC(sy, sm - 1, sd, 12, 0, 0);
  const tMs = Date.UTC(ty, tm - 1, td, 12, 0, 0);
  return Math.round((tMs - sMs) / 86_400_000);
}

export function resolveCoachNutritionDay(
  envelope: CoachNutritionEnvelope | null,
  targetDayKey: string,
): CoachScheduledDay | null {
  if (!envelope || !isDayKey(targetDayKey) || targetDayKey < envelope.startDate || targetDayKey > envelope.endDate) return null;

  const exact = envelope.days.find((d) => d.date === targetDayKey);
  const version = { planVersion: envelope.version, dietVersion: envelope.dietVersion };
  if (exact) return { ...exact, meals: exact.meals.map(meal => ({ ...meal, ...version })) };
  if (envelope.days.length && !envelope.repeats) return null;

  const diff = dayDiffUTC(envelope.startDate, targetDayKey);
  const dt = new Date(`${targetDayKey}T12:00:00`);
  const weekday = dt.toLocaleDateString("en-US", { weekday: "short" });
  const label = dt.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });

  if (envelope.templateDays.length > 0) {
    const count = envelope.templateDays.length;
    const idx = diff % count;
    const tmpl = envelope.templateDays[idx];
    return {
      date: targetDayKey,
      day_index: diff,
      weekday,
      label,
      template_index: tmpl.template_index,
      template_name: tmpl.name,
      template_count: count,
      is_repeated: diff >= count,
      totals: tmpl.totals,
      meals: tmpl.meals.map((m, mIdx) => ({
        ...m,
        ...version,
        meal_id: `${targetDayKey}-${m.slot.toLowerCase()}-${mIdx}`,
      })),
    };
  }

  return null;
}

// The logger keeps the prescribed slots and any slot needed to edit an existing entry.
export function visibleMealSlotsForDay(
  scheduledDay: CoachScheduledDay | null,
  loggedEntries: DiaryEntry[] = [],
): MealSlot[] {
  if (!scheduledDay || scheduledDay.meals.length === 0) {
    return [...mealSlots];
  }
  const ordered: MealSlot[] = [];
  for (const meal of scheduledDay.meals) {
    if (!ordered.includes(meal.slot)) {
      ordered.push(meal.slot);
    }
  }
  for (const entry of loggedEntries) {
    if (!ordered.includes(entry.slot)) {
      ordered.push(entry.slot);
    }
  }
  return ordered;
}

export function coachMealToNutrients(meal: CoachPlanMeal): Nutrients {
  const nutrients: Nutrients = {
    calories: Math.max(0, Math.round(meal.totals.kcal * 10) / 10),
    protein: Math.max(0, Math.round(meal.totals.protein_g * 10) / 10),
    carbs: Math.max(0, Math.round(meal.totals.carbs_g * 10) / 10),
    fat: Math.max(0, Math.round(meal.totals.fat_g * 10) / 10),
  };
  if (meal.totals.fiber_g != null && Number.isFinite(meal.totals.fiber_g)) {
    nutrients.fiber = Math.max(0, Math.round(meal.totals.fiber_g * 10) / 10);
  }
  const map = meal.micronutrients_map;
  if (map) {
    const keyMap: Array<[string, keyof Nutrients]> = [
      ["fiber", "fiber"],
      ["calcium", "calcium"],
      ["iron", "iron"],
      ["magnesium", "magnesium"],
      ["potassium", "potassium"],
      ["sodium", "sodium"],
      ["vitamin_d", "vitaminD"],
      ["vitamin_c", "vitaminC"],
      ["folate", "folate"],
      ["vitamin_b12", "vitaminB12"],
    ];
    for (const [crmKey, modelKey] of keyMap) {
      const val = map[crmKey];
      if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
        nutrients[modelKey] = Math.round(val * 100) / 100;
      }
    }
  }
  return nutrients;
}

export function mealAttribution(plan?: CoachNutritionEnvelope | null) {
  return {
    ...(plan?.version && plan.version > 0 ? { coachPlanVersion: plan.version } : {}),
    ...(plan?.dietVersion ? { coachDietVersion: plan.dietVersion } : {}),
  };
}

export function makeCoachMealDiaryEntry(meal: CoachPlanMeal, plan?: CoachNutritionEnvelope | null): DiaryEntry {
  const firstYt = meal.links.map((l) => youtubeVideoId(l.url)).find((id): id is string => Boolean(id));
  const timePart = formatTime12h(meal.time);
  const ingredients = (meal.items ?? []).flatMap(item => {
    const parts = item.components?.length ? item.components : [item];
    return parts.filter(part => part.name?.trim() && typeof part.unit === "string" &&
      Number.isFinite(part.amount) && part.amount >= 0).map(part => ({
      name: part.name.slice(0, 200), amount: part.amount, unit: part.unit.slice(0, 48),
      preparation: part.state?.slice(0, 80), recipe: item.components?.length ? item.name?.slice(0, 200) : undefined,
      nutrients: { calories: part.kcal ?? undefined, protein: part.protein_g ?? undefined,
        carbs: part.carbs_g ?? undefined, fat: part.fat_g ?? undefined },
    }));
  });
  return {
    id: `coach-${meal.meal_id}`.slice(0, 70),
    slot: meal.slot,
    name: meal.name.slice(0, 200),
    portion: (timePart ? `Coach plan · ${timePart}` : "Coach plan · 1 meal").slice(0, 90),
    nutrients: coachMealToNutrients(meal),
    ...(ingredients.length && { plannedIngredients: ingredients }),
    ...(meal.portions?.length && { plannedPortions: meal.portions }),
    ...(firstYt ? { videoId: firstYt } : {}),
    plannedMeal: meal.meal_id.slice(0, 70),
    ...mealAttribution(plan),
  };
}

function samePublication(entry: DiaryEntry, meal: CoachPlanMeal) {
  if (entry.coachDietVersion && meal.dietVersion) return entry.coachDietVersion === meal.dietVersion;
  return !entry.coachPlanVersion || !meal.planVersion || entry.coachPlanVersion === meal.planVersion;
}

export function matchesSwap(entry: DiaryEntry, meal: CoachPlanMeal) {
  return entry.plannedMeal === `offplan:${meal.meal_id}` && samePublication(entry, meal);
}

export function matchesPlannedMeal(entry: DiaryEntry, meal: CoachPlanMeal) {
  if (entry.plannedMeal !== meal.meal_id && entry.id !== `coach-${meal.meal_id}`) return false;
  if (!samePublication(entry, meal)) return false;
  // Older publications used only date, slot and index. Check the saved food, not just the slot.
  const expected = coachMealToNutrients(meal);
  return entry.slot === meal.slot && entry.name === meal.name.slice(0, 200).trim() &&
    (["calories", "protein", "carbs", "fat"] as const).every(k => entry.nutrients[k] === expected[k]);
}

export function mealLogState(entries: DiaryEntry[], meal: CoachPlanMeal) {
  if (entries.some(entry => matchesPlannedMeal(entry, meal))) return "Logged";
  if (entries.some(entry => matchesSwap(entry, meal))) return "Swapped";
  return "Planned";
}

export type PlannedMealChange =
  | { action: "log"; entryID: string }
  | { action: "undo"; entryID: string }
  | { action: "replace"; entryID: string; swapIDs: string[] };

// The sheet, diary and Home can all be open on the same account. Apply intent to
// the latest stored day, never toggle based on an earlier render.
export function changePlannedMeal(diary: Diary, day: string, meal: CoachPlanMeal,
  plan: CoachNutritionEnvelope, change: PlannedMealChange): Diary | string {
  const current = diary.days[day]?.entries ?? [];
  const stale = "This meal has changed. Review it in your diary.";
  const state = mealLogState(current, meal);
  if (change.action === "undo") {
    const saved = current.find(entry => entry.id === change.entryID);
    if (!saved || !matchesPlannedMeal(saved, meal)) return stale;
    const entries = current.filter(entry => entry !== saved);
    return { ...diary, days: { ...diary.days, [day]: { complete: false, entries } } };
  }
  if (meal.meal_id.length > 70 || current.some(entry => entry.id === change.entryID)) return stale;
  if (change.action === "log" && state !== "Planned") return stale;
  let entries = current;
  if (change.action === "replace") {
    const swaps = current.filter(entry => matchesSwap(entry, meal));
    if (state !== "Swapped" || swaps.length !== change.swapIDs.length ||
        swaps.some(entry => !change.swapIDs.includes(entry.id))) return stale;
    entries = current.filter(entry => !swaps.includes(entry));
  }
  const saved = { ...makeCoachMealDiaryEntry(meal, plan), id: change.entryID };
  return { ...diary, days: { ...diary.days, [day]: { complete: false, entries: [...entries, saved] } } };
}

export function diaryEntryGroups(day: CoachScheduledDay | null, entries: DiaryEntry[]): { slot?: MealSlot; entries: DiaryEntry[] }[] {
  if (!day?.meals.length) {
    return mealSlots.map(slot => ({ slot, entries: entries.filter(entry => entry.slot === slot) }));
  }
  const other = entries.filter(entry => !day.meals.some(meal =>
    matchesPlannedMeal(entry, meal) || matchesSwap(entry, meal)));
  return other.length ? [{ entries: other }] : [];
}

export function summarizeDiaryDay(dayKey: string, entries: DiaryEntry[], scheduled: CoachScheduledDay | null) {
  const totals = sumNutrients(entries.map(entry => entry.nutrients));
  const meals = scheduled?.meals ?? [];
  const loggedMealIDs = meals.filter(meal => mealLogState(entries, meal) === "Logged").map(meal => meal.meal_id);
  const swaps = entries.filter(entry => entry.plannedMeal?.startsWith("offplan:"));
  const swappedMealIDs = [...new Set(swaps.filter(entry => {
    const meal = meals.find(m => m.meal_id === entry.plannedMeal.slice(8));
    return !meal || matchesSwap(entry, meal);
  }).map(entry => entry.plannedMeal.slice(8)))];
  // Use the version saved at the tap. A later plan must not relabel an older diary entry.
  const mealEvidence = new Map<string, NonNullable<NativeDayNutritionSummary["mealEvidence"]>[number]>();
  for (const entry of entries) {
    if (!entry.plannedMeal || (!entry.coachPlanVersion && !entry.coachDietVersion)) continue;
    const swapped = entry.plannedMeal.startsWith("offplan:");
    const mealID = swapped ? entry.plannedMeal.slice(8) : entry.plannedMeal;
    const state = swapped ? "swapped" : "logged";
    mealEvidence.set(`${mealID}:${state}:${entry.coachPlanVersion}:${entry.coachDietVersion}`,
      { mealID, state, planVersion: entry.coachPlanVersion, dietVersion: entry.coachDietVersion });
  }
  return {
    ...totals, dayKey, entriesCount: entries.length,
    calories: Math.round(totals.calories),
    protein: entries.length && totals.protein === undefined ? undefined : Math.round(totals.protein ?? 0),
    offplanMeals: new Set(swaps.map(entry => entry.plannedMeal)).size, loggedMealIDs, swappedMealIDs, mealEvidence: [...mealEvidence.values()],
  };
}

export function classifyMealLink(link: CoachMealLink): ClassifiedMealLink | null {
  let parsed: URL;
  try {
    parsed = new URL(link.url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;

  const ytId = youtubeVideoId(link.url);
  if (ytId) {
    return {
      kind: "youtube",
      label: link.label || "Watch recipe video",
      url: link.url,
      host: "YouTube",
      embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&playsinline=1&rel=0`,
      posterUrl: link.thumbnail_url || `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      videoId: ytId,
    };
  }

  const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
  if (host === "instagram.com" || host === "m.instagram.com") {
    const igMatch = parsed.pathname.match(/^\/(reel|p|tv)\/([A-Za-z0-9_-]+)/i);
    if (igMatch) {
      const igType = igMatch[1].toLowerCase();
      const code = igMatch[2];
      return {
        kind: "instagram",
        label: link.label || "Watch recipe on Instagram",
        url: link.url,
        host: "Instagram",
        embedUrl: `https://www.instagram.com/${igType}/${code}/embed/`,
        posterUrl: link.thumbnail_url || null,
      };
    }
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const vmMatch = parsed.pathname.match(/\/(?:video\/)?(\d{6,12})/);
    if (vmMatch) {
      return {
        kind: "vimeo",
        label: link.label || "Watch recipe video",
        url: link.url,
        host: "Vimeo",
        embedUrl: `https://player.vimeo.com/video/${vmMatch[1]}?autoplay=1`,
        posterUrl: link.thumbnail_url || null,
      };
    }
  }

  return {
    kind: "web",
    label: link.label || parsed.hostname.replace(/^www\./i, ""),
    url: link.url,
    host: parsed.hostname.replace(/^www\./i, ""),
    embedUrl: null,
    posterUrl: link.thumbnail_url || null,
  };
}

export type MacroShareSplit = {
  pPct: number;
  cPct: number;
  fPct: number;
};

export function macroCalorieShares(proteinG: number, carbsG: number, fatG: number): MacroShareSplit {
  const pKcal = Math.max(0, proteinG) * 4;
  const cKcal = Math.max(0, carbsG) * 4;
  const fKcal = Math.max(0, fatG) * 9;
  const total = pKcal + cKcal + fKcal;
  if (total <= 0) return { pPct: 34, cPct: 33, fPct: 33 };
  const pPct = Math.round((pKcal / total) * 1000) / 10;
  const cPct = Math.round((cKcal / total) * 1000) / 10;
  const fPct = Math.max(0, Math.round((100 - pPct - cPct) * 10) / 10);
  return { pPct, cPct, fPct };
}

export function cleanIngredientName(raw: string): string {
  return raw
    .replace(/,\s*(skinless|boneless|raw|cooked|dry|regular|unenriched|without salt)\b/gi, "")
    .replace(/\((raw|cooked|dry|as sold)\)\s*$/i, "")
    .trim();
}

export function formatCompactWeight(amount: number, unit: string): string {
  const rounded = Number.isInteger(amount) ? String(amount) : String(Math.round(amount * 10) / 10);
  const u = (unit || "").trim();
  const low = u.toLowerCase();
  if (!u || low === "serving" || low === "servings") {
    return `${rounded}×`;
  }
  if (low === "g" || low === "kg" || low === "ml" || low === "l") {
    const canonical = low === "ml" ? "mL" : low === "l" ? "L" : low;
    return `${rounded}${canonical}`;
  }
  if (low === "piece" || low === "pieces" || low === "pc" || low === "pcs") {
    return `${rounded} ${Number(amount) === 1 ? "pc" : "pcs"}`;
  }
  return `${rounded} ${u}`;
}

export function approxWeightMass(amount: number, unit: string): number {
  const low = (unit || "").trim().toLowerCase();
  if (low === "kg" || low === "l") return amount * 1000;
  if (low === "cup" || low === "cups") return amount * 240;
  if (low === "tbsp") return amount * 15;
  if (low === "tsp") return amount * 5;
  if (low === "piece" || low === "pieces" || low === "pc" || low === "pcs") return amount * 50;
  return Math.max(1, amount);
}

export type ParsedPortionChip = {
  name: string;
  weightLabel: string;
  massScore: number;
  state: string | null;
};

export function parseLegacyPortionLine(raw: string): ParsedPortionChip {
  const trimmed = raw.trim().replace(/^[•\-↳]\s*/, "");
  const stateMatch = trimmed.match(/\((raw|cooked|dry)\)\s*$/i);
  const state = stateMatch ? stateMatch[1].toLowerCase() : null;
  const withoutState = stateMatch ? trimmed.slice(0, stateMatch.index).trim() : trimmed;

  // Match leading "150 g Chicken breast" or "2 pcs Eggs"
  const leadMatch = withoutState.match(/^(\d+(?:\.\d+)?)\s*(g|kg|ml|mL|l|L|tsp|tbsp|cup|cups|piece|pieces|pc|pcs|serving|servings)\b\s*(?:of\s+)?(.+)$/i);
  if (leadMatch) {
    const amt = Number(leadMatch[1]);
    const unit = leadMatch[2];
    return {
      name: cleanIngredientName(leadMatch[3]),
      weightLabel: formatCompactWeight(amt, unit),
      massScore: approxWeightMass(amt, unit),
      state,
    };
  }

  // Match trailing "Chicken breast — 150 g" or "Chicken breast 150g"
  const trailMatch = withoutState.match(/^(.+?)\s*[-–—:]?\s*(\d+(?:\.\d+)?)\s*(g|kg|ml|mL|l|L|tsp|tbsp|cup|cups|piece|pieces|pc|pcs)\s*$/i);
  if (trailMatch) {
    const amt = Number(trailMatch[2]);
    const unit = trailMatch[3];
    return {
      name: cleanIngredientName(trailMatch[1]),
      weightLabel: formatCompactWeight(amt, unit),
      massScore: approxWeightMass(amt, unit),
      state,
    };
  }

  return {
    name: cleanIngredientName(withoutState),
    weightLabel: "",
    massScore: 30,
    state,
  };
}

export type FlattenedIngredient = {
  key: string;
  name: string;
  amount: number;
  unit: string;
  weightLabel: string;
  massScore: number;
  state: string | null;
  role: string | null;
  note: string | null;
  nutrients: Partial<Nutrients>;
};

export function flattenMealIngredients(...meals: CoachPlanMeal[]): FlattenedIngredient[] {
  const bucket = new Map<string, FlattenedIngredient>();
  const addRaw = (item: Omit<CoachMealComponent, "display">) => {
    const { amount, unit, state, role, note } = item;
    const cleaned = cleanIngredientName(item.name);
    if (!cleaned) return;
    const normUnit = canonicalBucketUnit(amount, unit);
    const cleanState = state && state !== "as sold" && state !== "cooked" ? state.toLowerCase() : null;
    const mapKey = `${cleaned.toLowerCase()}::${normUnit.bucket}`;
    const existing = bucket.get(mapKey);
    // The plan supplies portion totals, not per-100 values. Only sum complete readings.
    const nutrients: Partial<Nutrients> = {};
    for (const key of ["calories", "protein", "carbs", "fat"] as const) {
      const value = item[key === "calories" ? "kcal" : `${key}_g`];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
      if (!existing) nutrients[key] = value;
      else if (existing.nutrients[key] !== undefined) nutrients[key] = existing.nutrients[key] + value;
    }
    if (existing) {
      existing.amount = Math.round((existing.amount + normUnit.baseAmount) * 100) / 100;
      existing.weightLabel = formatScaledTotal(existing.amount, normUnit.bucket);
      existing.massScore += approxWeightMass(amount, unit);
      existing.nutrients = nutrients;
    } else {
      bucket.set(mapKey, {
        key: mapKey,
        name: cleaned,
        amount: Math.round(normUnit.baseAmount * 100) / 100,
        unit: normUnit.bucket,
        weightLabel: formatScaledTotal(normUnit.baseAmount, normUnit.bucket),
        massScore: approxWeightMass(amount, unit),
        state: cleanState,
        role: role ?? null,
        note: note ?? null,
        nutrients,
      });
    }
  };

  for (const meal of meals) {
    if (meal.items?.length) {
      for (const item of meal.items) {
        if (item.kind === "recipe" && item.components?.length) item.components.forEach(addRaw);
        else addRaw(item);
      }
      continue;
    }

    for (const line of meal.portions ?? []) {
      const parsed = parseLegacyPortionLine(line);
      if (!parsed.name) continue;
      const m = parsed.weightLabel.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
      if (m) {
        addRaw({ name: parsed.name, amount: Number(m[1]), unit: m[2] || "g", state: parsed.state });
      } else {
        const key = `${parsed.name.toLowerCase()}::item`;
        bucket.set(key, { ...parsed, key, amount: 1, unit: "item", role: null, note: null, nutrients: {} });
      }
    }
  }
  return [...bucket.values()];
}

function canonicalBucketUnit(amount: number, unit: string): { bucket: string; baseAmount: number } {
  const low = (unit || "").trim().toLowerCase();
  if (low === "kg") return { bucket: "g", baseAmount: amount * 1000 };
  if (low === "g") return { bucket: "g", baseAmount: amount };
  if (low === "l") return { bucket: "ml", baseAmount: amount * 1000 };
  if (low === "ml") return { bucket: "ml", baseAmount: amount };
  if (low === "piece" || low === "pieces" || low === "pc" || low === "pcs" || low === "count" || low === "nos") {
    return { bucket: "pcs", baseAmount: amount };
  }
  if (low === "serving" || low === "servings" || !low) {
    return { bucket: "serving", baseAmount: amount };
  }
  return { bucket: low, baseAmount: amount };
}

export function formatScaledTotal(baseAmount: number, bucket: string): string {
  if (bucket === "g") {
    if (baseAmount >= 1000) {
      const kg = Math.round((baseAmount / 1000) * 100) / 100;
      return `${kg} kg`;
    }
    return `${Math.round(baseAmount)}g`;
  }
  if (bucket === "ml") {
    if (baseAmount >= 1000) {
      const liters = Math.round((baseAmount / 1000) * 100) / 100;
      return `${liters} L`;
    }
    return `${Math.round(baseAmount)}mL`;
  }
  if (bucket === "pcs") {
    const n = Math.round(baseAmount * 10) / 10;
    return `${n} ${n === 1 ? "pc" : "pcs"}`;
  }
  if (bucket === "serving") {
    const n = Math.round(baseAmount * 10) / 10;
    return `${n}×`;
  }
  const n = Math.round(baseAmount * 10) / 10;
  return `${n} ${bucket}`;
}

export type WeeklyShoppingItem = {
  key: string;
  name: string;
  totalAmount: number;
  bucket: string;
  quantityLabel: string;
  occurrences: number;
  massScore: number;
  state: string | null;
};

export function mondayOfWeek(dayKeyStr: string): string {
  const dt = new Date(`${dayKeyStr}T12:00:00`);
  const dow = dt.getDay(); // 0 Sun .. 6 Sat
  const diffToMon = (dow + 6) % 7;
  dt.setDate(dt.getDate() - diffToMon);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export function toGramsAmount(amount: number, unit: string): number {
  const low = (unit || "").trim().toLowerCase();
  if (low === "kg" || low === "l") return amount * 1000;
  if (low === "g" || low === "ml") return amount;
  if (low === "cup" || low === "cups") return amount * 240;
  if (low === "tbsp") return amount * 15;
  if (low === "tsp") return amount * 5;
  if (low === "piece" || low === "pieces" || low === "pc" || low === "pcs" || low === "count" || low === "nos") {
    return amount * 50;
  }
  return amount;
}

export function buildWeeklyShoppingList(
  envelope: CoachNutritionEnvelope | null,
  referenceDayKey: string,
): { monday: string; sunday: string; daysCount: number; items: WeeklyShoppingItem[] } {
  const monday = mondayOfWeek(referenceDayKey);
  const weekDates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(`${monday}T12:00:00`);
    dt.setDate(dt.getDate() + i);
    weekDates.push(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`);
  }
  const sunday = weekDates[6];
  if (!envelope) {
    return { monday, sunday, daysCount: 0, items: [] };
  }

  const agg = new Map<string, WeeklyShoppingItem>();
  let daysWithMeals = 0;

  for (const dk of weekDates) {
    const scheduled = resolveCoachNutritionDay(envelope, dk);
    if (!scheduled || scheduled.meals.length === 0) continue;
    daysWithMeals += 1;
    for (const meal of scheduled.meals) {
      const flat = flattenMealIngredients(meal);
      for (const ing of flat) {
        const grams = toGramsAmount(ing.amount, ing.unit);
        const itemKey = ing.name.toLowerCase();
        const cur = agg.get(itemKey);
        if (cur) {
          cur.totalAmount = Math.round(cur.totalAmount + grams);
          cur.quantityLabel = `${cur.totalAmount}g`;
          cur.occurrences += 1;
          cur.massScore = cur.totalAmount;
        } else {
          const roundedG = Math.max(1, Math.round(grams));
          agg.set(itemKey, {
            key: itemKey,
            name: ing.name,
            totalAmount: roundedG,
            bucket: "g",
            quantityLabel: `${roundedG}g`,
            occurrences: 1,
            massScore: roundedG,
            state: null,
          });
        }
      }
    }
  }

  const items = [...agg.values()].sort((a, b) => b.totalAmount - a.totalAmount || a.name.localeCompare(b.name));
  return { monday, sunday, daysCount: daysWithMeals, items };
}

export function parseRecipeSteps(rawInstructions?: string | null): string[] {
  if (!rawInstructions) return [];
  const lines = rawInstructions
    .split(/\r?\n+/)
    .map((l) => l.trim().replace(/^(?:step\s*\d+[:.)-]?|\d+[.)-]|•|-|\*)\s*/i, "").trim())
    .filter((l) => l.length >= 4);
  return lines;
}
