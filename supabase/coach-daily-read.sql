-- 22. Dated app observations for one assigned case; no local logs or event replay.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';

CREATE FUNCTION public.read_coach_daily(p_subject text, p_client_uid text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  result jsonb;
  owner_id text;
  last_day date;
  window_data jsonb;
BEGIN
  IF p_client_uid IS NULL OR p_client_uid !~ '^[a-f0-9]{32}$' THEN
    RAISE EXCEPTION 'Invalid client' USING ERRCODE='22023';
  END IF;

  -- Section 21 rechecks the subject, active assignment, status and account link
  -- in this same statement snapshot. Never turn a missing case into a list.
  result := public.read_coach_roster(p_subject,p_client_uid,NULL);
  IF result->>'state' IS DISTINCT FROM 'ok'
     OR result#>>'{items,0,uid}' IS DISTINCT FROM p_client_uid THEN
    RETURN result;
  END IF;

  SELECT c.workos_user_id,
         (statement_timestamp() AT TIME ZONE coalesce(nullif(c.time_zone,''),'Asia/Kolkata'))::date
    INTO STRICT owner_id,last_day FROM certain_private.clients c WHERE c.client_uid=p_client_uid;

  WITH eligible AS MATERIALIZED (
    SELECT last_day-n AS day FROM generate_series(0,27) n
    WHERE owner_id IS NOT NULL AND (
      SELECT h.delta->>'status'='active' AND h.delta->>'workos_user_id'=owner_id
        FROM certain_private.changes h
        WHERE h.scope='case' AND h.client_uid=p_client_uid AND h.entity='client_binding'
          AND h.entity_key=p_client_uid AND h.effective_on<=last_day-n
        ORDER BY h.effective_on DESC,h.revision DESC LIMIT 1
    )
  ), answers AS (
    SELECT a.habit_key,a.title,d.day,d.kind,d.value
    FROM public.app_habits a JOIN public.app_habit_days d ON d.habit_id=a.id
      JOIN eligible e ON e.day=d.day
    WHERE a.workos_user_id=owner_id AND a.habit_key LIKE 'coach:%' AND NOT a.removed
      AND d.day BETWEEN last_day-27 AND last_day
  ), grouped AS (
    SELECT habit_key,title,
      jsonb_agg(jsonb_build_object('day',day,'kind',kind,'value',value) ORDER BY day DESC,kind) AS responses
    FROM answers GROUP BY habit_key,title
  )
  SELECT jsonb_build_object(
    'through',last_day,
    'weights',coalesce((
      SELECT jsonb_agg(jsonb_build_object('day',w.checkin_date,'kg',w.weight_kg) ORDER BY w.checkin_date DESC)
      FROM public.checkins w JOIN eligible e ON e.day=w.checkin_date
      WHERE w.workos_user_id=owner_id AND w.checkin_date BETWEEN last_day-27 AND last_day
    ),'[]'::jsonb),
    'habits',coalesce((
      SELECT jsonb_agg(jsonb_build_object('key',habit_key,'title',title,'responses',responses)
                       ORDER BY title,habit_key) FROM grouped
    ),'[]'::jsonb)
  ) INTO window_data;
  RETURN jsonb_set(result,'{items,0,daily}',window_data);
END;
$$;

REVOKE ALL ON FUNCTION public.read_coach_daily(text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_coach_daily(text,text) TO service_role;
DO $access$
BEGIN
  IF has_function_privilege('anon','public.read_coach_daily(text,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.read_coach_daily(text,text)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.read_coach_daily(text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected daily reader grants';
  END IF;
END $access$;
NOTIFY pgrst,'reload schema';
COMMIT;
