-- 31. One-client recognition. Requires section 28. An award uses the private alert channel.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = '';

-- Coach medals point to the existing private note. Earned records are derived from
-- current activity; a receipt alone must never mint a milestone or resurrect a deletion.
CREATE TABLE public.awards (
  workos_user_id text NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  award_key text NOT NULL,
  message_id uuid UNIQUE REFERENCES public.coach_messages(id) ON DELETE CASCADE,
  title text,
  medal text,
  earned_on date,
  logged smallint,
  target smallint,
  opened_at timestamptz,
  PRIMARY KEY(workos_user_id,award_key),
  CHECK (CASE WHEN message_id IS NOT NULL THEN
    award_key='coach:'||message_id::text AND title IS NOT NULL AND medal IS NOT NULL
    AND length(title) BETWEEN 1 AND 54 AND title ~ '[^[:space:]]' AND title !~ '[[:cntrl:]]'
    AND medal IN ('comeback','consistency','strength','milestone') AND earned_on IS NULL
  ELSE
    title IS NULL AND medal IS NULL AND (opened_at IS NOT NULL OR earned_on IS NOT NULL)
    AND award_key ~ '^(habit:(first|run):[0-9]{4}-[0-9]{2}-[0-9]{2}|habit:week:[0-9]{4}-[0-9]{2}-[0-9]{2}:[1-7]:[1-7]|workout:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$'
  END),
  CHECK (CASE WHEN earned_on IS NULL THEN logged IS NULL AND target IS NULL
    ELSE target IS NOT NULL AND target BETWEEN 1 AND 7 AND logged IS NOT NULL AND logged=(target*4+4)/5
      AND award_key=concat_ws(':','habit','week',to_char(earned_on,'YYYY-MM-DD'),logged,target) END)
);
CREATE UNIQUE INDEX awards_weekly ON public.awards(workos_user_id) WHERE earned_on IS NOT NULL;
ALTER TABLE public.awards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.awards FROM PUBLIC,anon,authenticated,certain_coach,service_role;
GRANT SELECT ON public.awards TO service_role;

-- Only opted-in API readers need the joined shape. Earlier clients retain the section 28 feed.
CREATE VIEW public.coach_award_feed WITH (security_invoker=true,security_barrier=true) AS
  SELECT m.workos_user_id,m.id,m.kind,m.headline,m.body,m.created_at,
    a.title AS award_title,a.medal AS award_medal,a.opened_at AS award_opened_at
  FROM public.coach_messages m LEFT JOIN public.awards a
    ON a.message_id=m.id AND a.workos_user_id=m.workos_user_id;
REVOKE ALL ON public.coach_award_feed FROM PUBLIC,anon,authenticated,certain_coach,service_role;
GRANT SELECT ON public.coach_award_feed TO service_role;

