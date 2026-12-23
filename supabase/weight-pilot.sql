-- 23. One disposable member only. Installing this transaction enrolls no one.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
SET LOCAL search_path = '';

DO $prerequisites$
BEGIN
  IF to_regprocedure('public.read_coach_daily(text,text)') IS NULL
     OR to_regprocedure('public.read_coach_roster(text,text,text)') IS NULL
     OR EXISTS (SELECT FROM certain_private.changes WHERE scope='member' AND entity='weight')
     OR EXISTS (SELECT FROM public.app_food_jobs WHERE state IN ('queued','running')) THEN
    RAISE EXCEPTION 'Check the installed readers, prior weight history and pending jobs before installation';
  END IF;
END $prerequisites$;

ALTER TABLE public.checkins ADD COLUMN revision bigint CHECK (revision > 0);
CREATE TABLE certain_private.weight_pilots (
  subject_hash bytea PRIMARY KEY CHECK (octet_length(subject_hash)=32),
  state text NOT NULL CHECK (state IN ('active','paused','removed'))
);
CREATE UNIQUE INDEX one_weight_pilot ON certain_private.weight_pilots ((true)) WHERE state <> 'removed';
ALTER TABLE certain_private.weight_pilots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON certain_private.weight_pilots FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION certain_private.weight_value(c public.checkins) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
  SELECT jsonb_build_object('checkin_date',c.checkin_date,'display_weight',c.display_weight,
    'weight_unit',c.weight_unit,'weight_kg',c.weight_kg,'updated_at',c.updated_at,'revision',c.revision);
$$;
REVOKE ALL ON FUNCTION certain_private.weight_value(public.checkins) FROM PUBLIC,anon,authenticated,service_role;

-- A rollback to an older handler must not re-enable blind upserts, even on a new day.
CREATE FUNCTION certain_private.require_weight_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  subject text := CASE WHEN TG_OP='DELETE' THEN OLD.workos_user_id ELSE NEW.workos_user_id END;
  mode text;
BEGIN
  SELECT p.state INTO mode FROM certain_private.weight_pilots p
    WHERE p.subject_hash=sha256(convert_to(subject,'UTF8'));
  IF TG_OP='DELETE' THEN
    IF (mode IS NOT NULL OR OLD.revision IS NOT NULL)
      AND EXISTS (SELECT FROM public.app_clients c WHERE c.workos_user_id=subject) THEN
      RAISE EXCEPTION 'Cannot remove a versioned day independently';
    END IF;
    RETURN OLD;
  END IF;
  IF mode IS NULL AND NEW.revision IS NULL AND (TG_OP='INSERT' OR OLD.revision IS NULL) THEN
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND (OLD.workos_user_id,OLD.checkin_date) IS DISTINCT FROM
      (NEW.workos_user_id,NEW.checkin_date) THEN
    RAISE EXCEPTION 'Cannot move a versioned check-in';
  END IF;
  IF mode IS DISTINCT FROM 'active' OR NEW.revision IS NULL OR
      (TG_OP='UPDATE' AND NEW.revision <> coalesce(OLD.revision,0)+1) OR NOT EXISTS (
        SELECT FROM certain_private.changes h
          WHERE h.scope='member' AND h.workos_user_id=subject AND h.client_uid IS NULL
            AND h.entity='weight' AND h.entity_key=NEW.checkin_date::text
            AND h.revision=NEW.revision AND h.delta=certain_private.weight_value(NEW)
      ) THEN
    RAISE EXCEPTION 'Use the revision-aware writer' USING ERRCODE='P0409';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION certain_private.require_weight_receipt() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER require_weight_receipt BEFORE INSERT OR UPDATE OR DELETE ON public.checkins
  FOR EACH ROW EXECUTE FUNCTION certain_private.require_weight_receipt();

-- Only an operator can freeze the legacy checkpoint. Already enrolled, linked
-- and coach accounts are deliberately ineligible for this disposable pilot.
CREATE FUNCTION certain_private.start_weight_pilot(owner_id text) RETURNS integer
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
  base bigint;
  seeded integer;
