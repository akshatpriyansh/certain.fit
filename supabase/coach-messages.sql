-- 28. Separate from programme publications. Existing registrations accept programme updates only.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = '';

ALTER TABLE public.programme_push_devices
  ADD COLUMN programme_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN announcement_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN private_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE public.coach_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  coach_id uuid NOT NULL REFERENCES certain_private.coaches(coach_id),
  client_uid text NOT NULL REFERENCES certain_private.clients(client_uid) ON DELETE CASCADE,
  workos_user_id text NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('announcement','private')),
  everyone boolean NOT NULL,
  headline text NOT NULL CHECK (length(headline)<=54 AND headline !~ '[[:cntrl:]]'),
  body text NOT NULL CHECK (body ~ '[^[:space:]]' AND length(body)<=1500),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK (CASE WHEN kind='private' THEN NOT everyone AND headline='' ELSE length(body)<=240 END),
  UNIQUE (batch_id,workos_user_id)
);
CREATE UNIQUE INDEX coach_message_one_private ON public.coach_messages(batch_id) WHERE kind='private';
CREATE INDEX coach_messages_by_owner ON public.coach_messages(workos_user_id, created_at DESC, id);
CREATE INDEX coach_messages_by_sender ON public.coach_messages(coach_id, created_at DESC, batch_id);

CREATE TABLE public.coach_message_outbox (
  message_id uuid NOT NULL REFERENCES public.coach_messages(id) ON DELETE CASCADE,
  environment text NOT NULL,
  token text NOT NULL,
  binding uuid NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sent','dropped')),
  PRIMARY KEY(message_id,environment,token),
  FOREIGN KEY(environment,token) REFERENCES public.programme_push_devices(environment,token) ON DELETE CASCADE
);
CREATE INDEX coach_messages_due ON public.coach_message_outbox(next_at) WHERE state='pending';
ALTER TABLE public.coach_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coach_message_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.coach_messages,public.coach_message_outbox FROM PUBLIC,anon,authenticated,service_role,certain_coach;
GRANT SELECT ON public.coach_messages,public.coach_message_outbox TO service_role;

-- Preserve the section 18 publication contract even if a device opts into messages only.
CREATE FUNCTION public.filter_programme_job() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT FROM public.programme_push_devices d
      WHERE (d.environment,d.token,d.binding)=(NEW.environment,NEW.token,NEW.binding) AND d.programme_enabled) THEN
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER filter_programme_job BEFORE INSERT ON public.programme_push_outbox
  FOR EACH ROW EXECUTE FUNCTION public.filter_programme_job();

CREATE FUNCTION public.stop_disabled_alerts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rebound boolean := (NEW.binding,NEW.workos_user_id) IS DISTINCT FROM (OLD.binding,OLD.workos_user_id);
BEGIN
  IF rebound OR NOT NEW.programme_enabled THEN
    UPDATE public.programme_push_outbox SET state='dropped',lease=NULL
    WHERE (environment,token,binding)=(OLD.environment,OLD.token,OLD.binding) AND state='pending';
  END IF;
  IF rebound OR NOT NEW.private_enabled OR NOT NEW.announcement_enabled THEN
    UPDATE public.coach_message_outbox o SET state='dropped',lease=NULL FROM public.coach_messages m
    WHERE o.message_id=m.id AND (o.environment,o.token,o.binding)=(OLD.environment,OLD.token,OLD.binding)
      AND o.state='pending' AND (rebound OR NOT CASE WHEN m.kind='private' THEN NEW.private_enabled ELSE NEW.announcement_enabled END);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stop_disabled_alerts AFTER UPDATE ON public.programme_push_devices
  FOR EACH ROW WHEN ((NEW.workos_user_id,NEW.binding,NEW.programme_enabled,NEW.announcement_enabled,NEW.private_enabled)
    IS DISTINCT FROM (OLD.workos_user_id,OLD.binding,OLD.programme_enabled,OLD.announcement_enabled,OLD.private_enabled))
  EXECUTE FUNCTION public.stop_disabled_alerts();
REVOKE ALL ON FUNCTION public.filter_programme_job(), public.stop_disabled_alerts()
  FROM PUBLIC,anon,authenticated,service_role,certain_coach;

CREATE VIEW certain_crm.message_recipients WITH (security_barrier=true) AS
  SELECT l.client_id,u.client_uid,l.workos_user_id,
    coalesce(bool_or(d.announcement_enabled),false) AS announcements,
    coalesce(bool_or(d.private_enabled),false) AS private_messages
  FROM certain_crm.member_links l JOIN certain_crm.coach_clients u USING(client_id)
    JOIN public.app_clients a USING(workos_user_id)
    LEFT JOIN public.programme_push_devices d ON d.workos_user_id=l.workos_user_id
      AND d.refreshed_at>now()-interval '30 days'
  WHERE a.crm_client_id IS NULL OR a.crm_client_id=l.client_id
  GROUP BY l.client_id,u.client_uid,l.workos_user_id;

