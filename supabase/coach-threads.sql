-- 34. One private conversation per recipient update, never per broadcast batch.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path='';

CREATE TABLE public.coach_thread_entries (
  id uuid PRIMARY KEY,
  workos_user_id text NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  client_uid text NOT NULL REFERENCES certain_private.clients(client_uid) ON DELETE CASCADE,
  coach_id uuid NOT NULL REFERENCES certain_private.coaches(coach_id),
  message_id uuid REFERENCES public.coach_messages(id) ON DELETE CASCADE,
  coaching_id uuid REFERENCES public.app_coaching(id) ON DELETE CASCADE,
  notice_id uuid UNIQUE REFERENCES public.coach_messages(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK(position>0),
  action text NOT NULL CHECK(action IN ('member','coach','close','reopen')),
  body text NOT NULL CHECK(length(body)<=1500),
  quote integer,
  voice_path text,
  voice_duration_ms integer,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(num_nonnulls(message_id,coaching_id)=1),
  CHECK((action='coach')=(notice_id IS NOT NULL)),
  CHECK(quote IS NULL OR quote BETWEEN 0 AND position-1),
  CHECK(CASE WHEN action IN ('close','reopen') THEN body='' AND quote IS NULL
        ELSE body ~ '[^[:space:]]' OR voice_path IS NOT NULL END),
  CHECK((voice_path IS NULL AND voice_duration_ms IS NULL) OR
        (action='member' AND voice_path IS NOT NULL AND voice_duration_ms IS NOT NULL
         AND voice_duration_ms BETWEEN 1 AND 120000
         AND voice_path ~ ('^'||substr(encode(sha256(convert_to(workos_user_id,'UTF8')),'hex'),1,16)
            ||'/thread-'||id::text||'-[a-f0-9]{64}[.]m4a$')))
);
CREATE UNIQUE INDEX thread_message_order ON public.coach_thread_entries(message_id,position);
CREATE UNIQUE INDEX thread_update_order ON public.coach_thread_entries(coaching_id,position);
CREATE INDEX thread_entries_by_owner ON public.coach_thread_entries(workos_user_id,created_at DESC);
ALTER TABLE public.coach_thread_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.coach_thread_entries FROM PUBLIC,anon,authenticated,service_role,certain_coach;
GRANT SELECT ON public.coach_thread_entries TO service_role;

-- Coach notices deliberately use the existing private outbox. They are delivery aliases, not new roots.
CREATE VIEW certain_crm.thread_roots WITH (security_barrier=true) AS
  SELECT r.client_id, r.client_uid, r.workos_user_id, p.coach_id, 'message'::text AS source,
    m.id AS root_id,m.kind,m.headline AS title,m.body,m.created_at,m.batch_id,
    NULL::integer AS voice_duration_ms,NULL::text AS legacy_reply,NULL::timestamptz AS legacy_at,
    0 AS original_revision,false AS reviewed
  FROM public.coach_messages m JOIN certain_crm.message_recipients r USING(client_uid,workos_user_id)
    JOIN certain_crm.practice p ON p.coach_id=m.coach_id
  WHERE NOT EXISTS(SELECT FROM public.awards a WHERE a.message_id=m.id)
    AND NOT EXISTS(SELECT FROM public.coach_thread_entries e WHERE e.notice_id=m.id)
  UNION ALL
  SELECT r.client_id,r.client_uid,r.workos_user_id,p.coach_id,'update',c.id,c.kind,
    coalesce(c.subject,c.reason,''),concat_ws(E'\n',c.reason,c.note),c.created_at,NULL,
    c.voice_duration_ms,c.reply,c.replied_at,c.revision,c.reviewed_at IS NOT NULL
  FROM public.app_coaching c JOIN certain_crm.message_recipients r USING(workos_user_id)
    JOIN public.app_clients a USING(workos_user_id) CROSS JOIN certain_crm.practice p
  WHERE a.tier='paid';
REVOKE ALL ON certain_crm.thread_roots FROM PUBLIC,anon,authenticated,service_role,certain_coach;

CREATE VIEW certain_crm.thread_history WITH (security_barrier=true) AS
  SELECT r.client_id,r.client_uid,r.workos_user_id,r.source,r.root_id,
    e.id,e.position,e.action,e.body,e.quote,e.created_at,e.voice_duration_ms,e.voice_path,e.notice_id,m.batch_id AS notice_batch
  FROM certain_crm.thread_roots r JOIN public.coach_thread_entries e
    ON (e.client_uid,e.workos_user_id,e.coach_id)=(r.client_uid,r.workos_user_id,r.coach_id)
    AND ((r.source='message' AND e.message_id=r.root_id) OR (r.source='update' AND e.coaching_id=r.root_id))
    LEFT JOIN public.coach_messages m ON m.id=e.notice_id AND m.workos_user_id=r.workos_user_id;

CREATE VIEW certain_crm.coach_threads WITH (security_barrier=true) AS
  SELECT r.*,coalesce(latest.position,0) AS revision,
    greatest(r.created_at,r.legacy_at,latest.created_at) AS activity_at,
    coalesce(latest.action='close',false) AS closed,
    CASE WHEN latest.action IS NULL THEN r.source='update' AND NOT r.reviewed
         ELSE latest.action IN ('member','reopen') END AS needs_reply,
    latest.body AS last_body,latest.action AS last_action
  FROM certain_crm.thread_roots r LEFT JOIN LATERAL (
    SELECT e.* FROM public.coach_thread_entries e
    WHERE (e.client_uid,e.workos_user_id,e.coach_id)=(r.client_uid,r.workos_user_id,r.coach_id)
      AND ((r.source='message' AND e.message_id=r.root_id) OR (r.source='update' AND e.coaching_id=r.root_id))
    ORDER BY e.position DESC LIMIT 1
  ) latest ON true;
REVOKE ALL ON certain_crm.coach_threads,certain_crm.thread_history FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON certain_crm.coach_threads,certain_crm.thread_history TO certain_coach;

-- Only the member-facing fields cross PostgREST. Flat pages also bound very long conversations.
CREATE FUNCTION public.member_coach_threads(p_owner text,p_after text)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT to_jsonb(x)-'workos_user_id'||jsonb_build_object('cursor_key',k.key)
  FROM (
    SELECT r.workos_user_id,r.source,r.root_id,r.root_id AS id,0 AS position,r.kind AS action,r.title,r.body,
      r.created_at,r.voice_duration_ms,r.legacy_reply,r.legacy_at,NULL::integer AS quote,NULL::uuid AS notice_id
    FROM certain_crm.thread_roots r
    UNION ALL
    SELECT h.workos_user_id,h.source,h.root_id,h.id,h.position,h.action,NULL,h.body,h.created_at,h.voice_duration_ms,
      NULL,NULL,h.quote,h.notice_id FROM certain_crm.thread_history h
  ) x CROSS JOIN LATERAL (SELECT x.source||':'||x.root_id::text||':'||lpad(x.position::text,10,'0') AS key) k
  WHERE x.workos_user_id=p_owner AND (p_after IS NULL OR k.key>p_after)
  ORDER BY k.key LIMIT 200
$$;
REVOKE ALL ON FUNCTION public.member_coach_threads(text,text) FROM PUBLIC,anon,authenticated,certain_coach,service_role;
GRANT EXECUTE ON FUNCTION public.member_coach_threads(text,text) TO service_role;

CREATE FUNCTION public.thread_voice_reference(p_owner text,p_source text,p_root uuid,p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('exists',e.id IS NOT NULL,'voice_path',e.voice_path)
  FROM certain_crm.thread_roots r LEFT JOIN certain_crm.thread_history e
    ON (e.source,e.root_id,e.workos_user_id)=(r.source,r.root_id,r.workos_user_id) AND e.id=p_id
  WHERE (r.workos_user_id,r.source,r.root_id)=(p_owner,p_source,p_root)
$$;
REVOKE ALL ON FUNCTION public.thread_voice_reference(text,text,uuid,uuid) FROM PUBLIC,anon,authenticated,certain_coach,service_role;
GRANT EXECUTE ON FUNCTION public.thread_voice_reference(text,text,uuid,uuid) TO service_role;

CREATE FUNCTION certain_crm.append_thread(p_owner text,p_source text,p_root uuid,p_id uuid,p_action text,
    p_body text,p_quote integer,p_voice text,p_ms integer,p_client text,p_expected integer,p_original integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  r certain_crm.coach_threads%ROWTYPE;
  prior public.coach_thread_entries%ROWTYPE;
  notice uuid;
  delivery uuid;
BEGIN
  IF p_id IS NULL OR p_root IS NULL OR p_body IS NULL OR NOT certain_crm.practice_ready() THEN
    RETURN NULL;
  END IF;
  IF p_source='message' THEN
    PERFORM 1 FROM public.coach_messages WHERE id=p_root AND workos_user_id=p_owner FOR UPDATE;
  ELSIF p_source='update' THEN
    PERFORM 1 FROM public.app_coaching WHERE id=p_root AND workos_user_id=p_owner FOR UPDATE;
  ELSE RETURN NULL;
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO r FROM certain_crm.coach_threads
    WHERE source=p_source AND root_id=p_root AND workos_user_id=p_owner;
  IF NOT FOUND OR (p_action<>'member' AND p_client IS DISTINCT FROM r.client_uid) THEN RETURN NULL; END IF;
  SELECT * INTO prior FROM public.coach_thread_entries WHERE id=p_id;
  IF FOUND THEN
    IF (prior.workos_user_id,prior.coach_id,prior.client_uid,prior.message_id,prior.coaching_id,prior.action,
        prior.body,prior.quote,prior.voice_path,prior.voice_duration_ms)
        IS DISTINCT FROM (p_owner,r.coach_id,r.client_uid,CASE WHEN p_source='message' THEN p_root END,
        CASE WHEN p_source='update' THEN p_root END,p_action,p_body,p_quote,p_voice,p_ms) THEN
      RETURN jsonb_build_object('conflict',true);
    END IF;
    RETURN jsonb_build_object('id',prior.id,'position',prior.position,'created_at',prior.created_at);
  END IF;
  IF p_action<>'member' AND (r.revision IS DISTINCT FROM p_expected OR r.original_revision IS DISTINCT FROM p_original)
      OR (p_action='close' AND r.closed) OR (p_action='reopen' AND NOT r.closed)
      OR (p_quote IS NOT NULL AND p_quote<>0 AND NOT EXISTS(
        SELECT FROM certain_crm.thread_history WHERE root_id=p_root AND source=p_source AND position=p_quote
          AND action IN ('member','coach') AND workos_user_id=p_owner)) THEN
    RETURN jsonb_build_object('conflict',true);
  END IF;
  IF p_action='coach' THEN
    delivery:=gen_random_uuid();
    PERFORM certain_crm.send_coach_message(delivery,'private',false,'',p_body,ARRAY[r.client_uid]);
    SELECT id INTO STRICT notice FROM public.coach_messages WHERE batch_id=delivery AND workos_user_id=p_owner;
  END IF;
  INSERT INTO public.coach_thread_entries(id,client_uid,coach_id,workos_user_id,message_id,coaching_id,
      position,action,body,quote,voice_path,voice_duration_ms,notice_id)
    VALUES(p_id,r.client_uid,r.coach_id,p_owner,CASE WHEN p_source='message' THEN p_root END,
      CASE WHEN p_source='update' THEN p_root END,r.revision+1,p_action,p_body,p_quote,p_voice,p_ms,notice)
    RETURNING * INTO prior;
  -- A retry returns above. The Coach alert and the reply must commit together.
  IF p_action='member' THEN
    INSERT INTO public.app_events(event_uuid,workos_user_id,event_name,category,entity_type,entity_id,app_build)
      VALUES(gen_random_uuid(),p_owner,'coaching.thread_replied','coaching','coach_thread',p_id::text,'server');
  END IF;
  IF p_source='update' AND p_action IN ('coach','close') AND NOT r.reviewed AND r.kind<>'weekly' THEN
    UPDATE public.app_coaching SET reviewed_at=prior.created_at WHERE id=p_root AND workos_user_id=p_owner;
  END IF;
  RETURN jsonb_build_object('id',prior.id,'position',prior.position,'created_at',prior.created_at,'batch',delivery);
END;
$$;
REVOKE ALL ON FUNCTION certain_crm.append_thread(text,text,uuid,uuid,text,text,integer,text,integer,text,integer,integer)
  FROM PUBLIC,anon,authenticated,certain_coach,service_role;

CREATE FUNCTION public.reply_coach_thread(p_owner text,p_source text,p_root uuid,p_id uuid,p_body text,
    p_quote integer,p_voice text,p_ms integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT certain_crm.append_thread(p_owner,p_source,p_root,p_id,'member',p_body,p_quote,p_voice,p_ms,NULL,NULL,NULL)
$$;
REVOKE ALL ON FUNCTION public.reply_coach_thread(text,text,uuid,uuid,text,integer,text,integer)
  FROM PUBLIC,anon,authenticated,certain_coach,service_role;
GRANT EXECUTE ON FUNCTION public.reply_coach_thread(text,text,uuid,uuid,text,integer,text,integer) TO service_role;

CREATE FUNCTION certain_crm.respond_thread(p_client text,p_source text,p_root uuid,p_action text,p_body text,
    p_quote integer,p_expected integer,p_original integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT certain_crm.append_thread(r.workos_user_id,p_source,p_root,gen_random_uuid(),p_action,p_body,
    p_quote,NULL,NULL,p_client,p_expected,p_original)
  FROM certain_crm.message_recipients r
  WHERE r.client_uid=p_client AND p_action IN ('coach','close','reopen')
$$;
REVOKE ALL ON FUNCTION certain_crm.respond_thread(text,text,uuid,text,text,integer,integer,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION certain_crm.respond_thread(text,text,uuid,text,text,integer,integer,integer) TO certain_coach;
NOTIFY pgrst,'reload schema';
COMMIT;
