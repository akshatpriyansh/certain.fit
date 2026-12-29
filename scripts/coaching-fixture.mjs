// Loopback-only XCUITest fixture. Uses the real member request handler and no external services.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { coachingRequest, readCoachingVoice } from "../lib/coaching.js";
import { readThreadVoice, replyToThread, threadPage } from "../lib/coach-threads.js";
import { randomUUID } from "node:crypto";
import { foodLibraryBatch } from "../lib/food-library.js";
import { activityBatch } from "../lib/member-activity.js";
import { foodBatch } from "../lib/food-resolution.js";
import { habitBatch } from "../lib/habits.js";

const owner = "user_uitest";
const now = new Date();
const localDate = offset => new Date(now.getTime() - now.getTimezoneOffset() * 60000 + offset * 86400000).toISOString().slice(0, 10);
const today = localDate(0);
const threads = process.env.CERTAIN_THREAD_FIXTURE === "1";
const threadRows = [];
const threadVoices = new Map();
const messages = process.env.CERTAIN_MESSAGE_FIXTURE === "1" || threads ? [
  { id: "8a0a25c2-68e6-4ddd-992b-c9233042de2d", kind: "announcement", headline: "Sunday group walk",
    body: "Meet at the park gate at 8 am this Sunday. Bring a friend if you’d like!", created_at: now.toISOString() },
  { id: "7e049298-b789-4d9d-ae17-9f2ee07481f2", kind: "private", headline: "",
    body: threads ? "How did the paneer bowl work out at the office?" : "Three walks this week, even with all the travel. Nicely done!",
    created_at: new Date(+now-60000).toISOString() },
] : [];
const roots = () => [
  ...messages.map(m => ({ id:m.id, root_id:m.id, source:"message", action:m.kind, body:m.body, title:m.headline, position:0, created_at:m.created_at })),
  ...(item ? [{ id:item.id, root_id:item.id, source:"update", action:item.kind, body:item.note || item.reason,
    title:item.subject || item.reason, position:0, created_at:item.created_at, legacy_reply:item.reply, legacy_at:item.replied_at }] : []),
];
function threadRest(route, { body: data }) {
  if (data.p_owner !== owner) return null;
  if (route === "rpc/member_coach_threads") return [...roots(), ...threadRows];
  const root = roots().find(r => r.root_id === data.p_root && r.source === data.p_source);
  if (!root) return null;
  const existing = threadRows.find(e => e.id === data.p_id);
  if (existing && (existing.root_id !== root.id || existing.source !== root.source)) return null;
  if (route === "rpc/thread_voice_reference") return { exists:!!existing,voice_path:threadVoices.get(data.p_id) };
  if (route !== "rpc/reply_coach_thread") throw new Error("Unknown fixture call");
  if (existing) return existing;
  const entry = { source:root.source, root_id:root.id, id:data.p_id, action:"member", body:data.p_body, quote:data.p_quote,
    position:1+threadRows.filter(e=>e.root_id===root.id).length, created_at:new Date().toISOString(),voice_duration_ms:data.p_ms };
  if (data.p_voice) threadVoices.set(entry.id,data.p_voice);
  threadRows.push(entry);
  const notice_id = threadRows.length === 1 ? "abda4c57-bbca-41d4-a8d4-8c61de7f7a92" : randomUUID();
  threadRows.push({ source:root.source, root_id:root.id, id:randomUUID(), notice_id, position:entry.position+1,
    action:"coach", body:"Thanks for letting me know. Would Tuesday work?", quote:entry.position, created_at:new Date().toISOString() });
  return entry;
}
const totals = { kcal: 540, protein_g: 30, fat_g: 20, carbs_g: 60 };
const lunch = { meal_id: "fixture-lunch", slot: "Lunch", name: "Paneer rice bowl", totals, time: "13:00", links: [],
  items: [{ name: "Paneer rice bowl", kind: "recipe", amount: 1, unit: "bowl", display: "1 bowl", ...totals,
    prep_minutes: 25, difficulty: "Easy", instructions: "Combine the prepared ingredients.",
    components: [["Paneer", 100], ["Rice", 150], ["Cucumber & tomatoes", 80]].map(([name, amount]) =>
      ({ name, amount, unit: "g", display: `${amount} g` })) }] };
