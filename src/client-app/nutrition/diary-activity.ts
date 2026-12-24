import { programmeWorkouts } from "../content";
import type { MealChange } from "../app-host";
import type { Diary, DiaryEntry, PlanDay } from "./model";

type Activity = NonNullable<Diary["activity"]>;
type Pending = Activity["pending"][number];
const key = (day: string, id: string) => `${day}:${id}`;

function copyState(diary: Diary): Activity {
  return diary.activity ? { ...diary.activity, pending: [...diary.activity.pending] } :
    { through: "", lastStamp: 0, pending: [] };
}

function queue(state: Activity, day: string, id: string, action: Pending["action"], removedName?: string,
  schedule?: Pending["schedule"]) {
  state.lastStamp = Math.max(Date.now(), state.lastStamp + 1);
  state.pending.push({ day, id, action, removedName, schedule, at: state.lastStamp, mutation_id: crypto.randomUUID() });
}

function assigned(plan?: PlanDay): Pending["schedule"] {
  if (plan?.movement) return { name: programmeWorkouts[plan.movement].routine, scheduled: plan.movement };
  if (plan?.routineName) return { name: plan.routineName, scheduled: "custom" };
}

// Keep the outbox and diary in one localStorage write. Only a superseded, unacknowledged
// entry needs its own snapshot; the current version is already in the day's entries.
export type MealMutation = { day: string; id: string; flow: MealChange };

export function stageDiaryChanges(previous: Diary, next: Diary, mutation?: MealMutation): Diary {
  if (previous.days === next.days && previous.plan === next.plan) return next;
  const state = copyState(previous);
  const start = state.pending.length;
  for (const day of new Set([...Object.keys(previous.plan), ...Object.keys(next.plan)])) {
    const old = assigned(previous.plan[day]), planned = assigned(next.plan[day]);
    if (old?.scheduled === planned?.scheduled && old?.name === planned?.name) continue;
    if (old && state.plansThrough !== null && day > (state.plansThrough ?? "") &&
        !state.pending.some(p => p.day === day && p.schedule)) {
      queue(state, day, "schedule", "import", undefined, old);
    }
    if (planned) queue(state, day, "schedule", old ? "edit" : "create", undefined, planned);
    else if (old) queue(state, day, "schedule", "remove", old.name, old);
  }
  for (const day of new Set([...Object.keys(previous.days), ...Object.keys(next.days)])) {
    if (previous.days[day] === next.days[day]) continue;
    const before = new Map(previous.days[day]?.entries.map(entry => [entry.id, entry]));
    const after = new Map(next.days[day]?.entries.map(entry => [entry.id, entry]));
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(id), entry = after.get(id);
      if (old === entry || JSON.stringify(old) === JSON.stringify(entry)) continue;
      if (old) {
        const pending = state.pending.findIndex(p => p.day === day && p.id === id && !p.schedule && !p.snapshot && p.action !== "remove");
        if (pending >= 0) {
          state.pending[pending] = { ...state.pending[pending], snapshot: old };
        } else if (state.through !== null && key(day, id) > state.through) {
          queue(state, day, id, "import");
          state.pending[state.pending.length - 1].snapshot = old;
        }
      }
      if (entry) queue(state, day, id, old ? "edit" : "create");
      else if (old) queue(state, day, id, "remove", old.name);
      // One swap can remove several entries. Only its primary mutation carries the receipt correlation.
      if (mutation?.day === day && mutation.id === id) {
        const { action_id, surface } = mutation.flow;
        state.pending[state.pending.length - 1].observation = { action_id, surface };
      }
    }
  }
  return state.pending.length === start ? next : { ...next, activity: state };
}

