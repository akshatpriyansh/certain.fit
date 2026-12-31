import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { EventEmitter } from "node:events";
import test from "node:test";
import { authorizedWorker, coachPayload, deliverProgrammePushes, registerProgrammeDevice, sendProgrammePush } from "../lib/programme-push.js";
import { firebaseAccess, firebaseSend, mobileDevice, mobilePayload, mobilePushReady } from "../lib/mobile-push.js";

test("device registration uses the authenticated owner and revocation also scopes to the binding", async () => {
  const calls = [];
  const rest = (...args) => { calls.push(args); };
  const device = { environment: "production", binding: "6f0b52fa-36fe-45c4-a870-bd7d20a36411", token: "ab".repeat(32),
    workos_user_id: "other-member" };
  assert.equal(await registerProgrammeDevice(rest, "user_coached", "PUT", device), true);
  assert.equal(calls[0][1].body.workos_user_id, "user_coached");
  assert.equal(calls[0][1].body.announcement_enabled, false);
  assert.equal(calls[0][1].body.private_enabled, false);
  assert.equal(await registerProgrammeDevice(rest, "user_coached", "DELETE", device), true);
  assert.match(calls[1][0], /workos_user_id=eq\.user_coached&binding=eq\.6f0b52fa/);
  assert.equal(await registerProgrammeDevice(rest, "user_coached", "PUT", { ...device, token: "%00" }), false);
  assert.equal(calls.length, 2);
  const alerts = { programme: false, private: true, announcement: false };
  assert.equal(await registerProgrammeDevice(rest, "user_coached", "PUT", { ...device, alerts }), true);
  assert.equal(calls[2][1].body.private_enabled, true);
  assert.equal(calls[2][1].body.programme_enabled, false);
  assert.equal(await registerProgrammeDevice(rest, "user_coached", "PUT",
    { ...device, alerts: { ...alerts, private: "false" } }), false);
  assert.equal(calls.length, 3);
});

test("a private alert only carries the generic copy and a per-member opaque route", async () => {
  const message = { message_id: crypto.randomUUID(), environment: "sandbox", token: "ab".repeat(32),
    headline: "A group reminder", body: "See you on Sunday", kind: "announcement" };
  const announcement = JSON.parse(coachPayload(message));
  assert.equal(announcement.aps.alert.body, message.body);
  assert.equal(announcement.aps.alert.subtitle, message.headline);
  assert.match(announcement.aps.alert.title, /Announcement/);
  const direct = { ...message, kind: "private", workos_user_id: "user_Other" };
  const json = coachPayload(direct);
  assert.doesNotMatch(json, /Sunday|group reminder|user_Other|abababab/);
  assert.deepEqual(JSON.parse(json).aps.alert, { title: "Certain", body: "Your coach sent you a message." });
  assert.equal(JSON.parse(json).message_id, message.message_id);
  assert.equal(JSON.parse(json).certain_route, "coachMessage");
  const award = JSON.parse(coachPayload({ ...direct, kind: "award", award_title: "My comeback" }));
  assert.equal(award.aps.alert.body, "You just earned recognition from your coach!");
  assert.equal(award.certain_route, "coachMessage");
  assert.equal(award.message_id, message.message_id);
  assert.doesNotMatch(JSON.stringify(award), /Sunday|group reminder|user_Other|abababab|comeback/);
  assert.throws(() => coachPayload({ ...direct, kind: "other" }));
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const batch = crypto.randomUUID(), lease = crypto.randomUUID();
  const result = await deliverProgrammePushes(async (path, { body }) => {
    if (path === "rpc/claim_mobile_notifications") {
      assert.deepEqual(body, { p_messages: true, p_batch: batch, p_revision: null });
      return [{ ...direct, lease }];
    }
    assert.equal(path, "rpc/finish_coach_message");
    assert.deepEqual(body, { p_id: direct.message_id, p_lease: lease, p_environment: "sandbox",
      p_token: direct.token, p_result: "sent" });
  }, null, { messageBatch: batch, env: { CERTAIN_APNS_TEAM_ID: "TEST", CERTAIN_APNS_KEY_ID: "TEST",
    CERTAIN_APNS_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }) }, send: async () => "sent" });
  assert.equal(result.accepted, 1);
});

test("push worker authenticates and leaves jobs alone when no provider is configured", async () => {
  assert.equal(authorizedWorker("Bearer wrong", "valid"), false);
  assert.equal(authorizedWorker("Bearer valid", undefined), false);
  assert.equal(authorizedWorker("Bearer valid", "valid"), true);
  const status = await deliverProgrammePushes(() => assert.fail("claimed without a provider"), 42, { env: {} });
  assert.deepEqual(status, { configured: false, attempted: 0, accepted: 0 });
});

