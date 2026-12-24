import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("Coach sees assigned app facts, commits private changes separately and follows erasure", async t => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  const value = async statement => Object.values((await pg.query(statement)).rows[0])[0];
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  for (const name of ["schema", "programme-notifications", "coach-identity", "coach-roster-read", "coach-daily-read",
    "weight-pilot", "coach-store", "coach-transcript-retention"]) {
    await pg.exec(readFileSync(new URL(`../supabase/${name}.sql`, import.meta.url), "utf8"));
  }
  await pg.exec(`
    INSERT INTO public.app_clients(workos_user_id) VALUES ('user_One'),('user_Unassigned');
    INSERT INTO certain_private.coaches(workos_user_id,active) VALUES ('user_Coach',true);
    INSERT INTO certain_private.clients(client_uid,legacy_client_id,client_code,workos_user_id,status,revision)
      VALUES (repeat('a',32),1,'C1','user_One','active',1);
    INSERT INTO certain_private.user_coach(client_uid,coach_id)
      SELECT repeat('a',32),coach_id FROM certain_private.coaches;
    INSERT INTO certain_crm.clients(client_code,name,workos_user_id,start_date,created_at,updated_at)
      VALUES ('C1','Member','user_One','2026-01-01','2026-01-01','2026-01-01');
    INSERT INTO certain_crm.coach_clients(client_id,client_uid) VALUES (1,repeat('a',32));
    INSERT INTO public.checkins(workos_user_id,checkin_date,weight_kg,display_weight,weight_unit)
      VALUES ('user_One','2026-01-02',81,81,'kg'),('user_Unassigned','2026-01-02',91,91,'kg');
    SET search_path=certain_crm,pg_catalog;`);
  for (const role of ["anon", "authenticated", "service_role"]) {
    await pg.exec(`SET ROLE ${role}`);
    await assert.rejects(pg.query("SELECT * FROM certain_crm.clients"), { code: "42501" });
    await pg.exec("RESET ROLE");
  }
  await pg.exec("SET ROLE certain_coach");
  assert.equal(await value("SELECT count(*)::int FROM clients"), 0);
  await pg.exec(`RESET ROLE;
    INSERT INTO practice(coach_id,source_sha256) SELECT coach_id,repeat('c',64) FROM certain_private.coaches;
    SET ROLE certain_coach;`);
  assert.equal(await value("SELECT sum(weight_kg) FROM app_daily_checkins"), 81);
  await assert.rejects(pg.query("UPDATE app_daily_checkins SET weight_kg=99"), /view|permission denied/);
  await assert.rejects(pg.query("UPDATE clients SET workos_user_id='user_Unassigned' WHERE id=1"), { code: "23514" });
  await pg.exec(`UPDATE clients SET app_tier='paid' WHERE id=1; RESET ROLE;`);
  assert.equal(await value("SELECT tier FROM public.app_clients WHERE workos_user_id='user_One'"), "free");
  await pg.exec("SET ROLE certain_coach");
  assert.equal(await value("SELECT send_settings(1,'user_One')"), true);
  assert.equal(await value("SELECT send_settings(1,'user_One')"), false);
  await pg.exec(`INSERT INTO client_transcripts(client_id,title,call_date,storage_name,size_bytes,sha256,created_at,updated_at)
      VALUES(1,'Example','2026-01-03',repeat('b',32)||'.txt',4,encode(sha256('call'::bytea),'hex'),'2026-01-03','2026-01-03');
    INSERT INTO originals(storage_name,client_id,kind,size_bytes,sha256,body)
      SELECT storage_name,client_id,'transcripts',size_bytes,sha256,'call'::bytea FROM client_transcripts;
    UPDATE client_transcripts SET deleted_at='2026-01-04' WHERE client_id=1;`);
  assert.equal(await value("SELECT count(*)::int FROM client_transcripts WHERE deleted_at IS NULL"), 0);
  assert.equal(await value("SELECT convert_from(body,'UTF8') FROM originals WHERE kind='transcripts'"), "call");
  await pg.exec(`INSERT INTO coach_notes(client_id,note_date,text,created_at,updated_at)
      VALUES(1,'2026-01-02','Private note','2026-01-02','2026-01-02');
    INSERT INTO originals(storage_name,client_id,kind,size_bytes,sha256,body)
      VALUES(repeat('a',32)||'.pdf',1,'reports',3,encode(sha256('pdf'::bytea),'hex'),'pdf'::bytea);
    RESET ROLE;`);
  assert.equal(await value("SELECT tier FROM public.app_clients WHERE workos_user_id='user_One'"), "paid");
  assert.equal(await value("SELECT count(*)::int FROM public.app_programme_releases"), 0);
  assert.equal(await value("SELECT count(*)::int FROM public.programme_alerts"), 0);
  await pg.exec(readFileSync(new URL("../supabase/coach-automatic.sql", import.meta.url), "utf8"));
  await pg.exec(`INSERT INTO public.app_events(event_uuid,workos_user_id,event_name)
      VALUES(gen_random_uuid(),'user_Unassigned','test'),(gen_random_uuid(),'user_One','test');
    INSERT INTO certain_private.weight_pilots(subject_hash,state)
      VALUES(sha256(convert_to('user_Unassigned','UTF8')),'active');
    INSERT INTO public.app_consultation_leads(workos_user_id,name,email)
      VALUES ('user_Unassigned','Pilot','pilot@example.test'), (NULL,'Enquiry','enquiry@example.test');
    INSERT INTO public.app_blood_reports(workos_user_id,filename,storage_path,content_type,size_bytes,upload_status)
      VALUES('user_One','review.pdf','user_One/review.pdf','application/pdf',3,'uploaded')`);
  for (const role of ["anon", "authenticated", "service_role"]) {
    await pg.exec(`SET ROLE ${role}`);
    await assert.rejects(pg.query("SELECT certain_crm.automatic_updates(0)"), { code: "42501" });
    await pg.exec("RESET ROLE");
  }
  await pg.exec("SET ROLE certain_coach");
  const pending = await value("SELECT automatic_updates(0)");
  assert.deepEqual(pending.members.map(m => m.workos_user_id), ["user_One"]);
  assert.deepEqual(pending.events.map(e => e.workos_user_id), ["user_One"]);
  assert.deepEqual(pending.leads.map(l => l.name), ["Enquiry"]);
  await pg.exec(`UPDATE clients SET coach_directive='Walk',weekly_review_weekday=3,setup_completed_at='2026-01-03',
      calorie_target=2300,medical_notes='Never shared' WHERE id=1;
    INSERT INTO blood_reports(client_id,filename,storage_name,content_type,size_bytes,sha256,created_at,updated_at)
      VALUES(1,'review.pdf',repeat('a',32)||'.pdf','application/pdf',3,encode(sha256('pdf'::bytea),'hex'),'now','now');
    INSERT INTO report_links VALUES('user_One',1,1);
    RESET ROLE;`);
  assert.equal(await value(`SELECT coach_directive='Walk' AND review_weekday=3 AND initial_onboarding_completed
    AND calorie_target IS NULL AND medical_notes IS NULL FROM public.app_clients WHERE workos_user_id='user_One'`), true);
  assert.equal(await value("SELECT count(*)::int FROM setting_edits"), 0);
  assert.equal(await value("SELECT synced_to_crm_at IS NOT NULL AND NOT confirmed_by_coach FROM public.app_blood_reports"), true);
  await pg.exec(`SET ROLE certain_coach;
    UPDATE blood_reports SET confirmed_at='2026-01-04',parse_status='confirmed',results_json='[{"test":"Example"}]' WHERE id=1;
    RESET ROLE;`);
  assert.equal(await value("SELECT confirmed_by_coach FROM public.app_blood_reports"), true);
  assert.equal(await value("SELECT count(*)::int FROM public.programme_alerts"), 0);
  await pg.exec(`UPDATE public.app_clients SET coach_directive='Changed elsewhere' WHERE workos_user_id='user_One';
    SET ROLE certain_coach`);
  await assert.rejects(pg.query("UPDATE clients SET coach_directive='Stale' WHERE id=1"), { code: "23514" });
  assert.equal(await value("SELECT coach_directive FROM clients WHERE id=1"), "Walk");
  await pg.exec("RESET ROLE");
  await pg.exec(readFileSync(new URL("../supabase/member-activity.sql", import.meta.url), "utf8"));
  const first = { kind: "diary", id: "2026-01-01:meal", day: "2026-01-01", at: 1767225600000,
    action: "create", mutation_id: "f5515256-dfa6-450d-8de9-73efcbff334a", data: { name: "Oats" } };
  const send = async (owner, changes) => (await pg.query("SELECT public.record_member_activity($1,$2,'test') AS receipt",
    [owner, JSON.stringify(changes)])).rows[0].receipt;
  for (const role of ["anon","authenticated","certain_coach"]) {
    await pg.exec(`SET ROLE ${role}`);
    await assert.rejects(send("user_One", [first]), { code: "42501" });
    await assert.rejects(pg.query("SELECT * FROM public.app_activity_revisions"), { code: "42501" });
    await pg.exec("RESET ROLE");
  }
  await pg.exec("SET ROLE service_role");
  assert.deepEqual(await send("user_One", [first]), { accepted: [first.mutation_id] });
  await send("user_One", [first]);
  await send("user_Unassigned", [{ ...first, data: { name: "Other member" } }]);
  const edit = { ...first, mutation_id: crypto.randomUUID(), action: "edit", at: first.at + 1, data: { name: "Apple" } };
  await assert.rejects(send("user_One", [edit, { ...first, data: {} }]), { code: "PT409" });
  await pg.exec("RESET ROLE; SET ROLE certain_coach");
  assert.equal(await value("SELECT count(*)::int FROM member_activity"), 1);
  assert.equal(await value("SELECT details->>'name' FROM member_activity"), "Oats");
  await pg.exec("RESET ROLE; SET ROLE service_role");
  const remove = { ...edit, mutation_id: crypto.randomUUID(), action: "remove", at: edit.at + 1 };
  await send("user_One", [remove]);
  await send("user_One", [edit, { ...first, action: "import", mutation_id: crypto.randomUUID() }]);
  await pg.exec("RESET ROLE");
  assert.equal(await value("SELECT action FROM member_activity WHERE is_current"), "remove");
  assert.equal(await value(`SELECT count(*)::int FROM member_activity a JOIN public.app_events e
    ON a.event_uuid=e.event_uuid::text WHERE e.payload=jsonb_build_object('revision',a.revision)`), 3);
  await pg.exec("UPDATE certain_private.coaches SET active=false; SET ROLE certain_coach");
  assert.equal(await value("SELECT count(*)::int FROM member_activity"), 0);
  await assert.rejects(pg.query("SELECT automatic_updates(0)"), { code: "42501" });
  assert.equal(await value("SELECT count(*)::int FROM originals"), 0);
  assert.equal(await value("SELECT count(*)::int FROM app_daily_checkins"), 0);
  await pg.exec(`RESET ROLE; UPDATE certain_private.coaches SET active=true;
    DELETE FROM public.app_clients WHERE workos_user_id='user_One'`);
  for (const table of ["clients", "coach_notes", "originals", "coach_clients"]) {
    assert.equal(await value(`SELECT count(*)::int FROM ${table}`), 0);
  }
  assert.equal(await value("SELECT workos_user_id FROM public.app_clients"), "user_Unassigned");
  assert.equal(await value("SELECT count(*)::int FROM public.app_activity_revisions WHERE workos_user_id='user_One'"), 0);
  await assert.rejects(pg.query("INSERT INTO public.app_clients(workos_user_id) VALUES ('user_One')"), { code: "PT410" });
});