const meals = [
  { meal_id: "fixture-breakfast", slot: "Breakfast", name: "Idli & sambar", links: [],
    totals: { kcal: 420, protein_g: 27, carbs_g: 48, fat_g: 12 } },
  { meal_id: "fixture-snack", slot: "Snack", name: "Fruit & curd", links: [],
    totals: { kcal: 200, protein_g: 15, carbs_g: 20, fat_g: 8 } },
  lunch,
  { meal_id: "fixture-dinner", slot: "Dinner", name: "Dal, roti & sabzi", links: [],
    totals: { kcal: 600, protein_g: 28, carbs_g: 75, fat_g: 24 } },
];
const plan = { title: "Sample week", version: 3, plan_date: today,
  habits: ["Take a walk before work", "Pack tomorrow’s lunch", "Take a quiet break", "Wind down without screens"]
    .map((name, i) => ({ id: i + 11, name })),
  workouts: [{ id: "cb654987-e786-43e7-a1fb-849568a13457", name: "Upper body", notes: "", minutes: 35,
    weekday: (now.getDay() + 6) % 7, time: "18:00", day: "Today at 18:00",
    exercises: ["Chest Press", "Seated Row", "Lateral Raise", "Cable Curl"].map((name, i) => ({
      name, unit: "kg", rest_seconds: 60, prescription: Array(3).fill({ reps: 10, load: i < 2 ? 20 : 10 }),
    })) }],
  nutrition_plan: { start_date: today, end_date: today, days: [{
    date: today, day_index: 0, weekday: "Today", label: today, day_context: "Office", meals,
    totals: { kcal: 1760, protein_g: 100, carbs_g: 203, fat_g: 64 },
  }] },
};
let item;
let week;
const checkins = [72.4, 72.6, 72.7, 72.5, 72.9, 73.0, 72.8, 73.1, 73.3, 73.1]
  .map((weight_kg, i) => ({ checkin_date: localDate(-i-1), weight_kg, weight_unit: "kg" }));
const habitCatalog = new Map();
const library = new Map();
let libraryRevision = 0;
function fixtureLibrary(body) {
  const { changes, after_revision } = foodLibraryBatch(body);
  const keys = new Set();
  for (const item of changes) {
    const key = `${item.kind}:${item.value.id}`;
    keys.add(key);
    if ((library.get(key)?.item.stamp ?? 0) < item.stamp) library.set(key, { item, revision: ++libraryRevision });
  }
  const page = [...library.entries()].filter(([, value]) => value.revision > after_revision)
    .sort((a, b) => a[1].revision - b[1].revision).slice(0, 8);
  for (const [key] of page) keys.add(key);
  return { items: [...keys].map(key => library.get(key).item),
    cursor: page.at(-1)?.[1].revision ?? after_revision, more: page.length === 8 };
}
const activity = new Map();
let cursor = 0;
function fixtureHabits(body) {
  const { registrations, edits, after_revision } = habitBatch(body);
  function save(entry) {
    const id = `${entry.key}:${entry.day}:${entry.kind}`;
    if (!activity.has(id) || activity.get(id).entry.stamp < entry.stamp) {
      activity.set(id, { entry, revision: ++cursor });
    }
  }
  for (const habit of registrations) {
    const prior = habitCatalog.get(habit.key);
    const index = plan.habits.findIndex(row => row.name === habit.title);
    const start = index === 3 ? 3 : 55;
    if (!prior && index !== -1) {
      for (let ago = start; ago > 1; ago--) {
        if ((ago + index) % (index + 3)) {
          save({ key: habit.key, day: localDate(-ago), kind: "day", value: "done", stamp: 0 });
        }
      }
    }
    habitCatalog.set(habit.key, { ...habit, started_on: prior?.started_on ?? (index === -1 ? habit.started_on : localDate(-start)) });
  }
  edits.forEach(save);
  const entries = [...activity.values()].filter(row => row.revision > after_revision).map(row => row.entry);
  return { habits: [...habitCatalog.values()], entries, cursor, more: false, accepted: registrations.length + edits.length };
}

