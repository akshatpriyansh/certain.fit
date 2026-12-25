import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { authorizedWorker, coachPayload, deliverProgrammePushes, registerProgrammeDevice } from "../lib/programme-push.js";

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
    if (path === "rpc/claim_coach_messages") {
      assert.deepEqual(body, { p_batch: batch });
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
    if (path === "rpc/claim_programme_pushes") {
      assert.equal(body.p_revision, 42);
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
