import { createHash } from "node:crypto";

export const voiceBucket = "coaching-voice";
const maxBytes = 1024 * 1024;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

function invalid() {
  throw Object.assign(new Error("Record a valid AAC voice note of up to two minutes."), { status: 400 });
}

// Android's MPEG4Writer can reserve an extended-size mdat even for short clips.
function boxes(bytes, name) {
  const found = [];
  for (let pos = 0; pos < bytes.length;) {
    if (bytes.length - pos < 8) invalid();
    let size = bytes.readUInt32BE(pos);
    const header = size === 1 ? 16 : 8;
    if (header === 16) {
      if (bytes.length - pos < header || bytes.readUInt32BE(pos + 8) !== 0) invalid();
      size = bytes.readUInt32BE(pos + 12);
    }
    if (size < header || pos + size > bytes.length) invalid();
    if (bytes.toString("latin1", pos + 4, pos + 8) === name) {
      found.push(bytes.subarray(pos + header, pos + size));
    }
    pos += size;
  }
  if (found.length !== 1) invalid();
  return found[0];
}

export function parseVoiceNote(encoded) {
  if (typeof encoded !== "string" || !encoded || encoded.length > 4 * Math.ceil(maxBytes / 3)) invalid();
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > maxBytes || bytes.toString("base64") !== encoded ||
      bytes.toString("latin1", 4, 8) !== "ftyp") invalid();
  const type = boxes(bytes, "ftyp");
  if (type.length < 8 || !["M4A ", "mp42", "isom"].includes(type.toString("latin1", 0, 4))) invalid();

  const media = boxes(boxes(boxes(bytes, "moov"), "trak"), "mdia");
  if (boxes(media, "hdlr").toString("latin1", 8, 12) !== "soun") invalid();
  const header = boxes(media, "mdhd");
  if (header.length < 24 || header[0] !== 0) invalid();
  const rate = header.readUInt32BE(12);
  const duration = header.readUInt32BE(16);
  // AAC encoders add priming and trailing packets to the recorded duration.
  if (rate !== 24000 || !duration || duration > rate * 120 + 4096) invalid();

  const table = boxes(boxes(media, "minf"), "stbl");
  const description = boxes(table, "stsd");
  if (description.length < 44 || description.readUInt32BE(4) !== 1) invalid();
  const audio = boxes(description.subarray(8), "mp4a");
  if (audio.length < 28 || audio.readUInt16BE(24) !== rate) invalid();
  const codec = boxes(audio.subarray(28), "esds");
  if (!codec.includes(Buffer.from([0x40, 0x14])) && !codec.includes(Buffer.from([0x40, 0x15]))) invalid();
  const sizes = boxes(table, "stsz");
  if (sizes.length < 12) invalid();
  const uniform = sizes.readUInt32BE(4);
  const count = sizes.readUInt32BE(8);
  if (!count || count > Math.ceil(rate * 120 / 1024) + 4 || sizes.length !== (uniform ? 12 : 12 + 4 * count)) invalid();
  let payload = uniform * count;
  if (!uniform) for (let i = 0; i < count; i++) payload += sizes.readUInt32BE(12 + 4 * i);
  if (!payload || payload !== boxes(bytes, "mdat").length) invalid();
  return { bytes, duration: Math.min(120000, Math.max(1, Math.round(duration * 1000 / rate))) };
}

export function voicePrefix(owner, id) {
  return `${digest(owner).slice(0, 16)}/${id.toLowerCase()}-`;
}

export function voicePath(owner, id, bytes) {
  return `${voicePrefix(owner, id)}${digest(bytes)}.m4a`;
}

export function voiceStorage(sb) {
  const root = `${sb.url}/storage/v1/object/${voiceBucket}`;
  const headers = { apikey: sb.key, Authorization: `Bearer ${sb.key}` };
  async function request(path, options = {}) {
    const result = await fetch(`${root}/${path}`, { ...options, headers: { ...headers, ...options.headers } });
    if (!result.ok) {
      throw Object.assign(new Error("Could not access the voice note. Please retry."), { status: 502 });
    }
    return result;
  }
  return {
    async put(path, bytes) {
      // Content-addressing makes a retry safe even if the upload's acknowledgement was lost.
      await request(path, { method: "POST", headers: { "Content-Type": "audio/mp4", "x-upsert": "true" }, body: bytes });
    },
    async remove(path) {
      await request(path, { method: "DELETE" });
    },
    async read(path) {
      const result = await request(path);
      const bytes = Buffer.from(await result.arrayBuffer());
      if (!bytes.length || bytes.length > maxBytes || !path.endsWith(`-${digest(bytes)}.m4a`)) {
        throw Object.assign(new Error("Could not verify this voice note."), { status: 502 });
      }
      return bytes;
    },
  };
}
