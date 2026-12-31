-- 35. Use the updated section 11 sync_habits definition with this transaction.
-- No trigger or backfill: restoring a backup or linking an existing member never seeds habits.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path='';

CREATE FUNCTION public.create_mobile_member(p_owner text,p_email text,p_name text,p_tier text,p_day date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  member public.app_clients%ROWTYPE;
  today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF p_owner !~ '^user_[A-Za-z0-9]+$' OR p_tier NOT IN ('free','paid')
      OR p_day IS NULL OR abs(p_day-today)>1 THEN
    RAISE EXCEPTION 'Invalid signup' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.app_clients(workos_user_id,email,name,tier)
    VALUES(p_owner,p_email,p_name,p_tier)
    ON CONFLICT (workos_user_id) DO NOTHING RETURNING * INTO member;
  IF FOUND THEN
    INSERT INTO public.app_habits(workos_user_id,habit_key,title,category,started_on)
      VALUES (p_owner,'starter:Training','Check-in weight in the morning','Training',p_day),
             (p_owner,'starter:Movement','10 min walk after dinner','Movement',p_day);
  ELSE
    SELECT * INTO STRICT member FROM public.app_clients WHERE workos_user_id=p_owner;
  END IF;
  RETURN to_jsonb(member);
END;
$$;
REVOKE ALL ON FUNCTION public.create_mobile_member(text,text,text,text,date)
  FROM PUBLIC,anon,authenticated,certain_coach;
GRANT EXECUTE ON FUNCTION public.create_mobile_member(text,text,text,text,date) TO service_role;

-- Include untouched habits and removal receipts, not private cues or weekly reflections.
CREATE VIEW certain_crm.member_habits WITH (security_barrier=true) AS
  WITH linked AS (
    SELECT l.client_id,l.workos_user_id,a.plan_json
      FROM certain_crm.member_links l JOIN public.app_clients a USING(workos_user_id)
      WHERE a.crm_client_id IS NULL OR a.crm_client_id=l.client_id
  )
  SELECT l.client_id,l.workos_user_id,h.habit_key,h.title,h.category,h.started_on::text AS started_on,h.removed
    FROM linked l JOIN public.app_habits h USING(workos_user_id)
  UNION ALL
  SELECT l.client_id,l.workos_user_id,'assigned:'||(p->>'id'),p->>'name','Coach',NULL,false
    FROM linked l CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(l.plan_json->'habits')='array' THEN l.plan_json->'habits' ELSE '[]' END
    ) p WHERE p->>'id' IS NOT NULL AND p->>'name' IS NOT NULL;

CREATE VIEW certain_crm.member_habit_marks WITH (security_barrier=true) AS
  SELECT m.client_id,m.workos_user_id,m.habit_key,d.day::text AS local_day,d.value,d.stamp
    FROM certain_crm.member_habits m
    JOIN public.app_habits h USING(workos_user_id,habit_key)
    JOIN public.app_habit_days d ON h.id=d.habit_id
    WHERE NOT m.removed AND d.kind='day' AND m.habit_key NOT LIKE 'coach:%';
REVOKE ALL ON certain_crm.member_habits,certain_crm.member_habit_marks FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON certain_crm.member_habits,certain_crm.member_habit_marks TO certain_coach;
NOTIFY pgrst,'reload schema';
COMMIT;
