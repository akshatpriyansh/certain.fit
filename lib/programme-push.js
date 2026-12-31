import { createPrivateKey, sign, timingSafeEqual } from "node:crypto";
import { connect } from "node:http2";
import { apnsCredentials, firebaseAccess, firebaseSend, mobilePayload, mobilePushReady } from "./mobile-push.js";

const TOKEN = /^(?:[0-9a-f]{2}){16,256}$/;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const ENVIRONMENTS = new Set(["production", "sandbox"]);
const TOPIC = "fit.certain.app";
const PAYLOAD = JSON.stringify({
  aps: { alert: { title: "Certain", body: "Your coach updated your programme." }, sound: "default" },
  certain_route: "programmeUpdates",
});

export function authorizedWorker(header, secret) {
  if (!secret || typeof header !== "string") return false;
  const actual = Buffer.from(header), expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function registerProgrammeDevice(rest, owner, method, body) {
  const { environment, token, binding, alerts } = body || {};
  if (!ENVIRONMENTS.has(environment) || typeof token !== "string" || !TOKEN.test(token) ||
      typeof binding !== "string" || !UUID.test(binding)) {
    return false;
  }
  if (method === "PUT") {
    if (alerts !== undefined && (!alerts ||
        !["programme", "announcement", "private"].every(key => typeof alerts[key] === "boolean"))) return false;
    await rest("programme_push_devices?on_conflict=environment,token", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: { environment, token, binding, workos_user_id: owner, refreshed_at: new Date().toISOString(),
        programme_enabled: alerts?.programme ?? true, announcement_enabled: alerts?.announcement ?? false,
        private_enabled: alerts?.private ?? false },
    });
  } else {
    await rest(`programme_push_devices?workos_user_id=eq.${encodeURIComponent(owner)}` +
      `&binding=eq.${binding}&environment=eq.${environment}&token=eq.${token}`, { method: "DELETE" });
  }
  return true;
}

const cachedProviders = new Map();
function providerToken({ team, kid, pem }) {
  const cacheKey = `${team}:${kid}`;
  const cached = cachedProviders.get(cacheKey);
  if (cached && cached.until > Date.now()) return cached.jwt;
  const key = createPrivateKey(pem.replaceAll("\\n", "\n"));
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const input = `${encode({ alg: "ES256", kid })}.${encode({ iss: team, iat: Math.floor(Date.now() / 1000) })}`;
  const signature = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  const jwt = `${input}.${signature}`;
  cachedProviders.set(cacheKey, { jwt, until: Date.now() + 40 * 60 * 1000 });
  return jwt;
}

export function coachPayload(job) {
  if (!UUID.test(job.message_id)) throw new Error("Invalid message reference.");
  const announcement = job.kind === "announcement";
  if (!announcement && job.kind !== "private" && job.kind !== "award") throw new Error("Invalid message type.");
  const alert = announcement
    ? { title: "Certain · Announcement", ...(job.headline ? { subtitle: job.headline } : {}), body: job.body }
    : { title: "Certain", body: job.kind === "award"
      ? "You just earned recognition from your coach!" : "Your coach sent you a message." };
  return JSON.stringify({
    aps: { alert, sound: "default", "thread-id": `coach-${job.kind}` },
    certain_route: "coachMessage", message_id: job.message_id,
  });
}

const APNS_REASONS = new Set([
  "BadCollapseId", "BadDeviceToken", "BadEnvironmentKeyIdInToken", "BadExpirationDate", "BadMessageId",
  "BadPriority", "BadTopic", "DeviceTokenNotForTopic", "DuplicateHeaders", "MissingDeviceToken",
  "InvalidPushType", "MissingTopic", "PayloadEmpty", "TopicDisallowed", "ExpiredProviderToken",
  "Forbidden", "InvalidProviderToken", "MissingProviderToken", "Unregistered", "PayloadTooLarge",
  "TooManyProviderTokenUpdates", "TooManyRequests", "InternalServerError", "ServiceUnavailable", "Shutdown",
]);

