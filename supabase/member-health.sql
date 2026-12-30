-- 33. Static education, explicit Coach choices and a read-through of verified reports.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = '';

CREATE TABLE public.health_bites (
  id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{0,47}$'),
  topic text NOT NULL CHECK (topic ~ '^[a-z][a-z0-9-]{0,31}$'),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 48),
  pages jsonb NOT NULL CHECK (jsonb_typeof(pages)='array' AND jsonb_array_length(pages)=3),
  sources jsonb NOT NULL CHECK (jsonb_typeof(sources)='array' AND jsonb_array_length(sources)>0)
);
CREATE TABLE public.member_health_topics (
  workos_user_id text PRIMARY KEY REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  client_uid text NOT NULL,
  topics text[] NOT NULL CHECK (cardinality(topics)<=10),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision>0)
);
ALTER TABLE public.health_bites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_health_topics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.health_bites,public.member_health_topics FROM PUBLIC,anon,authenticated,certain_coach,service_role;
GRANT SELECT ON public.health_bites,public.member_health_topics TO service_role;

-- The operator can select published topics, never author or change a bite.
CREATE VIEW certain_crm.health_topic_choices WITH (security_barrier=true) AS
  SELECT topic, label, count(*)::integer AS count FROM public.health_bites GROUP BY topic,label;
CREATE VIEW certain_crm.health_topic_settings WITH (security_barrier=true) AS
  SELECT l.client_id,c.client_uid,l.workos_user_id,coalesce(s.revision,0) AS revision,
         coalesce(to_jsonb(s.topics),'[]'::jsonb)::text AS selected
  FROM certain_crm.member_links l JOIN certain_crm.coach_clients c USING(client_id)
  LEFT JOIN public.member_health_topics s ON s.workos_user_id=l.workos_user_id AND s.client_uid=c.client_uid;
REVOKE ALL ON certain_crm.health_topic_choices,certain_crm.health_topic_settings FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON certain_crm.health_topic_choices,certain_crm.health_topic_settings TO certain_coach;

