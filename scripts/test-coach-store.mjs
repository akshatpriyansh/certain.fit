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
  await pg.exec("UPDATE certain_private.coaches SET active=false; SET ROLE certain_coach");
  assert.equal(await value("SELECT count(*)::int FROM originals"), 0);
  assert.equal(await value("SELECT count(*)::int FROM app_daily_checkins"), 0);
  await pg.exec(`RESET ROLE; UPDATE certain_private.coaches SET active=true;
    DELETE FROM public.app_clients WHERE workos_user_id='user_One'`);
  for (const table of ["clients", "coach_notes", "originals", "coach_clients"]) {
    assert.equal(await value(`SELECT count(*)::int FROM ${table}`), 0);
  }
  assert.equal(await value("SELECT workos_user_id FROM public.app_clients"), "user_Unassigned");
  await assert.rejects(pg.query("INSERT INTO public.app_clients(workos_user_id) VALUES ('user_One')"), { code: "PT410" });
});
