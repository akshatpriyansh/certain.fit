// Loopback-only XCUITest fixture. Uses the real member request handler and no external services.
import { createServer } from "node:http";
import { coachingRequest } from "../lib/coaching.js";

const owner = "user_uitest";
const now = new Date();
const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const totals = { kcal: 400, protein_g: 20, fat_g: 12, carbs_g: 50 };
const plan = { title: "Fixture plan", version: 3, plan_date: today, nutrition_plan: {
  start_date: today, end_date: today, days: [{ date: today, day_index: 0, weekday: "Today", label: today, totals,
    meals: [{ meal_id: "fixture-lunch", slot: "Lunch", name: "Lunch bowl", totals, time: "13:00", links: [] }] }],
} };
let item;
let week;
const server = createServer(async (req, res) => {
  const respond = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (req.headers.authorization !== "Bearer uitest_token") return respond(403, { error: "Use the isolated UI test." });
  if (req.url === "/api/mobile/onboarding") {
    return respond(200, { tier: "paid", coaching_version: 1, setup_completed_at: today, plan,
      weekly_checkins: week ? [week] : [], targets: { calories: 2000, protein: 110, steps: 8000 },
      checklist: { baseline_completed: true, blood_report_status: "none", plan_ready: true } });
  }
  if (req.url === "/api/mobile/sync/telemetry") return respond(200, { has_backup: false, synced: true });
  if (req.url === "/api/mobile/events") return respond(200, { saved: true });
  if (req.url !== "/api/mobile/coaching") return respond(404, { error: "Unknown fixture route." });
  const rest = async (path, options = {}) => {
    const now = new Date().toISOString();
    if (path.startsWith("app_weekly_checkins")) {
      if (options.body) week = { id: 1, ...week, ...options.body };
      return week ? [week] : [];
    }
    if (options.method === "POST") {
      item = { ...options.body, revision: 2, reviewed_at: now, reply: "Let's try one small change.",
        replied_at: now, experiment: "Pack lunch the night before", question: "Was that easier?",
        follow_up_date: options.body.activity_date, updated_at: now, lesson_shared: false };
    } else if (options.method === "PATCH") {
      if (!path.includes(`revision=eq.${item.revision}`)) return [];
      item = { ...item, ...options.body, revision: item.revision + 1, updated_at: now };
    }
    return item ? [item] : [];
  };
  try {
    let data = "";
    for await (const chunk of req) data += chunk;
    respond(200, await coachingRequest(rest, owner, req.method, JSON.parse(data || "{}")));
  } catch (error) {
    respond(error.status || 500, { error: error.message });
  }
});
server.listen(0, "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}`));