export function stageDiaryImport(diary: Diary): Diary {
  if ((diary.activity?.through === null && diary.activity.plansThrough === null) || diary.activity?.pending.length) return diary;
  const state = copyState(diary);
  if (state.plansThrough !== null) {
    for (const day of Object.keys(diary.plan).sort()) {
      if (day <= (state.plansThrough ?? "")) continue;
      const scheduled = assigned(diary.plan[day]);
      if (scheduled) queue(state, day, "schedule", "import", undefined, scheduled);
      state.plansThrough = day;
      if (state.pending.length === 20) return { ...diary, activity: state };
    }
    state.plansThrough = null;
  }
  if (state.through === null) return { ...diary, activity: state };
  const cursor = state.through ?? "";
  for (const day of Object.keys(diary.days).sort()) {
    if (day < cursor.slice(0, 10)) continue;
    const ids = diary.days[day].entries.map(entry => entry.id).sort();
    for (const id of ids) {
      if (key(day, id) <= cursor) continue;
      queue(state, day, id, "import");
      state.through = key(day, id);
      if (state.pending.length === 20) return { ...diary, activity: state };
    }
  }
  state.through = null;
  return { ...diary, activity: state };
}

function details(entry: DiaryEntry) {
  const { name, slot, portion, nutrients, foodId, barcode, loggedGrams, catalogRevision, catalogMethod, carbBasis,
    reportedCarbs, plannedMeal, coachPlanVersion, coachDietVersion, meal, loggedServings } = entry;
  return {
    name, slot, portion, nutrients, foodId, barcode, loggedGrams, catalogRevision, catalogMethod, carbBasis,
    reportedCarbs, plannedMeal, coachPlanVersion, coachDietVersion, recipeId: meal?.id, servings: loggedServings,
    recipeServings: meal?.servings, portions: entry.plannedPortions,
    ingredients: meal?.ingredients.map(({ food, amount, label }) => ({
      foodId: food.id, name: food.name, label, amount: amount * (loggedServings ?? 1) / meal.servings,
      unit: food.unit, source: food.source, per100: food.nutrients, brand: food.catalog?.brand,
      reference: food.catalog?.reference, carbBasis: food.catalog?.carbBasis,
      preparation: food.catalog?.preparation ?? food.discovery?.preparation,
      method: food.catalog?.method ?? food.discovery?.method,
    })) ?? entry.plannedIngredients,
  };
}

export function diaryBatch(diary: Diary) {
  const changes = [];
  let size = 0;
  for (const pending of diary.activity?.pending.slice(0, 20) ?? []) {
    const { day, id, action, at, mutation_id, snapshot, removedName, schedule } = pending;
    const entry = snapshot ?? diary.days[day]?.entries.find(entry => entry.id === id);
    const data = action === "remove" ? { name: removedName } : schedule ?? (entry && details(entry));
    if (!data?.name) throw new Error("Missing pending diary entry.");
    const change = { id: schedule ? `schedule:${day}` : key(day, id), day,
      kind: schedule ? "routine" : "diary", action, at, mutation_id, data };
    size += new TextEncoder().encode(JSON.stringify(change)).length;
    if (size > 600_000 && changes.length) break;
    changes.push(change);
  }
  return { changes };
}

export function confirmDiary(diary: Diary, sent: ReturnType<typeof diaryBatch>, receipt: unknown,
  confirmations?: Pending["observation"][]): Diary {
  const accepted = receipt && typeof receipt === "object" && "accepted" in receipt ? receipt.accepted : null;
  if (!Array.isArray(accepted) || accepted.length !== sent.changes.length ||
      sent.changes.some((change, i) => change.mutation_id !== accepted[i])) {
    throw new Error("Incomplete diary receipt.");
  }
  if (!diary.activity) return diary;
  const pending = diary.activity.pending.filter(item => {
    if (!accepted.includes(item.mutation_id)) return true;
    if (item.observation && item.action !== "import" && !item.schedule) confirmations?.push(item.observation);
    return false;
  });
  if (pending.length === diary.activity.pending.length) return diary;
  return { ...diary, activity: { ...diary.activity, pending } };
}