CREATE FUNCTION certain_crm.set_health_topics(p_client bigint,p_uid text,p_revision bigint,p_topics jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  selected text[];
  member certain_crm.health_topic_settings%ROWTYPE;
  next_revision bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(734912,24);
  SELECT * INTO member FROM certain_crm.health_topic_settings WHERE client_id=p_client AND client_uid=p_uid;
  IF NOT FOUND OR member.revision IS DISTINCT FROM p_revision THEN RETURN -1; END IF;
  IF jsonb_typeof(p_topics) IS DISTINCT FROM 'array' OR jsonb_array_length(p_topics)>10 THEN
    RAISE EXCEPTION 'Invalid topics' USING ERRCODE='23514';
  END IF;
  SELECT ARRAY(SELECT DISTINCT topic FROM public.health_bites WHERE topic IN
    (SELECT jsonb_array_elements_text(p_topics)) ORDER BY topic) INTO selected;
  IF cardinality(selected)<>jsonb_array_length(p_topics) THEN
    RAISE EXCEPTION 'Unknown or duplicated topic' USING ERRCODE='23514';
  END IF;
  IF to_jsonb(selected)=member.selected::jsonb THEN RETURN member.revision; END IF;
  INSERT INTO public.member_health_topics AS s(workos_user_id,client_uid,topics)
    VALUES(member.workos_user_id,p_uid,selected)
    ON CONFLICT(workos_user_id) DO UPDATE SET topics=excluded.topics,revision=s.revision+1
      WHERE s.client_uid=excluded.client_uid AND s.revision=p_revision
    RETURNING revision INTO next_revision;
  RETURN coalesce(next_revision,-1);
END;
$$;
REVOKE ALL ON FUNCTION certain_crm.set_health_topics(bigint,text,bigint,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION certain_crm.set_health_topics(bigint,text,bigint,jsonb) TO certain_coach;

-- Health reader upgrade: the service supplies only the authenticated owner's verified WorkOS grant.
CREATE OR REPLACE FUNCTION public.member_health(p_owner text, p_workos_premium boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH member AS (
    SELECT l.client_id,c.client_uid,l.workos_user_id,a.tier,a.lab_consent_at
    FROM certain_crm.member_links l JOIN certain_crm.coach_clients c USING(client_id)
    JOIN public.app_clients a USING(workos_user_id) WHERE l.workos_user_id=p_owner
      AND (a.crm_client_id IS NULL OR a.crm_client_id=l.client_id)
  ), panels AS (
    SELECT r.id, b.report_date, r.created_at,
      (SELECT jsonb_agg(jsonb_build_object('test',v->>'test','value',v->>'value',
        'unit',coalesce(v->>'unit',''),'reference_range',coalesce(v->>'reference_range','')) ORDER BY i)
        FROM jsonb_array_elements(b.results_json::jsonb) WITH ORDINALITY AS e(v,i)
        WHERE nullif(btrim(v->>'test'),'') IS NOT NULL AND nullif(btrim(v->>'value'),'') IS NOT NULL) AS results
    FROM member m JOIN certain_crm.report_links f USING(workos_user_id)
    JOIN public.app_blood_reports r ON r.id=f.cloud_id AND r.workos_user_id=m.workos_user_id
    JOIN certain_crm.blood_reports b ON b.id=f.report_id AND b.client_id=m.client_id
    JOIN certain_crm.originals o ON o.storage_name=b.storage_name AND o.client_id=m.client_id AND o.kind='reports'
      AND o.size_bytes=b.size_bytes AND o.sha256=b.sha256 AND (o.body IS NOT NULL OR o.object_path=r.storage_path)
    WHERE (m.tier='paid' OR p_workos_premium IS TRUE)
      AND m.lab_consent_at IS NOT NULL AND r.upload_status='uploaded'
      AND split_part(r.storage_path,'/',1)=m.workos_user_id AND r.size_bytes=b.size_bytes
      AND r.confirmed_by_coach AND b.deleted_at IS NULL AND b.confirmed_at IS NOT NULL AND b.parse_status='confirmed'
  )
  SELECT jsonb_build_object('version',1,
    'reports',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'report_date',nullif(report_date,''),
      'uploaded_date',to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD'),'results',results)
      ORDER BY coalesce(nullif(report_date,''),to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD')) DESC,id DESC)
      FROM panels WHERE results IS NOT NULL),'[]'::jsonb),
    'bites',coalesce((SELECT jsonb_agg(jsonb_build_object('id',k.id,'topic',k.topic,'label',k.label,
      'pages',k.pages,'sources',k.sources) ORDER BY k.topic,k.id)
      FROM member m JOIN public.member_health_topics s USING(workos_user_id,client_uid)
      JOIN public.health_bites k ON k.topic=ANY(s.topics)),'[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.member_health(text,boolean) FROM PUBLIC,anon,authenticated,certain_coach;
GRANT EXECUTE ON FUNCTION public.member_health(text,boolean) TO service_role;

-- Clients without a verified WorkOS grant retain database-only eligibility.
CREATE OR REPLACE FUNCTION public.member_health(p_owner text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT public.member_health(p_owner, false);
$$;
REVOKE ALL ON FUNCTION public.member_health(text) FROM PUBLIC,anon,authenticated,certain_coach;
GRANT EXECUTE ON FUNCTION public.member_health(text) TO service_role;

-- Commit receipts with actual state transitions, not app taps or repeated completions.
CREATE FUNCTION certain_crm.health_report_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE event text;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.upload_status<>'uploaded' OR NOT EXISTS(SELECT FROM public.app_clients WHERE workos_user_id=OLD.workos_user_id)
      THEN RETURN NULL; END IF;
    event:='blood_report.deleted';
  ELSIF NEW.upload_status='uploaded' AND OLD.upload_status='pending' THEN
    event:='blood_report.uploaded';
  ELSIF NEW.confirmed_by_coach AND NOT OLD.confirmed_by_coach THEN
    event:='blood_report.confirmed';
  ELSE RETURN NULL;
  END IF;
  INSERT INTO public.app_events(event_uuid,workos_user_id,event_name,category,entity_type,app_build)
    VALUES(gen_random_uuid(),OLD.workos_user_id,event,'blood_report','blood_report','server');
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION certain_crm.health_report_event() FROM PUBLIC,anon,authenticated,certain_coach,service_role;
CREATE TRIGGER record_health_report AFTER UPDATE OF upload_status,confirmed_by_coach OR DELETE
  ON public.app_blood_reports FOR EACH ROW EXECUTE FUNCTION certain_crm.health_report_event();
NOTIFY pgrst, 'reload schema';
COMMIT;
