-- 29. New app sign-ups become linked Onboarding cases for the single practice coach.
-- Called only by the Coach service. Never matches by email
-- and never re-admits a case the coach has archived, deleted or that a member erased.
-- Section 30 (coach-login-admission.sql) replaces admit_signups() and adds the first-login trigger.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = '';

CREATE FUNCTION certain_crm.admit_signups() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_coach uuid;
  v_now timestamptz := transaction_timestamp();
  -- The practice and its local CRM run on India time; v26 stores local ISO text.
  v_day text := to_char(v_now AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD');
  v_stamp text := to_char(v_now AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:30';
  v_operation constant text := 'signup-admission:v1';
  m record;
  v_id bigint;
  v_uid text;
  v_next bigint;
  v_code text;
  admitted integer := 0;
BEGIN
  IF NOT certain_crm.practice_ready() THEN
    RETURN 0;
  END IF;
  -- Same key as local CRM writes, so client codes and links cannot interleave with a coach command.
  PERFORM pg_advisory_xact_lock(734912, 24);
  SELECT p.coach_id INTO STRICT v_coach FROM certain_crm.practice p;

  FOR m IN
    SELECT a.workos_user_id, a.name, a.email, a.phone, a.primary_goal, a.tier
    FROM public.app_clients a
    WHERE a.crm_client_id IS NULL
      AND NOT EXISTS (SELECT FROM certain_crm.clients c WHERE c.workos_user_id = a.workos_user_id)
      AND NOT EXISTS (SELECT FROM certain_private.clients s WHERE s.workos_user_id = a.workos_user_id)
      AND NOT EXISTS (SELECT FROM certain_private.coaches k WHERE k.workos_user_id = a.workos_user_id)
      AND NOT EXISTS (SELECT FROM certain_private.weight_pilots w
                      WHERE w.subject_hash = sha256(convert_to(a.workos_user_id, 'UTF8')))
      AND NOT EXISTS (SELECT FROM certain_crm.removals r
                      WHERE r.subject_hash = sha256(convert_to(a.workos_user_id, 'UTF8')))
      -- An existing record with this email needs the coach to confirm the link manually.
      AND NOT EXISTS (SELECT FROM certain_crm.clients c
                      WHERE nullif(btrim(a.email), '') IS NOT NULL AND lower(c.email) = lower(btrim(a.email)))
    ORDER BY a.id
    LIMIT 20
    FOR SHARE OF a SKIP LOCKED
  LOOP
    SELECT coalesce(max(id), 0) + 1 INTO v_next FROM certain_crm.clients;
    LOOP
      v_code := 'C' || CASE WHEN v_next < 1000 THEN lpad(v_next::text, 3, '0') ELSE v_next::text END;
      EXIT WHEN NOT EXISTS (SELECT FROM certain_crm.clients WHERE client_code = v_code);
      v_next := v_next + 1;
    END LOOP;

    -- Create the case unlinked first: the identity trigger only accepts a link to an assigned case.
    INSERT INTO certain_crm.clients
      (client_code, name, phone, email, start_date, step_target, primary_goal, app_tier, created_at, updated_at)
    VALUES (v_code, left(coalesce(nullif(btrim(m.name), ''), 'Certain Member'), 120),
            left(nullif(btrim(m.phone), ''), 50), left(nullif(lower(btrim(m.email)), ''), 254),
            v_day, NULL, m.primary_goal, CASE WHEN m.tier = 'paid' THEN 'paid' ELSE 'free' END, v_stamp, v_stamp)
    RETURNING id INTO v_id;
    INSERT INTO certain_crm.onboarding_sessions (client_id, current_step, status, created_at, updated_at)
      VALUES (v_id, 0, 'in_progress', v_stamp, v_stamp);
    SELECT u.client_uid INTO STRICT v_uid FROM certain_crm.coach_clients u WHERE u.client_id = v_id;

    INSERT INTO certain_private.user_coach (client_uid, coach_id, assigned_at) VALUES (v_uid, v_coach, v_now);
    INSERT INTO certain_private.changes
      (scope, client_uid, actor, operation_id, item_key, fingerprint, entity, entity_key, revision,
       effective_on, source, format_version, delta, cursor)
    SELECT 'case', v_uid, 'practice-operator', v_operation, 'assignment',
           encode(sha256(convert_to(v_operation || v_coach::text || v_uid, 'UTF8')), 'hex'),
           'user_coach', v_uid, 1, v_day::date, 'app-signup', 1,
           jsonb_build_object('coach_id', v_coach, 'assigned_at', v_now), coalesce(max(h.cursor), 0) + 1
    FROM certain_private.changes h WHERE h.scope = 'case' AND h.client_uid = v_uid;

    UPDATE certain_private.clients SET workos_user_id = m.workos_user_id
      WHERE client_uid = v_uid AND legacy_client_id = v_id AND workos_user_id IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Case link changed' USING ERRCODE = '23514';
    END IF;
    UPDATE certain_crm.clients SET workos_user_id = m.workos_user_id WHERE id = v_id;
    -- Record the dated binding to the member, after the unlinked creation receipt.
    UPDATE certain_crm.coach_periods SET workos_user_id = m.workos_user_id
      WHERE client_id = v_id AND effective_on = v_day;
    INSERT INTO certain_crm.audit_log (client_id, table_name, record_id, action, new_json, changed_at, actor, operation_id)
      VALUES (v_id, 'clients', v_id::text, 'admit_signup', '{"status":"active","source":"app-signup"}',
              v_stamp, 'app-signup', v_operation);
    admitted := admitted + 1;
  END LOOP;

  IF admitted > 0 AND NOT certain_crm.practice_ready() THEN
    RAISE EXCEPTION 'Admission would close the practice' USING ERRCODE = '23514';
  END IF;
  RETURN admitted;
END;
$$;

REVOKE ALL ON FUNCTION certain_crm.admit_signups() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION certain_crm.admit_signups() TO certain_coach;
COMMIT;
