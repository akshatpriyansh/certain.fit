import { parseVoiceNote, voicePath, voicePrefix } from "./coaching-voice.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fields = ["source", "root_id", "mutation_id", "body", "quote", "voice_audio"];
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

function reference(owner, source, root, id) {
  if (!["message", "update"].includes(source) || typeof root !== "string" || !uuid.test(root) ||
      typeof id !== "string" || !uuid.test(id)) fail(400, "Choose a conversation and reply.");
  return { p_owner: owner, p_source: source, p_root: root.toLowerCase(), p_id: id.toLowerCase() };
}

export async function threadPage(rest, owner, after) {
  if (after !== null) {
    const [source, root, cursor, ...extra] = after.split(":");
    if (!["message", "update"].includes(source) || !uuid.test(root) || !/^\d{10}$/.test(cursor) || extra.length) {
      fail(400, "Invalid conversation page.");
    }
  }
  const rows = await rest("rpc/member_coach_threads", { method: "POST", body: { p_owner: owner, p_after: after } });
  if (!Array.isArray(rows) || rows.length > 200) fail(502, "Could not refresh conversations.");
  const entries = rows.map(({ source, root_id, id, position, action, title, body, created_at,
    voice_duration_ms, legacy_reply, legacy_at, quote, notice_id }) =>
    ({ source, root_id, id, position, action, title, body, created_at,
      voice_duration_ms, legacy_reply, legacy_at, quote, notice_id }));
  return { entries, next: rows.length === 200 ? rows.at(-1).cursor_key : null };
}

export async function readThreadVoice(rest, storage, owner, params) {
  const ref = reference(owner, params.get("source"), params.get("root_id"), params.get("id"));
  const recording = await rest("rpc/thread_voice_reference", { method: "POST", body: ref });
  const prefix = voicePrefix(owner, `thread-${ref.p_id}`);
  if (!recording?.exists || !recording.voice_path?.startsWith(prefix) ||
      !/^[a-f0-9]{64}\.m4a$/.test(recording.voice_path.slice(prefix.length))) fail(404, "Recording unavailable.");
  return storage.read(recording.voice_path);
}

export async function replyToThread(rest, storage, owner, input) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(k => !fields.includes(k))) {
    fail(400, "Invalid reply fields.");
  }
  const ref = reference(owner, input.source, input.root_id, input.mutation_id);
  const body = input.body ?? "";
  const quote = input.quote ?? null;
  if (typeof body !== "string" || body.trim().length > 1500 || /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body) ||
      (quote !== null && (!Number.isSafeInteger(quote) || quote < 0 || quote > 2147483647))) {
    fail(400, "Use a valid quote and up to 1,500 characters.");
  }
  const voice = "voice_audio" in input ? parseVoiceNote(input.voice_audio) : null;
  if (!body.trim() && !voice) fail(400, "Write a reply or attach a voice note.");
  const path = voice ? voicePath(owner, `thread-${ref.p_id}`, voice.bytes) : null;
  if (voice) {
    const recording = await rest("rpc/thread_voice_reference", { method: "POST", body: ref });
    if (!recording) fail(404, "Conversation unavailable.");
    if (recording.exists && recording.voice_path !== path) fail(409, "This reply has changed.");
    if (!recording.exists) await storage.put(path, voice.bytes);
  }
  const saved = await rest("rpc/reply_coach_thread", { method: "POST", body: {
    ...ref, p_body: body.trim(), p_quote: quote, p_voice: path, p_ms: voice?.duration ?? null,
  } });
  if (saved === null) fail(404, "Conversation unavailable.");
  if (saved?.conflict) fail(409, "Check your latest conversation before sending.");
  if (saved?.id !== ref.p_id || !Number.isInteger(saved.position) || saved.position <= 0 ||
      !Number.isFinite(Date.parse(saved.created_at))) fail(502, "Reply not confirmed.");
  return { saved: true, mutation_id: saved.id, position: saved.position, created_at: saved.created_at,
    voice_duration_ms: voice?.duration ?? null };
}