test("dispatch only claims the specified release and records each device's own outcome", async () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const tokenA = "ab".repeat(32), tokenB = "cd".repeat(32);
  const jobs = [{ revision: 42, environment: "production", token: tokenA, lease: "claim-a" },
    { revision: 42, environment: "production", token: tokenB, lease: "claim-b" }];
  const finished = [];
  const rest = async (path, { body }) => {
    if (path === "rpc/claim_mobile_notifications") {
      assert.equal(body.p_revision, 42);
      assert.equal(body.p_messages, false);
      return jobs;
    }
    assert.equal(path, "rpc/finish_programme_push");
    finished.push(body);
  };
  const result = await deliverProgrammePushes(rest, 42, {
    env: { CERTAIN_APNS_TEAM_ID: "TESTTEAM", CERTAIN_APNS_KEY_ID: "TESTKEY",
      CERTAIN_APNS_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }) },
    send: async (job, jwt) => {
      assert.equal(jwt.split(".").length, 3);
      return job.token === tokenA ? "sent" : "retry";
    },
  });
  assert.deepEqual(result, { configured: true, attempted: 2, accepted: 1 });
  assert.deepEqual(finished.map(job => [job.p_lease, job.p_result]), [["claim-a", "sent"], ["claim-b", "retry"]]);
});

test("beta APNs and FCM carry the same bound route, not private coach text or a member ID", async () => {
  const message = {
    environment: "apns-production",
    message_id: crypto.randomUUID(),
    kind: "award",
    binding: crypto.randomUUID(),
    token: "ab".repeat(32),
    body: "PRIVATE",
    workos_user_id: "user_Secret",
  };
  const apple = mobilePayload(message);
  const android = mobilePayload({ ...message, environment: "fcm" }).message;
  const data = { kind: "private", reference: message.message_id, binding: message.binding };
  assert.deepEqual(android.data, data);
  assert.deepEqual(apple, {
    ...data,
    aps: { alert: android.notification, sound: "default", "thread-id": "coach-private" },
  });
  assert.doesNotMatch(JSON.stringify([apple, android]), /PRIVATE|user_Secret/);
  assert.equal(mobilePayload({ ...message, message_id: null, revision: 55 }).reference, "55");
  assert.throws(() => mobilePayload({ ...message, binding: null }));

  const finished = [];
  const jobs = ["fcm", "fcm", "apns-production"].map((environment) => ({
    ...message,
    environment,
    lease: crypto.randomUUID(),
  }));
  let exchanges = 0;
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const result = await deliverProgrammePushes(
    async (path, { body }) => {
      if (path === "rpc/claim_mobile_notifications") return jobs;
      assert.equal(path, "rpc/finish_coach_message");
      finished.push([body.p_environment, body.p_lease, body.p_result]);
    },
    null,
    {
      messageBatch: crypto.randomUUID(),
      env: {
        CERTAIN_APNS_TEAM_ID: "TEST",
        CERTAIN_APNS_BETA_KEY_ID: "BETA",
        CERTAIN_APNS_BETA_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
        CERTAIN_FCM_PROJECT_NUMBER: "12345678",
      },
      authorize: async () => {
        exchanges++;
        return "fixture";
      },
      sendAndroid: async ({ message }, token) => {
        assert.equal(token, "fixture");
        assert.deepEqual(message.data, data);
        return "unregistered";
      },
      send: async (job) => {
        assert.equal(job.environment, "apns-production");
        return "sent";
      },
    },
  );
  assert.deepEqual(result, { configured: true, attempted: 3, accepted: 1 });
  assert.equal(exchanges, 1);
  assert.deepEqual(
    finished.sort(),
    jobs.map((j) => [j.environment, j.lease, j.environment === "fcm" ? "unregistered" : "sent"]).sort(),
  );
});

test("a mixed APNs batch signs TestFlight alerts with the beta production key only", async t => {
  const swift = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const beta = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const env = {
    CERTAIN_APNS_TEAM_ID: "MIXED",
    CERTAIN_APNS_KEY_ID: "SWIFT",
    CERTAIN_APNS_PRIVATE_KEY: swift.privateKey.export({ type: "pkcs8", format: "pem" }),
    CERTAIN_APNS_BETA_KEY_ID: "TESTFLIGHT",
    CERTAIN_APNS_BETA_PRIVATE_KEY: beta.privateKey.export({ type: "pkcs8", format: "pem" }),
  };
  const jobs = ["production", "apns-production", "apns-sandbox", "sandbox"].map((environment, i) => ({
    environment, token: `a${i}`.repeat(32), revision: 42, lease: crypto.randomUUID(), binding: crypto.randomUUID(),
  }));
  const outcomes = {};
  async function dispatch() {
    return deliverProgrammePushes(async (path, { body }) => {
      if (path === "rpc/claim_mobile_notifications") return jobs;
      assert.equal(path, "rpc/finish_programme_push");
      outcomes[body.p_environment] = body.p_result;
    }, 42, { env, send: async (job, jwt) => {
      const productionBeta = job.environment === "apns-production";
      const [header, claims, signature] = jwt.split(".");
      assert.equal(JSON.parse(Buffer.from(header, "base64url")).kid, productionBeta ? "TESTFLIGHT" : "SWIFT");
      const key = productionBeta ? beta.publicKey : swift.publicKey;
      assert.ok(verify("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url")));
      return "sent";
    } });
  }
  assert.equal((await dispatch()).accepted, 4);
  delete env.CERTAIN_APNS_BETA_PRIVATE_KEY;
  t.mock.method(console, "error", () => {});
  assert.equal((await dispatch()).accepted, 3);
  assert.equal(outcomes["apns-production"], "retry");
  assert.equal(outcomes.production, "sent");
});

