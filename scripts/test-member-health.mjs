import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const sql = name => readFileSync(new URL(`../supabase/${name}.sql`, import.meta.url), "utf8");
test("only a current assignment can select static bites or return confirmed original-backed lab results", async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  const value = async (query, params = []) => Object.values((await db.query(query, params)).rows[0])[0];
  const role = name => db.exec(`RESET ROLE; SET ROLE ${name}`);
  const read = (owner = "user_One") => value("SELECT public.member_health($1)", [owner]);
  const workOSRead = (owner = "user_One") => value("SELECT public.member_health($1,true)", [owner]);
  const save = (topics, revision, uid = "a".repeat(32)) =>
    value("SELECT certain_crm.set_health_topics(1,$1,$2,$3)", [uid, revision, JSON.stringify(topics)]);
  const empty = { version: 1, reports: [], bites: [] };
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  for (const name of ["schema","programme-notifications","coach-identity","coach-roster-read","coach-daily-read",
    "weight-pilot","coach-store","coach-transcript-retention","coach-automatic","member-activity","coach-messages",
    "coach-awards","coach-award-voice","member-health","health-bites"]) await db.exec(sql(name));
  await db.exec(`
    INSERT INTO public.app_clients(workos_user_id,tier,lab_consent_at) VALUES ('user_One','paid',now()),('user_Other','paid',now());
    INSERT INTO certain_private.coaches(workos_user_id,active) VALUES ('user_Coach',true);
    INSERT INTO certain_private.clients(client_uid,legacy_client_id,client_code,workos_user_id,status,revision)
      VALUES (repeat('a',32),1,'C1','user_One','active',1);
    INSERT INTO certain_private.user_coach(client_uid,coach_id) SELECT repeat('a',32),coach_id FROM certain_private.coaches;
    INSERT INTO certain_crm.clients(client_code,name,workos_user_id,start_date,created_at,updated_at)
      VALUES ('C1','Member','user_One','2026-01-01','2026-01-01','2026-01-01');
    INSERT INTO certain_crm.coach_clients(client_id,client_uid) VALUES (1,repeat('a',32));
    INSERT INTO certain_crm.practice(coach_id,source_sha256) SELECT coach_id,repeat('c',64) FROM certain_private.coaches;
  `);
  for (const who of ["anon","authenticated","certain_coach"]) {
    await role(who);
    await assert.rejects(read(), { code: "42501" });
    await assert.rejects(workOSRead(), { code: "42501" });
    await assert.rejects(db.query("SELECT * FROM public.member_health_topics"), { code: "42501" });
    await assert.rejects(db.query("DELETE FROM public.health_bites"), { code: "42501" });
  }
  await role("service_role");
  await assert.rejects(save(["lipids"],0), { code: "42501" });
  await assert.rejects(db.query("UPDATE public.health_bites SET label='other'"), { code: "42501" });
  assert.deepEqual(await read(), empty);
  await role("certain_coach");
  assert.equal(await value("SELECT count(*)::int FROM certain_crm.health_topic_choices WHERE count=5"), 10);
  assert.equal(await save(["lipids"],0,"b".repeat(32)), -1);
  await assert.rejects(save(["invented"],0), { code: "23514" });
  assert.equal(await save(["lipids","weight"],0), 1);
  assert.equal(await save(["weight","lipids"],1), 1);
  assert.equal(await save(["anaemia"],0), -1);
  await role("service_role");
  const result = await read();
  assert.equal(result.bites.length, 10);
  for (const bite of result.bites) {
    assert.ok(["lipids","weight"].includes(bite.topic));
    assert.equal(bite.pages.length, 3);
    assert.ok(bite.sources.length && bite.sources.every(s => s.url.startsWith("https://")));
  }
  assert.deepEqual(await read("user_Other"), empty);
  await role("certain_coach");
  assert.equal(await save([],1), 2);
  await db.exec(`RESET ROLE;
    INSERT INTO public.app_blood_reports(workos_user_id,filename,storage_path,content_type,size_bytes)
      VALUES('user_One','sample.pdf','user_One/a.pdf','application/pdf',3);
    UPDATE public.app_blood_reports SET upload_status='uploaded' WHERE id=1;
    UPDATE public.app_blood_reports SET upload_status='uploaded' WHERE id=1;
    SET ROLE certain_coach;
    INSERT INTO certain_crm.originals(storage_name,client_id,kind,size_bytes,sha256,body)
      VALUES(repeat('a',32)||'.pdf',1,'reports',3,encode(sha256('pdf'::bytea),'hex'),'pdf'::bytea);
    INSERT INTO certain_crm.blood_reports(client_id,filename,storage_name,content_type,size_bytes,sha256,created_at,updated_at,extracted_text)
      VALUES(1,'sample.pdf',repeat('a',32)||'.pdf','application/pdf',3,encode(sha256('pdf'::bytea),'hex'),'now','now','private');
    INSERT INTO certain_crm.report_links VALUES('user_One',1,1);
    UPDATE certain_crm.blood_reports SET parse_status='parsed',report_date='2026-11-01',
      results_json='[{"test":"A1c","unit":"%","value":"5.1","reference_range":"4-5.6","note":"private"}]';
    RESET ROLE;`);
  assert.deepEqual(await read(), empty);
  assert.deepEqual(await workOSRead(), empty);
  await db.exec("SET ROLE certain_coach; UPDATE certain_crm.blood_reports SET parse_status='confirmed',confirmed_at='2026-11-03'; RESET ROLE;");
  const panel = (await read()).reports[0];
  assert.equal(panel.report_date, "2026-11-01");
  assert.deepEqual(panel.results, [{ test: "A1c", unit: "%", value: "5.1", reference_range: "4-5.6" }]);
  assert.deepEqual(await read("user_Other"), empty);
  await db.exec("UPDATE public.app_clients SET tier='free';");
  assert.deepEqual(await read(), empty);
  await role("service_role");
  assert.deepEqual((await workOSRead()).reports, [panel]);
  assert.deepEqual(await workOSRead("user_Other"), empty);
  assert.deepEqual(await read(), empty);
  await db.exec("RESET ROLE; UPDATE public.app_clients SET lab_consent_at=NULL;");
  assert.deepEqual(await workOSRead(), empty);
  await db.exec("UPDATE public.app_clients SET lab_consent_at=now();");
  await db.exec("UPDATE public.app_clients SET tier='paid'; UPDATE certain_crm.blood_reports SET results_json='[{\"test\":\"TSH\",\"value\":\"2\"}]'");
  assert.equal((await read()).reports[0].results[0].test, "TSH");
  await db.exec("UPDATE certain_private.coaches SET active=false;");
  assert.deepEqual(await read(), empty);
  assert.deepEqual(await workOSRead(), empty);
  await db.exec("UPDATE certain_private.coaches SET active=true; DELETE FROM public.app_blood_reports;");
  assert.deepEqual(await read(), empty);
  assert.deepEqual(await workOSRead(), empty);
  assert.deepEqual(await value(`SELECT jsonb_agg(event_name ORDER BY id) FROM public.app_events
    WHERE category='blood_report' AND payload='{}' AND entity_id IS NULL`),
    ["blood_report.uploaded","blood_report.confirmed","blood_report.deleted"]);
  await db.exec("DELETE FROM public.app_clients WHERE workos_user_id='user_One'");
  assert.equal(await value("SELECT count(*)::int FROM public.member_health_topics"),0);
  assert.equal(await value("SELECT count(*)::int FROM public.health_bites"),50);
});
