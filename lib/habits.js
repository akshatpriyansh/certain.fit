import { day } from "./coaching.js";

const categories = new Set(["Training", "Movement", "Recovery", "Consistency"]);
const keyFormat = /^(?:starter:(?:Training|Movement|Recovery|Consistency)|(?:personal|coach):[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const reviews = new Set(["worked", "timing", "simplify", "clear"]);

function requireValid(valid, message) {
  if (!valid) throw Object.assign(new Error(message), { status: 400 });
}

export function habitBatch(body, now = Date.now()) {
  const { habits, entries, cursor } = body ?? {};
  requireValid(Number.isSafeInteger(cursor) && cursor >= 0, "Invalid habit cursor.");
  requireValid(Array.isArray(habits) && Array.isArray(entries) && habits.length + entries.length <= 300,
    "Sync up to 300 habit changes at a time.");
  // A local calendar day may already be tomorrow in UTC+14.
  const latest = new Date(now + 86400000).toISOString().slice(0, 10);
  const seen = new Set();
  function check(key, date, id) {
    requireValid(typeof key === "string" && keyFormat.test(key), "Invalid habit identifier.");
    requireValid(day(date) <= latest && date >= "0001-01-01", "Invalid habit date.");
    requireValid(!seen.has(id), "Duplicate habit change.");
    seen.add(id);
  }
  const registrations = habits.map(item => {
    const { key, title, category, started_on, removed } = item ?? {};
    check(key, started_on, key);
    requireValid(categories.has(category) && (!key.startsWith("starter:") || key === `starter:${category}`),
      "Invalid habit category.");
    requireValid(typeof removed === "boolean", "Invalid habit removal.");
    requireValid(typeof title === "string" && (removed || title.trim()) && title.length <= 512 && !title.includes("\0"),
      "Invalid habit title.");
    return { key, title: removed ? "" : title.trim(), category, started_on, removed,
      ...(item.edit === true && !removed && !key.startsWith("coach:") ? { edit: true } : {}) };
  });
  const edits = entries.map(item => {
    const { key, day: date, kind, value, stamp } = item ?? {};
    check(key, date, `${key}:${date}:${kind}`);
    requireValid(Number.isSafeInteger(stamp) && stamp >= 0 && stamp <= now + 86400000, "Invalid edit time.");
    requireValid(kind === "day" ? value === "done" || value === "undone" :
      kind === "review" && new Date(date).getUTCDay() === 1 && reviews.has(value), "Invalid habit entry.");
    return { key, day: date, kind, value, stamp };
  });
  return { registrations, edits, after_revision: cursor };
}

export function confirmsHabitBatch(batch, result) {
  if (result?.accepted !== batch.registrations.length + batch.edits.length ||
      !Array.isArray(result.habits) || !Array.isArray(result.entries) ||
      !Number.isSafeInteger(result.cursor) || result.cursor < batch.after_revision ||
      typeof result.more !== "boolean" || (result.more && result.cursor === batch.after_revision)) return false;
  const catalog = new Map(result.habits.map(row => [row.key, row]));
  const identity = entry => `${entry.key}:${entry.day}:${entry.kind}`;
  const saved = new Map(result.entries.map(entry => [identity(entry), entry]));
  return batch.registrations.every(row => catalog.has(row.key) && (!row.removed || catalog.get(row.key).removed)) &&
    batch.edits.every(edit => catalog.get(edit.key)?.removed || saved.get(identity(edit))?.stamp >= edit.stamp);
}
