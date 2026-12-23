-- 27. Owner-scoped, append-only saved activity. No change to the summary or backup contracts.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = '';

CREATE TABLE public.app_activity_revisions (
  revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workos_user_id text NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  mutation_id uuid NOT NULL,
  event_uuid uuid UNIQUE,
  kind text NOT NULL CHECK (kind IN ('diary','workout','routine','exercise')),
  item_id text NOT NULL CHECK (length(item_id) BETWEEN 1 AND 96),
  local_day date,
  action text NOT NULL CHECK (action IN ('import','create','edit','remove')),
  changed_ms bigint NOT NULL CHECK (changed_ms BETWEEN 1 AND 4102444800000),
  details jsonb NOT NULL CHECK (jsonb_typeof(details)='object' AND octet_length(details::text)<=1048576),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(workos_user_id,mutation_id),
  CHECK ((action='import')=(event_uuid IS NULL)),
  CHECK (kind NOT IN ('diary','workout') OR local_day IS NOT NULL)
);
ALTER TABLE public.app_activity_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_activity_revisions FROM PUBLIC, anon, authenticated, service_role, certain_coach;
REVOKE ALL ON SEQUENCE public.app_activity_revisions_revision_seq FROM PUBLIC, anon, authenticated, service_role, certain_coach;
GRANT SELECT ON public.app_activity_revisions TO service_role;
CREATE INDEX activity_item_versions ON public.app_activity_revisions
  (workos_user_id,kind,item_id,changed_ms DESC,revision DESC);
CREATE INDEX activity_days ON public.app_activity_revisions (workos_user_id,local_day DESC,revision DESC);

CREATE FUNCTION public.record_member_activity(owner_id text,changes jsonb,build text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  c record;
  saved public.app_activity_revisions%ROWTYPE;
  accepted uuid[] := '{}';
  topic text;
BEGIN
  IF changes IS NULL OR jsonb_typeof(changes)<>'array' OR jsonb_array_length(changes) NOT BETWEEN 1 AND 20
     OR octet_length(changes::text)>1250000 THEN
    RAISE EXCEPTION 'Invalid activity batch' USING ERRCODE='PT400';
  END IF;
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=owner_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Member unavailable' USING ERRCODE='PT404'; END IF;
  FOR c IN SELECT * FROM jsonb_to_recordset(changes)
      AS r(mutation_id uuid,kind text,id text,day date,action text,at bigint,data jsonb)
  LOOP
    SELECT * INTO saved FROM public.app_activity_revisions
      WHERE workos_user_id=owner_id AND mutation_id=c.mutation_id;
    IF FOUND THEN
      IF ROW(saved.kind,saved.item_id,saved.local_day,saved.action,saved.changed_ms,saved.details)
         IS DISTINCT FROM ROW(c.kind,c.id,c.day,c.action,c.at,c.data) THEN
        RAISE EXCEPTION 'Activity receipt mismatch' USING ERRCODE='PT409';
      END IF;
    ELSIF c.action<>'import' OR NOT EXISTS (
        SELECT FROM public.app_activity_revisions
        WHERE workos_user_id=owner_id AND kind=c.kind AND item_id=c.id
    ) THEN
      -- A replay from an old backup must not resurrect a removed entry or overwrite a newer edit.
      INSERT INTO public.app_activity_revisions
        (workos_user_id,mutation_id,event_uuid,kind,item_id,local_day,action,changed_ms,details)
      VALUES (owner_id,c.mutation_id,CASE WHEN c.action<>'import' THEN gen_random_uuid() END,
              c.kind,c.id,c.day,c.action,c.at,c.data) RETURNING * INTO saved;
      IF saved.event_uuid IS NOT NULL THEN
        topic:=CASE WHEN c.kind='diary' THEN 'nutrition' ELSE 'workout' END;
        INSERT INTO public.app_events(event_uuid,workos_user_id,event_name,category,entity_type,entity_id,
                                      payload,client_ts,app_build)
        VALUES (saved.event_uuid,owner_id,topic||'.'||c.kind||'_'||c.action,topic,'activity_'||c.kind,c.id,
                jsonb_build_object('revision',saved.revision),to_timestamp(c.at/1000.0),left(build,32));
      END IF;
    END IF;
    accepted:=array_append(accepted,c.mutation_id);
  END LOOP;
  RETURN jsonb_build_object('accepted',accepted);
END;
$$;
REVOKE ALL ON FUNCTION public.record_member_activity(text,jsonb,text)
  FROM PUBLIC, anon, authenticated, certain_coach;
GRANT EXECUTE ON FUNCTION public.record_member_activity(text,jsonb,text) TO service_role;

-- The notification copy holds just a revision number. Only a current practice link resolves details.
CREATE VIEW certain_crm.member_activity WITH (security_barrier=true) AS
  SELECT l.client_id,a.workos_user_id,a.revision,a.event_uuid::text,a.kind,a.item_id,
         a.local_day::text,a.action,a.changed_ms,a.details,certain_crm.utc_stamp(a.received_at) AS received_at,
         NOT EXISTS (
           SELECT FROM public.app_activity_revisions b
           WHERE b.workos_user_id=a.workos_user_id AND b.kind=a.kind AND b.item_id=a.item_id
             AND (b.action<>'import',b.changed_ms,b.revision)>(a.action<>'import',a.changed_ms,a.revision)
         ) AND NOT EXISTS (
           SELECT FROM public.app_coach_activity older
           WHERE a.kind='workout' AND older.workos_user_id=a.workos_user_id
             AND older.stream='workouts' AND older.entity_key=a.item_id AND older.payload @> '{"removed":true}'
         ) AS is_current
  FROM public.app_activity_revisions a JOIN certain_crm.member_links l USING(workos_user_id)
    JOIN public.app_clients m USING(workos_user_id)
  WHERE m.crm_client_id IS NULL OR m.crm_client_id=l.client_id;
REVOKE ALL ON certain_crm.member_activity FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON certain_crm.member_activity TO certain_coach;
NOTIFY pgrst, 'reload schema';
COMMIT;