BEGIN
  LOCK TABLE public.checkins IN SHARE ROW EXCLUSIVE MODE;
  PERFORM FROM public.app_clients c WHERE c.workos_user_id=owner_id AND c.crm_client_id IS NULL FOR UPDATE;
  IF NOT FOUND OR owner_id !~ '^user_[A-Za-z0-9]+$' OR
      EXISTS (SELECT FROM certain_private.clients c WHERE c.workos_user_id=owner_id) OR
      EXISTS (SELECT FROM certain_private.coaches c WHERE c.workos_user_id=owner_id) OR
      EXISTS (SELECT FROM public.checkins c WHERE c.workos_user_id=owner_id AND
          (c.revision IS NOT NULL OR abs(c.weight_kg-
             CASE WHEN c.weight_unit='lbs' THEN c.display_weight/2.20462262 ELSE c.display_weight END) > 0.011)) THEN
    RAISE EXCEPTION 'A clean, unlinked test member is required';
  END IF;
  INSERT INTO certain_private.weight_pilots VALUES (sha256(convert_to(owner_id,'UTF8')),'active');
  SELECT coalesce(max(h.cursor),0) INTO base FROM certain_private.changes h
    WHERE h.scope='member' AND h.workos_user_id=owner_id AND h.client_uid IS NULL;
  INSERT INTO certain_private.changes(scope,workos_user_id,actor,operation_id,item_key,fingerprint,
      entity,entity_key,revision,effective_on,source,format_version,delta,cursor)
    SELECT 'member',owner_id,'migration','baseline:weight',c.checkin_date::text,
      encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex'),'weight',c.checkin_date::text,
      1,c.checkin_date,'checkins',1,
      certain_private.weight_value(c) || '{"revision":1}'::jsonb,
      base+row_number() OVER (ORDER BY c.checkin_date)
      FROM public.checkins c WHERE c.workos_user_id=owner_id;
  GET DIAGNOSTICS seeded=ROW_COUNT;
  UPDATE public.checkins SET revision=1 WHERE workos_user_id=owner_id;
  RETURN seeded;
END;
$$;
REVOKE ALL ON FUNCTION certain_private.start_weight_pilot(text) FROM PUBLIC,anon,authenticated,service_role;

-- Only a previously enrolled test subject can leave a removal marker.
-- Retire it after all stale-device and backup replay paths are closed.
CREATE FUNCTION certain_private.protect_removed_pilot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  mode text;
BEGIN
  IF TG_OP='DELETE' THEN
    UPDATE certain_private.weight_pilots SET state='removed'
      WHERE subject_hash=sha256(convert_to(OLD.workos_user_id,'UTF8'));
    IF FOUND THEN
      DELETE FROM public.app_consultation_leads WHERE workos_user_id=OLD.workos_user_id;
    END IF;
  ELSE
    SELECT p.state INTO mode FROM certain_private.weight_pilots p
      WHERE p.subject_hash=sha256(convert_to(NEW.workos_user_id,'UTF8')) FOR SHARE;
    IF mode='removed' THEN
      RAISE EXCEPTION 'Member removed' USING ERRCODE='PT410';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION certain_private.protect_removed_pilot() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER protect_removed_weight_pilot AFTER INSERT OR DELETE OR UPDATE OF workos_user_id
  ON public.app_clients FOR EACH ROW EXECUTE FUNCTION certain_private.protect_removed_pilot();
CREATE TRIGGER protect_removed_weight_lead AFTER INSERT OR UPDATE OF workos_user_id
  ON public.app_consultation_leads FOR EACH ROW EXECUTE FUNCTION certain_private.protect_removed_pilot();

