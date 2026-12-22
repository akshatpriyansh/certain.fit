-- Install after schema.sql section 12. No backfill: only future publications alert.
BEGIN;

CREATE TABLE IF NOT EXISTS public.programme_alerts (
  revision BIGINT PRIMARY KEY,
  workos_user_id TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  sections TEXT[] NOT NULL CHECK (cardinality(sections)>0 AND sections <@ ARRAY['habits','workouts','calendar','targets','guidance']),
  created_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (workos_user_id,operation_key) REFERENCES public.app_programme_releases(workos_user_id,operation_key) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS programme_alerts_owner ON public.programme_alerts(workos_user_id,revision DESC);

CREATE TABLE IF NOT EXISTS public.programme_push_devices (
  environment TEXT NOT NULL CHECK (environment IN ('production','sandbox')),
  token TEXT NOT NULL CHECK (token ~ '^[0-9a-f]+$' AND length(token) BETWEEN 32 AND 512 AND length(token)%2=0),
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  binding UUID NOT NULL,
  refreshed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (environment,token)
);
CREATE INDEX IF NOT EXISTS programme_devices_owner ON public.programme_push_devices(workos_user_id,binding);

CREATE TABLE IF NOT EXISTS public.programme_push_outbox (
  revision BIGINT NOT NULL REFERENCES public.programme_alerts(revision) ON DELETE CASCADE,
  environment TEXT NOT NULL,
  token TEXT NOT NULL,
  binding UUID NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease UUID,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sent','dropped')),
  PRIMARY KEY (revision,environment,token),
  FOREIGN KEY (environment,token) REFERENCES public.programme_push_devices(environment,token) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS programme_pending ON public.programme_push_outbox(next_at) WHERE state='pending';

ALTER TABLE public.programme_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programme_push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programme_push_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.programme_alerts, public.programme_push_devices, public.programme_push_outbox FROM PUBLIC,anon,authenticated;
GRANT SELECT, INSERT ON public.programme_alerts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.programme_push_devices TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.programme_push_outbox TO service_role;

CREATE OR REPLACE FUNCTION public.publish_coach_programme_alert(
  owner_id TEXT, operation_key TEXT, request_hash TEXT, expected_updated_at TIMESTAMPTZ,
  changes JSONB, selected TEXT[], effective_on DATE, time_zone TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE
  prior public.app_clients%ROWTYPE;
  saved JSONB;
  released public.app_programme_releases%ROWTYPE;
  changed TEXT[] := ARRAY[]::TEXT[];
  existing BOOLEAN;
  section TEXT;
  keys TEXT[];
BEGIN
  SELECT * INTO prior FROM public.app_clients WHERE workos_user_id=owner_id FOR UPDATE;
  SELECT EXISTS(SELECT 1 FROM public.app_programme_releases r
    WHERE r.workos_user_id=owner_id AND r.operation_key=publish_coach_programme_alert.operation_key) INTO existing;
  saved := public.publish_coach_programme(owner_id,operation_key,request_hash,expected_updated_at,changes,selected,effective_on,time_zone);
  IF saved IS NULL THEN RETURN NULL; END IF;
  IF existing THEN
    RETURN saved || COALESCE((SELECT jsonb_build_object('alert_revision',a.revision)
      FROM public.programme_alerts a WHERE a.workos_user_id=owner_id
        AND a.operation_key=publish_coach_programme_alert.operation_key),'{}');
  END IF;
  FOREACH section IN ARRAY selected LOOP
    keys := CASE section
      WHEN 'habits' THEN ARRAY['habits']
      WHEN 'workouts' THEN ARRAY['workouts']
      WHEN 'calendar' THEN ARRAY['diet_days','nutrition_plan']
      WHEN 'targets' THEN ARRAY['macro_targets','target_weight_kg']
      WHEN 'guidance' THEN ARRAY['title','plan_date','meals_text','movement_text','notes_text']
    END;
    IF EXISTS (SELECT 1 FROM unnest(keys) k
               WHERE COALESCE(prior.plan_json->k,'null') IS DISTINCT FROM COALESCE(saved->'plan_json'->k,'null'))
       OR (section='targets' AND (prior.calorie_target,prior.protein_target,prior.step_target,prior.target_weight_kg)
           IS DISTINCT FROM ((saved->>'calorie_target')::INTEGER,(saved->>'protein_target')::INTEGER,
                              (saved->>'step_target')::INTEGER,(saved->>'target_weight_kg')::NUMERIC)) THEN
      changed := array_append(changed,section);
    END IF;
  END LOOP;
  IF cardinality(changed)=0 THEN RETURN saved; END IF;
  SELECT r.* INTO STRICT released FROM public.app_programme_releases r
    WHERE r.workos_user_id=owner_id AND r.operation_key=publish_coach_programme_alert.operation_key;
  INSERT INTO public.programme_alerts VALUES(released.revision,owner_id,operation_key,changed,released.published_at);
  INSERT INTO public.programme_push_outbox(revision,environment,token,binding)
    SELECT released.revision,d.environment,d.token,d.binding FROM public.programme_push_devices d
    WHERE d.workos_user_id=owner_id AND d.refreshed_at>now()-interval '30 days';
  RETURN saved || jsonb_build_object('alert_revision',released.revision);
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_programme_pushes(p_revision BIGINT DEFAULT NULL)
RETURNS TABLE(revision BIGINT,environment TEXT,token TEXT,lease UUID)
LANGUAGE sql SECURITY INVOKER SET search_path=public AS $$
  WITH eligible AS (
    SELECT o.revision,o.environment,o.token FROM public.programme_push_outbox o
    JOIN public.programme_alerts a ON a.revision=o.revision
    JOIN public.programme_push_devices d ON d.environment=o.environment AND d.token=o.token
      AND d.binding=o.binding AND d.workos_user_id=a.workos_user_id
    WHERE o.state='pending' AND o.attempts<5 AND o.next_at<=now()
      AND a.created_at>now()-interval '48 hours'
      AND (p_revision IS NULL OR o.revision=p_revision)
    ORDER BY o.next_at,o.revision LIMIT 25 FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE public.programme_push_outbox o SET lease=gen_random_uuid(),attempts=o.attempts+1,next_at=now()+interval '2 minutes'
  FROM eligible e WHERE (o.revision,o.environment,o.token)=(e.revision,e.environment,e.token)
  RETURNING o.revision,o.environment,o.token,o.lease;
$$;

CREATE OR REPLACE FUNCTION public.finish_programme_push(p_revision BIGINT,p_environment TEXT,p_token TEXT,p_lease UUID,p_result TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE
  job public.programme_push_outbox%ROWTYPE;
BEGIN
  IF p_result NOT IN ('sent','retry','dropped','unregistered') THEN RAISE EXCEPTION 'Invalid delivery result'; END IF;
  UPDATE public.programme_push_outbox o
  SET state=CASE WHEN p_result='sent' THEN 'sent' WHEN p_result='retry' AND attempts<5 THEN 'pending' ELSE 'dropped' END,
      lease=NULL, next_at=now()+interval '5 minutes'
  WHERE o.revision=p_revision AND o.environment=p_environment AND o.token=p_token AND o.lease=p_lease
  RETURNING * INTO job;
  IF FOUND AND p_result='unregistered' THEN
    DELETE FROM public.programme_push_devices d USING public.programme_alerts a
    WHERE a.revision=p_revision AND d.environment=job.environment AND d.token=job.token
      AND d.binding=job.binding AND d.workos_user_id=a.workos_user_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_coach_programme_alert(TEXT,TEXT,TEXT,TIMESTAMPTZ,JSONB,TEXT[],DATE,TEXT),
  public.claim_programme_pushes(BIGINT), public.finish_programme_push(BIGINT,TEXT,TEXT,UUID,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.publish_coach_programme_alert(TEXT,TEXT,TEXT,TIMESTAMPTZ,JSONB,TEXT[],DATE,TEXT),
  public.claim_programme_pushes(BIGINT), public.finish_programme_push(BIGINT,TEXT,TEXT,UUID,TEXT) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
