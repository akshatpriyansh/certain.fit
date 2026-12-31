import crypto from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { coachingRequest, day, readCoachingVoice } from "../../lib/coaching.js";
import { voiceStorage } from "../../lib/coaching-voice.js";
import { readThreadVoice, replyToThread, threadPage } from "../../lib/coach-threads.js";
import { confirmsHabitBatch, habitBatch } from "../../lib/habits.js";
import { confirmsFoodLibrary, foodLibraryBatch } from "../../lib/food-library.js";
import { activityBatch, confirmsActivity } from "../../lib/member-activity.js";
import { usagePayload } from "../../lib/product-usage.js";
import { resolutionRequest } from "../../lib/food-resolution.js";
import { foodService, runFoodJobs } from "../../lib/food-provider.js";
import { hostedLunaDiagnostics } from "../../lib/luna-diagnostics.js";
import { mealPlannerEnabled, mealPlannerRequest } from "../../lib/meal-planner.js";
import { authorizedWorker, deliverProgrammePushes, registerProgrammeDevice } from "../../lib/programme-push.js";
import { firebaseAccess, firebaseSend, mobileDevice, mobilePushReady } from "../../lib/mobile-push.js";

const MAX_REPORT_BYTES = 25 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);
const DIETARY_PATTERNS = new Set(["Non-Vegetarian", "Eggetarian", "Vegetarian", "Vegan", "Jain / Custom"]);

function base64UrlToBuffer(input) {
  let b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4;
  if (pad > 0) b64 += "=".repeat(4 - pad);
  return Buffer.from(b64, "base64");
}

// Match the mobile WorkOS plan projection for report visibility, not coaching assignment.
function hasHealthPremium(claims) {
  const fields = new Map();
  if (claims.metadata && typeof claims.metadata === "object" && !Array.isArray(claims.metadata)) {
    for (const [name, value] of Object.entries(claims.metadata)) {
      const key = name.toLowerCase();
      if (value != null && (name === key || !fields.has(key))) fields.set(key, value);
    }
  }
  const external = new Map();
  if (typeof claims.external_id === "string") {
    const raw = claims.external_id.trim().toLowerCase();
    if (["paid", "premium", "coached", "free"].includes(raw)) external.set("tier", raw);
    for (const part of raw.split(/[,;]/)) {
      const pair = part.split(/[:=]/);
      if (pair.length === 2) external.set(pair[0].trim(), pair[1].trim());
    }
  }
  function field(...keys) {
    for (const key of keys) {
      const value = fields.get(key) ?? claims[key] ?? claims[`urn:certain:${key}`];
      if (["string", "boolean", "number"].includes(typeof value) && String(value).trim()) {
        return String(value).trim().toLowerCase();
      }
    }
    for (const key of keys) if (external.get(key)) return external.get(key);
  }
  return ["paid", "premium", "member", "pro", "coached", "coaching", "private", "vip", "active"]
    .includes(field("tier", "plan", "membership")) ||
    ["true", "1", "yes", "active"].includes(field("paid", "is_paid", "premium", "coached", "is_coached"));
}

async function verifyWorkOSAccessToken(req) {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+([A-Za-z0-9\-._~+/]+=*)$/i);
  if (!match) {
    throw Object.assign(new Error("Missing Authorization bearer token."), { status: 401 });
  }

  const clientId = String(
    process.env.WORKOS_CLIENT_ID || "client_01M95JJE2WP29YP24QYQNJEPY2"
  ).trim();
  if (!/^client_[A-Za-z0-9]{10,48}$/.test(clientId)) {
    throw Object.assign(new Error("Invalid WorkOS client_id."), { status: 400 });
  }

  const parts = match[1].split(".");
  if (parts.length !== 3) {
    throw Object.assign(new Error("Invalid access token format."), { status: 401 });
  }

  const header = JSON.parse(base64UrlToBuffer(parts[0]).toString("utf8"));
  const payload = JSON.parse(base64UrlToBuffer(parts[1]).toString("utf8"));
  const signature = base64UrlToBuffer(parts[2]);

  if (header.alg !== "RS256") {
    throw Object.assign(new Error("Unsupported token signing algorithm."), { status: 401 });
  }

  const jwksResponse = await fetch(
    `https://api.workos.com/sso/jwks/${encodeURIComponent(clientId)}`,
    { headers: { Accept: "application/json" } }
  );
  if (!jwksResponse.ok) {
    throw Object.assign(new Error("Unable to fetch authentication public keys."), { status: 401 });
  }

  const { keys } = await jwksResponse.json();
  const jwk =
    (header.kid && keys?.find((k) => k.kid === header.kid && k.kty === "RSA")) ||
    keys?.find((k) => k.kty === "RSA");
  if (!jwk) {
    throw Object.assign(new Error("Matching signing key not found."), { status: 401 });
  }

  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, "utf8");
  if (!crypto.verify("RSA-SHA256", signingInput, publicKey, signature)) {
    throw Object.assign(new Error("Invalid token signature."), { status: 401 });
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(payload.exp) || payload.exp < nowSeconds - 30) {
    throw Object.assign(new Error("Session token has expired."), { status: 401 });
  }
  const audiences = (Array.isArray(payload.aud) ? payload.aud : [payload.aud])
    .filter(a => typeof a === "string" && a.startsWith("client_"));
  if ((payload.nbf != null && (!Number.isFinite(payload.nbf) || payload.nbf > nowSeconds + 30)) ||
      (payload.client_id != null && payload.client_id !== clientId) ||
      (audiences.length && !audiences.includes(clientId))) {
    throw Object.assign(new Error("Session token does not match this application."), { status: 401 });
  }

  if (typeof payload.sub !== "string" || !/^user_[A-Za-z0-9]+$/.test(payload.sub)) {
    throw Object.assign(new Error("Invalid user identifier."), { status: 401 });
  }

  const jwtTier = String(
    payload?.metadata?.tier || payload?.["urn:certain:tier"] || "free"
  ).toLowerCase();

  return {
    workosUserId: payload.sub,
    mobilePlatform: /^(ios|android)-beta\.\d{1,9}$/.exec(req.headers["x-certain-app-build"] || "")?.[1],
    localDay: req.headers["x-certain-day"],
    healthPremium: hasHealthPremium(payload),
    email: String(payload.email || "").trim().toLowerCase() || null,
    name: String(payload.name || req.headers["x-user-name"] || "Certain Member").trim().slice(0, 120),
    tier: ["paid", "premium", "coached"].includes(jwtTier) ? "paid" : "free",
  };
}

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) return null;
  return { url, key };
}

async function sbRest(sb, path, { method = "GET", body, headers = {}, signal } = {}) {
  const resp = await fetch(`${sb.url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: sb.key,
      Authorization: `Bearer ${sb.key}`,
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  const text = await resp.text();
  if (!resp.ok) {
    if (resp.status === 410) throw Object.assign(new Error("Account was removed."), { status: 410 });
    throw Object.assign(new Error(`Database error (${resp.status}).`), { status: 502, detail: text });
  }
  return text ? JSON.parse(text) : null;
}

async function ensureClientRow(sb, identity, select = "*") {
  const uid = encodeURIComponent(identity.workosUserId);
  const existing = await sbRest(sb, `app_clients?workos_user_id=eq.${uid}&limit=1&select=${select}`);
  if (Array.isArray(existing) && existing.length > 0) {
    return existing[0];
  }

  if (identity.mobilePlatform) {
    const localDay = identity.localDay ? day(identity.localDay) : new Date().toISOString().slice(0, 10);
    const client = await sbRest(sb, "rpc/create_mobile_member", {
      method: "POST",
      body: { p_owner: identity.workosUserId, p_email: identity.email, p_name: identity.name,
        p_tier: identity.tier, p_day: localDay },
    });
    if (client?.workos_user_id !== identity.workosUserId)
      throw Object.assign(new Error("Could not confirm the app account."), { status: 502 });
    return client;
  }

  const inserted = await sbRest(sb, "app_clients?on_conflict=workos_user_id", {
    method: "POST",
    body: {
      workos_user_id: identity.workosUserId,
      email: identity.email,
      name: identity.name || "Certain Member",
      tier: identity.tier,
    },
    headers: { Prefer: "return=representation,resolution=ignore-duplicates" },
  });
  const client = inserted?.[0] ?? (await sbRest(sb, `app_clients?workos_user_id=eq.${uid}&limit=1`))?.[0];
  if (!client) throw Object.assign(new Error("Could not confirm the app account."), { status: 502 });
  return client;
}

function toFiniteNumberOrNull(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function mondayIsoForDate(dateStr) {
  const parsed = new Date(`${String(dateStr).slice(0, 10)}T12:00:00Z`);
  const d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

function photoPrefix(owner) {
  return `${crypto.createHash("sha256").update(owner).digest("hex").slice(0, 16)}/`;
}

function ownsPhoto(owner, path) {
  const prefix = photoPrefix(owner);
  return typeof path === "string" && path.length <= 120 && path.startsWith(prefix) &&
    /^[a-z0-9_-]+\.(jpe?g|png)$/i.test(path.slice(prefix.length));
}

async function verifyUpload(sb, bucket, path, type, expectedSize) {
  // Signed PUT and registration are separate requests. Never acknowledge a missing or partial object.
  const result = await fetch(`${sb.url}/storage/v1/object/${bucket}/${path}`, {
    method: "HEAD", headers: { apikey: sb.key, Authorization: `Bearer ${sb.key}` },
  });
  const bytes = Number(result.headers.get("content-length"));
  const limit = bucket === "blood-reports" ? MAX_REPORT_BYTES : 2 * 1024 * 1024;
  const mime = result.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!result.ok || mime !== type || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > limit ||
      (expectedSize != null && bytes !== expectedSize)) {
    throw Object.assign(new Error("Upload not confirmed. Check the file and retry."), { status: 409 });
  }
}

async function photoRemoved(sb, owner, path) {
  const rows = await sbRest(sb, `app_events?workos_user_id=eq.${encodeURIComponent(owner)}` +
    `&event_name=eq.progress_photo.deleted&entity_id=eq.${encodeURIComponent(path)}&select=id&limit=1`);
  return rows.length !== 0;
}

async function loadPhotoEvents(sb, uid) {
  const base = `app_events?workos_user_id=eq.${uid}&order=id.desc&limit=250`;
  const recent = await sbRest(sb, `${base}&event_name=in.(progress_photo.added,progress_photo.deleted)` +
    "&select=id,event_uuid,event_name,entity_id,payload,client_ts");
  // A device may have been offline longer than the visible photo timeline.
  let page = recent;
  while (page.length === 250) {
    const before = page.at(-1).id;
    page = await sbRest(sb, `${base}&event_name=eq.progress_photo.deleted&id=lt.${before}&select=id,event_name,entity_id`);
    if (page.length && !(Number(page.at(-1).id) < Number(before))) {
      throw Object.assign(new Error("Could not confirm photo history."), { status: 502 });
    }
    recent.push(...page);
  }
  return recent;
}

async function signStorageReadUrls(sb, bucket, paths, expiresIn = 3600) {
  const unique = Array.from(new Set(paths.filter(Boolean)));
  if (unique.length === 0) return {};
  try {
    const resp = await fetch(`${sb.url}/storage/v1/object/sign/${bucket}`, {
      method: "POST",
      headers: {
        apikey: sb.key,
        Authorization: `Bearer ${sb.key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ expiresIn, paths: unique }),
    });
    if (!resp.ok) return {};
    const items = await resp.json();
    const map = {};
    for (const item of items || []) {
      const signed = item?.signedURL || item?.signedUrl;
      if (item?.path && signed) {
        map[item.path] = signed.startsWith("http")
          ? signed
          : `${sb.url}/storage/v1${signed.startsWith("/") ? "" : "/"}${signed}`;
      }
    }
    return map;
  } catch {
    return {};
  }
}

