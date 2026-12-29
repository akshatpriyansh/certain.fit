import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

test("one private, ordered and retry-safe conversation per recipient or member update", async t => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  const rows = async (sql, args = []) => (await pg.query(sql, args)).rows;
  const value = async (sql, args) => Object.values((await rows(sql, args))[0])[0];
  const role = name => pg.exec(`RESET ROLE; SET ROLE ${name}`);
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  for (const file of ["schema","programme-notifications","coach-identity","coach-roster-read","coach-daily-read",
    "weight-pilot","coach-store","coach-transcript-retention","coach-automatic","member-activity","coach-messages",
    "coach-awards","coach-award-voice","member-health","coach-threads"]) {
    await pg.exec(readFileSync(new URL(`../supabase/${file}.sql`, import.meta.url), "utf8"));
  }
  await pg.exec("INSERT INTO certain_private.coaches(workos_user_id,active) VALUES ('user_Coach',true)");
  const ids = ["a".repeat(32),"b".repeat(32)];
  for (const [i,uid] of ids.entries()) {
    const owner = `user_${i+1}`;
    await pg.query("INSERT INTO public.app_clients(workos_user_id,tier) VALUES($1,$2)", [owner,i?"free":"paid"]);
    await pg.query(`INSERT INTO certain_private.clients(client_uid,legacy_client_id,client_code,workos_user_id,status,revision)
        VALUES ($1,$2,$3,$4,'active',1)`,[uid,i+1,`C${i}`,owner]);
    await pg.query(`INSERT INTO certain_private.user_coach(client_uid,coach_id)
        SELECT $1,coach_id FROM certain_private.coaches`,[uid]);
    await pg.query(`INSERT INTO certain_crm.clients(client_code,name,workos_user_id,start_date,created_at,updated_at)
        VALUES ($1,'Member',$2,'2026-01-01','2026-01-01','2026-01-01')`,[`C${i}`,owner]);
    await pg.query("INSERT INTO certain_crm.coach_clients(client_id,client_uid) VALUES ($1,$2)",[i+1,uid]);
  }
  await pg.exec("INSERT INTO certain_crm.practice(coach_id,source_sha256) SELECT coach_id,repeat('c',64) FROM certain_private.coaches");
  const send = (owner,root,id,text,quote=null,source="message") =>
    value("SELECT public.reply_coach_thread($1,$2,$3,$4,$5,$6,NULL,NULL)",[owner,source,root,id,text,quote]);
  const coach = (root,n,action="coach",uid=ids[0],source="message") =>
    value("SELECT certain_crm.respond_thread($1,$2,$3,$4,$5,$6,$7,$8)",
      [uid,source,root,action,action==="coach"?"Only for you":"",action==="coach"?n:null,n,source==="message"?0:1]);
  const key=randomUUID();
  for (const who of ["anon","authenticated","certain_coach"]) {
    await role(who);
    await assert.rejects(send("user_1",key,key,"hi"),{code:"42501"});
    await assert.rejects(rows("SELECT * FROM public.member_coach_threads('user_1',NULL)"),{code:"42501"});
    await assert.rejects(rows("SELECT * FROM public.coach_thread_entries"),{code:"42501"});
  }
  await role("certain_coach");
  await value("SELECT certain_crm.send_coach_message($1,'announcement',true,'Travel','What changed?',$2)",[key,ids]);
  const [a,b]=await rows("SELECT root_id FROM certain_crm.coach_threads ORDER BY client_id");
  await role("service_role");
  await assert.rejects(coach(a.root_id,0),{code:"42501"});
  const mutation=randomUUID();
  assert.equal(await send("user_2",a.root_id,mutation,"Other"),null);
  assert.equal((await send("user_1",a.root_id,mutation,"Flying",0)).position,1);
  assert.equal((await send("user_1",a.root_id,mutation,"Flying",0)).position,1);
  assert.equal((await send("user_1",a.root_id,mutation,"Changed",0)).conflict,true);
  assert.equal((await send("user_2",b.root_id,randomUUID(),"Private")).position,1);
  await pg.exec("RESET ROLE");
  assert.deepEqual(await rows(`SELECT workos_user_id,entity_type,entity_id,payload FROM public.app_events
    WHERE event_name='coaching.thread_replied' AND workos_user_id='user_1'`),
    [{ workos_user_id:"user_1", entity_type:"coach_thread", entity_id:mutation, payload:{} }]);
  await role("certain_coach");
  assert.equal(await coach(a.root_id,1,"coach",ids[1]),null);
  assert.equal((await coach(a.root_id,0)).conflict,true);
  const turn=await coach(a.root_id,1);
  assert.equal(turn.position,2);
  assert.equal((await coach(a.root_id,2,"close")).position,3);
  assert.equal(await value("SELECT closed FROM certain_crm.coach_threads WHERE root_id=$1",[a.root_id]),true);
  assert.equal((await coach(a.root_id,3,"reopen")).position,4);
  assert.equal(await value("SELECT needs_reply FROM certain_crm.coach_threads WHERE root_id=$1",[a.root_id]),true);
  assert.equal((await coach(a.root_id,4,"close")).position,5);
  await role("service_role");
  const notice=await value("SELECT id FROM public.coach_messages WHERE batch_id=$1 AND kind='private'",[turn.batch]);
  assert.equal(await send("user_1",notice,randomUUID(),"New thread"),null);
  assert.equal((await send("user_1",a.root_id,randomUUID(),"Invalid quote",3)).conflict,true);
  assert.equal((await send("user_1",a.root_id,randomUUID(),"Following up",2)).position,6);
  assert.deepEqual((await rows(`SELECT item->>'body' AS body FROM public.member_coach_threads('user_2',NULL) item`))
    .map(m=>m.body),["What changed?","Private"]);
  await role("certain_coach");
  assert.equal(await value("SELECT count(*)::int FROM certain_crm.coach_threads WHERE needs_reply AND NOT closed"),2);
  await pg.exec("RESET ROLE");
  const update=await value(`INSERT INTO public.app_coaching(workos_user_id,kind,activity_date,reason)
    VALUES ('user_1','help',current_date,'Stuck') RETURNING id`);
  await role("certain_coach");
  assert.equal((await coach(update,0,"coach",ids[0],"update")).position,1);
  await role("service_role");
  assert.equal((await send("user_1",update,randomUUID(),"Thanks",1,"update")).position,2);
  await pg.exec("RESET ROLE");
  await pg.query(`INSERT INTO public.coach_thread_entries(id,client_uid,coach_id,workos_user_id,message_id,position,action,body)
    SELECT gen_random_uuid(),client_uid,coach_id,workos_user_id,id,n,'member','Follow-up'
    FROM public.coach_messages CROSS JOIN generate_series(7,207) n WHERE id=$1`,[a.root_id]);
  await role("service_role");
  const page = after => rows(`SELECT item->>'cursor_key' AS cursor, (item->>'position')::int AS position
    FROM public.member_coach_threads('user_1',$1) item`,[after]);
  const first=await page(null), second=await page(first.at(-1).cursor);
  assert.equal(first.length,200);
  assert.equal(second.length,11);
  assert.equal(second[0].position,200);
  assert.equal(new Set([...first,...second].map(r=>r.cursor)).size,211);
  await pg.exec(`RESET ROLE; DELETE FROM public.app_clients WHERE workos_user_id='user_1'`);
  assert.equal(await value("SELECT count(*)::int FROM public.coach_thread_entries"),1);
  await pg.exec("UPDATE certain_private.coaches SET active=false");
  assert.equal(await value("SELECT count(*)::int FROM certain_crm.coach_threads"),0);
});
