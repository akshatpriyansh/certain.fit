-- Isolated PostgreSQL only. Requires section 12 and programme-notifications.sql.
BEGIN;
DO $$
DECLARE
  initial TIMESTAMPTZ;
  saved JSONB;
  alert BIGINT;
  job RECORD;
  a TEXT := 'test_programme_notification_a';
  b TEXT := 'test_programme_notification_b';
  token_a TEXT := repeat('ab',32);
  token_b TEXT := repeat('cd',32);
BEGIN
  IF has_table_privilege('authenticated','public.programme_push_devices','SELECT')
     OR has_function_privilege('anon','public.claim_programme_pushes(bigint)','EXECUTE') THEN
    RAISE EXCEPTION 'Member roles must not read tokens or claim pushes';
  END IF;
  INSERT INTO public.app_clients(workos_user_id,plan_json) VALUES
    (a,'{"title":"Coach plan","version":1,"habits":[{"name":"Walk"}]}'),(b,'{}');
  INSERT INTO public.programme_push_devices(environment,token,workos_user_id,binding) VALUES
    ('production',token_a,a,gen_random_uuid()),('production',token_b,b,gen_random_uuid());
  SELECT updated_at INTO initial FROM public.app_clients WHERE workos_user_id=a;
  saved := public.publish_coach_programme_alert(a,'conflict',repeat('a',64),initial-interval '1 second',
    '{"crm_client_id":1}',ARRAY['habits'],current_date,NULL);
  IF saved IS NOT NULL OR EXISTS (SELECT 1 FROM public.programme_alerts WHERE workos_user_id=a) THEN
    RAISE EXCEPTION 'A conflicting publication created a notification';
  END IF;
  saved := public.publish_coach_programme_alert(a,'unchanged',repeat('b',64),initial,
    '{"crm_client_id":1,"plan_json":{"title":"Coach plan","version":2,"habits":[{"name":"Walk"}]}}',
    ARRAY['habits'],current_date,NULL);
  IF saved ? 'alert_revision' THEN RAISE EXCEPTION 'A version-only change created an alert'; END IF;
  initial := (saved->>'updated_at')::TIMESTAMPTZ;
  saved := public.publish_coach_programme_alert(a,'publish',repeat('c',64),initial,
    '{"crm_client_id":1,"plan_json":{"title":"Coach plan","version":3,"habits":[]}}',
    ARRAY['habits','workouts'],current_date,NULL);
  alert := (saved->>'alert_revision')::BIGINT;
  IF alert IS NULL OR (SELECT sections FROM public.programme_alerts WHERE revision=alert) <> ARRAY['habits'] THEN
    RAISE EXCEPTION 'Removing the last habit must alert only for the changed section';
  END IF;
  saved := public.publish_coach_programme_alert(a,'publish',repeat('c',64),initial,
    '{"crm_client_id":1}',ARRAY['habits','workouts'],current_date,NULL);
  IF (saved->>'alert_revision')::BIGINT IS DISTINCT FROM alert OR
     (SELECT count(*) FROM public.programme_push_outbox WHERE revision=alert) <> 1 THEN
    RAISE EXCEPTION 'Retry must not enqueue another delivery or select another account';
  END IF;
  SELECT * INTO STRICT job FROM public.claim_programme_pushes(alert);
  IF job.token <> token_a OR EXISTS (SELECT 1 FROM public.claim_programme_pushes(alert)) THEN
    RAISE EXCEPTION 'Wrong device or duplicate lease';
  END IF;
  PERFORM public.finish_programme_push(alert,job.environment,job.token,job.lease,'retry');
  UPDATE public.programme_push_devices SET workos_user_id=b,binding=gen_random_uuid()
    WHERE environment='production' AND token=token_a;
  UPDATE public.programme_push_outbox SET next_at=now() WHERE revision=alert;
  IF EXISTS (SELECT 1 FROM public.claim_programme_pushes(alert)) THEN
    RAISE EXCEPTION 'A device switched accounts but its old alert was still eligible';
  END IF;
  DELETE FROM public.app_clients WHERE workos_user_id IN (a,b);
  IF EXISTS (SELECT 1 FROM public.programme_alerts WHERE revision=alert)
     OR EXISTS (SELECT 1 FROM public.programme_push_outbox WHERE revision=alert) THEN
    RAISE EXCEPTION 'Account deletion did not clean up notification data';
  END IF;
END;
$$;
ROLLBACK;
