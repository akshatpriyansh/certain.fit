import crypto from "node:crypto";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_EVENTS = new Set(["view", "scroll", "heartbeat", "copy", "share_click", "cta_click"]);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalizeChannel(srcRaw = "", referrerRaw = "") {
  const s = String(srcRaw || "").trim().toLowerCase();
  const ref = String(referrerRaw || "").trim().toLowerCase();
  if (s === "li" || s === "linkedin" || ref.includes("linkedin.") || ref.includes("lnkd.in")) return "linkedin";
  if (s === "x" || s === "twitter" || s === "tw" || ref.includes("t.co/") || ref.includes("x.com") || ref.includes("twitter.")) return "x";
  if (s === "wa" || s === "whatsapp" || ref.includes("whatsapp.")) return "whatsapp";
  if (s === "ig" || s === "instagram" || ref.includes("instagram.")) return "instagram";
  if (s === "rd" || s === "reddit" || ref.includes("reddit.")) return "reddit";
  if (s === "google" || s === "organic" || ref.includes("google.") || ref.includes("bing.") || ref.includes("duckduckgo.")) return "google";
  if (!s && !ref) return "direct";
  return ["linkedin", "x", "whatsapp", "google", "instagram", "reddit", "direct"].includes(s) ? s : "other";
}

function detectDevice(ua = "") {
  if (/ipad|tablet/i.test(ua)) return "tablet";
  if (/iphone|android|mobile/i.test(ua)) return "mobile";
  return "desktop";
}

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "object") return req.body;
  try {
    return JSON.parse(String(req.body));
  } catch {
    return {};
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const sbUrl = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const sbKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!sbUrl || !sbKey) {
    return res.status(200).json({ ok: true, configured: false });
  }

  const body = parseBody(req);
  const rawList = Array.isArray(body.events) ? body.events : [body];

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "0.0.0.0";
  const ua = String(req.headers["user-agent"] || "");
  const country = String(req.headers["x-vercel-ip-country"] || "").trim().slice(0, 4).toUpperCase() || null;
  const dayKey = new Date().toISOString().slice(0, 10);
  // Cookie-free daily rotating hash — zero raw IP or PII stored
  const visitorHash = crypto.createHash("sha256").update(`${ip}|${ua}|${dayKey}|certain-editorial`).digest("hex").slice(0, 24);
  const deviceType = detectDevice(ua);

  const rows = [];
  for (const item of rawList.slice(0, 25)) {
    if (!item || typeof item !== "object") continue;
    const slug = String(item.slug || "").trim().toLowerCase();
    const eventType = String(item.event_type || "").trim().toLowerCase();
    if (!SLUG_RE.test(slug) || slug.length > 90 || !VALID_EVENTS.has(eventType)) continue;

    const rawUuid = String(item.event_uuid || "").trim().toLowerCase();
    const eventUuid = UUID_RE.test(rawUuid) ? rawUuid : crypto.randomUUID();
    const sessionId = String(item.session_id || eventUuid).trim().slice(0, 64);
    const sourceChannel = normalizeChannel(item.src || item.source_channel, item.referrer);
    const scrollPct = Number.isFinite(Number(item.scroll_pct))
      ? Math.max(0, Math.min(100, Math.round(Number(item.scroll_pct))))
      : null;
    const activeSeconds = Number.isFinite(Number(item.active_seconds))
      ? Math.max(0, Math.min(7200, Math.round(Number(item.active_seconds))))
      : null;
    const copiedText = item.copied_text ? String(item.copied_text).replace(/\s+/g, " ").trim().slice(0, 240) : null;
    const ctaTarget = item.cta_target ? String(item.cta_target).trim().slice(0, 160) : null;

    rows.push({
      event_uuid: eventUuid,
      slug,
      visitor_hash: visitorHash,
      session_id: sessionId,
      event_type: eventType,
      source_channel: sourceChannel,
      device_type: deviceType,
      country,
      scroll_pct: scrollPct,
      active_seconds: activeSeconds,
      copied_text: copiedText,
      cta_target: ctaTarget,
    });
  }

  if (!rows.length) {
    return res.status(200).json({ ok: true, accepted: 0 });
  }

  try {
    await fetch(`${sbUrl}/rest/v1/editorial_events?on_conflict=event_uuid`, {
      method: "POST",
      headers: {
        apikey: sbKey,
        Authorization: `Bearer ${sbKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(rows),
    });
  } catch {
    // Non-blocking analytics ingestion
  }

  return res.status(200).json({ ok: true, accepted: rows.length });
}
