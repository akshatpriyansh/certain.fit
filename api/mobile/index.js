import crypto from "node:crypto";

const MAX_REPORT_BYTES = 25 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);

function base64UrlToBuffer(input) {
  let b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4;
  if (pad > 0) b64 += "=".repeat(4 - pad);
  return Buffer.from(b64, "base64");
}

async function verifyWorkOSAccessToken(req) {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+([A-Za-z0-9\-._~+/]+=*)$/i);
  if (!match) {
    throw Object.assign(new Error("Missing Authorization bearer token."), { status: 401 });
  }

  const clientId = String(
    req.headers["x-workos-client-id"] || process.env.WORKOS_CLIENT_ID || "client_01M95JJE2WP29YP24QYQNJEPY2"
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
  if (typeof payload.exp === "number" && payload.exp < nowSeconds - 30) {
    throw Object.assign(new Error("Session token has expired."), { status: 401 });
  }

  if (typeof payload.sub !== "string" || !/^user_[A-Za-z0-9]+$/.test(payload.sub)) {
    throw Object.assign(new Error("Invalid user identifier."), { status: 401 });
  }

  const jwtTier = String(
    payload?.metadata?.tier || payload?.["urn:certain:tier"] || req.headers["x-user-tier"] || "free"
  ).toLowerCase();

  return {
    workosUserId: payload.sub,
    email: String(payload.email || req.headers["x-user-email"] || "").trim().toLowerCase() || null,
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

async function sbRest(sb, path, { method = "GET", body, headers = {} } = {}) {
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
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw Object.assign(new Error(`Database error (${resp.status}).`), { status: 502, detail: text });
  }
  return text ? JSON.parse(text) : null;
}

async function ensureClientRow(sb, identity) {
  const uid = encodeURIComponent(identity.workosUserId);
  const existing = await sbRest(sb, `app_clients?workos_user_id=eq.${uid}&limit=1`);
  if (Array.isArray(existing) && existing.length > 0) {
    const row = existing[0];
    if (identity.tier === "paid" && row.tier !== "paid") {
      const updated = await sbRest(
        sb,
        `app_clients?workos_user_id=eq.${uid}`,
        {
          method: "PATCH",
          body: { tier: "paid", updated_at: new Date().toISOString() },
          headers: { Prefer: "return=representation" },
        }
      );
      return updated?.[0] || row;
    }
    return row;
  }

  const inserted = await sbRest(sb, "app_clients", {
    method: "POST",
    body: {
      workos_user_id: identity.workosUserId,
      email: identity.email,
      name: identity.name || "Certain Member",
      tier: identity.tier,
    },
    headers: { Prefer: "return=representation,resolution=merge-duplicates" },
  });
  return inserted?.[0];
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

async function buildOnboardingState(sb, clientRow) {
  const uid = encodeURIComponent(clientRow.workos_user_id);
  const reports =
    (await sbRest(
      sb,
      `app_blood_reports?workos_user_id=eq.${uid}&upload_status=eq.uploaded&order=created_at.desc`
    )) || [];

  let dailyCheckins = [];
  try {
    dailyCheckins =
      (await sbRest(
        sb,
        `checkins?workos_user_id=eq.${uid}&order=checkin_date.desc&limit=90`
      )) || [];
  } catch {
    dailyCheckins = [];
  }

  let weeklyCheckins = [];
  let signedPhotoUrls = {};
  try {
    weeklyCheckins =
      (await sbRest(
        sb,
        `app_weekly_checkins?workos_user_id=eq.${uid}&order=created_at.desc&limit=52`
      )) || [];
    const photoPaths = [];
    for (const w of weeklyCheckins) {
      if (w.front_photo_path) photoPaths.push(w.front_photo_path);
      if (w.side_photo_path) photoPaths.push(w.side_photo_path);
      if (w.back_photo_path) photoPaths.push(w.back_photo_path);
    }
    signedPhotoUrls = await signStorageReadUrls(sb, "checkin-photos", photoPaths, 3600);
  } catch {
    weeklyCheckins = [];
  }

  const anyConfirmed = reports.some((r) => r.confirmed_by_coach === true);
  let bloodStatus = "none";
  if (anyConfirmed) bloodStatus = "confirmed";
  else if (reports.length > 0) bloodStatus = "uploaded_pending_review";
  else if (clientRow.blood_report_deferred) bloodStatus = "deferred";

  const planObj = clientRow.plan_json || null;
  const coachPlanOnly = planObj && typeof planObj.title === "string" ? planObj : null;
  const macroTargetsObj = planObj?.macro_targets || null;
  const targetWeightKg =
    toFiniteNumberOrNull(clientRow.target_weight_kg) ??
    toFiniteNumberOrNull(planObj?.target_weight_kg);
  const startWeightKg = toFiniteNumberOrNull(clientRow.start_weight_kg);

  return {
    configured: true,
    updated_at: clientRow.updated_at || null,
    tier: clientRow.tier || "free",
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
      dietary_preference: clientRow.dietary_preference || null,
      eating_context: clientRow.eating_context || null,
      medical_notes: clientRow.medical_notes || null,
    },
    checklist: {
      baseline_completed: Boolean(clientRow.baseline_completed),
      blood_report_status: bloodStatus,
      plan_ready: Boolean(clientRow.plan_ready || coachPlanOnly),
    },
    reports: reports.map((r) => ({
      id: r.id,
      filename: r.filename,
      content_type: r.content_type,
      size_bytes: r.size_bytes,
      confirmed: Boolean(r.confirmed_by_coach),
      created_at: String(r.created_at || "").slice(0, 10),
    })),
    daily_checkins: dailyCheckins.map((c) => ({
      checkin_date: String(c.checkin_date || "").slice(0, 10),
      weight_kg: Number(c.weight_kg),
      display_weight: Number(c.display_weight ?? c.weight_kg),
      weight_unit: c.weight_unit === "lbs" ? "lbs" : "kg",
      updated_at: c.updated_at || null,
    })),
    weekly_checkins: weeklyCheckins.map((w) => {
      const createdDay = String(w.created_at || "").slice(0, 10);
      const uploadedDate = String(w.uploaded_date || createdDay).slice(0, 10);
      const weekStart = String(w.week_start || mondayIsoForDate(uploadedDate)).slice(0, 10);
      return {
        id: w.id,
        week_start: weekStart,
        uploaded_date: uploadedDate,
        weight_kg: toFiniteNumberOrNull(w.weight_kg),
        adherence_score: w.adherence_score ?? 8,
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
    plan: coachPlanOnly,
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
  const category = String(raw.category || eventName.split(".")[0] || "general")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_")
    .slice(0, 40) || "general";
  const entityType = raw.entity_type ? String(raw.entity_type).trim().slice(0, 60) : null;
  const entityId = raw.entity_id !== undefined && raw.entity_id !== null
    ? String(raw.entity_id).trim().slice(0, 120)
    : null;

  let safePayload = {};
  if (raw.payload && typeof raw.payload === "object" && !Array.isArray(raw.payload)) {
    const serialized = JSON.stringify(raw.payload);
    if (serialized.length <= 16_000) {
      safePayload = JSON.parse(serialized);
    } else {
      safePayload = { truncated: true };
    }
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
    entity_type: entityType,
    entity_id: entityId,
    payload: safePayload,
    client_ts: clientTs,
    app_build: appBuild,
  };
}

async function recordServerAuditEvent(sb, workosUserId, eventObj) {
  try {
    const row = normalizeEventRow(workosUserId, eventObj, "server");
    if (!row) return;
    await sbRest(sb, "app_events?on_conflict=event_uuid", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: [row],
    });
  } catch {
    // Non-blocking audit write so primary user actions never fail if event logging hiccups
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

  try {
    const identity = await verifyWorkOSAccessToken(req);

    // 2. GET /api/mobile/onboarding
    if (route === "onboarding" && req.method === "GET") {
      const clientRow = await ensureClientRow(sb, identity);
      return res.status(200).json(await buildOnboardingState(sb, clientRow));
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
      const displayWeight = Math.round(rawWeight * 100) / 100;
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

      const finalClient = updatedRows?.[0] || { ...existingRow, ...patch };
      await recordServerAuditEvent(sb, identity.workosUserId, {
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
      return res.status(200).json(await buildOnboardingState(sb, finalClient));
    }

    // 2c. POST /api/mobile/onboarding/macro-targets (Saves Free-member calculated/edited calorie_target, protein_target & plan_json.macro_targets)
    if (route === "onboarding/macro-targets" && req.method === "POST") {
      const body = parseJsonBody(req);
      const existingRow = await ensureClientRow(sb, identity);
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
        `app_clients?workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
        {
          method: "PATCH",
          body: patch,
          headers: { Prefer: "return=representation" },
        }
      );
      const finalClient = updatedRows?.[0] || { ...existingRow, ...patch };
      await recordServerAuditEvent(sb, identity.workosUserId, {
        event_name: "macro_targets.updated",
        category: "targets",
        entity_type: "app_clients",
        entity_id: identity.workosUserId,
        payload: {
          previous_calories: existingRow?.calorie_target ?? existingPlan?.macro_targets?.calories ?? null,
          previous_protein_g: existingRow?.protein_target ?? existingPlan?.macro_targets?.protein_g ?? null,
          macro_targets: macroTargetsPayload,
          step_target: patch.step_target ?? existingRow?.step_target ?? null,
          target_weight_kg: patch.target_weight_kg ?? existingRow?.target_weight_kg ?? null,
        },
      });
      return res.status(200).json(await buildOnboardingState(sb, finalClient));
    }

    // 3. POST /api/mobile/onboarding/baseline
    if (route === "onboarding/baseline" && req.method === "POST") {
      const body = parseJsonBody(req);
      await ensureClientRow(sb, identity);
      const patch = {
        baseline_completed: true,
        updated_at: new Date().toISOString(),
      };
      if (body.name) patch.name = String(body.name).trim().slice(0, 120);
      if (body.phone !== undefined) patch.phone = String(body.phone || "").trim().slice(0, 40) || null;
      if (body.primary_goal !== undefined) patch.primary_goal = String(body.primary_goal || "").trim().slice(0, 600) || null;
      if (body.food_restrictions !== undefined) patch.dietary_preference = String(body.food_restrictions || "").trim().slice(0, 200) || null;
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

      const updated = await sbRest(
        sb,
        `app_clients?workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
        { method: "PATCH", body: patch, headers: { Prefer: "return=representation" } }
      );
      await recordServerAuditEvent(sb, identity.workosUserId, {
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
      return res.status(200).json(await buildOnboardingState(sb, updated[0]));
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
      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_REPORT_BYTES) {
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
      if (!Number.isInteger(reportId) || reportId <= 0) {
        return res.status(400).json({ error: "Invalid report_id." });
      }
      await sbRest(
        sb,
        `app_blood_reports?id=eq.${reportId}&workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
        { method: "PATCH", body: { upload_status: "uploaded" } }
      );
      const clientRow = await ensureClientRow(sb, identity);
      return res.status(200).json(await buildOnboardingState(sb, clientRow));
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
      return res.status(200).json(await buildOnboardingState(sb, updated[0]));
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
      await fetch(`${sb.url}/storage/v1/object/blood-reports/${storagePath}`, {
        method: "DELETE",
        headers: { apikey: sb.key, Authorization: `Bearer ${sb.key}` },
      });
      await sbRest(
        sb,
        `app_blood_reports?id=eq.${reportId}&workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
        { method: "DELETE" }
      );
      const clientRow = await ensureClientRow(sb, identity);
      return res.status(200).json(await buildOnboardingState(sb, clientRow));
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
      await ensureClientRow(sb, identity);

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

      const userHash = crypto.createHash("sha256").update(identity.workosUserId).digest("hex").slice(0, 16);
      const rand = crypto.randomBytes(6).toString("hex");
      const storagePath = `${userHash}/${weekStart}_uploaded_${uploadedDate}_${pose}_${rand}.${ext}`;

      const signResp = await fetch(
        `${sb.url}/storage/v1/object/upload/sign/checkin-photos/${storagePath}`,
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
        return res.status(502).json({ error: "Could not prepare photo upload URL." });
      }
      const signJson = await signResp.json();
      const relativeUrl = signJson.url || "";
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
      const score = Math.min(10, Math.max(1, Math.round(Number(body.adherence_score || 8))));
      await ensureClientRow(sb, identity);

      const nowIso = new Date().toISOString();
      const uploadedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.uploaded_date || ""))
        ? String(body.uploaded_date)
        : nowIso.slice(0, 10);
      const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(String(body.week_start || ""))
        ? String(body.week_start)
        : mondayIsoForDate(uploadedDate);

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

      const userPrefix = `${crypto.createHash("sha256").update(identity.workosUserId).digest("hex").slice(0, 16)}/`;
      const cleanPath = (val, fallback) => {
        if (typeof val === "string" && val.startsWith(userPrefix) && !val.includes("..")) {
          return val;
        }
        return fallback || null;
      };

      const rowPayload = {
        workos_user_id: identity.workosUserId,
        week_start: weekStart,
        uploaded_date: uploadedDate,
        weight_kg: weightKg !== null && weightKg >= 20 && weightKg <= 400 ? Math.round(weightKg * 100) / 100 : (existing?.weight_kg ?? null),
        front_photo_path: cleanPath(body.front_photo_path, existing?.front_photo_path),
        side_photo_path: cleanPath(body.side_photo_path, existing?.side_photo_path),
        back_photo_path: cleanPath(body.back_photo_path, existing?.back_photo_path),
        adherence_score: score,
        sleep_and_energy: String(body.sleep_and_energy || "").trim().slice(0, 1000) || null,
        wins_and_obstacles: String(body.wins_and_obstacles || "").trim().slice(0, 1500) || null,
        metrics_snapshot: metricsSnapshot,
        updated_at: nowIso,
      };

      let saved;
      if (existing) {
        const updated = await sbRest(
          sb,
          `app_weekly_checkins?id=eq.${existing.id}&workos_user_id=eq.${encodeURIComponent(identity.workosUserId)}`,
          {
            method: "PATCH",
            body: rowPayload,
            headers: { Prefer: "return=representation" },
          }
        );
        saved = updated?.[0] || { ...existing, ...rowPayload };
      } else {
        const inserted = await sbRest(sb, "app_weekly_checkins", {
          method: "POST",
          body: rowPayload,
          headers: { Prefer: "return=representation" },
        });
        saved = inserted?.[0] || rowPayload;
      }

      const signPaths = [saved.front_photo_path, saved.side_photo_path, saved.back_photo_path].filter(Boolean);
      const signedMap = await signStorageReadUrls(sb, "checkin-photos", signPaths, 3600);
      await recordServerAuditEvent(sb, identity.workosUserId, {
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
          uploaded_date: uploadedDate,
          weight_kg: toFiniteNumberOrNull(saved.weight_kg),
          adherence_score: saved.adherence_score ?? score,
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
      const rows =
        (await sbRest(sb, `checkins?workos_user_id=eq.${uid}&order=checkin_date.desc&limit=90`)) || [];
      return res.status(200).json({
        daily_checkins: rows.map((c) => ({
          checkin_date: String(c.checkin_date || "").slice(0, 10),
          weight_kg: Number(c.weight_kg),
          display_weight: Number(c.display_weight ?? c.weight_kg),
          weight_unit: c.weight_unit === "lbs" ? "lbs" : "kg",
          updated_at: c.updated_at || null,
        })),
      });
    }

    if (route === "daily-checkin" && (req.method === "PUT" || req.method === "POST")) {
      const body = parseJsonBody(req);
      await ensureClientRow(sb, identity);

      const rawDate = String(body.checkin_date || new Date().toISOString().slice(0, 10)).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || Number.isNaN(Date.parse(`${rawDate}T00:00:00Z`))) {
        return res.status(400).json({ error: "Invalid checkin_date (expected YYYY-MM-DD)." });
      }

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

      const saved = upserted?.[0] || {
        workos_user_id: identity.workosUserId,
        checkin_date: rawDate,
        weight_kg: weightKg,
        display_weight: displayWeight,
        weight_unit: unit,
        updated_at: nowIso,
      };

      await recordServerAuditEvent(sb, identity.workosUserId, {
        event_name: "weight.daily_checkin_saved",
        category: "weight",
        entity_type: "checkins",
        entity_id: rawDate,
        payload: {
          checkin_date: rawDate,
          weight_kg: Number(saved.weight_kg),
          display_weight: Number(saved.display_weight ?? displayWeight),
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

    // 11. POST / GET /api/mobile/sync/telemetry (Workouts, Weight, Nutrition & Cloud Backup)
    if (route === "sync/telemetry" && req.method === "POST") {
      const body = parseJsonBody(req);
      await ensureClientRow(sb, identity);

      const summaryJson =
        body.summary && typeof body.summary === "object" ? body.summary : {};
      const workoutsJson = Array.isArray(body.workouts) ? body.workouts.slice(0, 40) : [];
      const measurementsJson = Array.isArray(body.measurements) ? body.measurements.slice(0, 120) : [];
      const nutritionDaysJson = Array.isArray(body.nutrition_days) ? body.nutrition_days.slice(0, 30) : [];
      const rawBackup = typeof body.backup_snapshot === "string" ? body.backup_snapshot : null;
      const safeBackup = rawBackup && rawBackup.length <= 2_000_000 ? rawBackup : null;

      const payload = {
        workos_user_id: identity.workosUserId,
        summary_json: summaryJson,
        workouts_json: workoutsJson,
        measurements_json: measurementsJson,
        nutrition_days_json: nutritionDaysJson,
        updated_at: new Date().toISOString(),
      };
      if (safeBackup !== null) {
        payload.backup_snapshot = safeBackup;
      }

      await sbRest(sb, "app_client_telemetry?on_conflict=workos_user_id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: payload,
      });

      return res.status(200).json({ synced: true, updated_at: payload.updated_at });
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

      await recordServerAuditEvent(sb, identity.workosUserId, {
        event_name: "profile.preferences_updated",
        category: "settings",
        entity_type: "app_clients",
        entity_id: identity.workosUserId,
        payload: { before, after },
      });

      const finalClient = updatedRows?.[0] || { ...existingRow, ...patch };
      return res.status(200).json(await buildOnboardingState(sb, finalClient));
    }

    // 13. POST / GET /api/mobile/events (Append-only idempotent user event log in public.app_events)
    if (route === "events" && req.method === "POST") {
      const body = parseJsonBody(req);
      await ensureClientRow(sb, identity);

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