CREATE FUNCTION public.save_weight_revision(owner_id text, local_day date, shown numeric, unit text,
    mutation uuid, expected bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  mode text;
  prior certain_private.changes%rowtype;
  legacy public.app_events%rowtype;
  fact public.checkins%rowtype;
  current_value jsonb;
  kg numeric;
  head bigint;
  stamp text;
  next_cursor bigint;
BEGIN
  IF local_day IS NULL OR NOT isfinite(local_day) OR shown IS NULL OR shown<>round(shown,2)
       OR unit IS NULL OR unit NOT IN ('kg','lbs') OR mutation IS NULL OR expected<0 THEN
    RETURN '{"invalid":true}';
  END IF;
  kg:=round(CASE WHEN unit='lbs' THEN shown/2.20462262 ELSE shown END,2);
  IF kg NOT BETWEEN 20 AND 400 THEN RETURN '{"invalid":true}'; END IF;
  PERFORM FROM public.app_clients c WHERE c.workos_user_id=owner_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN '{"removed":true}'; END IF;
  SELECT p.state INTO mode FROM certain_private.weight_pilots p
    WHERE p.subject_hash=sha256(convert_to(owner_id,'UTF8')) FOR SHARE;
  IF mode IS DISTINCT FROM 'active' THEN RETURN '{"paused":true}'; END IF;
  SELECT * INTO fact FROM public.checkins c WHERE c.workos_user_id=owner_id AND c.checkin_date=local_day;
  IF FOUND AND fact.revision IS NULL THEN RAISE EXCEPTION 'Missing baseline'; END IF;
  head:=coalesce(fact.revision,0);
  IF head>0 THEN current_value:=certain_private.weight_value(fact); END IF;
  stamp:=encode(sha256(convert_to(jsonb_build_array(owner_id,local_day,round(shown,2),unit,expected)::text,'UTF8')),'hex');
  SELECT * INTO prior FROM certain_private.changes h
    WHERE h.scope='member' AND h.workos_user_id=owner_id AND h.client_uid IS NULL
      AND h.operation_id=mutation::text AND h.item_key='weight';
  IF FOUND THEN
    IF prior.fingerprint<>stamp OR prior.actor<>owner_id OR prior.entity<>'weight' THEN
      RETURN '{"conflict":"key_reuse"}';
    END IF;
    RETURN jsonb_build_object('saved',true,'replay',true,'checkin',prior.delta,'head',head,'current',current_value);
  END IF;

  -- Old events are not a revision journal. A matching retry may confirm the
  -- actual current value, but can never replay a payload over a newer edit.
  SELECT * INTO legacy FROM public.app_events e WHERE e.event_uuid=mutation;
  IF FOUND THEN
    IF expected IS NOT NULL OR legacy.workos_user_id<>owner_id OR legacy.app_build IS DISTINCT FROM 'server'
       OR legacy.event_name<>'weight.daily_checkin_saved' OR legacy.entity_type IS DISTINCT FROM 'checkins'
       OR legacy.entity_id IS DISTINCT FROM local_day::text OR legacy.category<>'weight'
       OR legacy.payload<>jsonb_build_object('checkin_date',local_day,'weight_kg',kg,
            'display_weight',shown,'weight_unit',unit) OR head=0 THEN
      RETURN '{"conflict":"key_reuse"}';
    END IF;
    IF fact.weight_unit=unit AND fact.display_weight=shown AND fact.weight_kg=kg THEN
      RETURN jsonb_build_object('saved',true,'replay',true,'checkin',current_value,'head',head,'current',current_value);
    END IF;
  END IF;
  IF coalesce(expected,0)<>head THEN
    RETURN jsonb_build_object('conflict','stale','head',head,'current',current_value);
  END IF;

  fact.workos_user_id:=owner_id;
  fact.checkin_date:=local_day;
  fact.display_weight:=shown;
  fact.weight_kg:=kg;
  fact.weight_unit:=unit;
  fact.updated_at:=clock_timestamp();
  fact.revision:=head+1;
  current_value:=certain_private.weight_value(fact);
  SELECT coalesce(max(h.cursor),0)+1 INTO next_cursor FROM certain_private.changes h
    WHERE h.scope='member' AND h.workos_user_id=owner_id AND h.client_uid IS NULL;
  INSERT INTO certain_private.changes(scope,workos_user_id,actor,operation_id,item_key,fingerprint,
    entity,entity_key,before_revision,revision,effective_on,source,format_version,delta,cursor)
    VALUES('member',owner_id,owner_id,mutation::text,'weight',stamp,'weight',local_day::text,
      nullif(head,0),head+1,local_day,'checkins',1,current_value,next_cursor);
  IF head=0 THEN
    INSERT INTO public.checkins(workos_user_id,checkin_date,weight_kg,display_weight,weight_unit,updated_at,revision)
      VALUES(owner_id,local_day,kg,shown,unit,fact.updated_at,1);
  ELSE
    UPDATE public.checkins c SET weight_kg=kg,display_weight=shown,weight_unit=unit,
      updated_at=fact.updated_at,revision=head+1
      WHERE c.workos_user_id=owner_id AND c.checkin_date=local_day AND c.revision=head;
    IF NOT FOUND THEN RAISE EXCEPTION 'Weight changed during save'; END IF;
  END IF;
  INSERT INTO public.app_events(workos_user_id,event_uuid,event_name,category,entity_type,entity_id,
    payload,client_ts,app_build)
    VALUES(owner_id,mutation,'weight.daily_checkin_saved','weight','checkins',local_day::text,
      current_value-'updated_at'-'revision',fact.updated_at,'server');
  RETURN jsonb_build_object('saved',true,'checkin',current_value,'head',head+1,'replay',false);
END;
$$;
REVOKE ALL ON FUNCTION public.save_weight_revision(text,date,numeric,text,uuid,bigint)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_weight_revision(text,date,numeric,text,uuid,bigint) TO service_role;

DO $access$
DECLARE
  writer regprocedure := 'public.save_weight_revision(text,date,numeric,text,uuid,bigint)'::regprocedure;
BEGIN
  IF NOT has_function_privilege('service_role',writer,'EXECUTE')
     OR has_function_privilege('anon',writer,'EXECUTE')
     OR has_function_privilege('authenticated',writer,'EXECUTE')
     OR EXISTS (
       SELECT FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role') AND (
         has_function_privilege(r.oid,'certain_private.start_weight_pilot(text)','EXECUTE')
         OR has_table_privilege(r.oid,'certain_private.weight_pilots','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         OR has_any_column_privilege(r.oid,'certain_private.weight_pilots','SELECT,INSERT,UPDATE,REFERENCES')
       )
     ) OR EXISTS (SELECT FROM certain_private.weight_pilots)
       OR EXISTS (SELECT FROM public.checkins WHERE revision IS NOT NULL) THEN
    RAISE EXCEPTION 'Unexpected pilot access, enrollment or versioned data';
  END IF;
END $access$;

NOTIFY pgrst,'reload schema';
COMMIT;
