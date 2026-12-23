-- 21. Only the trusted CRM server supplies the verified WorkOS subject.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';

CREATE FUNCTION public.read_coach_roster(
  p_subject text, p_client_uid text DEFAULT NULL, p_after_uid text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid;
  result jsonb;
BEGIN
  SELECT coach_id INTO actor FROM certain_private.coaches
    WHERE workos_user_id=p_subject AND active;
  IF NOT FOUND THEN RETURN '{"state":"denied"}'::jsonb; END IF;
  IF (p_client_uid IS NOT NULL AND p_after_uid IS NOT NULL)
     OR p_client_uid !~ '^[a-f0-9]{32}$' OR p_after_uid !~ '^[a-f0-9]{32}$' THEN
    RAISE EXCEPTION 'Invalid selection' USING ERRCODE='22023';
  END IF;

  -- List and direct opens share the same assignment check and statement snapshot.
  WITH allowed AS MATERIALIZED (
    SELECT c.client_uid,c.client_code,c.workos_user_id,m.name
      FROM certain_private.user_coach a
      JOIN certain_private.clients c ON c.client_uid=a.client_uid
      LEFT JOIN public.app_clients m ON m.workos_user_id=c.workos_user_id
      WHERE a.coach_id=actor AND c.status='active'
        AND (p_client_uid IS NULL OR c.client_uid=p_client_uid)
        AND (p_after_uid IS NULL OR c.client_uid>p_after_uid)
        AND (m.crm_client_id IS NULL OR m.crm_client_id=c.legacy_client_id)
      ORDER BY c.client_uid LIMIT 51
  ), page AS (
    SELECT * FROM allowed ORDER BY client_uid LIMIT 50
  )
  SELECT jsonb_build_object(
    'state','ok',
    'more',(SELECT count(*)>50 FROM allowed),
    'items',coalesce(jsonb_agg(jsonb_build_object(
      'uid',p.client_uid, 'code',p.client_code, 'name',p.name,
      'binding',encode(sha256(convert_to(p.workos_user_id,'UTF8')),'hex'),
      'checkins',CASE WHEN p_client_uid IS NOT NULL THEN (
        SELECT coalesce(jsonb_agg(jsonb_build_object('day',r.checkin_date,'kg',r.weight_kg)
                                   ORDER BY r.checkin_date DESC),'[]'::jsonb)
        FROM (
          SELECT w.checkin_date,w.weight_kg FROM public.checkins w
          WHERE w.workos_user_id=p.workos_user_id
            AND (SELECT h.delta->>'status'='active' AND h.delta->>'workos_user_id'=p.workos_user_id
                 FROM certain_private.changes h
                 WHERE h.scope='case' AND h.client_uid=p.client_uid AND h.entity='client_binding'
                   AND h.entity_key=p.client_uid AND h.effective_on<=w.checkin_date
                 ORDER BY h.effective_on DESC,h.revision DESC LIMIT 1)
          ORDER BY w.checkin_date DESC LIMIT 7
        ) r
      ) END
    ) ORDER BY p.client_uid),'[]'::jsonb)
  ) INTO result FROM page p;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.read_coach_roster(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_coach_roster(text,text,text) TO service_role;
DO $access$
BEGIN
  IF has_function_privilege('anon','public.read_coach_roster(text,text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.read_coach_roster(text,text,text)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.read_coach_roster(text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected coach reader grants';
  END IF;
END $access$;
NOTIFY pgrst, 'reload schema';
COMMIT;
