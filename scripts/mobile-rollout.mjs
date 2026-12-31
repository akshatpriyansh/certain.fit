import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const { PGlite } = createRequire(import.meta.url)("@electric-sql/pglite");

function check(condition, message) {
  if (!condition) throw new Error(message);
}
function read(file) {
  return readFileSync(new URL(`../supabase/${file}.sql`, import.meta.url), "utf8");
}

// Only the changed function from section 11, never the historical schema or earlier rollouts.
export function migration() {
  const sync = read("schema").match(/^CREATE OR REPLACE FUNCTION public\.sync_habits\([\s\S]*?^\$\$;$/gm);
  check(sync?.length === 1, "Expected one habit sync definition.");
  const parts = ["member-habits", "mobile-push"].map(file => {
    const statements = read(file).match(/^BEGIN;\n([\s\S]+)\nNOTIFY pgrst,'reload schema';\nCOMMIT;\s*$/m);
    check(statements && !/^COMMIT;$/m.test(statements[1]), `Check ${file} transaction boundaries.`);
    return statements[1];
  });
  return ["BEGIN;", "SET LOCAL lock_timeout='3s';", "SET LOCAL statement_timeout='30s';",
    sync[0], ...parts, "NOTIFY pgrst,'reload schema';", "COMMIT;\n"].join("\n");
}

export async function rehearse(pg, installed) {
  check(pg instanceof PGlite, "Run only on an isolated restore.");
  const rows = async (sql, args = []) => (await pg.query(sql, args)).rows;
  const value = async (sql, args) => Object.values((await rows(sql, args))[0])[0];
  await pg.exec(installed ? "BEGIN" : migration().replace(/\nCOMMIT;\s*$/, ""));
  try {
    check(await value(`SELECT certain_crm.practice_ready()
      AND NOT EXISTS (SELECT FROM certain_crm.coach_commands WHERE state='pending')
      AND NOT EXISTS (SELECT FROM certain_crm.due_message_batches)
      AND NOT EXISTS (SELECT FROM certain_crm.client_progress_photos WHERE removal_pending=1)
      AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','certain_coach')
        AND (has_function_privilege(r.oid,'public.mobile_push_device(text,uuid,uuid,text,text,jsonb)','EXECUTE')
          OR has_function_privilege(r.oid,'public.create_mobile_member(text,text,text,text,date)','EXECUTE')
          OR has_function_privilege(r.oid,'public.claim_mobile_notifications(boolean,uuid,bigint)','EXECUTE')))`),
      "Unexpected pending work, grants or practice state.");
    const id = () => "user_" + randomUUID().replaceAll("-", "");
    const owner = id(), other = id();
    const create = user => value("SELECT public.create_mobile_member($1,null,'Fixture','paid',current_date)", [user]);
    const catalogue = () => rows("SELECT * FROM certain_crm.member_habits WHERE workos_user_id=$1", [owner]);
    await pg.exec("SET LOCAL ROLE service_role");
    const account = await create(owner);
    await create(owner);
    await create(other);
    await pg.exec("RESET ROLE; SET LOCAL ROLE certain_coach");
    const initial = await catalogue();
    check(initial.length === 2 && initial.every(h => !h.removed), "Incorrect default count.");
    const uid = await value("SELECT client_uid FROM certain_crm.message_recipients WHERE workos_user_id=$1", [owner]);
    const phone = randomUUID(), ios = randomUUID(), binding = randomUUID(), apple = randomUUID();
    const prefs = { private: true, programme: true, announcement: false };
    const device = (user, installation, key, provider, token, alerts) =>
      value("SELECT public.mobile_push_device($1,$2,$3,$4,$5,$6)", [user, installation, key, provider, token, alerts]);
    const token = "fixture:" + randomUUID();
    await pg.exec("RESET ROLE; SET LOCAL ROLE service_role");
    check((await device(owner, phone, binding, "fcm", token, prefs)).bound &&
      (await device(owner, ios, apple, "apns-production", "ab".repeat(32), prefs)).bound, "Registration failed.");
    check(!(await device(other, phone, binding, null, null, null)).removed, "Another account revoked a device.");
    await pg.exec("RESET ROLE; SET LOCAL ROLE certain_coach");
    const send = () => value("SELECT certain_crm.send_coach_message($1,'private',false,'','Synthetic only',$2)",
      [randomUUID(), [uid]]);
    const first = await send();
    check(first.jobs === 2, "Expected two devices.");
    await pg.exec("RESET ROLE; SET LOCAL ROLE service_role");
    const claim = batch => rows("SELECT * FROM public.claim_mobile_notifications(true,$1,null)", [batch]);
    const jobs = await claim(first.batch);
    check(jobs.length === 2 && !jobs.some(j => j.body || j.headline || ![binding, apple].includes(j.binding)) &&
      !(await claim(first.batch)).length, "Delivery lease or private message mismatch.");
    await pg.exec("RESET ROLE");
    const published = await value(`SELECT public.publish_coach_programme_alert($1,'test',repeat('a',64),$2,
      '{"crm_client_id":null,"plan_json":{"version":1,"title":"Example","habits":[{"id":1,"name":"Read"}]}}',
      ARRAY['habits'],current_date,NULL)`, [owner, account.updated_at]);
    const programme = await rows("SELECT * FROM public.claim_mobile_notifications(false,null,$1)", [published.alert_revision]);
    check(programme.length === 2 && (await catalogue()).length === 3, "Programme or unlogged assignment missing.");
    const second = await send();
    await device(owner, ios, apple, null, null, null);
    await device(other, phone, randomUUID(), "fcm", token, prefs);
    check(!(await claim(second.batch)).length, "Stale delivery survived opt-out or account switch.");
    const removed = initial.map(h => ({key:h.habit_key,category:h.category,started_on:h.started_on,title:"",removed:true}));
    await value("SELECT public.sync_habits($1,$2,'[]',0)", [owner, JSON.stringify(removed)]);
    await create(owner);
    check((await catalogue()).filter(h => !h.removed).length === 1, "Login restored deleted defaults.");
    await pg.query("DELETE FROM public.app_clients WHERE workos_user_id IN ($1,$2)", [owner, other]);
    check(!await value("SELECT EXISTS(SELECT FROM public.programme_push_devices WHERE workos_user_id IN ($1,$2))",
      [owner,other]), "Deleted account still has a device.");
  } finally {
    await pg.exec("ROLLBACK");
  }
}