function rejectionReason(body) {
  // Never log provider bodies: they can contain a token or another private identifier.
  try {
    const reason = JSON.parse(body)?.reason;
    return APNS_REASONS.has(reason) ? reason : "Unknown";
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return "Unreadable";
  }
}

export function sendProgrammePush(job, jwt, openClient = connect) {
  const beta = ["apns-production", "apns-sandbox"].includes(job.environment);
  if ((!beta && !ENVIRONMENTS.has(job.environment)) || !TOKEN.test(job.token)) {
    console.warn("APNs delivery rejected locally: invalid environment or device token format.");
    return Promise.resolve("dropped");
  }
  const topic = beta ? "fit.certain.mobile.beta" : TOPIC;
  const message = job.message_id != null;
  const payload = beta ? JSON.stringify(mobilePayload(job)) : message ? coachPayload(job) : PAYLOAD;
  return new Promise(resolve => {
    const host = job.environment.endsWith("sandbox") ? "api.sandbox.push.apple.com" : "api.push.apple.com";
    const client = openClient(`https://${host}`);
    const finish = result => { client.destroy(); resolve(result); };
    client.once("error", () => finish("retry"));
    client.setTimeout(8000, () => finish("retry"));
    const request = client.request({
      ":method": "POST",
      ":path": `/3/device/${job.token}`,
      authorization: `bearer ${jwt}`,
      "apns-topic": topic,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": beta ? String(Math.floor(Date.now() / 1000) + 3600) : "0",
      "apns-collapse-id": message ? `coach-${job.message_id}` : `programme-${job.revision}`,
      "content-type": "application/json",
    });
    let status, response = "";
    request.on("response", headers => { status = headers[":status"]; });
    request.on("data", chunk => { if (response.length < 2048) response += chunk; });
    request.once("error", () => finish("retry"));
    request.on("end", () => {
      if (status === 200) return finish("sent");
      const reason = rejectionReason(response);
      console.warn(`APNs rejected ${topic} ${job.environment} HTTP ${status ?? 0}: ${reason}`);
      if (status === 410 || (status === 400 && reason === "BadDeviceToken")) return finish("unregistered");
      finish(status === 400 || status === 413 ? "dropped" : "retry");
    });
    request.end(payload);
  });
}

export async function deliverProgrammePushes(rest, revision = null, {
  env = process.env, send = sendProgrammePush, messageBatch, authorize = firebaseAccess, sendAndroid = firebaseSend,
} = {}) {
  if (!apnsCredentials("production", env) && !mobilePushReady("ios", env) && !mobilePushReady("android", env)) {
    return { configured: false, attempted: 0, accepted: 0 };
  }
  const messages = messageBatch !== undefined;
  const jobs = await rest("rpc/claim_mobile_notifications", {
    method: "POST", body: { p_messages: messages, p_batch: messageBatch ?? null, p_revision: messages ? null : revision },
  });
  let access;
  const results = await Promise.all(jobs.map(async job => {
    let outcome;
    try {
      if (job.environment === "fcm") {
        access ??= authorize(env);
        outcome = await sendAndroid(mobilePayload(job), await access);
      } else {
        const credentials = apnsCredentials(job.environment, env);
        if (!credentials) {
          console.error("APNs sender not configured for this provider; retaining delivery for retry.");
          outcome = "retry";
        } else {
          outcome = await send(job, providerToken(credentials));
        }
      }
    } catch {
      console.error("Notification provider request failed; retaining delivery for retry.");
      outcome = "retry";
    }
    await rest(messages ? "rpc/finish_coach_message" : "rpc/finish_programme_push", {
      method: "POST",
      body: { ...(messages ? { p_id: job.message_id } : { p_revision: job.revision }),
        p_environment: job.environment, p_token: job.token,
        p_lease: job.lease, p_result: outcome },
    });
    return outcome;
  }));
  return { configured: true, attempted: jobs.length, accepted: results.filter(result => result === "sent").length };
}