function dailyWeight(row, versioned) {
  return {
    checkin_date: String(row.checkin_date || "").slice(0, 10),
    weight_kg: Number(row.weight_kg),
    display_weight: Number(row.display_weight ?? row.weight_kg),
    weight_unit: row.weight_unit === "lbs" ? "lbs" : "kg",
    updated_at: row.updated_at || null,
    ...(versioned && row.revision != null ? { revision: row.revision } : {}),
  };
}

async function buildOnboardingState(sb, clientRow, mutationID, versioned) {
  const uid = encodeURIComponent(clientRow.workos_user_id);
  const reports = (
    (await sbRest(
      sb,
      `app_blood_reports?workos_user_id=eq.${uid}&upload_status=eq.uploaded&order=created_at.desc`
    )) || []).filter(r => !r.storage_path?.startsWith("crm-onboarded/"));

  const [dailyCheckins, weeklyCheckins, photoEvents] = await Promise.all([
    sbRest(sb, `checkins?workos_user_id=eq.${uid}&order=checkin_date.desc&limit=90`),
    sbRest(sb, `app_weekly_checkins?workos_user_id=eq.${uid}&order=week_start.desc.nullslast,created_at.desc&limit=52`),
    loadPhotoEvents(sb, uid),
  ]);
  const deletedPhotoPaths = new Set();
  for (const ev of photoEvents) {
    if (ev?.event_name === "progress_photo.deleted") {
      const sp = ev?.entity_id || ev?.payload?.storage_path;
      if (ownsPhoto(clientRow.workos_user_id, sp)) deletedPhotoPaths.add(sp);
    }
  }

  const photoPaths = [];
  for (const week of weeklyCheckins) {
    for (const field of ["front_photo_path", "side_photo_path", "back_photo_path"]) {
      if (!ownsPhoto(clientRow.workos_user_id, week[field]) || deletedPhotoPaths.has(week[field])) week[field] = null;
      if (week[field]) photoPaths.push(week[field]);
    }
  }
  for (const ev of photoEvents) {
    const path = ev.payload?.storage_path || ev.entity_id;
    if (ev.event_name === "progress_photo.added" && ownsPhoto(clientRow.workos_user_id, path) && !deletedPhotoPaths.has(path)) {
      photoPaths.push(path);
    }
  }
  const signedPhotoUrls = await signStorageReadUrls(sb, "checkin-photos", photoPaths, 3600);

  const seenPhotoPaths = new Set();
  const progressPhotos = [];
  for (const ev of photoEvents) {
    if (ev?.event_name !== "progress_photo.added") continue;
    const p = ev?.payload && typeof ev.payload === "object" ? ev.payload : {};
    const sp = String(p.storage_path || ev?.entity_id || "").trim();
    const rawPose = String(p.pose || "").trim();
    const pose = rawPose.charAt(0).toUpperCase() + rawPose.slice(1).toLowerCase();
    if (!ownsPhoto(clientRow.workos_user_id, sp) || deletedPhotoPaths.has(sp) || seenPhotoPaths.has(sp)) continue;
    if (!["Front", "Side", "Back"].includes(pose)) continue;
    seenPhotoPaths.add(sp);
    const capDate = String(p.captured_date || ev?.client_ts || "").slice(0, 10);
    progressPhotos.push({
      photo_uuid: ev.event_uuid || sp,
      pose,
      captured_date: capDate,
      week_start: p.week_start || (capDate.length === 10 ? mondayIsoForDate(capDate) : null),
      weight_kg: toFiniteNumberOrNull(p.weight_kg),
      note: p.note ? String(p.note).slice(0, 500) : null,
      storage_path: sp,
      photo_url: signedPhotoUrls[sp] || null,
      source: p.source || "whatsapp",
    });
  }

  for (const w of [...weeklyCheckins].reverse()) {
    const createdDay = String(w.created_at || "").slice(0, 10);
    const capDate = String(w.uploaded_date || w.week_start || createdDay).slice(0, 10);
    const wkStart = String(w.week_start || mondayIsoForDate(capDate)).slice(0, 10);
    for (const [pose, spRaw] of [
      ["Front", w.front_photo_path],
      ["Side", w.side_photo_path],
      ["Back", w.back_photo_path],
    ]) {
      const sp = String(spRaw || "").trim();
      if (!sp || deletedPhotoPaths.has(sp) || seenPhotoPaths.has(sp)) continue;
      seenPhotoPaths.add(sp);
      progressPhotos.push({
        photo_uuid: sp,
        pose,
        captured_date: capDate,
        week_start: wkStart,
        weight_kg: toFiniteNumberOrNull(w.weight_kg),
        note: w.wins_and_obstacles ? String(w.wins_and_obstacles).slice(0, 500) : null,
        storage_path: sp,
        photo_url: signedPhotoUrls[sp] || null,
        source: "weekly_checkin",
      });
    }
  }
  progressPhotos.sort((a, b) => String(a.captured_date).localeCompare(String(b.captured_date)));

  let bloodStatus = "none";
  if (reports.some(r => !r.confirmed_by_coach)) bloodStatus = "uploaded_pending_review";
  else if (reports.length > 0) bloodStatus = "confirmed";
  else if (clientRow.blood_report_deferred) bloodStatus = "deferred";

  const planObj = clientRow.plan_json || null;
  const coachPlanOnly = planObj?.version && planObj.title && (
    planObj.nutrition_plan?.days?.length || planObj.workouts?.length || planObj.habits?.length ||
    planObj.diet_days?.length || planObj.meals_text || planObj.movement_text || planObj.notes_text
  ) ? planObj : null;
  const macroTargetsObj = planObj?.macro_targets || null;
  const targetWeightKg = toFiniteNumberOrNull(clientRow.target_weight_kg) ??
    (clientRow.target_weight_origin ? null : toFiniteNumberOrNull(planObj?.target_weight_kg));
  const startWeightKg = toFiniteNumberOrNull(clientRow.start_weight_kg);
  const pattern = DIETARY_PATTERNS.has(clientRow.dietary_preference) ? clientRow.dietary_preference : null;
  const restrictions = [pattern ? null : clientRow.dietary_preference, clientRow.food_restrictions].filter(Boolean);

  return {
    configured: true,
    ...(typeof mutationID === "string" && UUID_V4_RE.test(mutationID) ? { mutation_id: mutationID } : {}),
    updated_at: clientRow.updated_at || null,
    tier: clientRow.tier || "free",
    setup_completed_at: clientRow.setup_completed_at || null,
    review_date: clientRow.review_date || null,
    review_weekday: clientRow.review_weekday ?? null,
    coaching_version: Object.hasOwn(clientRow, "setup_completed_at") ? 1 : 0,
    coach_directive: clientRow.coach_directive || null,
    macro_targets: macroTargetsObj,
    targets: {
      calories: clientRow.calorie_target ?? macroTargetsObj?.calories ?? null,
      protein: clientRow.protein_target ?? macroTargetsObj?.protein_g ?? null,
      fat: clientRow.fat_target ?? macroTargetsObj?.fat_g ?? null,
      carbs: clientRow.carbs_target ?? macroTargetsObj?.carbs_g ?? null,
      fat_pct: macroTargetsObj?.fat_pct ?? null,
      steps: clientRow.step_target ?? 7500,
      target_weight_kg: targetWeightKg,
      target_weight_origin: clientRow.target_weight_origin ?? (targetWeightKg == null ? null : "legacy"),
      start_weight_kg: startWeightKg,
    },
    profile: {
      name: clientRow.name || null,
      first_name: clientRow.first_name || null,
      last_name: clientRow.last_name || null,
      gender: clientRow.gender || null,
      initial_onboarding_completed: Boolean(
        clientRow.initial_onboarding_completed || clientRow.baseline_completed
      ),
      phone: clientRow.phone || null,
      start_weight_kg: startWeightKg,
      target_weight_kg: targetWeightKg,
      height_ft: clientRow.height_ft ?? null,
      height_in: clientRow.height_in ?? null,
      baseline_age_years: clientRow.baseline_age_years ?? null,
      primary_goal: clientRow.primary_goal || null,
      dietary_preference: pattern,
      food_restrictions: [...new Set(restrictions)].join("\n") || null,
      eating_context: clientRow.eating_context || null,
      medical_notes: clientRow.medical_notes || null,
    },
    checklist: {
      baseline_completed: Boolean(clientRow.baseline_completed),
      blood_report_status: bloodStatus,
      plan_ready: Boolean(coachPlanOnly?.version),
    },
    reports: reports.map((r) => ({
      id: r.id,
      filename: r.filename,
      content_type: r.content_type,
      size_bytes: r.size_bytes,
      confirmed: Boolean(r.confirmed_by_coach),
      created_at: String(r.created_at || "").slice(0, 10),
    })),
    daily_checkins: dailyCheckins.map(row => dailyWeight(row, versioned)),
    weekly_checkins: weeklyCheckins.map((w) => {
      const createdDay = String(w.created_at || "").slice(0, 10);
      const uploadedDate = String(w.uploaded_date || createdDay).slice(0, 10);
      const weekStart = String(w.week_start || mondayIsoForDate(uploadedDate)).slice(0, 10);
      return {
        id: w.id,
        week_start: weekStart,
        uploaded_date: uploadedDate,
        weight_kg: toFiniteNumberOrNull(w.weight_kg),
        adherence_score: w.adherence_score ?? null,
        metrics_snapshot: w.metrics_snapshot ?? null,
        reflection: w.reflection || null,
        reflection_id: w.reflection_id || null,
        updated_at: w.updated_at,
        sleep_and_energy: w.sleep_and_energy || null,
        wins_and_obstacles: w.wins_and_obstacles || null,
        front_photo_path: w.front_photo_path || null,
        side_photo_path: w.side_photo_path || null,
        back_photo_path: w.back_photo_path || null,
        front_photo_url: w.front_photo_path ? signedPhotoUrls[w.front_photo_path] || null : null,
        side_photo_url: w.side_photo_path ? signedPhotoUrls[w.side_photo_path] || null : null,
        back_photo_url: w.back_photo_path ? signedPhotoUrls[w.back_photo_path] || null : null,
        created_at: w.created_at || null,
      };
    }),
    progress_photos: progressPhotos,
    deleted_photo_paths: [...deletedPhotoPaths],
    plan: coachPlanOnly && clientRow.target_weight_origin
      ? { ...coachPlanOnly, target_weight_kg: targetWeightKg } : coachPlanOnly,
    nutrition_plan: planObj?.nutrition_plan || null,
  };
}

function parseJsonBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "object") return req.body;
  try {
    return JSON.parse(String(req.body));
  } catch {
    throw Object.assign(new Error("Invalid JSON body."), { status: 400 });
  }
}

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const awardFields = "id,kind,headline,body,created_at,award_title,award_medal,award_opened_at,award_voice_duration_ms";

function weeklyAward(value) {
  if (value === null) return null;
  const { day: earned, logged, target } = value ?? {};
  if (day(earned) > new Date(Date.now() + 86400000).toISOString().slice(0,10) ||
      !Number.isInteger(target) || target < 1 || target > 7 ||
      !Number.isInteger(logged) || logged !== Math.ceil(target * 4 / 5) || Object.keys(value).length !== 3) {
    throw Object.assign(new Error("Invalid weekly milestone."), { status: 400 });
  }
  return { day: earned, logged, target };
}

function earnedKey(key) {
  if (typeof key !== "string") return false;
  if (key.startsWith("workout:")) return UUID_V4_RE.test(key.slice(8)) && key === key.toLowerCase();
  const match = /^habit:(first|run|week):(\d{4}-\d\d-\d\d)(?::([1-7]):([1-7]))?$/.exec(key);
  if (!match || (match[1] === "week") !== Boolean(match[3])) return false;
  if (match[1] === "week") weeklyAward({ day: match[2], logged: Number(match[3]), target: Number(match[4]) });
  return day(match[2]) <= new Date(Date.now() + 86400000).toISOString().slice(0,10);
}

async function awardPage(sb, uid, cursor) {
  let before = "";
  if (cursor !== null) {
    if (!/^[\w-]{1,100}$/.test(cursor)) throw Object.assign(new Error("Invalid award cursor."), { status: 400 });
    const [stamp, id, ...extra] = Buffer.from(cursor, "base64url").toString("utf8").split("~");
    if (extra.length || !UUID_V4_RE.test(id) ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(stamp) ||
        !Number.isFinite(Date.parse(stamp))) {
      throw Object.assign(new Error("Invalid award cursor."), { status: 400 });
    }
    // Keep Postgres' full timestamp precision when two awards land within the same millisecond.
    const time = encodeURIComponent(stamp);
    before = `&or=(created_at.lt.${time},and(created_at.eq.${time},id.lt.${id}))`;
  }
  const rows = await sbRest(sb, `coach_award_feed?workos_user_id=eq.${uid}&award_title=not.is.null${before}` +
    `&select=${awardFields}&order=created_at.desc,id.desc&limit=51`);
  const awards = rows.slice(0, 50);
  const last = awards.at(-1);
  return { awards, next_award: rows.length > 50 ? Buffer.from(`${last.created_at}~${last.id}`).toString("base64url") : null };
}

function normalizeEventRow(workosUserId, raw, fallbackBuild = null) {
  if (!raw || typeof raw !== "object") return null;
  const eventName = String(raw.event_name || raw.name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "_")
    .slice(0, 80);
  if (!eventName) return null;

  const rawUuid = String(raw.event_uuid || raw.id || "").trim().toLowerCase();
  const eventUuid = UUID_V4_RE.test(rawUuid) ? rawUuid : crypto.randomUUID();
  const usage = eventName.startsWith("usage.");
  const category = String(usage ? "usage" : raw.category || eventName.split(".")[0] || "general")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_")
    .slice(0, 40) || "general";
  const entityType = raw.entity_type ? String(raw.entity_type).trim().slice(0, 60) : null;
  const entityId = raw.entity_id !== undefined && raw.entity_id !== null
    ? String(raw.entity_id).trim().slice(0, 120)
    : null;

  let safePayload = {};
  if (usage) {
    safePayload = usagePayload(eventName, raw.payload);
    if (!safePayload || !UUID_V4_RE.test(rawUuid)) {
      throw Object.assign(new Error("Invalid feature observation."), { status: 400 });
    }
  } else if (raw.payload && typeof raw.payload === "object" && !Array.isArray(raw.payload)) {
    const serialized = JSON.stringify(raw.payload);
    if (serialized.length <= 16_000) {
      safePayload = JSON.parse(serialized);
    } else {
      safePayload = { truncated: true };
    }
  }

  if (eventName === "measurement.logged") delete safePayload.note;
  if (eventName === "nutrition.recipe_link_opened") delete safePayload.url;
  if (eventName === "settings.param_changed" && safePayload.changes?.user_name) {
    safePayload.changes.user_name = { to: true };
  }
  if (eventName === "profile.preferences_updated") {
    if (Object.hasOwn(safePayload.after || {}, "name") && safePayload.before?.name === safePayload.after.name) {
      delete safePayload.after.name;
    }
    if (Object.hasOwn(safePayload.before || {}, "name")) delete safePayload.before.name;
    if (Object.hasOwn(safePayload.after || {}, "name")) safePayload.after.name = true;
  }

  let clientTs = new Date().toISOString();
  if (raw.client_ts) {
    const parsed = Date.parse(String(raw.client_ts));
    if (!Number.isNaN(parsed)) {
      clientTs = new Date(parsed).toISOString();
    }
  }

  const appBuild = raw.app_build || fallbackBuild
    ? String(raw.app_build || fallbackBuild).trim().slice(0, 32)
    : null;

  return {
    event_uuid: eventUuid,
    workos_user_id: workosUserId,
    event_name: eventName,
    category,
    entity_type: usage ? "feature" : entityType,
    entity_id: usage ? null : entityId,
    payload: safePayload,
    client_ts: clientTs,
    app_build: usage && !/^\d{1,9}$/.test(appBuild || "") ? null : appBuild,
  };
}