test("an announcement fans out once per linked account, while private text never enters an APNs job", async t => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  for (const name of ["schema", "programme-notifications", "coach-identity", "coach-roster-read", "coach-daily-read",
    "weight-pilot", "coach-store", "coach-transcript-retention", "coach-automatic", "member-activity", "coach-messages"]) {
    await pg.exec(readFileSync(new URL(`../supabase/${name}.sql`, import.meta.url), "utf8"));
  }
  const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
  const value = async (sql, params) => Object.values((await rows(sql, params))[0])[0];
  const changeRole = async role => pg.exec(`RESET ROLE; SET ROLE ${role}`);
  await pg.exec(`INSERT INTO public.app_clients(workos_user_id) VALUES ('user_1'),('user_2'),('user_3'),('user_4');
    INSERT INTO certain_private.coaches(workos_user_id,active) VALUES ('user_Coach',true);
    INSERT INTO certain_private.clients(client_uid,legacy_client_id,client_code,workos_user_id,status,revision)
      SELECT repeat(i::text,32),i,'C'||i,'user_'||i,'active',1 FROM generate_series(1,3) i;
    INSERT INTO certain_private.user_coach(client_uid,coach_id)
      SELECT client_uid,coach_id FROM certain_private.clients CROSS JOIN certain_private.coaches;
    INSERT INTO certain_crm.clients(id,client_code,name,workos_user_id,start_date,created_at,updated_at,status)
      SELECT i,'C'||i,'Member '||i,'user_'||i,'2026-12-01','now','now',CASE WHEN i=3 THEN 'archived' ELSE 'active' END
      FROM generate_series(1,3) i;
    INSERT INTO certain_crm.coach_clients(client_id,client_uid) SELECT i,repeat(i::text,32) FROM generate_series(1,3) i;
    INSERT INTO certain_crm.practice(coach_id,source_sha256) SELECT coach_id,repeat('c',64) FROM certain_private.coaches;
    INSERT INTO public.programme_push_devices(environment,token,binding,workos_user_id,announcement_enabled,private_enabled)
      SELECT 'production',repeat(i::text,64),gen_random_uuid(),'user_'||i,i<>2,true FROM generate_series(1,4) i;
    INSERT INTO public.programme_push_devices(environment,token,binding,workos_user_id)
      VALUES('sandbox',repeat('a',64),gen_random_uuid(),'user_1')`);
  const uid = i => String(i).repeat(32);
  const publish = (kind, ids, everyone = false, batch = crypto.randomUUID(), headline = "") =>
    value("SELECT certain_crm.send_coach_message($1,$2,$3,$4,$5,$6)", [
      batch, kind, everyone, headline, kind === "private" ? "Personal words" : "See you at eight", `{${ids.map(uid)}}`,
    ]);
  const claim = batch => rows("SELECT * FROM public.claim_coach_messages($1)", [batch]);
  const finish = (job, result) => rows("SELECT public.finish_coach_message($1,$2,$3,$4,$5)",
    [job.message_id, job.environment, job.token, job.lease, result]);
  for (const role of ["anon", "authenticated", "service_role"]) {
    await changeRole(role);
    await assert.rejects(publish("private", [1]), { code: "42501" });
    if (role !== "service_role") {
      await assert.rejects(claim(null), { code: "42501" });
      await assert.rejects(rows("SELECT * FROM public.coach_messages"), { code: "42501" });
    }
  }
  await changeRole("certain_coach");
  assert.equal(await value("SELECT count(*)::int FROM certain_crm.message_recipients"), 2);
  await assert.rejects(claim(null), { code: "42501" });
  await assert.rejects(rows("SELECT * FROM public.coach_message_outbox"), { code: "42501" });
  for (const args of [["private",[1,2]],["private",[1],true],["private",[1],false,crypto.randomUUID(),"Hidden"],
    ["announcement",[1,1]],["announcement",[1,3]],["announcement",[4]],["announcement",[2],true],["announcement",[]]]) {
    await assert.rejects(publish(...args), { code: "23514" });
  }
  assert.equal(await value("SELECT count(*)::int FROM certain_crm.sent_messages"), 0);
  const group = await publish("announcement", [1,2], true, crypto.randomUUID(), "Group walk");
  assert.equal(group.jobs, 1);
  assert.equal(group.recipients, 2);
  const direct = await publish("private", [2]);
  assert.equal(direct.jobs, 1);
  await assert.rejects(publish("private", [2], false, direct.batch), { code: "23514" });
  assert.equal(await value("SELECT count(*)::int FROM certain_crm.due_message_batches"), 2);
  await changeRole("service_role");
  const [privateJob] = await claim(direct.batch);
  assert.equal(privateJob.kind, "private");
  assert.equal(privateJob.token, "2".repeat(64));
  assert.equal(privateJob.body, null);
  assert.equal(privateJob.headline, null);
  assert.deepEqual(await claim(direct.batch), []);
  await finish({ ...privateJob, lease: crypto.randomUUID() }, "sent");
  await finish(privateJob, "retry");
  assert.deepEqual(await claim(direct.batch), []);
  const [announcement] = await claim(null);
  assert.equal(announcement.headline, "Group walk");
  assert.equal(announcement.body, "See you at eight");
  assert.equal(announcement.token, "1".repeat(64));
  await finish(announcement, "sent");
  await pg.exec(`RESET ROLE; UPDATE public.coach_message_outbox SET next_at=now();
    UPDATE public.programme_push_devices SET private_enabled=false WHERE workos_user_id='user_2';`);
  assert.deepEqual(await claim(null), []);
  assert.equal(await value("SELECT count(*)::int FROM certain_crm.sent_messages WHERE accepted"), 1);
  const single = await publish("announcement", [1]);
  assert.equal(single.jobs,1);
  await pg.exec(`UPDATE public.programme_push_devices SET workos_user_id='user_4',binding=gen_random_uuid()
      WHERE workos_user_id='user_1';`);
  assert.deepEqual(await claim(single.batch), []);
  assert.equal(await value("SELECT count(*)::int FROM public.coach_messages WHERE workos_user_id='user_4'"),0);
  await pg.exec("DELETE FROM public.app_clients WHERE workos_user_id='user_2'");
  assert.equal(await value("SELECT count(*)::int FROM public.coach_messages WHERE kind='private'"),0);
  assert.equal(await value("SELECT count(*)::int FROM public.coach_messages WHERE batch_id=$1",[group.batch]),1);
  await pg.exec("UPDATE certain_private.coaches SET active=false; SET ROLE certain_coach");
  assert.equal(await value("SELECT count(*)::int FROM certain_crm.sent_messages"),0);
  await assert.rejects(publish("private",[1]),{code:"23514"});
});
