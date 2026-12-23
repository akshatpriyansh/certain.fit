import { z } from "zod";
import { food } from "./food-library.js";

const text = limit => z.string().max(limit).refine(value => !value.includes("\0"));
const uuid = z.string().uuid().transform(value => value.toLowerCase());
const number = z.number().finite().nonnegative();
const count = number.int().safe();
const timestamp = count.positive().max(4102444800000);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value =>
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value);
const nutrients = food.shape.nutrients;
const ingredient = z.object({
  name: text(200), amount: number, unit: text(48), foodId: text(70).optional(),
  per100: nutrients.optional(), nutrients: nutrients.partial().optional(),
  label: text(200).optional(), preparation: text(80).optional(), method: text(32).optional(),
  brand: text(80).optional(), reference: text(70).optional(), carbBasis: text(32).optional(),
  source: food.shape.source.optional(), recipe: text(200).optional(),
}).strict();
const diary = z.object({
  name: text(200), slot: z.enum(["Breakfast","Lunch","Dinner","Snack"]), portion: text(90),
  nutrients: nutrients.extend({ partial: z.array(nutrients.keyof()).max(21).optional() }),
  foodId: text(70).optional(), barcode: z.string().regex(/^\d{8,14}$/).optional(),
  loggedGrams: number.optional(), catalogRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  catalogMethod: text(32).optional(), carbBasis: text(32).optional(), reportedCarbs: number.optional(),
  plannedMeal: text(70).optional(), coachPlanVersion: count.optional(), coachDietVersion: count.optional(),
  recipeId: text(70).optional(), servings: number.optional(), recipeServings: number.optional(),
  ingredients: z.array(ingredient).max(500).optional(), portions: z.array(text(512)).max(100).optional(),
}).strict();
const set = z.object({
  id: uuid, type: z.enum(["Normal","Warm Up","Drop Set","Failure"]),
  weight: z.number().finite().optional(), reps: count.optional(), seconds: count.optional(),
  distance: number.optional(), completed: z.boolean().optional(), rpe: number.optional(),
  rir: count.max(4).optional(), records: z.array(text(40)).max(4).optional(),
}).strict();
const movement = z.object({ name: text(500), category: text(64), part: text(64), restSeconds: count.optional() }).strict();
const block = movement.extend({
  id: uuid, exerciseId: uuid, custom: z.boolean(), phase: z.enum(["warmup","workout","cooldown"]),
  unit: z.enum(["kg","lbs","plates"]).optional(), distanceUnit: z.enum(["km","mi"]).optional(),
  group: count.optional(), sets: z.array(set).max(1000),
});
const session = z.object({
  name: text(500), exercises: z.array(block).max(500), routineId: uuid.optional(),
  coachPlanVersion: count.optional(), startedAt: timestamp, endedAt: timestamp.optional(),
  state: z.enum(["active","finished"]), partial: z.boolean().optional(), prs: count.optional(),
  markedOnFinish: z.boolean().optional(),
}).strict().refine(value => (value.state === "finished") === (value.endedAt !== undefined));
const routine = z.object({
  name: text(500), exercises: z.array(block).max(500), programmeId: uuid.optional(), programme: text(500).optional(),
  week: count.positive().optional(), weekday: count.max(6).optional(), minutes: count.optional(),
}).strict();
const schedule = z.object({ name: text(100), scheduled: z.enum(["push","pull","legs","custom"]) }).strict();
const base = { mutation_id: uuid, at: timestamp, action: z.enum(["import","create","edit","remove"]) };
const removed = z.object({ name: text(500) }).strict();
const change = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("diary"), id: text(81), day, data: diary.or(removed) }).strict(),
  z.object({ ...base, kind: z.literal("workout"), id: uuid, day, data: session.or(removed) }).strict(),
  z.object({ ...base, kind: z.literal("routine"), id: uuid.or(z.string().regex(/^schedule:\d{4}-\d{2}-\d{2}$/)),
    day: day.optional(), data: routine.or(schedule).or(removed) }).strict(),
  z.object({ ...base, kind: z.literal("exercise"), id: uuid, data: movement.or(removed) }).strict(),
]).refine(item => {
  if ((item.action === "remove") !== (Object.keys(item.data).length === 1)) return false;
  if (item.kind === "diary") return item.id.startsWith(`${item.day}:`) && item.id.length > 11;
  if (item.kind !== "routine") return true;
  if (!item.id.startsWith("schedule:")) return !item.day && !("scheduled" in item.data);
  return item.id === `schedule:${item.day}` && (item.action === "remove" || "scheduled" in item.data);
});
const batch = z.object({ changes: z.array(change).min(1).max(20) }).strict();

export function activityBatch(body) {
  if (Buffer.byteLength(JSON.stringify(body) ?? "") > 800_000) {
    throw Object.assign(new Error("Activity batch too large."), { status: 413 });
  }
  const result = batch.safeParse(body);
  if (!result.success || new Set(result.data.changes.map(c => c.mutation_id)).size !== result.data.changes.length) {
    throw Object.assign(new Error("Invalid activity batch."), { status: 400 });
  }
  return result.data.changes;
}

export function confirmsActivity(changes, receipt) {
  return Array.isArray(receipt?.accepted) && receipt.accepted.length === changes.length &&
    changes.every((c, i) => receipt.accepted[i] === c.mutation_id);
}