test("the Swift key alone cannot advertise or register TestFlight push", async () => {
  const env = { CERTAIN_APNS_TEAM_ID: "TEST", CERTAIN_APNS_KEY_ID: "SWIFT", CERTAIN_APNS_PRIVATE_KEY: "fixture" };
  const identity = { mobilePlatform: "ios", workosUserId: "user_signedIn" };
  const body = { provider: "apns-production", token: "ab".repeat(32), binding: crypto.randomUUID(),
    preferences: { private: true, programme: false, announcement: false } };
  const installation = crypto.randomUUID();
  const rest = async () => ({ binding: body.binding, bound: true });
  assert.equal(mobilePushReady("ios", env), false);
  await assert.rejects(mobileDevice(rest, identity, installation, "PUT", body, env), { status: 503 });
  env.CERTAIN_APNS_BETA_KEY_ID = "TESTFLIGHT";
  env.CERTAIN_APNS_BETA_PRIVATE_KEY = "fixture";
  assert.equal(mobilePushReady("ios", env), true);
  assert.equal((await mobileDevice(rest, identity, installation, "PUT", body, env)).bound, true);
});

test("APNs targets the correct app and reports only a safe reason for a rejected beta alert", async t => {
  const warnings = t.mock.method(console, "warn", () => {});
  const job = { environment: "apns-production", token: "cd".repeat(32), message_id: crypto.randomUUID(),
    binding: crypto.randomUUID(), kind: "private", body: "private coach text" };
  function send(environment, status, body) {
    return sendProgrammePush({ ...job, environment }, "private-provider-token", host => {
      assert.equal(host, "https://api.push.apple.com");
      return Object.assign(new EventEmitter(), {
        setTimeout() {}, destroy() {},
        request(headers) {
          assert.equal(headers["apns-topic"], environment === "production" ? "fit.certain.app" : "fit.certain.mobile.beta");
          assert.equal(headers[":path"], `/3/device/${job.token}`);
          const request = new EventEmitter();
          request.end = data => {
            assert.ok(!data.includes(job.body));
            request.emit("response", { ":status": status });
            request.emit("data", body);
            request.emit("end");
          };
          return request;
        },
      });
    });
  }
  assert.equal(await send("production", 200, ""), "sent");
  assert.equal(await send(job.environment, 400, JSON.stringify({ reason: "TopicDisallowed", token: job.token })), "dropped");
  assert.equal(await send(job.environment, 400, JSON.stringify({ reason: "BadDeviceToken" })), "unregistered");
  assert.equal(await send(job.environment, 503, JSON.stringify({ reason: job.token })), "retry");
  assert.equal(await send(job.environment, 500, job.body), "retry");
  assert.deepEqual(warnings.mock.calls.map(c => c.arguments), [
    ["APNs rejected fit.certain.mobile.beta apns-production HTTP 400: TopicDisallowed"],
    ["APNs rejected fit.certain.mobile.beta apns-production HTTP 400: BadDeviceToken"],
    ["APNs rejected fit.certain.mobile.beta apns-production HTTP 503: Unknown"],
    ["APNs rejected fit.certain.mobile.beta apns-production HTTP 500: Unreadable"],
  ]);
});

test("Android sender exchanges the current request identity for a scoped short-lived token and verifies FCM receipts", async () => {
  const access = await firebaseAccess(
    { CERTAIN_FCM_PROJECT_NUMBER: "12345678" },
    async (url, options) => {
      assert.equal(options.redirect, "error");
      const body = JSON.parse(options.body);
      if (url === "https://sts.googleapis.com/v1/token") {
        assert.equal(body.subjectToken, "identity");
        assert.match(body.audience, /projects\/12345678\/.*providers\/vercel-production$/);
        return Response.json({ access_token: "federated" });
      }
      assert.match(url, /^https:\/\/iamcredentials.googleapis.com\/.*:generateAccessToken$/);
      assert.equal(options.headers.Authorization, "Bearer federated");
      assert.deepEqual(body.scope, ["https://www.googleapis.com/auth/firebase.messaging"]);
      return Response.json({ accessToken: "scoped" });
    },
    async () => "identity",
  );
  assert.equal(access, "scoped");
  for (const [status, body, expected] of [
    [200, { name: "projects/certain-health-ca067/messages/ok" }, "sent"],
    [200, { name: "projects/wrong/messages/ok" }, "retry"],
    [404, { error: { details: [{ errorCode: "UNREGISTERED" }] } }, "unregistered"],
    [503, {}, "retry"],
  ])
    assert.equal(
      await firebaseSend({ validateOnly: true }, access, async () => Response.json(body, { status })),
      expected,
    );
});