CREATE FUNCTION certain_crm.send_coach_message(p_batch uuid,p_kind text,p_everyone boolean,
  p_headline text,p_body text,p_clients text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  recipients integer;
  jobs integer;
BEGIN
  IF NOT certain_crm.practice_ready() OR p_batch IS NULL OR p_kind NOT IN ('announcement','private')
     OR p_kind IS NULL OR p_everyone IS NULL OR coalesce(cardinality(p_clients),0)=0
     OR (p_kind='private' AND (cardinality(p_clients)<>1 OR p_everyone OR p_headline<>''))
     OR EXISTS(SELECT FROM public.coach_messages WHERE batch_id=p_batch) THEN
    RAISE EXCEPTION 'Invalid message or audience' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.coach_messages(batch_id,coach_id,client_uid,workos_user_id,kind,everyone,headline,body)
    SELECT p_batch,p.coach_id,r.client_uid,r.workos_user_id,p_kind,p_everyone,p_headline,p_body
    FROM certain_crm.message_recipients r CROSS JOIN certain_crm.practice p
    WHERE r.client_uid=ANY(p_clients);
  GET DIAGNOSTICS recipients = ROW_COUNT;
  IF recipients<>cardinality(p_clients) OR (p_everyone AND
      recipients<>(SELECT count(*) FROM certain_crm.message_recipients)) THEN
    RAISE EXCEPTION 'Audience changed' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.coach_message_outbox(message_id,environment,token,binding)
    SELECT m.id,d.environment,d.token,d.binding FROM public.coach_messages m
    JOIN public.programme_push_devices d USING(workos_user_id)
    WHERE m.batch_id=p_batch AND d.refreshed_at>now()-interval '30 days'
      AND CASE WHEN p_kind='private' THEN d.private_enabled ELSE d.announcement_enabled END;
  GET DIAGNOSTICS jobs = ROW_COUNT;
  RETURN jsonb_build_object('batch',p_batch,'recipients',recipients,'jobs',jobs);
END;
$$;
REVOKE ALL ON FUNCTION certain_crm.send_coach_message(uuid,text,boolean,text,text,text[])
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION certain_crm.send_coach_message(uuid,text,boolean,text,text,text[]) TO certain_coach;

CREATE VIEW certain_crm.sent_messages WITH (security_barrier=true) AS
  SELECT m.batch_id::text AS batch,m.kind,m.everyone,m.headline,m.body,m.created_at,r.client_id,
    coalesce(bool_or(o.state='pending' AND o.attempts<5 AND m.created_at>now()-interval '48 hours'),false) AS pending,
    coalesce(bool_or(o.state='sent'),false) AS accepted,count(o.message_id)::integer AS jobs
  FROM public.coach_messages m JOIN certain_crm.message_recipients r USING(workos_user_id,client_uid)
    JOIN certain_crm.practice p USING(coach_id)
    LEFT JOIN public.coach_message_outbox o ON o.message_id=m.id
  GROUP BY m.id,r.client_id;

CREATE VIEW certain_crm.due_message_batches WITH (security_barrier=true) AS
  SELECT m.batch_id::text AS batch,min(o.next_at) AS due_at
  FROM public.coach_message_outbox o JOIN public.coach_messages m ON m.id=o.message_id
    JOIN certain_crm.member_links l ON l.workos_user_id=m.workos_user_id
    JOIN certain_crm.practice p ON p.coach_id=m.coach_id
    JOIN public.app_clients a ON a.workos_user_id=l.workos_user_id
  WHERE o.state='pending' AND o.attempts<5 AND o.next_at<=now()
    AND m.created_at>now()-interval '48 hours' AND (a.crm_client_id IS NULL OR a.crm_client_id=l.client_id)
  GROUP BY m.batch_id;
REVOKE ALL ON certain_crm.message_recipients,certain_crm.sent_messages,certain_crm.due_message_batches
  FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON certain_crm.message_recipients,certain_crm.sent_messages,certain_crm.due_message_batches TO certain_coach;

-- Never pass private copy, member identities or the broadcast roster to the push service.
CREATE FUNCTION public.claim_coach_messages(p_batch uuid DEFAULT NULL)
RETURNS TABLE(message_id uuid,environment text,token text,lease uuid,kind text,headline text,body text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  WITH eligible AS (
    SELECT o.message_id,o.environment,o.token,m.kind,
      CASE WHEN m.kind='announcement' THEN m.headline END AS headline,
      CASE WHEN m.kind='announcement' THEN m.body END AS body
    FROM public.coach_message_outbox o JOIN public.coach_messages m ON m.id=o.message_id
    JOIN certain_crm.member_links l ON l.workos_user_id=m.workos_user_id
    JOIN certain_crm.practice p ON p.coach_id=m.coach_id
    JOIN public.app_clients a ON a.workos_user_id=l.workos_user_id
    JOIN public.programme_push_devices d ON (d.environment,d.token,d.binding,d.workos_user_id)=
      (o.environment,o.token,o.binding,m.workos_user_id)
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

CREATE FUNCTION public.finish_coach_message(p_id uuid,p_environment text,p_token text,p_lease uuid,p_result text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.coach_message_outbox%ROWTYPE;
BEGIN
  IF p_result IS NULL OR p_result NOT IN ('sent','retry','dropped','unregistered') THEN
    RAISE EXCEPTION 'Invalid delivery result';
  END IF;
  UPDATE public.coach_message_outbox o
  SET state=CASE WHEN p_result='sent' THEN 'sent' WHEN p_result='retry' AND attempts<5 THEN 'pending' ELSE 'dropped' END,
      lease=NULL,next_at=now()+interval '5 minutes'
  WHERE o.message_id=p_id AND o.environment=p_environment AND o.token=p_token AND o.lease=p_lease
  RETURNING * INTO job;
  IF FOUND AND p_result='unregistered' THEN
    DELETE FROM public.programme_push_devices d USING public.coach_messages m
    WHERE m.id=p_id AND d.environment=job.environment AND d.token=job.token
      AND d.binding=job.binding AND d.workos_user_id=m.workos_user_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_coach_messages(uuid),public.finish_coach_message(uuid,text,text,uuid,text)
  FROM PUBLIC,anon,authenticated,certain_coach;
GRANT EXECUTE ON FUNCTION public.claim_coach_messages(uuid),public.finish_coach_message(uuid,text,text,uuid,text)
  TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
