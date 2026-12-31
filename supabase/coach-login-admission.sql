-- 30. Open the CRM case at first login, not on the Coach service's next pass.
-- Requires section 29. The login trigger never waits for the practice lock and never fails a login:
-- if it cannot admit the account now, the Coach worker's admit_signups() sweep retries it.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = '';

DO $prerequisites$
BEGIN
  IF to_regprocedure('certain_crm.admit_signups()') IS NULL THEN
    RAISE EXCEPTION 'Install section 29 first';
  END IF;
END $prerequisites$;

-- One definition of who becomes a case. See section 29 for the reason behind each exclusion.
CREATE FUNCTION certain_crm.signup_eligible(a public.app_clients) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.crm_client_id IS NULL
    AND NOT EXISTS (SELECT FROM certain_crm.clients c WHERE c.workos_user_id = a.workos_user_id)
    AND NOT EXISTS (SELECT FROM certain_private.clients s WHERE s.workos_user_id = a.workos_user_id)
    AND NOT EXISTS (SELECT FROM certain_private.coaches k WHERE k.workos_user_id = a.workos_user_id)
    AND NOT EXISTS (SELECT FROM certain_private.weight_pilots w
                    WHERE w.subject_hash = sha256(convert_to(a.workos_user_id, 'UTF8')))
    AND NOT EXISTS (SELECT FROM certain_crm.removals r
                    WHERE r.subject_hash = sha256(convert_to(a.workos_user_id, 'UTF8')))
    AND NOT EXISTS (SELECT FROM certain_crm.clients c
                    WHERE nullif(btrim(a.email), '') IS NOT NULL AND lower(c.email) = lower(btrim(a.email)))
$$;

-- Caller must hold the practice write lock (734912, 24) and have checked practice_ready().
CREATE FUNCTION certain_crm.admit_member(subject text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_coach uuid;
  v_now timestamptz := transaction_timestamp();
  -- The practice and its local CRM run on India time; v26 stores local ISO text.
  v_day text := to_char(v_now AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD');
  v_stamp text := to_char(v_now AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:30';
  v_operation constant text := 'signup-admission:v1';
  m public.app_clients%ROWTYPE;
  v_id bigint;
  v_uid text;
  v_next bigint;
  v_code text;
BEGIN
  SELECT * INTO m FROM public.app_clients a WHERE a.workos_user_id = subject;
  IF NOT FOUND OR NOT certain_crm.signup_eligible(m) THEN
    RETURN false;
  END IF;
  SELECT p.coach_id INTO STRICT v_coach FROM certain_crm.practice p;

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
  UPDATE certain_crm.coach_periods SET workos_user_id = m.workos_user_id
    WHERE client_id = v_id AND effective_on = v_day;
  INSERT INTO certain_crm.audit_log (client_id, table_name, record_id, action, new_json, changed_at, actor, operation_id)
    VALUES (v_id, 'clients', v_id::text, 'admit_signup', '{"status":"active","source":"app-signup"}',
            v_stamp, 'app-signup', v_operation);
  IF NOT certain_crm.practice_ready() THEN
    RAISE EXCEPTION 'Admission would close the practice' USING ERRCODE = '23514';
  END IF;
  RETURN true;
END;
$$;

-- Sweep for accounts the login trigger could not admit (lock busy, practice closed, earlier sign-ups).
CREATE OR REPLACE FUNCTION certain_crm.admit_signups() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  subject text;
  admitted integer := 0;
BEGIN
  IF NOT certain_crm.practice_ready() THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(734912, 24);
  FOR subject IN
    SELECT a.workos_user_id FROM public.app_clients a
    WHERE certain_crm.signup_eligible(a)
    ORDER BY a.id LIMIT 20
    FOR SHARE OF a SKIP LOCKED
  LOOP
    IF certain_crm.admit_member(subject) THEN
      admitted := admitted + 1;
    END IF;
  END LOOP;
  RETURN admitted;
END;
$$;

CREATE FUNCTION certain_crm.admit_on_login() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Never make a login wait for, or fail because of, the practice.
  IF pg_try_advisory_xact_lock(734912, 24) THEN
    BEGIN
      IF certain_crm.practice_ready() THEN
        PERFORM certain_crm.admit_member(NEW.workos_user_id);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER admit_on_login AFTER INSERT ON public.app_clients
  FOR EACH ROW EXECUTE FUNCTION certain_crm.admit_on_login();

REVOKE ALL ON FUNCTION certain_crm.signup_eligible(public.app_clients), certain_crm.admit_member(text),
  certain_crm.admit_on_login(), certain_crm.admit_signups()
  FROM PUBLIC, anon, authenticated, service_role, certain_coach;
GRANT EXECUTE ON FUNCTION certain_crm.admit_signups() TO certain_coach;
COMMIT;