async function recordServerAuditEvent(sb, workosUserId, eventObj, { required = false } = {}) {
  try {
    const row = normalizeEventRow(workosUserId, eventObj, "server");
    if (!row) throw new Error("Invalid activity.");
    const inserted = await sbRest(sb, "app_events?on_conflict=event_uuid", {
      method: "POST",
      headers: { Prefer: `resolution=ignore-duplicates,return=${required ? "representation" : "minimal"}` },
      body: [row],
    });
    if (required && !inserted?.length) {
      // ON CONFLICT DO NOTHING can mean a replay or an unrelated mutation.
      const [saved] = await sbRest(sb, `app_events?workos_user_id=eq.${encodeURIComponent(workosUserId)}` +
        `&event_uuid=eq.${row.event_uuid}&select=event_name,entity_id,payload&limit=1`);
      if (saved?.event_name !== row.event_name || saved.entity_id !== row.entity_id ||
          Object.entries(row.payload).some(([key, value]) => saved.payload?.[key] !== value)) {
        throw Object.assign(new Error("Photo update does not match the saved receipt."), { status: 409 });
      }
    }
  } catch (error) {
    if (required) throw error;
    console.warn("Could not record app activity", eventObj.event_name);
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");

  const urlObj = new URL(req.url || "/", "https://www.certain.fit");
  const route = (
    urlObj.searchParams.get("route") ||
    urlObj.pathname.replace(/^\/api\/mobile\/?/, "")
  ).replace(/\/+$/, "");

  const sb = getSupabaseConfig();

  // 1. Daily Vercel Cron Keep-Alive so Supabase Free never pauses after 7 days idle
  if (route === "keepalive" && req.method === "GET") {
    if (!sb) return res.status(200).json({ ok: true, supabase: "not_configured" });
    try {
      await sbRest(sb, "app_clients?select=id&limit=1");
      if (authorizedWorker(req.headers.authorization, process.env.CRON_SECRET)) {
        await deliverProgrammePushes((path, options) => sbRest(sb, path, options))
          .catch(() => console.error("Could not run the programme push retry queue."));
        await deliverProgrammePushes((path, options) => sbRest(sb, path, options), null, { messageBatch: null })
          .catch(() => console.error("Could not run the coach message retry queue."));
      }
      return res.status(200).json({ ok: true, supabase: "awake" });
    } catch {
      return res.status(200).json({ ok: false, supabase: "unreachable" });
    }
  }

  if (!sb) {
    return res.status(503).json({
      configured: false,
      error: "Cloud storage is not configured yet (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel).",
    });
  }

  const foodRest = (path, options) => sbRest(sb, path, options);
  const diagnostics = owner => hostedLunaDiagnostics(foodRest, owner, waitUntil);
  const runJobs = (owner, batch) => runFoodJobs(foodRest, owner, batch, process.env, fetch, diagnostics(owner));
  try {
    if (route === "delivery/validate") {
      if (req.method !== "POST" || !authorizedWorker(req.headers.authorization, process.env.CERTAIN_PUSH_DISPATCH_SECRET))
        return res.status(403).json({ error: "Worker authorization required." });
      const test = { validateOnly: true, message: { topic: "certain-beta-validation-only", data: { type: "refresh" } } };
      const result = await firebaseSend(test, await firebaseAccess());
      return res.status(result === "sent" ? 200 : 503).json({ validated: result === "sent" });
    }
    if (route === "programme-push/dispatch" || route === "coach-messages/dispatch") {
      if (req.method !== "POST" || !authorizedWorker(req.headers.authorization, process.env.CERTAIN_PUSH_DISPATCH_SECRET)) {
        return res.status(403).json({ error: "Worker authorization required." });
      }
      const { revision, batch } = parseJsonBody(req);
      const messages = route === "coach-messages/dispatch";
      if (messages ? typeof batch !== "string" || !UUID_V4_RE.test(batch) : !Number.isSafeInteger(revision) || revision < 1) {
        return res.status(400).json({ error: "Invalid dispatch reference." });
      }
      try {
        const status = await deliverProgrammePushes(foodRest, revision, messages ? { messageBatch: batch } : {});
        return res.status(status.configured ? 200 : 503).json(status);
      } catch {
        console.error("Could not dispatch the notification queue.");
        return res.status(503).json({ error: "Notification delivery is unavailable." });
      }
    }
    if (route === "foods/worker") {
      if (req.method !== "GET" || !process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
        return res.status(403).json({ error: "Worker authorization required." });
      }
      await runJobs(null, null);
      return res.status(200).json({ ok: true });
    }
    const identity = await verifyWorkOSAccessToken(req);
    const versioned = req.headers["x-certain-checkin-versions"] === "1";
    const memberState = (row, mutationID) => buildOnboardingState(sb, row, mutationID, versioned);

    if (route === "health") {
      if (req.method !== "GET") return res.status(405).json({ error: "Use GET." });
      const data = await sbRest(sb, "rpc/member_health", {
        method: "POST", body: {
          p_owner: identity.workosUserId,
          ...(identity.healthPremium ? { p_workos_premium: true } : {}),
        },
      });
      if (data?.version !== 1 || !Array.isArray(data.reports) || !Array.isArray(data.bites)) {
        return res.status(502).json({ error: "Could not load Health. Please retry." });
      }
      return res.status(200).json({ version: 1, reports: data.reports, bites: data.bites });
    }

    if (route === "coach-threads/voice") {
      if (req.method !== "GET") return res.status(405).json({ error: "Use GET." });
      const bytes = await readThreadVoice(foodRest, voiceStorage(sb), identity.workosUserId, urlObj.searchParams);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Type", "audio/mp4");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.status(200).send(bytes);
    }
    if (route === "coach-threads") {
      const owner = identity.workosUserId;
      if (req.method === "GET") return res.status(200).json(await threadPage(foodRest, owner, urlObj.searchParams.get("after")));
      if (req.method !== "POST") return res.status(405).json({ error: "Use GET or POST." });
      return res.status(200).json(await replyToThread(foodRest, voiceStorage(sb), owner, parseJsonBody(req)));
    }

    if (route === "coach-messages") {
      if (req.method !== "GET") return res.status(405).json({ error: "Use GET." });
      const id = urlObj.searchParams.get("id");
      if (id !== null && !UUID_V4_RE.test(id)) return res.status(400).json({ error: "Invalid message." });
      const uid = encodeURIComponent(identity.workosUserId);
      const awards = req.headers["x-certain-coach-awards"] === "1";
      const cursor = urlObj.searchParams.get("before_award");
      if (cursor !== null) {
        if (!awards || id) return res.status(400).json({ error: "Invalid award page." });
        return res.status(200).json({ messages: [], ...await awardPage(sb, uid, cursor) });
      }
      const columns = awards ? awardFields : "id,kind,headline,body,created_at";
      const [messages, archive] = await Promise.all([
        sbRest(sb, `${awards ? "coach_award_feed" : "coach_messages"}?workos_user_id=eq.${uid}` +
          (id ? `&id=eq.${id}` : awards ? "&award_title=is.null" : "") +
          `&select=${columns}&order=created_at.desc,id.desc&limit=100`),
        awards && !id ? awardPage(sb, uid, null) : null,
      ]);
      return res.status(200).json({ messages, ...archive });
    }

    if (route === "coach-awards/voice") {
      if (req.method !== "GET") return res.status(405).json({ error: "Use GET." });
      const bytes = await readCoachingVoice(path => sbRest(sb, path), voiceStorage(sb),
        identity.workosUserId, urlObj.searchParams.get("id"), { award: true });
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Type", "audio/mp4");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.status(200).send(bytes);
    }

    if (route === "coach-awards/open") {
      if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
      const body = parseJsonBody(req);
      const earned = earnedKey(body?.id);
      if (typeof body?.id !== "string" || (!earned && !UUID_V4_RE.test(body.id)) || Object.keys(body).length !== 1) {
        return res.status(400).json({ error: "Supply one award ID." });
      }
      const receipt = await sbRest(sb, earned ? "rpc/open_earned_award" : "rpc/open_coach_award", {
        method: "POST", body: { p_owner: identity.workosUserId, [earned ? "p_key" : "p_id"]: body.id },
      });
      if (!receipt) return res.status(404).json({ error: "Award unavailable." });
      if (receipt.id !== body.id.toLowerCase() || !Number.isFinite(Date.parse(receipt.opened_at))) {
        return res.status(502).json({ error: "Award opening was not confirmed." });
      }
      if (receipt.changed) {
        await recordServerAuditEvent(sb, identity.workosUserId, { event_name: "coaching.award_opened" });
      }
      return res.status(200).json({ id: receipt.id, opened_at: receipt.opened_at });
    }

    if (route === "delivery/device") {
      if (!["PUT", "DELETE"].includes(req.method)) return res.status(405).json({ error: "Use PUT or DELETE." });
      const result = await mobileDevice(foodRest, identity, req.headers["x-certain-installation"], req.method, parseJsonBody(req));
      return res.status(200).json(result);
    }

    if (route === "programme-push/device") {
      if (!["PUT", "DELETE"].includes(req.method)) return res.status(405).json({ error: "Use PUT or DELETE." });
      try {
        const registered = await registerProgrammeDevice((path, options) => sbRest(sb, path, options),
          identity.workosUserId, req.method, parseJsonBody(req));
        if (!registered) return res.status(400).json({ error: "Invalid notification registration." });
        return res.status(200).json({ ok: true });
      } catch {
        return res.status(503).json({ error: "Notification registration is unavailable." });
      }
    }

    if (route === "foods/meal") {
      if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
      const result = await mealPlannerRequest(foodRest, identity.workosUserId, parseJsonBody(req),
        process.env, fetch, diagnostics(identity.workosUserId));
      return res.status(200).json(result);
    }

    if (route === "foods/resolve" || route === "foods/report" || route.startsWith("foods/resolutions/")) {
      const owner = identity.workosUserId;
      const result = await resolutionRequest(foodRest, owner, req.method, route, parseJsonBody(req), foodService(),
        mealPlannerEnabled(process.env));
      if (route === "foods/resolve" && result.items.some(item => item.status === "pending")) {
        waitUntil(runJobs(owner, result.requestId).catch(() => console.warn("Food lookup worker interrupted.")));
      }
      return res.status(200).json(result);
    }

    if (route === "sync/activity") {
      if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
      const changes = activityBatch(parseJsonBody(req));
      await ensureClientRow(sb, identity, "workos_user_id");
      const build = String(req.headers["x-certain-app-build"] || "").slice(0, 32);
      const result = await sbRest(sb, "rpc/record_member_activity", {
        method: "POST", body: { owner_id: identity.workosUserId, changes, build },
      });
      if (!confirmsActivity(changes, result)) {
        return res.status(502).json({ error: "Could not confirm activity changes." });
      }
      return res.status(200).json({ accepted: result.accepted });
    }

    if (route === "sync/food-library") {
      if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
      const batch = foodLibraryBatch(parseJsonBody(req));
      await ensureClientRow(sb, identity, "workos_user_id");
      const result = await sbRest(sb, "rpc/sync_food_library", {
        method: "POST", body: { owner_id: identity.workosUserId, ...batch },
      });
      if (!confirmsFoodLibrary(batch, result)) {
        return res.status(502).json({ error: "Could not confirm food library sync." });
      }
      return res.status(200).json(result);
    }

    if (route === "sync/habits") {
      if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
      const batch = habitBatch(parseJsonBody(req));
      await ensureClientRow(sb, identity, "workos_user_id");
      const result = await sbRest(sb, "rpc/sync_habits", {
        method: "POST", body: { owner_id: identity.workosUserId, ...batch },
      });
      if (!confirmsHabitBatch(batch, result)) {
        return res.status(502).json({ error: "Could not confirm habit sync." });
      }
      return res.status(200).json(result);
    }

    if (route === "coaching" || route === "coaching/voice") {
      const client = await ensureClientRow(sb, identity);
      if (client.tier !== "paid") return res.status(403).json({ error: "Coaching is available to Premium members." });
      const rest = (path, options) => sbRest(sb, path, options);
      const storage = voiceStorage(sb);
      if (route === "coaching/voice" && req.method === "GET") {
        const bytes = await readCoachingVoice(rest, storage, identity.workosUserId, urlObj.searchParams.get("id"));
        res.setHeader("Content-Type", "audio/mp4");
        res.setHeader("X-Content-Type-Options", "nosniff");
        return res.status(200).send(bytes);
      }
      const body = parseJsonBody(req);
      if (route === "coaching/voice" && req.method !== "POST") return res.status(405).json({ error: "Use GET or POST." });
      if (route === "coaching/voice" && !body?.voice_audio) return res.status(400).json({ error: "A recording is required." });
      const result = await coachingRequest(rest, identity.workosUserId, req.method, body, storage);
      if (result.saved && body.voice_audio) {
        await recordServerAuditEvent(sb, identity.workosUserId, {
          event_uuid: result.mutation_id, event_name: "coaching.voice_sent", entity_type: "coaching",
          entity_id: result.item.id,
        });
      }
      return res.status(200).json(result);
    }
    // 2. GET /api/mobile/onboarding
    if (route === "onboarding" && req.method === "GET") {
      const clientRow = await ensureClientRow(sb, identity);
      const state = await memberState(clientRow);
      if (mobilePushReady(identity.mobilePlatform)) state.mobile_push_version = 1;
      if (req.headers["x-certain-coach-messages"] === "1") state.coach_messages_version = 1;
      if (req.headers["x-certain-coach-threads"] === "1") state.coach_threads_version = 1;
      if (req.headers["x-certain-programme-updates"] === "1" && process.env.CERTAIN_PROGRAMME_ALERTS === "1") {
        const uid = encodeURIComponent(identity.workosUserId);
        state.programme_updates = await sbRest(sb, `programme_alerts?workos_user_id=eq.${uid}` +
          "&select=revision,sections,created_at&order=revision.desc&limit=40");
      }
      return res.status(200).json(state);
    }

    // 2b. POST /api/mobile/onboarding/initial-profile (2-screen initial onboarding for Free & Premium)
    if (route === "onboarding/initial-profile" && req.method === "POST") {
      const body = parseJsonBody(req);
      const existingRow = await ensureClientRow(sb, identity);

      const firstName = String(body.first_name || "").trim().slice(0, 60);
      const lastName = String(body.last_name || "").trim().slice(0, 60);
      if (!firstName) {
        return res.status(400).json({ error: "First name is required." });
      }
      const fullName = [firstName, lastName].filter(Boolean).join(" ").slice(0, 120);

      const age = Math.round(Number(body.age));
      if (!Number.isFinite(age) || age < 13 || age > 110) {
        return res.status(400).json({ error: "Age must be between 13 and 110." });
      }

      const rawGender = String(body.gender || "").trim().toLowerCase();
      const gender = ["male", "female", "other"].includes(rawGender) ? rawGender : "other";

      const unit = String(body.weight_unit || "kg").toLowerCase() === "lbs" ? "lbs" : "kg";
      const rawWeight = Number(body.weight);
      if (!Number.isFinite(rawWeight) || rawWeight <= 0) {
        return res.status(400).json({ error: "Weight is required." });
      }
      const weightKg = Math.round((unit === "lbs" ? rawWeight / 2.20462262 : rawWeight) * 100) / 100;
      if (weightKg < 20 || weightKg > 400) {
        return res.status(400).json({ error: "Weight must be between 20 kg and 400 kg." });
      }

      const nowIso = new Date().toISOString();
      const patch = {
        first_name: firstName,
        last_name: lastName || null,
        name: fullName,
        baseline_age_years: age,
        gender,
        initial_onboarding_completed: true,
        updated_at: nowIso,
      };
      if (existingRow?.start_weight_kg == null) {
        patch.start_weight_kg = Math.round(weightKg * 10) / 10;
      }
      if (body.height_ft !== undefined && body.height_in !== undefined) {
        const hft = Math.round(Number(body.height_ft));
        const hin = Math.round(Number(body.height_in));
        if (Number.isInteger(hft) && hft >= 3 && hft <= 8 && Number.isInteger(hin) && hin >= 0 && hin <= 11) {
          patch.height_ft = hft;
          patch.height_in = hin;
        }
      }

      const updatedRows = await sbRest(
        sb,
        `app_clients?workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
        {
          method: "PATCH",
          body: patch,
          headers: { Prefer: "return=representation" },
        }
      );

      const finalClient = updatedRows?.[0];
      if (!finalClient) return res.status(409).json({ error: "Profile changes not confirmed. Refresh and retry." });
      await recordServerAuditEvent(sb, identity.workosUserId, {
        event_uuid: body.mutation_id,
        event_name: "onboarding.initial_completed",
        category: "onboarding",
        entity_type: "app_clients",
        entity_id: identity.workosUserId,
        payload: {
          age,
          gender,
          weight_kg: Math.round(weightKg * 10) / 10,
          weight_unit: unit,
          height_ft: patch.height_ft ?? existingRow?.height_ft ?? null,
          height_in: patch.height_in ?? existingRow?.height_in ?? null,
        },
      });
      return res.status(200).json(await memberState(finalClient, body.mutation_id));
    }

    // 2c. POST /api/mobile/onboarding/macro-targets (Saves Free-member calculated/edited calorie_target, protein_target & plan_json.macro_targets)
    if (route === "onboarding/macro-targets" && req.method === "POST") {
      const body = parseJsonBody(req);
      const existingRow = await ensureClientRow(sb, identity);
      if (existingRow.tier === "paid" && (existingRow.calorie_target != null || existingRow.protein_target != null ||
          existingRow.plan_json?.macro_targets)) {
        return res.status(403).json({ error: "Your coach manages these targets." });
      }
      const rawMacro = body.macro_targets && typeof body.macro_targets === "object" ? body.macro_targets : body;

      const calories = Math.round(Number(body.calorie_target ?? rawMacro.calories));
      const proteinG = Math.round(Number(body.protein_target ?? rawMacro.protein_g));
      if (!Number.isFinite(calories) || calories < 800 || calories > 10000) {
        return res.status(400).json({ error: "Calories must be between 800 and 10000 kcal." });
      }
      if (!Number.isFinite(proteinG) || proteinG < 25 || proteinG > 500) {
        return res.status(400).json({ error: "Protein must be between 25g and 500g." });
      }

      const fatG = toFiniteNumberOrNull(rawMacro.fat_g);
      const fatPct = toFiniteNumberOrNull(rawMacro.fat_pct);
      const carbsG = toFiniteNumberOrNull(rawMacro.carbs_g);
      const tdeeKcal = toFiniteNumberOrNull(rawMacro.tdee_kcal);
      const pal = toFiniteNumberOrNull(rawMacro.pal);
      const protPerKg = toFiniteNumberOrNull(rawMacro.protein_g_per_kg);
      const refMode = rawMacro.protein_ref_weight_mode === "adjusted" ? "adjusted" : "current";

      const macroTargetsPayload = {
        calories,
        protein_g: proteinG,
        ...(fatG !== null ? { fat_g: Math.max(10, Math.round(fatG)) } : {}),
        ...(fatPct !== null ? { fat_pct: Math.max(10, Math.min(60, Math.round(fatPct))) } : {}),
        ...(carbsG !== null ? { carbs_g: Math.max(0, Math.round(carbsG)) } : {}),
        ...(tdeeKcal !== null ? { tdee_kcal: Math.round(tdeeKcal) } : {}),
        ...(pal !== null ? { pal: Math.round(pal * 100) / 100 } : {}),
        ...(protPerKg !== null ? { protein_g_per_kg: Math.round(protPerKg * 100) / 100 } : {}),
        protein_ref_weight_mode: refMode,
      };

      const existingPlan =
        existingRow?.plan_json && typeof existingRow.plan_json === "object"
          ? existingRow.plan_json
          : {};
      const mergedPlan = {
        ...existingPlan,
        macro_targets: macroTargetsPayload,
      };

      const patch = {
        calorie_target: calories,
        protein_target: proteinG,
        plan_json: mergedPlan,
        updated_at: new Date().toISOString(),
      };

      if (body.step_target !== undefined) {
        const st = Math.round(Number(body.step_target));
        if (Number.isFinite(st) && st >= 1000 && st <= 50000) {
          patch.step_target = st;
        }
      }
      if (body.target_weight_kg !== undefined && body.target_weight_kg !== null) {
        const tw = Number(body.target_weight_kg);
        if (Number.isFinite(tw) && tw >= 20 && tw <= 400) {
          patch.target_weight_kg = Math.round(tw * 10) / 10;
          if (Object.hasOwn(existingRow, "target_weight_origin")) patch.target_weight_origin = "member";
        }
      }
      if (body.height_ft !== undefined && body.height_in !== undefined) {
        const hft = Math.round(Number(body.height_ft));
        const hin = Math.round(Number(body.height_in));
        if (Number.isInteger(hft) && hft >= 3 && hft <= 8 && Number.isInteger(hin) && hin >= 0 && hin <= 11) {
          patch.height_ft = hft;
          patch.height_in = hin;
        }
      }

      const updatedRows = await sbRest(
        sb,
        `app_clients?workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}&updated_at=eq.${encodeURIComponent(existingRow.updated_at)}`,
        {
          method: "PATCH",
          body: patch,
          headers: { Prefer: "return=representation" },
        }
      );
      const finalClient = updatedRows?.[0];
      if (!finalClient) return res.status(409).json({ error: "Your targets changed. Refresh and try again." });
      await recordServerAuditEvent(sb, identity.workosUserId, {
        event_uuid: body.mutation_id,
        event_name: "macro_targets.updated",
        category: "targets",
        entity_type: "app_clients",
        entity_id: identity.workosUserId,
        payload: {
          previous_calories: existingRow?.calorie_target ?? existingPlan?.macro_targets?.calories ?? null,
          previous_protein_g: existingRow?.protein_target ?? existingPlan?.macro_targets?.protein_g ?? null,
          previous_carbs_g: existingPlan?.macro_targets?.carbs_g ?? null,
          previous_fat_g: existingPlan?.macro_targets?.fat_g ?? null,
          macro_targets: macroTargetsPayload,
          step_target: patch.step_target ?? existingRow?.step_target ?? null,
          target_weight_kg: patch.target_weight_kg ?? existingRow?.target_weight_kg ?? null,
        },
      });
      return res.status(200).json(await memberState(finalClient, body.mutation_id));
    }

    // 3. POST /api/mobile/onboarding/baseline
    if (route === "onboarding/baseline" && req.method === "POST") {
      const body = parseJsonBody(req);
      const existingRow = await ensureClientRow(sb, identity);
      const patch = {
        baseline_completed: true,
        updated_at: new Date().toISOString(),
      };
      if (body.name) patch.name = String(body.name).trim().slice(0, 120);
      if (body.phone !== undefined) patch.phone = String(body.phone || "").trim().slice(0, 40) || null;
      if (body.primary_goal !== undefined) patch.primary_goal = String(body.primary_goal || "").trim().slice(0, 600) || null;
      if (body.dietary_preference !== undefined) {
        const preference = body.dietary_preference;
        if (preference !== "" && !DIETARY_PATTERNS.has(preference)) {
          return res.status(400).json({ error: "Choose a valid dietary preference." });
        }
        patch.dietary_preference = preference || null;
        if (body.food_restrictions !== undefined) {
          if (typeof body.food_restrictions !== "string" || body.food_restrictions.trim().length > 800) {
            return res.status(400).json({ error: "Use at most 800 characters for food restrictions." });
          }
          patch.food_restrictions = body.food_restrictions.trim() || null;
        }
      } else if (body.food_restrictions !== undefined) {
        // Earlier iOS builds sent only the dietary picker in this field.
        patch.dietary_preference = String(body.food_restrictions || "").trim().slice(0, 200) || null;
      }
      if (body.environment !== undefined) patch.eating_context = String(body.environment || "").trim().slice(0, 800) || null;
      if (body.medical_notes !== undefined) patch.medical_notes = String(body.medical_notes || "").trim().slice(0, 800) || null;

      for (const [k, min, max, isInt] of [
        ["start_weight_kg", 20, 400, false],
        ["target_weight_kg", 20, 400, false],
        ["height_ft", 3, 8, true],
        ["height_in", 0, 11, true],
        ["baseline_age_years", 18, 110, true],
      ]) {
        if (body[k] !== undefined && body[k] !== null && body[k] !== "") {
          const n = Number(body[k]);
          if (!Number.isFinite(n) || n < min || n > max) {
            return res.status(400).json({ error: `${k} must be between ${min} and ${max}.` });
          }
          patch[k] = isInt ? Math.round(n) : Math.round(n * 10) / 10;
        }
      }

      if (Object.hasOwn(patch, "target_weight_kg") && Object.hasOwn(existingRow, "target_weight_origin")) {
        patch.target_weight_origin = "member";
      }
      const updated = await sbRest(
        sb,
        `app_clients?workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
        { method: "PATCH", body: patch, headers: { Prefer: "return=representation" } }
      );
      if (!updated?.[0]) return res.status(409).json({ error: "Baseline changes not confirmed. Refresh and retry." });
      await recordServerAuditEvent(sb, identity.workosUserId, {
        event_uuid: body.mutation_id,
        event_name: "onboarding.baseline_completed",
        category: "onboarding",
        entity_type: "app_clients",
        entity_id: identity.workosUserId,
        payload: {
          start_weight_kg: patch.start_weight_kg ?? null,
          target_weight_kg: patch.target_weight_kg ?? null,
          primary_goal: patch.primary_goal ?? null,
        },
      });
      return res.status(200).json(await memberState(updated[0], body.mutation_id));
    }

    // 4. POST /api/mobile/reports/upload-url (Mints 60s direct-to-Mumbai pre-signed PUT URL for up to 25 MB PDFs)
    if (route === "reports/upload-url" && req.method === "POST") {
      const body = parseJsonBody(req);
      if (body.consent !== true && body.consent !== "1" && body.consent !== 1) {
        return res.status(400).json({ error: "Explicit consent is required before uploading a blood report." });
      }
      const contentType = String(body.content_type || "").toLowerCase();
      if (!ALLOWED_MIME_TYPES.has(contentType)) {
        return res.status(400).json({ error: "Use a PDF, PNG, or JPEG blood report." });
      }
      const sizeBytes = Number(body.size_bytes || 0);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_REPORT_BYTES) {
        return res.status(400).json({ error: "Choose a report up to 25 MB." });
      }
      const rawName = String(body.filename || "blood-report.pdf").replace(/[^\w.\- ()]/g, "_").slice(0, 140) || "blood-report.pdf";
      const ext = contentType === "application/pdf" ? "pdf" : contentType === "image/png" ? "png" : "jpg";
      const storagePath = `${identity.workosUserId}/${crypto.randomUUID()}.${ext}`;

      await ensureClientRow(sb, identity);
      await sbRest(
        sb,
        `app_clients?workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
        {
          method: "PATCH",
          body: {
            lab_consent_at: new Date().toISOString(),
            blood_report_deferred: false,
            updated_at: new Date().toISOString(),
          },
        }
      );

      // Request signed upload URL from Supabase Storage (Mumbai ap-south-1)
      const signResp = await fetch(
        `${sb.url}/storage/v1/object/upload/sign/blood-reports/${storagePath}`,
        {
          method: "POST",
          headers: {
            apikey: sb.key,
            Authorization: `Bearer ${sb.key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        }
      );
      if (!signResp.ok) {
        return res.status(502).json({ error: "Could not prepare encrypted storage upload URL." });
      }
      const signJson = await signResp.json();
      const relativeUrl = signJson.url || "";
      const signedUploadUrl = relativeUrl.startsWith("http")
        ? relativeUrl
        : `${sb.url}/storage/v1${relativeUrl.startsWith("/") ? "" : "/"}${relativeUrl}`;

      const inserted = await sbRest(sb, "app_blood_reports", {
        method: "POST",
        body: {
          workos_user_id: identity.workosUserId,
          filename: rawName,
          storage_path: storagePath,
          content_type: contentType,
          size_bytes: Math.round(sizeBytes),
          upload_status: "pending",
        },
        headers: { Prefer: "return=representation" },
      });

      return res.status(200).json({
        report_id: inserted[0].id,
        upload_url: signedUploadUrl,
        token: signJson.token || null,
      });
    }

    // 5. POST /api/mobile/reports/complete (Marks direct upload finalized)
    if (route === "reports/complete" && req.method === "POST") {
      const body = parseJsonBody(req);
      const reportId = Number(body.report_id);
      if (!Number.isSafeInteger(reportId) || reportId <= 0) {
        return res.status(400).json({ error: "Invalid report_id." });
      }
      const scope = `app_blood_reports?id=eq.${reportId}&workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}` +
        "&upload_status=in.(pending,uploaded)";
      const [report] = await sbRest(sb, `${scope}&select=id,storage_path,content_type,size_bytes&limit=1`);
      const prefix = `${identity.workosUserId}/`;
      if (report?.id !== reportId || !report.storage_path?.startsWith(prefix) ||
          !/^[a-zA-Z0-9_-]+\.(pdf|png|jpe?g)$/.test(report.storage_path.slice(prefix.length)) ||
          !ALLOWED_MIME_TYPES.has(report.content_type)) {
        return res.status(404).json({ error: "Report not found." });
      }
      await verifyUpload(sb, "blood-reports", report.storage_path, report.content_type, report.size_bytes);
      const confirmed = await sbRest(
        sb,
        `${scope}&storage_path=eq.${encodeURIComponent(report.storage_path)}&select=id`,
        { method: "PATCH", body: { upload_status: "uploaded" }, headers: { Prefer: "return=representation" } }
      );
      if (confirmed?.[0]?.id !== reportId) return res.status(404).json({ error: "Report not found." });
      const clientRow = await ensureClientRow(sb, identity);
      return res.status(200).json(await memberState(clientRow));
    }

    // 6. POST /api/mobile/reports/defer
    if (route === "reports/defer" && req.method === "POST") {
      const body = parseJsonBody(req);
      const deferred = body.deferred !== false && body.deferred !== "0";
      await ensureClientRow(sb, identity);
      const updated = await sbRest(
        sb,
        `app_clients?workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
        {
          method: "PATCH",
          body: { blood_report_deferred: deferred, updated_at: new Date().toISOString() },
          headers: { Prefer: "return=representation" },
        }
      );
      if (!updated?.[0]) return res.status(409).json({ error: "Report preference not confirmed. Refresh and retry." });
      return res.status(200).json(await memberState(updated[0], body.mutation_id));
    }

    // 6b. GET /api/mobile/reports/:id/download-url (Signed 15-min URL so user can view Blood Report in-app)
    const viewReportMatch = route.match(/^reports\/(\d+)\/download-url$/);
    if (viewReportMatch && req.method === "GET") {
      const reportId = Number(viewReportMatch[1]);
      const rows = await sbRest(
        sb,
        `app_blood_reports?id=eq.${reportId}&workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}&upload_status=eq.uploaded&limit=1`
      );
      if (!Array.isArray(rows) || rows.length === 0) {
        return res.status(404).json({ error: "Blood report not found." });
      }
      const row = rows[0];
      const signedMap = await signStorageReadUrls(sb, "blood-reports", [row.storage_path], 900);
      const signedUrl = signedMap[row.storage_path];
      if (!signedUrl) {
        return res.status(502).json({ error: "Could not generate report view URL." });
      }
      return res.status(200).json({
        id: row.id,
        filename: row.filename,
        content_type: row.content_type,
        url: signedUrl,
      });
    }

    // 7. DELETE /api/mobile/reports/:id
    const delMatch = route.match(/^reports\/(\d+)$/);
    if (delMatch && (req.method === "DELETE" || req.method === "POST")) {
      const reportId = Number(delMatch[1]);
      const rows = await sbRest(
        sb,
        `app_blood_reports?id=eq.${reportId}&workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}&limit=1`
      );
      if (!Array.isArray(rows) || rows.length === 0) {
        return res.status(404).json({ error: "Report not found." });
      }
      const storagePath = rows[0].storage_path;
      const removal = await fetch(`${sb.url}/storage/v1/object/blood-reports/${storagePath}`, {
        method: "DELETE",
        headers: { apikey: sb.key, Authorization: `Bearer ${sb.key}` },
      });
      if (!removal.ok && removal.status !== 404) {
        return res.status(502).json({ error: "Could not confirm report deletion." });
      }
      await sbRest(
        sb,
        `app_blood_reports?id=eq.${reportId}&workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
        { method: "DELETE" }
      );
      const clientRow = await ensureClientRow(sb, identity);
      return res.status(200).json(await memberState(clientRow));
    }

    // 8. POST /api/mobile/leads/consultation (Saves Free-user 1-on-1 coaching leads!)
    if (route === "leads/consultation" && req.method === "POST") {
      const body = parseJsonBody(req);
      const email = String(body.email || identity.email || "").trim().toLowerCase();
      if (!email) {
        return res.status(400).json({ error: "Email is required." });
      }
      await sbRest(sb, "app_consultation_leads", {
        method: "POST",
        body: {
          workos_user_id: identity.workosUserId,
          name: String(body.name || identity.name || "Member").trim().slice(0, 120),
          email: email.slice(0, 160),
          phone: String(body.phone || "").trim().slice(0, 40) || null,
          goal: String(body.goal || "").trim().slice(0, 160) || null,
          notes: String(body.notes || "").trim().slice(0, 1000) || null,
        },
      });
      return res.status(200).json({ saved: true });
    }

    // 9a. POST /api/mobile/checkins/photo-upload-url (Signed upload URL for compressed weekly Front/Side/Back photo)
    if (route === "checkins/photo-upload-url" && req.method === "POST") {
      const body = parseJsonBody(req);
      const client = await ensureClientRow(sb, identity, "workos_user_id,tier");

      const pose = String(body.pose || "").trim().toLowerCase();
      if (!["front", "side", "back"].includes(pose)) {
        return res.status(400).json({ error: "Invalid pose (expected front, side, or back)." });
      }
      const sizeBytes = Number(body.size_bytes || 0);
      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > 2 * 1024 * 1024) {
        return res.status(400).json({ error: "Compressed photo must be under 2 MB." });
      }
      const contentType = body.content_type === "image/png" ? "image/png" : "image/jpeg";
      const ext = contentType === "image/png" ? "png" : "jpg";
      const uploadedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.uploaded_date || ""))
        ? String(body.uploaded_date)
        : new Date().toISOString().slice(0, 10);
      const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(String(body.week_start || ""))
        ? String(body.week_start)
        : mondayIsoForDate(uploadedDate);

      const photoID = body.photo_uuid;
      if (photoID != null && (typeof photoID !== "string" || !UUID_V4_RE.test(photoID))) {
        return res.status(400).json({ error: "Invalid photo identifier." });
      }
      // A standalone library upload has its own UUID and registration endpoint.
      if (photoID == null && client.tier !== "paid") {
        return res.status(403).json({ error: "Check-ins require Premium coaching." });
      }
      const prefix = photoPrefix(identity.workosUserId);
      const storagePath = photoID
        ? `${prefix}standalone_${photoID.toLowerCase()}.${ext}`
        : `${prefix}${weekStart}_uploaded_${uploadedDate}_${pose}_${crypto.randomBytes(6).toString("hex")}.${ext}`;
      if (photoID && await photoRemoved(sb, identity.workosUserId, storagePath)) {
        return res.status(409).json({ error: "This photo was removed." });
      }

      const signResp = await fetch(
        `${sb.url}/storage/v1/object/upload/sign/checkin-photos/${storagePath}`,
        {
          method: "POST",
          headers: {
            apikey: sb.key,
            Authorization: `Bearer ${sb.key}`,
            "Content-Type": "application/json",
            ...(photoID ? { "x-upsert": "true" } : {}),
          },
          body: JSON.stringify({}),
        }
      );
      if (!signResp.ok) {
        return res.status(502).json({ error: "Could not prepare photo upload URL." });
      }
      const signJson = await signResp.json();
      const relativeUrl = signJson.url;
      if (typeof relativeUrl !== "string" || !relativeUrl) {
        return res.status(502).json({ error: "Could not prepare photo upload URL." });
      }
      const signedUploadUrl = relativeUrl.startsWith("http")
        ? relativeUrl
        : `${sb.url}/storage/v1${relativeUrl.startsWith("/") ? "" : "/"}${relativeUrl}`;

      return res.status(200).json({
        storage_path: storagePath,
        upload_url: signedUploadUrl,
      });
    }

    // 9b. POST /api/mobile/checkins (Saves/updates Paid-user weekly check-in + compressed Front/Side/Back photo paths!)
    if (route === "checkins" && req.method === "POST") {
      const body = parseJsonBody(req);
      const score = body.adherence_score ?? null;
      if (score !== null && (!Number.isInteger(score) || score < 1 || score > 10)) {
        return res.status(400).json({ error: "Choose a score from 1 to 10 or leave it blank." });
      }
      const client = await ensureClientRow(sb, identity);
      if (client.tier !== "paid") return res.status(403).json({ error: "Check-ins require Premium coaching." });

      const nowIso = new Date().toISOString();
      const uploadedDate = day(body.uploaded_date ?? nowIso.slice(0, 10));
      const weekStart = day(body.week_start ?? mondayIsoForDate(uploadedDate));
      if (weekStart !== mondayIsoForDate(weekStart)) return res.status(400).json({ error: "Choose the Monday starting this week." });

      const metricsSnapshot =
        body.metrics_snapshot && typeof body.metrics_snapshot === "object"
          ? body.metrics_snapshot
          : null;
      const weightKg = toFiniteNumberOrNull(body.weight_kg);

      const existingRows = await sbRest(
        sb,
        `app_weekly_checkins?workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}&week_start=eq.${weekStart}&limit=1`
      );
      const existing = Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;

      const rowPayload = {
        workos_user_id: identity.workosUserId,
        week_start: weekStart,
      };
      for (const key of ["front_photo_path", "side_photo_path", "back_photo_path"]) {
        if (!body[key]) continue;
        if (!ownsPhoto(identity.workosUserId, body[key])) {
          return res.status(400).json({ error: "Invalid check-in photo." });
        }
        if (body[key] !== existing?.[key]) {
          await verifyUpload(sb, "checkin-photos", body[key], body[key].endsWith(".png") ? "image/png" : "image/jpeg");
        }
        rowPayload[key] = body[key];
      }
      if (score !== null) rowPayload.adherence_score = score;
      for (const [key, limit] of [["sleep_and_energy", 1000], ["wins_and_obstacles", 1500]]) {
        if (body[key] == null) continue;
        if (typeof body[key] !== "string" || body[key].trim().length > limit) {
          return res.status(400).json({ error: `Use at most ${limit} characters.` });
        }
        rowPayload[key] = body[key].trim() || null;
      }

      if (score === null && !rowPayload.sleep_and_energy && !rowPayload.wins_and_obstacles &&
          !rowPayload.front_photo_path && !rowPayload.side_photo_path && !rowPayload.back_photo_path) {
        return res.status(400).json({ error: "Add a check-in response or a photo." });
      }
      if (weightKg !== null && weightKg >= 20 && weightKg <= 400) rowPayload.weight_kg = Math.round(weightKg * 100) / 100;
      if (metricsSnapshot) rowPayload.metrics_snapshot = metricsSnapshot;
      if (!existing || rowPayload.front_photo_path || rowPayload.side_photo_path || rowPayload.back_photo_path) {
        rowPayload.uploaded_date = uploadedDate;
      }
      const unchanged = existing && Object.entries(rowPayload).every(([key, value]) =>
        key === "weight_kg" ? Number(existing[key]) === value : JSON.stringify(existing[key]) === JSON.stringify(value));
      let saved;
      if (unchanged) {
        saved = existing;
      } else if (existing) {
        const stamp = encodeURIComponent(body.previous_updated_at ?? existing.updated_at);
        const updated = await sbRest(
          sb,
          `app_weekly_checkins?id=eq.${existing.id}&workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}&updated_at=eq.${stamp}`,
          {
            method: "PATCH",
            body: { ...rowPayload, updated_at: nowIso },
            headers: { Prefer: "return=representation" },
          }
        );
        saved = updated?.[0];
      } else {
        const inserted = await sbRest(sb, "app_weekly_checkins?on_conflict=workos_user_id,week_start", {
          method: "POST",
          body: rowPayload,
          headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
        });
        saved = inserted?.[0];
      }
      if (!saved) return res.status(409).json({ error: "Your check-in changed. Refresh and try again." });

      const signPaths = [saved.front_photo_path, saved.side_photo_path, saved.back_photo_path].filter(Boolean);
      const signedMap = await signStorageReadUrls(sb, "checkin-photos", signPaths, 3600);
      if (!unchanged) await recordServerAuditEvent(sb, identity.workosUserId, {
        event_name: "weekly_checkin.submitted",
        category: "checkin",
        entity_type: "app_weekly_checkins",
        entity_id: weekStart,
        payload: {
          week_start: weekStart,
          uploaded_date: uploadedDate,
          is_edit: Boolean(existing),
          adherence_score: saved.adherence_score ?? score,
          weight_kg: toFiniteNumberOrNull(saved.weight_kg),
          poses_count: signPaths.length,
        },
      });

      return res.status(200).json({
        saved: true,
        weekly_checkin: {
          id: saved.id || null,
          week_start: weekStart,
          reflection: saved.reflection || null,
          reflection_id: saved.reflection_id || null,
          updated_at: saved.updated_at,
          uploaded_date: saved.uploaded_date ?? uploadedDate,
          weight_kg: toFiniteNumberOrNull(saved.weight_kg),
          adherence_score: saved.adherence_score ?? score,
          metrics_snapshot: saved.metrics_snapshot ?? null,
          sleep_and_energy: saved.sleep_and_energy || null,
          wins_and_obstacles: saved.wins_and_obstacles || null,
          front_photo_path: saved.front_photo_path || null,
          side_photo_path: saved.side_photo_path || null,
          back_photo_path: saved.back_photo_path || null,
          front_photo_url: saved.front_photo_path ? signedMap[saved.front_photo_path] || null : null,
          side_photo_url: saved.side_photo_path ? signedMap[saved.side_photo_path] || null : null,
          back_photo_url: saved.back_photo_path ? signedMap[saved.back_photo_path] || null : null,
          created_at: saved.created_at || nowIso,
        },
      });
    }

    // 10. PUT / POST / GET /api/mobile/daily-checkin (1 unique row per user per day in public.checkins, editable in place)
    if (route === "daily-checkin" && req.method === "GET") {
      const uid = encodeURIComponent(identity.workosUserId);
      const selected = versioned && urlObj.searchParams.has("checkin_date");
      const filter = selected ? `&checkin_date=eq.${day(urlObj.searchParams.get("checkin_date"))}` : "";
      const rows =
        (await sbRest(sb, `checkins?workos_user_id=eq.${uid}${filter}&order=checkin_date.desc&limit=90`)) || [];
      return res.status(200).json({ daily_checkins: rows.map(row => dailyWeight(row, versioned)) });
    }

    if (route === "daily-checkin" && (req.method === "PUT" || req.method === "POST")) {
      const body = parseJsonBody(req);
      const pilot = identity.workosUserId === process.env.CERTAIN_WEIGHT_PILOT_SUBJECT;
      if (pilot) {
        if (!versioned) {
          return res.status(426).json({ error: "Update Certain to finish syncing this check-in." });
        }
        if (typeof body?.mutation_id !== "string" || !UUID_V4_RE.test(body.mutation_id) ||
            typeof body.weight !== "number" || !Number.isFinite(body.weight) ||
            !["kg", "lbs"].includes(body.weight_unit) ||
            (body.expected_revision != null &&
              (!Number.isSafeInteger(body.expected_revision) || body.expected_revision < 0))) {
          return res.status(400).json({ error: "Invalid check-in or revision." });
        }
        const result = await sbRest(sb, "rpc/save_weight_revision", {
          method: "POST",
          body: {
            owner_id: identity.workosUserId, local_day: day(body.checkin_date),
            shown: body.weight, unit: body.weight_unit, mutation: body.mutation_id,
            expected: body.expected_revision ?? null,
          },
        });
        if (result?.conflict) return res.status(409).json({ error: "Review this check-in.", ...result });
        if (result?.invalid) return res.status(400).json({ error: "Enter a valid weight between 20 and 400 kg." });
        if (result?.removed) return res.status(410).json({ error: "Account was removed." });
        if (result?.paused) return res.status(503).json({ error: "Check-in sync is paused. Please retry later." });
        if (result?.saved !== true || result.checkin?.checkin_date !== body.checkin_date ||
            !Number.isSafeInteger(result.head) || !Number.isSafeInteger(result.checkin.revision) ||
            result.checkin.revision < 1 || result.head < result.checkin.revision) {
          return res.status(502).json({ error: "Could not confirm this check-in." });
        }
        return res.status(200).json(result);
      }
      if (body?.expected_revision != null) {
        return res.status(503).json({ error: "Revision sync is unavailable. Please retry later." });
      }
      await ensureClientRow(sb, identity);

      const rawDate = day(body.checkin_date ?? new Date().toISOString().slice(0, 10));

      const unit = String(body.weight_unit || "kg").toLowerCase() === "lbs" ? "lbs" : "kg";
      const rawWeight = Number(body.weight);
      if (!Number.isFinite(rawWeight) || rawWeight <= 0) {
        return res.status(400).json({ error: "Enter a valid weight." });
      }

      const weightKg = Math.round((unit === "lbs" ? rawWeight / 2.20462262 : rawWeight) * 100) / 100;
      const displayWeight = Math.round(rawWeight * 100) / 100;
      if (weightKg < 20 || weightKg > 400) {
        return res.status(400).json({ error: "Weight must be between 20 kg and 400 kg (44–880 lbs)." });
      }

      const nowIso = new Date().toISOString();
      const upserted = await sbRest(sb, "checkins?on_conflict=workos_user_id,checkin_date", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=representation" },
          body: {
            workos_user_id: identity.workosUserId,
            checkin_date: rawDate,
            weight_kg: weightKg,
            display_weight: displayWeight,
            weight_unit: unit,
            updated_at: nowIso,
          },
      });
      const saved = upserted?.[0];
      if (!saved) return res.status(502).json({ error: "Could not confirm the daily check-in." });
      await recordServerAuditEvent(sb, identity.workosUserId, {
          event_uuid: body.mutation_id,
          event_name: "weight.daily_checkin_saved",
          category: "weight",
          entity_type: "checkins",
          entity_id: rawDate,
          payload: {
            checkin_date: rawDate,
            weight_kg: weightKg,
            display_weight: displayWeight,
            weight_unit: unit,
          },
      });

      return res.status(200).json({
        saved: true,
        checkin: {
          checkin_date: String(saved.checkin_date || rawDate).slice(0, 10),
          weight_kg: Number(saved.weight_kg),
          display_weight: Number(saved.display_weight ?? displayWeight),
          weight_unit: saved.weight_unit === "lbs" ? "lbs" : "kg",
          updated_at: saved.updated_at || nowIso,
        },
      });
    }

    // 11. POST / PATCH / GET /api/mobile/sync/telemetry (Workouts, Weight, Nutrition & Cloud Backup)
    if (route === "sync/telemetry" && (req.method === "POST" || req.method === "PATCH")) {
      const body = parseJsonBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) return res.status(400).json({ error: "Invalid activity update." });
      // PostgREST merge-upserts only replace the columns supplied by this device.
      const payload = {
        workos_user_id: identity.workosUserId,
        updated_at: new Date().toISOString(),
      };
      const milestone = Object.hasOwn(body, "weekly_award") ? weeklyAward(body.weekly_award) : undefined;
      if (Object.hasOwn(body, "summary")) {
        if (!body.summary || typeof body.summary !== "object" || Array.isArray(body.summary)) {
          return res.status(400).json({ error: "Invalid activity summary." });
        }
        payload.summary_json = body.summary;
      }
      for (const [field, limit] of [["workouts", 40], ["measurements", 120], ["nutrition_days", 30]]) {
        if (!Object.hasOwn(body, field)) continue;
        if (!Array.isArray(body[field]) || body[field].length > limit ||
            body[field].some(item => !item || typeof item !== "object" || Array.isArray(item))) {
          return res.status(400).json({ error: `Invalid ${field}.` });
        }
        payload[`${field}_json`] = body[field];
      }
      if (payload.workouts_json?.some(w =>
        (w.routineTemplateId != null && !UUID_V4_RE.test(w.routineTemplateId)) ||
        (w.coachPlanVersion != null && (!Number.isSafeInteger(w.coachPlanVersion) || w.coachPlanVersion < 1)))) {
        return res.status(400).json({ error: "Invalid workout assignment." });
      }
      if (payload.nutrition_days_json?.some(day => day.mealEvidence !== undefined &&
          (!Array.isArray(day.mealEvidence) || day.mealEvidence.length > 150 || day.mealEvidence.some(meal =>
            !meal || typeof meal.mealID !== "string" || !meal.mealID || meal.mealID.length > 120 ||
            !["logged", "swapped"].includes(meal.state) ||
            [meal.planVersion, meal.dietVersion].some(v => v != null && (!Number.isSafeInteger(v) || v < 1)))))) {
        return res.status(400).json({ error: "Invalid meal evidence." });
      }
      if (Object.hasOwn(body, "backup_snapshot")) {
        let backup;
        if (typeof body.backup_snapshot === "string" && Buffer.byteLength(body.backup_snapshot) <= 2_000_000) {
          try { backup = JSON.parse(body.backup_snapshot); }
          catch { return res.status(400).json({ error: "Invalid workout backup." }); }
        }
        if (!backup?.settings || typeof backup.settings !== "object" || Array.isArray(backup.settings) ||
            !["exercises", "folders", "routines", "workouts", "measurements"].every(field => Array.isArray(backup[field])) ||
            !backup.exercises.length) {
          return res.status(400).json({ error: "Invalid workout backup." });
        }
        payload.backup_snapshot = body.backup_snapshot;
      }
      const telemetry = Object.keys(payload).length > 2;
      if (!telemetry && milestone === undefined) return res.status(400).json({ error: "No activity changes." });

      await ensureClientRow(sb, identity, "workos_user_id");
      if (telemetry) {
        await sbRest(sb, "app_client_telemetry?on_conflict=workos_user_id", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: payload,
        });
      }
      if (milestone !== undefined) {
        const confirmed = await sbRest(sb, "rpc/sync_weekly_award", {
          method: "POST", body: { p_owner: identity.workosUserId, p_day: milestone?.day ?? null,
            p_logged: milestone?.logged ?? null, p_target: milestone?.target ?? null },
        });
        if (confirmed !== true) return res.status(502).json({ error: "Milestone sync was not confirmed." });
      }

      return res.status(200).json({ synced: true, partial_updates: true, activity_version: 2,
        backup_saved: Object.hasOwn(payload, "backup_snapshot"), updated_at: payload.updated_at });
    }

    if (route === "sync/telemetry" && req.method === "GET") {
      const rows = await sbRest(
        sb,
        `app_client_telemetry?workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}&limit=1`
      );
      if (!Array.isArray(rows) || rows.length === 0) {
        return res.status(200).json({ has_backup: false });
      }
      const row = rows[0];
      return res.status(200).json({
        has_backup: Boolean(row.backup_snapshot),
        updated_at: row.updated_at,
        backup_snapshot: row.backup_snapshot || null,
        nutrition_days: row.nutrition_days_json || [],
      });
    }

    // 12. PATCH / POST /api/mobile/profile/preferences (Persists Goal Weight, Step Target, and Display Name to app_clients + audit log)
    if (route === "profile/preferences" && (req.method === "PATCH" || req.method === "POST")) {
      const body = parseJsonBody(req);
      const existingRow = await ensureClientRow(sb, identity);
      const patch = { updated_at: new Date().toISOString() };
      const before = {};
      const after = {};

      if (Object.prototype.hasOwnProperty.call(body, "target_weight_kg")) {
        before.target_weight_kg = existingRow?.target_weight_kg ?? null;
        if (Object.hasOwn(existingRow, "target_weight_origin")) patch.target_weight_origin = "member";
        if (body.target_weight_kg === null || body.target_weight_kg === "") {
          patch.target_weight_kg = null;
          after.target_weight_kg = null;
        } else {
          const tw = Number(body.target_weight_kg);
          if (!Number.isFinite(tw) || tw < 20 || tw > 400) {
            return res.status(400).json({ error: "target_weight_kg must be between 20 and 400 kg." });
          }
          const roundedTw = Math.round(tw * 10) / 10;
          patch.target_weight_kg = roundedTw;
          after.target_weight_kg = roundedTw;
        }
      }

      if (body.step_target !== undefined) {
        const st = Math.round(Number(body.step_target));
        if (Number.isFinite(st) && st >= 1000 && st <= 50000) {
          before.step_target = existingRow?.step_target ?? null;
          patch.step_target = st;
          after.step_target = st;
        }
      }

      if (typeof body.name === "string" && body.name.trim()) {
        before.name = existingRow?.name ?? null;
        patch.name = body.name.trim().slice(0, 120);
        after.name = patch.name;
      }

      const updatedRows = await sbRest(
        sb,
        `app_clients?workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
        {
          method: "PATCH",
          body: patch,
          headers: { Prefer: "return=representation" },
        }
      );

      if (!updatedRows?.[0]) return res.status(409).json({ error: "Preference changes not confirmed. Refresh and retry." });
      await recordServerAuditEvent(sb, identity.workosUserId, {
        event_uuid: body.mutation_id,
        event_name: "profile.preferences_updated",
        category: "settings",
        entity_type: "app_clients",
        entity_id: identity.workosUserId,
        payload: { before, after },
      });

      return res.status(200).json(await memberState(updatedRows[0], body.mutation_id));
    }

    // Keep a removal marker even if storage removal needs to be retried.
    if (route === "photos/delete" && req.method === "POST") {
      const { storage_path: path, pose, mutation_id: mutation } = parseJsonBody(req);
      const owner = identity.workosUserId;
      if (!ownsPhoto(owner, path) || !["Front", "Side", "Back"].includes(pose) ||
          typeof mutation !== "string" || !UUID_V4_RE.test(mutation)) {
        return res.status(400).json({ error: "Invalid photo removal." });
      }
      const field = `${pose.toLowerCase()}_photo_path`;
      await recordServerAuditEvent(sb, owner, {
        event_uuid: mutation, event_name: "progress_photo.deleted", category: "progress_photo",
        entity_type: "progress_photo", entity_id: path, payload: { storage_path: path, pose },
      }, { required: true });
      await sbRest(sb, `app_weekly_checkins?workos_user_id=eq.${encodeURIComponent(owner)}&${field}=eq.${encodeURIComponent(path)}`, {
        method: "PATCH", body: { [field]: null, updated_at: new Date().toISOString() },
        headers: { Prefer: "return=minimal" },
      });
      const result = await fetch(`${sb.url}/storage/v1/object/checkin-photos`, {
        method: "DELETE", headers: { apikey: sb.key, Authorization: `Bearer ${sb.key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: [path] }),
      });
      if (!result.ok) return res.status(502).json({ error: "Photo removal was not confirmed." });
      return res.status(200).json({ deleted: true, mutation_id: mutation, storage_path: path });
    }

    if (route === "photos" && req.method === "POST") {
      const body = parseJsonBody(req);
      await ensureClientRow(sb, identity, "workos_user_id");

      const storagePath = String(body.storage_path || "").trim();
      if (!ownsPhoto(identity.workosUserId, storagePath)) {
        return res.status(400).json({ error: "Invalid photo storage_path." });
      }
      const rawPose = String(body.pose || "Front").trim();
      const pose = rawPose.charAt(0).toUpperCase() + rawPose.slice(1).toLowerCase();
      if (!["Front", "Side", "Back"].includes(pose)) {
        return res.status(400).json({ error: "Pose must be Front, Side, or Back." });
      }
      const capturedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.captured_date || ""))
        ? String(body.captured_date)
        : new Date().toISOString().slice(0, 10);
      const weekStart = mondayIsoForDate(capturedDate);
      const weightKg = toFiniteNumberOrNull(body.weight_kg);
      const note = String(body.note || "").trim().slice(0, 500) || null;
      if (body.photo_uuid != null && (typeof body.photo_uuid !== "string" || !UUID_V4_RE.test(body.photo_uuid))) {
        return res.status(400).json({ error: "Invalid photo identifier." });
      }
      const photoUuid = body.photo_uuid?.toLowerCase() ?? crypto.randomUUID();
      if (storagePath.includes("/standalone_") &&
          !["jpg", "png"].some(ext => storagePath === `${photoPrefix(identity.workosUserId)}standalone_${photoUuid}.${ext}`)) {
        return res.status(400).json({ error: "Photo identifier does not match the upload." });
      }
      if (await photoRemoved(sb, identity.workosUserId, storagePath)) {
        return res.status(409).json({ error: "This photo was removed." });
      }
      await verifyUpload(sb, "checkin-photos", storagePath, storagePath.endsWith(".png") ? "image/png" : "image/jpeg");

      await recordServerAuditEvent(sb, identity.workosUserId, {
        event_uuid: photoUuid,
        event_name: "progress_photo.added",
        category: "progress_photo",
        entity_type: "progress_photo",
        entity_id: storagePath,
        client_ts: `${capturedDate}T12:00:00Z`,
        payload: {
          photo_uuid: photoUuid,
          pose,
          captured_date: capturedDate,
          week_start: weekStart,
          weight_kg: weightKg,
          note,
          storage_path: storagePath,
          source: "ios_app",
        },
      }, { required: true });

      const signedMap = await signStorageReadUrls(sb, "checkin-photos", [storagePath], 3600);
      return res.status(200).json({
        saved: true,
        photo: {
          photo_uuid: photoUuid,
          pose,
          captured_date: capturedDate,
          week_start: weekStart,
          weight_kg: weightKg,
          note,
          storage_path: storagePath,
          photo_url: signedMap[storagePath] || null,
        },
      });
    }

    // 13. POST / GET /api/mobile/events (Append-only idempotent user event log in public.app_events)
    if (route === "events" && req.method === "POST") {
      const body = parseJsonBody(req);
      await ensureClientRow(sb, identity, "workos_user_id");

      const rawList = Array.isArray(body.events)
        ? body.events
        : body.event_name
          ? [body]
          : [];
      const fallbackBuild = body.app_build ? String(body.app_build).slice(0, 32) : null;
      const rows = rawList
        .slice(0, 100)
        .map((item) => normalizeEventRow(identity.workosUserId, item, fallbackBuild))
        .filter(Boolean);

      if (rows.length > 0) {
        await sbRest(sb, "app_events?on_conflict=event_uuid", {
          method: "POST",
          headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
          body: rows,
        });
      }

      return res.status(200).json({ saved: true, accepted: rows.length });
    }

    if (route === "events" && req.method === "GET") {
      const limitRaw = Number(urlObj.searchParams.get("limit") || 50);
      const limit = Math.max(1, Math.min(200, Number.isFinite(limitRaw) ? Math.round(limitRaw) : 50));
      const uid = encodeURIComponent(identity.workosUserId);
      const rows =
        (await sbRest(
          sb,
          `app_events?workos_user_id=eq.${uid}&select=id,event_uuid,event_name,category,entity_type,entity_id,payload,client_ts,app_build,created_at&order=client_ts.desc&limit=${limit}`
        )) || [];
      return res.status(200).json({ events: rows });
    }

    return res.status(404).json({ error: "Unknown mobile endpoint." });
  } catch (err) {
    const status = err.status || 500;
    return res.status(status).json({ error: err.message || "Request failed." });
  }
}
