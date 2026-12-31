import { getVercelOidcToken } from "@vercel/functions/oidc";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const APNS = /^(?:[0-9a-f]{2}){16,256}$/;
const FCM = /^[A-Za-z0-9_:-]{32,2048}$/;
const PROJECT = "certain-health-ca067";
const SENDER = `certain-beta-push@${PROJECT}.iam.gserviceaccount.com`;
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

export function apnsCredentials(provider, env) {
  // The TestFlight key is scoped to the beta topic in Production, not the sandbox.
  const beta = provider === "apns-production";
  const team = env.CERTAIN_APNS_TEAM_ID;
  const kid = beta ? env.CERTAIN_APNS_BETA_KEY_ID : env.CERTAIN_APNS_KEY_ID;
  const pem = beta ? env.CERTAIN_APNS_BETA_PRIVATE_KEY : env.CERTAIN_APNS_PRIVATE_KEY;
  return team && kid && pem ? { team, kid, pem } : null;
}

export function mobilePushReady(platform, env = process.env, provider = "apns-production") {
  if (platform === "android") return /^\d{6,18}$/.test(env.CERTAIN_FCM_PROJECT_NUMBER || "");
  return platform === "ios" && Boolean(apnsCredentials(provider, env));
}

export async function mobileDevice(rest, identity, installation, method, body, env = process.env) {
  const { binding, provider, token, preferences } = body ?? {};
  const platform = identity.mobilePlatform;
  const put = method === "PUT";
  const validToken = typeof token === "string" && (platform === "android"
    ? provider === "fcm" && FCM.test(token)
    : ["apns-sandbox", "apns-production"].includes(provider) && APNS.test(token));
  if (!platform || typeof installation !== "string" || !UUID.test(installation) ||
      typeof binding !== "string" || !UUID.test(binding) ||
      (put && (!validToken || !["programme", "announcement", "private"].every(
        key => typeof preferences?.[key] === "boolean")))) {
    throw Object.assign(new Error("Invalid notification registration."), { status: 400 });
  }
  if (put && !mobilePushReady(platform, env, provider)) {
    throw Object.assign(new Error("Notifications are unavailable for this platform."), { status: 503 });
  }
  const result = await rest("rpc/mobile_push_device", {
    method: "POST",
    body: { p_owner: identity.workosUserId, p_installation: installation, p_binding: binding,
      p_provider: put ? provider : null, p_token: put ? token : null,
      p_alerts: put ? { programme: preferences.programme, announcement: preferences.announcement,
        private: preferences.private } : null },
  });
  if (result?.binding !== binding.toLowerCase() || (put ? result.bound !== true : typeof result.removed !== "boolean")) {
    throw Object.assign(new Error("Device registration not confirmed."), { status: 502 });
  }
  return put ? { binding, bound: true } : { binding, removed: result.removed };
}

export function mobilePayload(job) {
  const programme = job.message_id == null;
  const kind = programme ? "programme" : job.kind === "award" ? "private" : job.kind;
  const reference = programme ? String(job.revision) : job.message_id;
  if (!UUID.test(job.binding) || (programme ? !/^[1-9]\d{0,14}$/.test(reference) :
      !UUID.test(reference) || !["private", "announcement"].includes(kind))) {
    throw new Error("Invalid alert reference.");
  }
  const data = { kind, reference, binding: job.binding };
  const alert = { title: "Certain", body: programme ? "Your coach updated your programme." :
    job.kind === "award" ? "You just earned recognition from your coach!" :
    kind === "announcement" ? "You have a new announcement." : "Your coach sent you a message." };
  if (job.environment === "fcm") {
    return { message: { token: job.token, notification: alert, data,
      android: { priority: "HIGH", ttl: "3600s", notification: { channel_id: "coach", tag: `${kind}-${reference}` } } } };
  }
  return { aps: { alert, sound: "default", "thread-id": `coach-${kind}` }, ...data };
}

async function request(url, body, http, bearer) {
  return http(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body),
  });
}

// Exchange the current production request's identity. No Google key or member token is stored.
export async function firebaseAccess(env = process.env, http = fetch, oidc = getVercelOidcToken) {
  if (!mobilePushReady("android", env)) throw new Error("Android delivery is not configured.");
  const audience = `//iam.googleapis.com/projects/${env.CERTAIN_FCM_PROJECT_NUMBER}/locations/global/` +
    "workloadIdentityPools/certain-fit-push/providers/vercel-production";
  const exchange = await request("https://sts.googleapis.com/v1/token", {
    audience, subjectToken: await oidc(), subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
    grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
    requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
    scope: "https://www.googleapis.com/auth/cloud-platform",
  }, http);
  const principal = exchange.ok && (await exchange.json()).access_token;
  if (!principal) throw new Error("Google did not accept the production workload identity.");
  const access = await request(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SENDER}:generateAccessToken`,
    { scope: [SCOPE], lifetime: "600s" }, http, principal);
  const token = access.ok && (await access.json()).accessToken;
  if (!token) throw new Error("Firebase messaging authorization was not confirmed.");
  return token;
}

export async function firebaseSend(payload, access, http = fetch) {
  const response = await request(`https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`, payload, http, access);
  if (response.ok) {
    const { name } = await response.json();
    return name?.startsWith(`projects/${PROJECT}/messages/`) ? "sent" : "retry";
  }
  if (response.status === 404) {
    const { error } = await response.json();
    if (error?.details?.some(item => item.errorCode === "UNREGISTERED")) return "unregistered";
  }
  return "retry";
}
