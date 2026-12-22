import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { authorizedWorker, deliverProgrammePushes, registerProgrammeDevice } from "../lib/programme-push.js";

test("device registration uses the authenticated owner and revocation also scopes to the binding", async () => {
  const calls = [];
  const rest = (...args) => { calls.push(args); };
  const device = { environment: "production", binding: "6f0b52fa-36fe-45c4-a870-bd7d20a36411", token: "ab".repeat(32),
    workos_user_id: "other-member" };
  assert.equal(await registerProgrammeDevice(rest, "user_coached", "PUT", device), true);
  assert.equal(calls[0][1].body.workos_user_id, "user_coached");
  assert.equal(await registerProgrammeDevice(rest, "user_coached", "DELETE", device), true);
  assert.match(calls[1][0], /workos_user_id=eq\.user_coached&binding=eq\.6f0b52fa/);
  assert.equal(await registerProgrammeDevice(rest, "user_coached", "PUT", { ...device, token: "%00" }), false);
  assert.equal(calls.length, 2);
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