-- Reuse assignment validation, private-message eligibility and the same atomic delivery jobs.
CREATE FUNCTION certain_crm.send_coach_award(p_batch uuid,p_client text,p_title text,p_body text,p_medal text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE receipt jsonb;
BEGIN
  IF p_title IS NULL OR p_medal IS NULL OR p_body IS NULL OR length(p_body)>500 THEN
    RAISE EXCEPTION 'Choose a medal, title and note' USING ERRCODE='23514';
  END IF;
  receipt := certain_crm.send_coach_message(p_batch,'private',false,'',p_body,ARRAY[p_client]);
  INSERT INTO public.awards(workos_user_id,award_key,message_id,title,medal)
    SELECT workos_user_id,'coach:'||id::text,id,btrim(p_title),p_medal
    FROM public.coach_messages WHERE batch_id=p_batch AND kind='private' AND client_uid=p_client;
  IF NOT FOUND THEN RAISE EXCEPTION 'Award not confirmed' USING ERRCODE='23514'; END IF;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION certain_crm.send_coach_award(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION certain_crm.send_coach_award(uuid,text,text,text,text) TO certain_coach;

-- Sent keeps delivery status separate from actual opens in client award history.
CREATE OR REPLACE VIEW certain_crm.sent_messages WITH (security_barrier=true) AS
  SELECT m.batch_id::text AS batch,CASE WHEN a.title IS NOT NULL THEN 'award' ELSE m.kind END AS kind,
    m.everyone,coalesce(a.title,m.headline) AS headline,m.body,m.created_at,r.client_id,
    coalesce(bool_or(o.state='pending' AND o.attempts<5 AND m.created_at>now()-interval '48 hours'),false) AS pending,
    coalesce(bool_or(o.state='sent'),false) AS accepted,count(o.message_id)::integer AS jobs
  FROM public.coach_messages m JOIN certain_crm.message_recipients r USING(workos_user_id,client_uid)
    JOIN certain_crm.practice p USING(coach_id)
    LEFT JOIN public.awards a ON a.message_id=m.id AND a.workos_user_id=m.workos_user_id
    LEFT JOIN public.coach_message_outbox o ON o.message_id=m.id
  GROUP BY m.id,r.client_id,a.title;

CREATE OR REPLACE FUNCTION public.claim_coach_messages(p_batch uuid DEFAULT NULL)
RETURNS TABLE(message_id uuid,environment text,token text,lease uuid,kind text,headline text,body text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  WITH eligible AS (
    SELECT o.message_id,o.environment,o.token,CASE WHEN w.message_id IS NOT NULL THEN 'award' ELSE m.kind END AS kind,
      CASE WHEN m.kind='announcement' THEN m.headline END AS headline,
      CASE WHEN m.kind='announcement' THEN m.body END AS body
    FROM public.coach_message_outbox o JOIN public.coach_messages m ON m.id=o.message_id
    JOIN certain_crm.member_links l ON l.workos_user_id=m.workos_user_id
    JOIN certain_crm.practice p ON p.coach_id=m.coach_id
    JOIN public.app_clients a ON a.workos_user_id=l.workos_user_id
    JOIN public.programme_push_devices d ON (d.environment,d.token,d.binding,d.workos_user_id)=
      (o.environment,o.token,o.binding,m.workos_user_id)
    LEFT JOIN public.awards w ON w.message_id=m.id AND w.workos_user_id=m.workos_user_id
    WHERE o.state='pending' AND o.next_at<=now() AND o.attempts<5
      AND (p_batch IS NULL OR p_batch=m.batch_id)
      AND (a.crm_client_id IS NULL OR a.crm_client_id=l.client_id)
      AND m.created_at>now()-interval '48 hours' AND d.refreshed_at>now()-interval '30 days'
      AND CASE WHEN m.kind='private' THEN d.private_enabled ELSE d.announcement_enabled END
    ORDER BY o.next_at,o.message_id LIMIT 25 FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE public.coach_message_outbox o SET lease=gen_random_uuid(),attempts=o.attempts+1,next_at=now()+interval '2 minutes'
  FROM eligible e WHERE (o.message_id,o.environment,o.token)=(e.message_id,e.environment,e.token)
  RETURNING o.message_id,o.environment,o.token,o.lease,e.kind,e.headline,e.body;
$$;

CREATE FUNCTION public.open_coach_award(p_owner text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE opened timestamptz; changed boolean;
BEGIN
  UPDATE public.awards SET opened_at=statement_timestamp()
    WHERE message_id=p_id AND workos_user_id=p_owner AND opened_at IS NULL
    RETURNING opened_at INTO opened;
  changed := FOUND;
  IF NOT changed THEN
    SELECT opened_at INTO opened FROM public.awards WHERE message_id=p_id AND workos_user_id=p_owner;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSE
    UPDATE public.coach_message_outbox SET state='dropped',lease=NULL
      WHERE message_id=p_id AND state='pending';
  END IF;
  RETURN jsonb_build_object('id',p_id,'opened_at',opened,'changed',changed);
END;
$$;
REVOKE ALL ON FUNCTION public.open_coach_award(text,uuid) FROM PUBLIC,anon,authenticated,certain_coach;
GRANT EXECUTE ON FUNCTION public.open_coach_award(text,uuid) TO service_role;

-- The phone awards a single first qualifying week. Corrections can move it to a new
-- date, but a later replay of the original key must retain its original receipt.
CREATE FUNCTION public.sync_weekly_award(p_owner text,p_day date,p_logged integer,p_target integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text;
BEGIN
  PERFORM FROM public.app_clients WHERE workos_user_id=p_owner FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown member' USING ERRCODE='PT404'; END IF;
  IF p_day IS NOT NULL THEN
    k := concat_ws(':','habit','week',to_char(p_day,'YYYY-MM-DD'),p_logged,p_target);
  ELSIF p_logged IS NOT NULL OR p_target IS NOT NULL THEN
    RAISE EXCEPTION 'Missing milestone date' USING ERRCODE='23514';
  END IF;
  DELETE FROM public.awards WHERE workos_user_id=p_owner AND earned_on IS NOT NULL
    AND award_key IS DISTINCT FROM k AND opened_at IS NULL;
  UPDATE public.awards SET earned_on=NULL,logged=NULL,target=NULL
    WHERE workos_user_id=p_owner AND earned_on IS NOT NULL AND award_key IS DISTINCT FROM k;
  IF k IS NOT NULL THEN
    INSERT INTO public.awards(workos_user_id,award_key,earned_on,logged,target)
      VALUES(p_owner,k,p_day,p_logged,p_target)
      ON CONFLICT(workos_user_id,award_key) DO UPDATE SET
        earned_on=excluded.earned_on,logged=excluded.logged,target=excluded.target;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_weekly_award(text,date,integer,integer)
  FROM PUBLIC,anon,authenticated,certain_coach;
GRANT EXECUTE ON FUNCTION public.sync_weekly_award(text,date,integer,integer) TO service_role;

-- An open may arrive before the workout or habit sync. It cannot create an award.
CREATE FUNCTION public.open_earned_award(p_owner text,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE opened timestamptz; changed boolean;
BEGIN
  INSERT INTO public.awards AS a(workos_user_id,award_key,opened_at)
    VALUES(p_owner,p_key,statement_timestamp())
    ON CONFLICT(workos_user_id,award_key) DO UPDATE SET opened_at=excluded.opened_at
    WHERE a.opened_at IS NULL RETURNING opened_at INTO opened;
  changed := FOUND;
  IF NOT changed THEN
    SELECT opened_at INTO STRICT opened FROM public.awards
      WHERE workos_user_id=p_owner AND award_key=p_key;
  END IF;
  RETURN jsonb_build_object('id',p_key,'opened_at',opened,'changed',changed);
END;
$$;
REVOKE ALL ON FUNCTION public.open_earned_award(text,text) FROM PUBLIC,anon,authenticated,certain_coach;
GRANT EXECUTE ON FUNCTION public.open_earned_award(text,text) TO service_role;

CREATE VIEW certain_crm.client_awards WITH (security_barrier=true) AS
  WITH linked AS NOT MATERIALIZED (
    SELECT r.client_id,r.client_uid,r.workos_user_id FROM certain_crm.message_recipients r
  ), days AS NOT MATERIALIZED (
    SELECT DISTINCT l.client_id,l.workos_user_id,d.day
    FROM linked l JOIN public.app_habits h USING(workos_user_id)
    JOIN public.app_habit_days d ON d.habit_id=h.id
    WHERE NOT h.removed AND d.kind='day' AND d.value='done'
  ), milestones AS (
    SELECT client_id,workos_user_id,min(day) AS first_day,
      min(day) FILTER (WHERE day=previous+2) AS run_day
    FROM (SELECT *,lag(day,2) OVER (PARTITION BY client_id,workos_user_id ORDER BY day) AS previous FROM days) d
    GROUP BY client_id,workos_user_id
  ), sessions AS NOT MATERIALIZED (
    SELECT client_id,workos_user_id,item_id,local_day,action,is_current,details->>'state' AS state,
      details->>'name' AS title,details->>'prs' AS prs FROM certain_crm.member_activity WHERE kind='workout'
  ), earned AS (
    SELECT m.client_id,m.workos_user_id,'habit:'||k.code||':'||k.day::text AS award_key,
      'habit' AS source,k.code,k.day::text AS local_day,NULL::text AS title,
      NULL::integer AS logged,NULL::integer AS target,1::bigint AS quantity
    FROM milestones m CROSS JOIN LATERAL (VALUES ('first',m.first_day),('run',m.run_day)) k(code,day)
    WHERE k.day IS NOT NULL
    UNION ALL
    SELECT l.client_id,l.workos_user_id,t.award_key,'habit','week',t.earned_on::text,NULL,t.logged,t.target,1
    FROM linked l JOIN public.awards t USING(workos_user_id)
    WHERE t.earned_on IS NOT NULL AND EXISTS (
      SELECT FROM public.app_habits h JOIN public.app_habit_days d ON d.habit_id=h.id
      WHERE h.workos_user_id=l.workos_user_id AND NOT h.removed AND d.kind='day' AND d.value='done'
        AND d.day BETWEEN date_trunc('week',t.earned_on)::date AND t.earned_on
      GROUP BY h.id HAVING max(d.day)=t.earned_on AND count(*)=t.logged)
    UNION ALL
    SELECT client_id,workos_user_id,'workout:'||item_id,'workout','pr',local_day,title,NULL,NULL,prs::bigint
    FROM sessions WHERE is_current AND action<>'remove' AND state='finished' AND prs ~ '^[1-9][0-9]{0,15}$'
    UNION ALL
    SELECT w.client_id,w.workos_user_id,'workout:'||w.session_id,'workout','pr',w.local_day,w.name,NULL,NULL,w.prs
    FROM certain_crm.workout_sessions w JOIN linked l USING(client_id,workos_user_id)
    WHERE w.removed=0 AND w.prs>0 AND NOT EXISTS (
      SELECT FROM sessions s WHERE s.client_id=w.client_id AND s.workos_user_id=w.workos_user_id AND s.item_id=w.session_id)
  )
  SELECT r.client_id,a.award_key,'coach'::text AS source,a.medal AS code,
    NULL::text AS local_day,a.title,NULL::integer AS logged,NULL::integer AS target,1::bigint AS quantity,
    m.body AS note,m.created_at,a.opened_at
  FROM public.coach_messages m JOIN linked r USING(workos_user_id,client_uid)
    JOIN certain_crm.practice p USING(coach_id)
    JOIN public.awards a ON a.message_id=m.id AND a.workos_user_id=m.workos_user_id
  UNION ALL
  SELECT e.client_id,e.award_key,e.source,e.code,e.local_day,e.title,e.logged,e.target,e.quantity,
    NULL,NULL,o.opened_at FROM earned e LEFT JOIN public.awards o USING(workos_user_id,award_key);
REVOKE ALL ON certain_crm.client_awards FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON certain_crm.client_awards TO certain_coach;

NOTIFY pgrst,'reload schema';
COMMIT;
