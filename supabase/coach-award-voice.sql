-- 32. Optional coach recording on a private medal. Requires sections 10 and 31.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = '';

ALTER TABLE public.awards
  ADD COLUMN voice_path text,
  ADD COLUMN voice_duration_ms integer,
  ADD CONSTRAINT award_voice_metadata CHECK (
    (voice_path IS NULL AND voice_duration_ms IS NULL) OR
    (message_id IS NOT NULL AND voice_path IS NOT NULL AND voice_duration_ms IS NOT NULL
     AND voice_duration_ms BETWEEN 1000 AND 120000
     AND voice_path ~ ('^' || substr(encode(sha256(convert_to(workos_user_id,'UTF8')),'hex'),1,16)
       || '/award-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9a-f]{64}\.m4a$'))
  );

-- The service reads file locators only for a targeted playback request.
CREATE OR REPLACE VIEW public.coach_award_feed WITH (security_invoker=true,security_barrier=true) AS
  SELECT m.workos_user_id,m.id,m.kind,m.headline,m.body,m.created_at,
    a.title AS award_title,a.medal AS award_medal,a.opened_at AS award_opened_at,
    a.voice_duration_ms AS award_voice_duration_ms,m.batch_id,a.voice_path
  FROM public.coach_messages m LEFT JOIN public.awards a
    ON a.message_id=m.id AND a.workos_user_id=m.workos_user_id;

CREATE VIEW certain_crm.award_voice WITH (security_barrier=true) AS
  SELECT r.client_id,a.award_key,m.batch_id,a.workos_user_id,a.voice_path,a.voice_duration_ms
  FROM public.coach_messages m JOIN certain_crm.message_recipients r USING(workos_user_id,client_uid)
    JOIN certain_crm.practice p USING(coach_id)
    JOIN public.awards a ON a.message_id=m.id AND a.workos_user_id=m.workos_user_id
  WHERE a.voice_path IS NOT NULL;
REVOKE ALL ON certain_crm.award_voice FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON certain_crm.award_voice TO certain_coach;

-- Keep the original sender for text-only awards. A mismatched upload rolls back the
-- private message, award and push jobs together, before a worker can claim them.
CREATE FUNCTION certain_crm.send_voice_award(p_batch uuid,p_client text,p_title text,p_body text,
  p_medal text,p_path text,p_duration_ms integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE receipt jsonb;
BEGIN
  IF p_path IS NULL OR p_duration_ms IS NULL OR split_part(p_path,'/',2) NOT LIKE 'award-'||p_batch::text||'-%' THEN
    RAISE EXCEPTION 'Invalid award recording' USING ERRCODE='23514';
  END IF;
  receipt := certain_crm.send_coach_award(p_batch,p_client,p_title,p_body,p_medal);
  UPDATE public.awards a SET voice_path=p_path,voice_duration_ms=p_duration_ms
    FROM public.coach_messages m WHERE m.batch_id=p_batch AND m.client_uid=p_client
    AND m.kind='private' AND a.message_id=m.id AND a.workos_user_id=m.workos_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Award recording not confirmed' USING ERRCODE='23514'; END IF;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION certain_crm.send_voice_award(uuid,text,text,text,text,text,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION certain_crm.send_voice_award(uuid,text,text,text,text,text,integer) TO certain_coach;

NOTIFY pgrst, 'reload schema';
COMMIT;