const voiceFiles = new Map();
const voiceStorage = {
  put: (path, bytes) => voiceFiles.set(path, bytes),
  read: path => voiceFiles.get(path),
  remove: path => voiceFiles.delete(path),
};
async function mealFixture() {
  const { PGlite } = await import("@electric-sql/pglite");
  const { pilotResolver } = await import("./food-pilot-lookup.mjs");
  const { nutritionReply } = await import("./fixtures/planner-nutrition.mjs");
  const { defaultMealImage } = await import("../lib/luna-nutrition.js");
  return pilotResolver(new PGlite(), {
    FOOD_LOOKUP_MEAL_PLANNER: "1", FOOD_LOOKUP_PROVIDER: "openai", FOOD_LOOKUP_MODEL: "gpt-6-luna", OPENAI_API_KEY: "fixture",
    FOOD_LOOKUP_MEMBER_LIMIT: "4", FOOD_LOOKUP_RESERVE_MICRO_USD: "10000",
    FOOD_LOOKUP_DAILY_MICRO_USD: "120000", FOOD_LOOKUP_MONTHLY_MICRO_USD: "500000",
  }, async (_url, init) => {
    const { mode, text: description } = JSON.parse(JSON.parse(init.body).input);
    if (mode !== "read" && mode !== "reply") throw new Error("Unexpected planner fixture request.");
    if (mode === "read" && description.toLowerCase() === "diet coke") {
      const drink = { name: "Diet Coke", amount: null, unit: "ml", preparation: "as-sold", imageUrl: defaultMealImage,
        per100: { calories: 0, protein: 0, fat: 0, carbs: 0, fiber: null, sodium: 8.3 },
        packOptions: [{ format: "can", size: 300, unit: "ml" }, { format: "can", size: 330, unit: "ml" },
          { format: "glass bottle", size: 200, unit: "ml" }], packCount: null, gramsPer100ml: 100 };
      return Response.json({ status: "completed", output: [{ type: "message", status: "completed",
        content: [{ type: "output_text", text: JSON.stringify({ intent: "eaten", items: [drink] }) }] }] });
    }
    const text = JSON.stringify({ ...nutritionReply("edit-count", mode), intent: "planned" });
    return Response.json({ status: "completed", output: [
      { type: "message", status: "completed", content: [{ type: "output_text", text }] },
    ] });
  });
}
const planner = process.env.CERTAIN_PLANNER_FIXTURE === "1" ? await mealFixture() : null;
const health = process.env.CERTAIN_HEALTH_FIXTURE === "1";
const reportDays = ["2026-01-12", "2026-05-21", "2026-12-18"];
const panels = reportDays.map((date, index) => ({
  id: index + 1, report_date: date, uploaded_date: date,
  results: [
    ["Vitamin D","ng/mL","30–100",12,18,24], ["Ferritin","ng/mL","15–150",36,22,11],
    ["LDL cholesterol","mg/dL","<100",158,123,118], ["HbA1c","%","4-5.6",6.1,5.9,5.5],
    ["Fasting glucose","mg/dL","70-99",105,102,92], ["Vitamin B12","pg/mL","200-900",306,328,416],
  ].map(([test,unit,reference_range,...values]) => ({ test, unit, reference_range, value: String(values[index]) })),
}));
const tagged = health ? JSON.parse(readFileSync(new URL("../supabase/health-bites.sql", import.meta.url), "utf8")
  .split("$bites$")[1]).filter(item => item.id === "oats") : [];
