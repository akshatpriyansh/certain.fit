import { parseVoiceNote, voicePath, voicePrefix } from "./coaching-voice.js";

const kinds = new Set(["help", "change", "win", "meal", "workout", "habit"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fields = "id,kind,activity_date,subject,item_id,plan_version,reason,note,voice_duration_ms,weekly_id,reviewed_at,reply,replied_at,experiment,question,follow_up_date,choice,choice_note,choice_at,outcome,outcome_note,outcome_at,lesson_shared,revision,created_at,updated_at".split(",");
const closed = new Set(["handled", "keep", "adjust", "retire"]);
const schedule = ["action_dates", "action_label", "action_time", "action_timezone"];
const dates = "trial_days:app_coaching_days(action_date,response)";

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function text(value, max) {
  if (value == null) return null;
  if (typeof value !== "string" || value.trim().length > max) fail(`Use at most ${max} characters.`);
  return value.trim() || null;
}

export function day(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    fail("Choose a valid calendar date.");
  }
  return value;
}

function publicItem(row) {
  const item = Object.fromEntries([...fields, ...schedule].map(key => [key, row[key]]));
  const trial_days = (row.trial_days ?? []).map(({ action_date, response }) => ({ action_date, response }));
  return { ...item, trial_days, closed: closed.has(row.decision), lesson: row.lesson_shared ? row.lesson : null };
}

const returning = { Prefer: "return=representation" };
const insertOnce = { Prefer: "resolution=ignore-duplicates,return=representation" };

export async function readCoachingVoice(rest, storage, owner, id, { award = false } = {}) {
  if (typeof id !== "string" || !uuid.test(id)) fail("Invalid coaching item.");
  const table = award ? "coach_award_feed" : "app_coaching";
  const scope = award ? "&award_title=not.is.null&award_voice_duration_ms=not.is.null" : "";
  const rows = await rest(`${table}?workos_user_id=eq.${encodeURIComponent(owner)}&id=eq.${id}${scope}` +
    `&select=id,workos_user_id,voice_path${award ? ",batch_id" : ""}&limit=1`);
  const row = rows?.[0];
  if (award && !uuid.test(row?.batch_id)) fail("Voice note not found.", 404);
  const prefix = voicePrefix(owner, award ? `award-${row.batch_id}` : id);
  if (row?.workos_user_id !== owner || row.id !== id.toLowerCase() || !row.voice_path?.startsWith(prefix) ||
      !/^[a-f0-9]{64}\.m4a$/.test(row.voice_path.slice(prefix.length))) fail("Voice note not found.", 404);
  return storage.read(row.voice_path);
}

export async function coachingRequest(rest, owner, method, body, storage) {
  const scope = `workos_user_id=eq.${encodeURIComponent(owner)}`;
  if (method === "GET") {
    const items = [];
    let cursor = "";
    for (;;) {
      const page = await rest(`app_coaching?${scope}&select=${[...fields, ...schedule, dates].join(",")},decision,lesson&order=id.asc&limit=200${cursor}`);
      if (!Array.isArray(page)) fail("Could not load coaching history.", 502);
      items.push(...page.map(publicItem));
      if (page.length < 200) return {
        items: items.sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
        capabilities: ["trial_days", "edit_choice", "edit_outcome", ...(storage ? ["voice_notes"] : [])],
      };
      const next = `&id=gt.${page.at(-1).id}`;
      if (next <= cursor) fail("Could not finish loading coaching history.", 502);
      cursor = next;
    }
  }
  if (method !== "POST") fail("Use GET or POST.", 405);
  if (!body || typeof body !== "object" || Array.isArray(body)) fail("Invalid update.");
  const { action, id, revision } = body;
  if ("voice_path" in body || "voice_duration_ms" in body || ("voice_audio" in body && action !== "create")) {
    fail("Attach a recording to a new update.");
  }
  if (typeof body.mutation_id !== "string" || !uuid.test(body.mutation_id)) fail("Missing update identifier.");
  const mutation = body.mutation_id.toLowerCase();
  const now = new Date().toISOString();
  if (action === "reflect") {
    const week = day(body.week_start);
    if (new Date(week).getUTCDay() !== 1) fail("Choose the Monday starting this week.");
    const reflection = {
      worked: text(body.worked, 600), obstacle: text(body.obstacle, 600), confidence: text(body.confidence, 40),
    };
    if (!Object.values(reflection).some(Boolean)) fail("Answer at least one question.");
    if (reflection.confidence && !["ready", "unsure", "simplify"].includes(reflection.confidence)) fail("Invalid confidence.");
    const path = `app_weekly_checkins?${scope}&week_start=eq.${week}`;
    const previous = (await rest(`${path}&select=id,reflection_id&limit=1`))?.[0];
    if (previous?.reflection_id === mutation) return { saved: true, mutation_id: mutation };
    if ((previous?.reflection_id ?? null) !== (body.previous_id == null ? null : String(body.previous_id).toLowerCase())) {
      fail("Your reflection has changed. Refresh and try again.", 409);
    }
    const patch = { reflection, reflection_id: mutation, updated_at: now };
    const result = previous
      ? await rest(`${path}&reflection_id=${previous.reflection_id ? `eq.${previous.reflection_id}` : "is.null"}`, {
          method: "PATCH", body: patch, headers: returning,
        })
      : await rest("app_weekly_checkins?on_conflict=workos_user_id,week_start", {
          method: "POST", headers: insertOnce,
          body: { ...patch, workos_user_id: owner, week_start: week, uploaded_date: day(body.activity_date) },
        });
    if (result?.[0]?.reflection_id !== mutation) {
      const current = (await rest(`${path}&select=reflection_id&limit=1`))?.[0];
      if (current?.reflection_id !== mutation) fail("The reflection changed. Refresh before editing.", 409);
    }
    return { saved: true, mutation_id: mutation };
  }
  if (typeof id !== "string" || !uuid.test(id)) fail("Invalid coaching item.");
  const path = `app_coaching?${scope}&id=eq.${id}`;
  const lookup = async () => (await rest(`${path}&select=*,${dates}&limit=1`))?.[0];
  let row;
  if (action === "create") {
    if (!kinds.has(body.kind)) fail("Choose a valid type of update.");
    const item = {
      id, workos_user_id: owner, kind: body.kind, activity_date: day(body.activity_date),
      subject: text(body.subject, 250), item_id: text(body.item_id, 120),
      plan_version: body.plan_version ?? null, reason: text(body.reason, 120), note: text(body.note, 1500),
      last_mutation: mutation,
    };
    if (item.plan_version !== null && (!Number.isSafeInteger(item.plan_version) || item.plan_version < 1 || item.plan_version > 2147483647)) fail("Invalid plan version.");
    if (!item.reason && !item.note && !body.voice_audio) fail("Enter a note or reason, or record a voice note.");
    if (["meal","workout","habit"].includes(item.kind) && (!item.subject || !item.item_id)) {
      fail("Select the item and add feedback.");
    }
    const voice = "voice_audio" in body ? parseVoiceNote(body.voice_audio) : null;
    if (voice) {
      if (!storage) fail("Voice notes are unavailable.", 503);
      item.voice_path = voicePath(owner, id, voice.bytes);
      item.voice_duration_ms = voice.duration;
      row = await lookup();
      if (!row) await storage.put(item.voice_path, voice.bytes);
    }
    if (!row) {
      try {
        const saved = await rest("app_coaching?on_conflict=id", { method: "POST", body: item, headers: insertOnce });
        row = saved?.[0] ?? await lookup();
      } catch (error) {
        if (!voice) throw error;
        // A timed-out insert may have committed. Never remove an acknowledged or ambiguous object.
        row = await lookup();
        if (!row) {
          await storage.remove(item.voice_path);
          throw error;
        }
      }
      if (voice && row?.voice_path !== item.voice_path) await storage.remove(item.voice_path);
    }
    if (!row || row.workos_user_id !== owner || row.kind !== item.kind) fail("Could not confirm this update.", 409);
    if (["reason","note","item_id","activity_date","subject","plan_version","voice_path"].some(key => (row[key] ?? null) !== (item[key] ?? null))) {
      fail("This update already exists. Refresh before editing.", 409);
    }
  } else {
    const item = await lookup();
    if (!item || item.workos_user_id !== owner) fail("Update not found.", 404);
    if (item.last_mutation === mutation) return { saved: true, mutation_id: mutation, item: publicItem(item) };
    if (!Number.isSafeInteger(revision) || item.revision !== revision) fail("This update has changed. Refresh and review it.", 409);
    const patch = { last_mutation: mutation };
    if (action === "day") {
      const date = day(body.activity_date);
      if (!["done", "skipped", "undo"].includes(body.day_response)) fail("Choose done, not today or undo.");
      if (item.choice !== "accepted" || item.outcome || closed.has(item.decision) ||
          !item.action_dates?.includes(date) || !item.action_timezone) fail("This day is no longer open.", 409);
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: item.action_timezone }).format(new Date());
      if (date > today) fail("You cannot record a future day.");
      const saved = await rest("rpc/record_coaching_day", { method: "POST", body: {
        owner_id: owner, item_id: id, expected_revision: revision, mutation_id: mutation,
        scheduled_day: date, answer: body.day_response,
      } });
      if (saved !== true) fail("This trial changed. Refresh before recording the day.", 409);
      row = await lookup();
      if (!row || row.last_mutation !== mutation) fail("Refresh to see the latest response.", 409);
      return { saved: true, mutation_id: mutation, item: publicItem(row) };
    } else if (action === "edit") {
      if (item.reply || item.kind === "weekly") fail("This update has already been answered. Start a new update.", 409);
      Object.assign(patch, { note: text(body.note, 1500), reason: text(body.reason, 120), reviewed_at: null,
        decision: null, decision_at: null });
      if (!patch.note && !patch.reason && !item.voice_path) fail("Enter a note or reason.");
    } else if (action === "choice") {
      if (!item.experiment || item.outcome || closed.has(item.decision)) fail("This proposal is no longer open.", 409);
      if (!["accepted","declined"].includes(body.choice)) fail("Choose whether the change fits.");
      if (item.choice) patch.response_changed = true;
      Object.assign(patch, { choice: body.choice, choice_note: text(body.note, 1000),
        choice_at: item.choice === body.choice ? item.choice_at : now, decision: null, decision_at: null });
    } else if (action === "outcome") {
      if (item.choice !== "accepted" || closed.has(item.decision)) fail("This is not an active experiment.", 409);
      if (!["helped","partly","not_helpful","not_tried"].includes(body.outcome)) fail("Choose an outcome.");
      if (item.outcome) patch.response_changed = true;
      Object.assign(patch, { outcome: body.outcome, outcome_note: text(body.note, 1000), outcome_at: now, decision: null, decision_at: null });
    } else if (action === "journal") {
      if (!item.outcome) fail("Reflect on the change first.");
      if (typeof body.share !== "boolean") fail("Choose whether to share this lesson.");
      patch.lesson = body.share ? text(body.lesson, 1000) : null;
      if (body.share && !patch.lesson) fail("Write a lesson to share.");
      patch.lesson_shared = body.share;
    } else {
      fail("Unknown coaching action.");
    }
    const saved = await rest(`${path}&revision=eq.${revision}&select=*,${dates}`, { method: "PATCH", body: patch, headers: returning });
    row = saved?.[0] ?? await lookup();
    if (!row || row.last_mutation !== mutation) fail("This item changed. Refresh and try again.", 409);
  }
  return { saved: true, mutation_id: mutation, item: publicItem(row) };
}