const photoDays = ["2026-11-24","2026-12-22"];
const healthEvents = new Set();
let consultationSaved = false;
const award = process.env.CERTAIN_AWARD_FIXTURE === "1" ? {
  id: "997f704b-756c-4a72-b534-4085b0d6be51", kind: "private", headline: "",
  award_title: "The Comeback Award", award_medal: "comeback", award_opened_at: null,
  body: "You made time for all three sessions after two weeks away. I noticed.", created_at: now.toISOString(),
} : null;
const earnedOpens = new Map();
const awardVoice = award && process.env.CERTAIN_AWARD_VOICE_FIXTURE === "1"
  ? readFileSync(new URL("./fixtures/award-voice.m4a", import.meta.url)) : null;
if (awardVoice) award.award_voice_duration_ms = 8000;
const server = createServer(async (req, res) => {
  const respond = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (health && /^\/fixture\/(front|side|back)-[01]\.png$/.test(req.url)) {
    const name = req.url.split("/").pop();
    const bytes = readFileSync(new URL(`./fixtures/health/${name}`,import.meta.url));
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
    return res.end(bytes);
  }
  if (health && req.url === "/fixture/health-events") return respond(200, [...healthEvents]);
  if (req.headers.authorization !== "Bearer uitest_token") return respond(403, { error: "Use the isolated UI test." });
  if (req.url === "/api/mobile/health") {
    return respond(200, { version:1, reports: health ? panels : [], bites: tagged });
  }
  if (req.url.split("?")[0] === "/api/mobile/coach-messages" && req.method === "GET") {
    const id = new URL(req.url,"http://127.0.0.1").searchParams.get("id");
    const awards = award && req.headers["x-certain-coach-awards"] === "1" ? [award] : [];
    const notices = threadRows.filter(t => t.notice_id).map(t => ({
      id: t.notice_id, kind: "private", headline: "", body: t.body, created_at: t.created_at,
    }));
    const all = [...notices, ...messages];
    return respond(200, { messages: id ? [...all, ...awards].filter(m => id === m.id) : all,
      awards: id ? [] : awards, next_award: null });
  }
  if (awardVoice && req.method === "GET" && req.url === `/api/mobile/coach-awards/voice?id=${award.id}`) {
    res.writeHead(200, { "Content-Type":"audio/mp4", "Cache-Control":"private, no-store" });
    return res.end(awardVoice);
  }
  if (req.url === "/api/mobile/coach-awards/open" && req.method === "POST" && award) {
    let data = "";
    for await (const chunk of req) data += chunk;
    const { id } = JSON.parse(data);
    if (/^(workout:|habit:)/.test(id)) {
      if (!earnedOpens.has(id)) earnedOpens.set(id, new Date().toISOString());
      return respond(200, { id, opened_at: earnedOpens.get(id) });
    }
    if (id !== award.id) return respond(404, { error: "Award unavailable." });
    award.award_opened_at ??= new Date().toISOString();
    return respond(200, { id: award.id, opened_at: award.award_opened_at });
  }
  if (req.url === "/api/mobile/leads/consultation" && req.method === "POST" && process.env.CERTAIN_FREE_FIXTURE === "1") {
    let data = "";
    for await (const chunk of req) data += chunk;
    try {
      const { email, goal } = JSON.parse(data);
      if (!email?.trim() || !goal?.trim()) return respond(400, { error: "Incomplete consultation." });
    } catch {
      return respond(400, { error: "Invalid consultation." });
    }
    if (consultationSaved) return respond(409, { error: "More than one request in this test." });
    consultationSaved = true;
    return respond(200, { saved: true });
  }
  if (req.url === "/api/mobile/onboarding") {
    const messages = threads ? {coach_messages_version:1, coach_threads_version:1}
      : award || process.env.CERTAIN_MESSAGE_FIXTURE === "1" ? { coach_messages_version: 1 } : {};
    if (process.env.CERTAIN_FREE_FIXTURE === "1") {
      return respond(200, { ...messages, tier: "free", setup_completed_at: today, daily_checkins: checkins,
        weekly_checkins: [], checklist: { baseline_completed: true, blood_report_status: "none", plan_ready: false } });
    }
    return respond(200, { ...messages, tier: "paid", coaching_version: 1, setup_completed_at: today, plan,
      coach_directive: "Keep office lunches simple. Tell me if a morning feels rushed.",
      ...(health ? {
        reports: panels.map(p => ({ id:p.id, created_at:p.report_date, filename:`Panel ${p.id}.pdf`,
          content_type:"application/pdf", size_bytes:512, confirmed:true })),
        progress_photos: photoDays.flatMap((date,i) => ["Front","Side","Back"].map(pose => {
          const name = `${pose.toLowerCase()}-${i}.png`;
          return { captured_date:date, pose, storage_path:`sample/${name}`,
            photo_url:`http://127.0.0.1:${server.address().port}/fixture/${name}` };
        })),
      } : {}),
      daily_checkins: checkins,
      weekly_checkins: week ? [week] : [], targets: { calories: 2100, protein: 100, fat: 80, carbs: 245, steps: 7500 },
      checklist: { baseline_completed: true, blood_report_status: health ? "confirmed" : "none", plan_ready: true } });
  }
  if (req.url === "/api/mobile/daily-checkin" && req.method === "PUT") {
    let data = "";
    for await (const chunk of req) data += chunk;
    const { checkin_date, weight, weight_unit } = JSON.parse(data);
    const weight_kg = Math.round((weight_unit === "lbs" ? weight / 2.20462262 : weight) * 100) / 100;
    const checkin = { checkin_date, weight_unit, weight_kg, display_weight: weight };
    const previous = checkins.findIndex(row => row.checkin_date === checkin_date);
    if (previous >= 0) checkins.splice(previous, 1);
    checkins.unshift(checkin);
    return respond(200, { saved: true, checkin });
  }
  if (req.url === "/api/mobile/sync/activity" && req.method === "POST") {
    let data = "";
    for await (const chunk of req) data += chunk;
    try {
      const changes = activityBatch(JSON.parse(data));
      return respond(200, { accepted: changes.map(item => item.mutation_id) });
    } catch {
      return respond(400, { error: "Invalid activity batch." });
    }
  }
  if (req.url === "/api/mobile/sync/telemetry") {
    if (req.method === "GET") return respond(200, { has_backup: false });
    let data = "";
    for await (const chunk of req) data += chunk;
    return respond(200, { synced: true, partial_updates: true, backup_saved: !!JSON.parse(data).backup_snapshot });
  }
  if (req.url === "/api/mobile/events") {
    let data = "";
    for await (const chunk of req) data += chunk;
    const events = JSON.parse(data || "{}").events;
    if (!Array.isArray(events) || events.length > 100) return respond(400, { error: "Invalid event batch." });
    if (health) for (const event of events) {
      if (event.payload?.surface === "health") healthEvents.add(event.event_name);
    }
    return respond(200, { saved: true, accepted: events.length });
  }
  const url = new URL(req.url, "http://127.0.0.1");
  if (threads && url.pathname.startsWith("/api/mobile/coach-threads")) {
    try {
      if (url.pathname.endsWith("/voice")) {
        const bytes = await readThreadVoice(threadRest, voiceStorage, owner, url.searchParams);
        res.writeHead(200, { "Content-Type":"audio/mp4", "Cache-Control":"no-store" });
        return res.end(bytes);
      }
      if (req.method === "GET") return respond(200, await threadPage(threadRest,owner,null));
      let data="";
      for await (const chunk of req) data += chunk;
      return respond(200, await replyToThread(threadRest,voiceStorage,owner,JSON.parse(data)));
    } catch (error) { return respond(error.status || 500, { error:error.message }); }
  }
  const meal = url.pathname === "/api/mobile/foods/meal" && req.method === "POST";
  if (!meal && !["/api/mobile/coaching","/api/mobile/coaching/voice","/api/mobile/sync/habits","/api/mobile/sync/food-library","/api/mobile/foods/resolve"].includes(url.pathname)) return respond(404, { error: "Unknown fixture route." });
  const rest = async (path, options = {}) => {
    const now = new Date().toISOString();
    if (path.startsWith("app_weekly_checkins")) {
      if (options.body) week = { id: 1, ...week, ...options.body };
      return week ? [week] : [];
    }
    if (path === "rpc/record_coaching_day") {
      const { item_id, expected_revision, mutation_id, scheduled_day, answer } = options.body;
      if (item?.id !== item_id.toLowerCase() || item.revision !== expected_revision) return false;
      const days = item.trial_days.filter(d => d.action_date !== scheduled_day);
      if (answer !== "undo") days.push({ action_date: scheduled_day, response: answer });
      item = { ...item, revision: item.revision + 1, last_mutation: mutation_id, trial_days: days, updated_at: now };
      return true;
    }
    if (options.method === "POST") {
      item = { ...options.body, id: options.body.id.toLowerCase(), revision: 2, created_at:now, reviewed_at: now, reply: "Let’s keep the bowl. Set aside a portion while you clear up dinner.",
        replied_at: now, experiment: "Pack lunch after dinner", question: "Did packing lunch at night make mornings easier?",
        action_dates: [today, localDate(2)], action_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        action_time: "20:00", action_label: "Lunch packed", trial_days: [],
        follow_up_date: localDate(7), updated_at: now, lesson_shared: false };
    } else if (options.method === "PATCH") {
      if (!path.includes(`revision=eq.${item.revision}`)) return [];
      item = { ...item, ...options.body, revision: item.revision + 1, updated_at: now };
    }
    const requested = new URLSearchParams(path.split("?")[1]).get("id");
    return item && (!requested || requested.toLowerCase() === `eq.${item.id.toLowerCase()}`) ? [item] : [];
  };
  try {
    if (url.pathname.endsWith("/voice") && req.method === "GET") {
      const bytes = await readCoachingVoice(rest, voiceStorage, owner, url.searchParams.get("id"));
      res.writeHead(200, { "Content-Type": "audio/mp4", "Cache-Control": "no-store" });
      return res.end(bytes);
    }
    let data = "";
    for await (const chunk of req) data += chunk;
    if (meal) return respond(200, planner ? await planner("meal", JSON.parse(data)) : { status: "disabled" });
    if (url.pathname === "/api/mobile/foods/resolve") {
      const { requestId, items } = foodBatch(JSON.parse(data));
      if (items.length === 1 && items[0].product === "chicken sausages" && items[0].preparation === "as-sold") {
        return respond(200, { requestId, revision: 1, items: [{ key: items[0].key, status: "not_found" }] });
      }
      if (items.length !== 1 || items[0].product !== "fixture curd") return respond(400, { error: "Expected one isolated miss." });
      return respond(200, { requestId, revision: 1, items: [{ key: items[0].key, status: "matched", food: {
        id: "fixture-curd", name: "Fixture curd", source: "catalog", category: "Dairy", unit: "g", aliases: [],
        portion: 100, portionLabel: "100 g", nutrients: { calories: 68, protein: 3.2, carbs: 4.8, fat: 4 },
        catalog: { revision: "a".repeat(64), preparation: "as-sold", method: "reference", reference: "usda:171284", carbBasis: "total" },
      } }] });
    }
    if (url.pathname === "/api/mobile/sync/food-library") return respond(200, fixtureLibrary(JSON.parse(data)));
    if (url.pathname === "/api/mobile/sync/habits") return respond(200, fixtureHabits(JSON.parse(data)));
    respond(200, await coachingRequest(rest, owner, req.method, JSON.parse(data || "{}"), voiceStorage));
  } catch (error) {
    respond(error.status || 500, { error: error.message });
  }
});
server.listen(0, "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}`));
