-- ============================================================================
-- Certain Health — Supabase Cloud Schema (Mumbai ap-south-1, Free Tier)
-- Paste into Supabase Dashboard -> SQL Editor -> New Query -> Run
-- ============================================================================

-- 1. Private Storage Bucket for Blood Reports (25 MB limit, PDF/PNG/JPEG only)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'blood-reports',
  'blood-reports',
  false,
  26214400,
  ARRAY['application/pdf', 'image/png', 'image/jpeg']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 26214400,
  allowed_mime_types = ARRAY['application/pdf', 'image/png', 'image/jpeg'];

-- 1b. Private Storage Bucket for Compressed Weekly Check-In Photos (2 MB limit, JPEG/PNG only)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'checkin-photos',
  'checkin-photos',
  false,
  2097152,
  ARRAY['image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 2097152,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png'];

-- 2. Client Profiles, Baseline Intake, Coach Targets & Weekly Plan
CREATE TABLE IF NOT EXISTS public.app_clients (
  id                  BIGSERIAL PRIMARY KEY,
  workos_user_id      TEXT UNIQUE NOT NULL,
  email               TEXT,
  name                TEXT NOT NULL DEFAULT 'Certain Member',
  first_name          TEXT,
  last_name           TEXT,
  gender              TEXT,
  initial_onboarding_completed BOOLEAN NOT NULL DEFAULT false,
  phone               TEXT,
  tier                TEXT NOT NULL DEFAULT 'free',
  start_weight_kg     NUMERIC(5, 1),
  target_weight_kg    NUMERIC(5, 1),
  height_ft           INTEGER,
  height_in           INTEGER,
  baseline_age_years  INTEGER,
  primary_goal        TEXT,
  dietary_preference  TEXT,
  eating_context      TEXT,
  medical_notes       TEXT,
  baseline_completed  BOOLEAN NOT NULL DEFAULT false,
  blood_report_deferred BOOLEAN NOT NULL DEFAULT false,
  lab_consent_at      TIMESTAMPTZ,
  calorie_target      INTEGER,
  protein_target      INTEGER,
  step_target         INTEGER NOT NULL DEFAULT 7500,
  coach_directive     TEXT,
  plan_ready          BOOLEAN NOT NULL DEFAULT false,
  setup_completed_at  TIMESTAMPTZ,
  review_date         DATE,
  review_weekday      SMALLINT CHECK (review_weekday BETWEEN 0 AND 6),
  plan_json           JSONB,
  crm_client_id       INTEGER,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Uploaded Blood Reports Metadata (files stored encrypted in private bucket 'blood-reports')
CREATE TABLE IF NOT EXISTS public.app_blood_reports (
  id                  BIGSERIAL PRIMARY KEY,
  workos_user_id      TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  filename            TEXT NOT NULL,
  storage_path        TEXT UNIQUE NOT NULL,
  content_type        TEXT NOT NULL,
  size_bytes          INTEGER NOT NULL,
  upload_status       TEXT NOT NULL DEFAULT 'pending',
  confirmed_by_coach  BOOLEAN NOT NULL DEFAULT false,
  confirmed_at        TIMESTAMPTZ,
  synced_to_crm_at    TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_app_blood_reports_user
  ON public.app_blood_reports(workos_user_id, created_at DESC);

-- 4. In-App 1-on-1 Coaching Consultation Leads (from Free Members)
CREATE TABLE IF NOT EXISTS public.app_consultation_leads (
  id                  BIGSERIAL PRIMARY KEY,
  workos_user_id      TEXT,
  name                TEXT NOT NULL,
  email               TEXT NOT NULL,
  phone               TEXT,
  goal                TEXT,
  notes               TEXT,
  status              TEXT NOT NULL DEFAULT 'new',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Weekly Check-In Submissions & Compressed Progress Photos (from Paid Members)
CREATE TABLE IF NOT EXISTS public.app_weekly_checkins (
  id                  BIGSERIAL PRIMARY KEY,
  workos_user_id      TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  week_start          DATE,
  uploaded_date       DATE,
  weight_kg           NUMERIC(5, 2),
  front_photo_path    TEXT,
  side_photo_path     TEXT,
  back_photo_path     TEXT,
  adherence_score     INTEGER CHECK (adherence_score BETWEEN 1 AND 10),
  sleep_and_energy    TEXT,
  wins_and_obstacles  TEXT,
  metrics_snapshot    JSONB,
  synced_to_crm_at    TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.app_weekly_checkins
  ADD COLUMN IF NOT EXISTS metrics_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS week_start DATE,
  ADD COLUMN IF NOT EXISTS uploaded_date DATE,
  ADD COLUMN IF NOT EXISTS weight_kg NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS front_photo_path TEXT,
  ADD COLUMN IF NOT EXISTS side_photo_path TEXT,
  ADD COLUMN IF NOT EXISTS back_photo_path TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS ix_app_weekly_checkins_user
  ON public.app_weekly_checkins(workos_user_id, created_at DESC);

-- 6. Live Client App Telemetry & Cloud Backup (Workouts, Weight/Measurements, Nutrition)
CREATE TABLE IF NOT EXISTS public.app_client_telemetry (
  workos_user_id      TEXT PRIMARY KEY REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  summary_json        JSONB NOT NULL DEFAULT '{}'::jsonb,
  workouts_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
  measurements_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
  nutrition_days_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  backup_snapshot     TEXT,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Daily Quick Check-Ins (1 unique row per user per day, editable in place)
CREATE TABLE IF NOT EXISTS public.checkins (
  workos_user_id  TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  checkin_date    DATE NOT NULL,
  weight_kg       NUMERIC(5, 2) NOT NULL CHECK (weight_kg >= 20 AND weight_kg <= 400),
  display_weight  NUMERIC(6, 2) NOT NULL CHECK (display_weight >= 20 AND display_weight <= 900),
  weight_unit     TEXT NOT NULL DEFAULT 'kg' CHECK (weight_unit IN ('kg', 'lbs')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workos_user_id, checkin_date)
);

CREATE INDEX IF NOT EXISTS ix_checkins_user_date_desc
  ON public.checkins(workos_user_id, checkin_date DESC);

-- 8. Append-Only User Activity & Parameter Change Event Log (Audit Trail)
CREATE TABLE IF NOT EXISTS public.app_events (
  id              BIGSERIAL PRIMARY KEY,
  event_uuid      UUID NOT NULL UNIQUE,
  workos_user_id  TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  event_name      TEXT NOT NULL,
  category        TEXT NOT NULL DEFAULT 'general',
  entity_type     TEXT,
  entity_id       TEXT,
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  client_ts       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  app_build       TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_app_events_user_ts
  ON public.app_events(workos_user_id, client_ts DESC);

CREATE INDEX IF NOT EXISTS ix_app_events_name_ts
  ON public.app_events(event_name, client_ts DESC);

-- 9. Strict Row-Level Security: block all direct browser/anon access.
-- Only server-side API routes verifying WorkOS RS256 JWTs access tables via service_role.
ALTER TABLE public.app_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_blood_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_consultation_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_weekly_checkins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_client_telemetry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_events ENABLE ROW LEVEL SECURITY;

-- 10. First-Party Cookie-Free Editorial Analytics
CREATE TABLE IF NOT EXISTS public.editorial_events (
  id              BIGSERIAL PRIMARY KEY,
  event_uuid      UUID NOT NULL UNIQUE,
  slug            TEXT NOT NULL,
  visitor_hash    TEXT NOT NULL,
  session_id      TEXT NOT NULL,
  event_type      TEXT NOT NULL,
  source_channel  TEXT NOT NULL DEFAULT 'direct',
  device_type     TEXT NOT NULL DEFAULT 'desktop',
  country         TEXT,
  scroll_pct      INTEGER,
  active_seconds  INTEGER,
  copied_text     TEXT,
  cta_target      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_editorial_events_slug_ts
  ON public.editorial_events(slug, created_at DESC);

ALTER TABLE public.editorial_events ENABLE ROW LEVEL SECURITY;


-- 10. Coaching upgrade. Run this entire transaction on existing installations.
BEGIN;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('coaching-voice', 'coaching-voice', false, 1048576, ARRAY['audio/mp4'])
ON CONFLICT (id) DO UPDATE SET
  public = false, file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

ALTER TABLE public.app_clients
  ADD COLUMN IF NOT EXISTS setup_completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS food_restrictions TEXT,
  ADD COLUMN IF NOT EXISTS review_date DATE,
  ADD COLUMN IF NOT EXISTS review_weekday SMALLINT CHECK (review_weekday BETWEEN 0 AND 6);
ALTER TABLE public.app_weekly_checkins
  ALTER COLUMN adherence_score DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS reflection JSONB,
  ADD COLUMN IF NOT EXISTS reflection_id UUID;

-- Preserve historical setup markers without returning them as real uploads.
UPDATE public.app_clients c SET setup_completed_at = r.completed
  FROM (SELECT workos_user_id, min(created_at) AS completed FROM public.app_blood_reports
        WHERE storage_path LIKE 'crm-onboarded/%' GROUP BY workos_user_id) r
  WHERE c.workos_user_id=r.workos_user_id AND c.setup_completed_at IS NULL;
UPDATE public.app_blood_reports SET upload_status='setup_marker',confirmed_by_coach=false,confirmed_at=NULL
  WHERE storage_path LIKE 'crm-onboarded/%' AND upload_status='uploaded';

-- A full unique index supports PostgREST upserts. NULL legacy weeks remain distinct.
CREATE UNIQUE INDEX IF NOT EXISTS ux_app_week_owner
  ON public.app_weekly_checkins(workos_user_id, week_start);
DROP INDEX IF EXISTS public.ux_weekly_checkins_user_week;

CREATE TABLE IF NOT EXISTS public.app_coaching (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('help','change','win','meal','workout','habit','weekly')),
  activity_date DATE NOT NULL,
  subject TEXT,
  item_id TEXT,
  plan_version INTEGER,
  reason TEXT,
  note TEXT,
  weekly_id BIGINT UNIQUE REFERENCES public.app_weekly_checkins(id) ON DELETE CASCADE,
  reviewed_at TIMESTAMPTZ,
  reply TEXT,
  replied_at TIMESTAMPTZ,
  experiment TEXT,
  question TEXT,
  follow_up_date DATE,
  choice TEXT CHECK (choice IN ('accepted','declined')),
  choice_note TEXT,
  choice_at TIMESTAMPTZ,
  outcome TEXT CHECK (outcome IN ('helped','partly','not_helpful','not_tried')),
  outcome_note TEXT,
  outcome_at TIMESTAMPTZ,
  decision TEXT CHECK (decision IN ('keep','adjust','retire','revisit','handled','discuss')),
  decision_at TIMESTAMPTZ,
  lesson TEXT,
  lesson_shared BOOLEAN NOT NULL DEFAULT false,
  revision INTEGER NOT NULL DEFAULT 1,
  last_mutation UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind='weekly') = (weekly_id IS NOT NULL)),
  CHECK ((experiment IS NULL AND question IS NULL AND follow_up_date IS NULL)
      OR (experiment IS NOT NULL AND question IS NOT NULL AND follow_up_date IS NOT NULL AND reply IS NOT NULL)),
  CHECK (choice IS NULL OR experiment IS NOT NULL),
  CHECK (outcome IS NULL OR choice IS NOT DISTINCT FROM 'accepted'),
  CHECK (decision IS DISTINCT FROM 'keep' OR outcome IS NOT DISTINCT FROM 'helped'),
  CHECK (lesson_shared = (lesson IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_coaching_owner_updated ON public.app_coaching(workos_user_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS ix_coaching_updated ON public.app_coaching(updated_at DESC,id);
ALTER TABLE public.app_coaching ENABLE ROW LEVEL SECURITY;

-- An unscheduled proposal keeps its review date without creating daily tasks.
ALTER TABLE public.app_coaching
  ADD COLUMN IF NOT EXISTS action_label TEXT CHECK (length(action_label) BETWEEN 1 AND 48),
  ADD COLUMN IF NOT EXISTS action_time TEXT CHECK (action_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD COLUMN IF NOT EXISTS action_timezone TEXT,
  ADD COLUMN IF NOT EXISTS action_dates DATE[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS response_changed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS voice_path TEXT,
  ADD COLUMN IF NOT EXISTS voice_duration_ms INTEGER;

-- The server builds the object key. The inbox and app projections expose only duration.
ALTER TABLE public.app_coaching DROP CONSTRAINT IF EXISTS coaching_voice_metadata;
ALTER TABLE public.app_coaching ADD CONSTRAINT coaching_voice_metadata CHECK (
  (voice_path IS NULL AND voice_duration_ms IS NULL) OR
  (kind <> 'weekly' AND voice_path IS NOT NULL AND voice_duration_ms IS NOT NULL
   AND voice_duration_ms BETWEEN 1 AND 120000
   AND voice_path ~ ('^' || substr(encode(sha256(convert_to(workos_user_id, 'UTF8')), 'hex'), 1, 16)
                     || '/' || id::text || '-[a-f0-9]{64}[.]m4a$'))
);

CREATE TABLE IF NOT EXISTS public.app_coaching_days (
  coaching_id UUID NOT NULL REFERENCES public.app_coaching(id) ON DELETE CASCADE,
  action_date DATE NOT NULL,
  response TEXT NOT NULL CHECK (response IN ('done','skipped')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (coaching_id,action_date)
);
ALTER TABLE public.app_coaching_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_coaching_days FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_coaching_days TO service_role;

CREATE OR REPLACE FUNCTION public.bump_coaching_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.action_dates IS DISTINCT FROM OLD.action_dates AND cardinality(NEW.action_dates)>0 THEN
    IF NEW.experiment IS NULL OR cardinality(NEW.action_dates)>31
       OR NOT EXISTS (SELECT FROM pg_timezone_names WHERE name=NEW.action_timezone)
       OR EXISTS (SELECT FROM unnest(NEW.action_dates) d WHERE d IS NULL OR d>=NEW.follow_up_date)
       OR cardinality(NEW.action_dates)<>(SELECT count(DISTINCT d) FROM unnest(NEW.action_dates) d) THEN
      RAISE EXCEPTION 'Invalid coaching schedule';
    END IF;
  END IF;
  NEW.revision := OLD.revision + 1;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS coaching_revision ON public.app_coaching;
CREATE TRIGGER coaching_revision BEFORE UPDATE ON public.app_coaching
  FOR EACH ROW EXECUTE FUNCTION public.bump_coaching_revision();

-- Serialize daily answers with decisions and closures. Bump the same revision
-- the mobile outbox and the coach's SQLite cache already reconcile.
CREATE OR REPLACE FUNCTION public.record_coaching_day(
  owner_id TEXT, item_id UUID, expected_revision INTEGER, mutation_id UUID,
  scheduled_day DATE, answer TEXT
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  thread public.app_coaching%ROWTYPE;
BEGIN
  SELECT c.* INTO thread FROM public.app_coaching c
    WHERE c.id=record_coaching_day.item_id AND c.workos_user_id=owner_id
      AND EXISTS (SELECT FROM public.app_clients a WHERE a.workos_user_id=owner_id AND a.tier='paid')
    FOR UPDATE;
  IF NOT FOUND OR mutation_id IS NULL THEN RETURN false; END IF;
  IF thread.last_mutation=mutation_id THEN RETURN true; END IF;
  IF thread.revision IS DISTINCT FROM expected_revision OR thread.choice IS DISTINCT FROM 'accepted'
     OR thread.outcome IS NOT NULL OR thread.decision IN ('handled','keep','adjust','retire')
     OR scheduled_day IS NULL OR NOT (scheduled_day=ANY(thread.action_dates))
     OR thread.action_timezone IS NULL OR answer IS NULL OR answer NOT IN ('done','skipped','undo')
     OR scheduled_day>(now() AT TIME ZONE thread.action_timezone)::date
     OR scheduled_day<(thread.choice_at AT TIME ZONE thread.action_timezone)::date THEN
    RETURN false;
  END IF;
  IF answer='undo' THEN
    DELETE FROM public.app_coaching_days WHERE coaching_id=thread.id AND action_date=scheduled_day;
  ELSE
    INSERT INTO public.app_coaching_days (coaching_id,action_date,response)
      VALUES (thread.id,scheduled_day,answer)
      ON CONFLICT (coaching_id,action_date) DO UPDATE SET response=EXCLUDED.response,updated_at=now();
  END IF;
  UPDATE public.app_coaching SET last_mutation=mutation_id WHERE id=thread.id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.record_coaching_day(TEXT,UUID,INTEGER,UUID,DATE,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_coaching_day(TEXT,UUID,INTEGER,UUID,DATE,TEXT) TO service_role;

-- Weekly answers stay on their original row. Photo-only updates never manufacture a reflection.
CREATE OR REPLACE FUNCTION public.link_weekly_coaching() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.week_start IS NULL OR (NEW.reflection IS NULL AND NEW.adherence_score IS NULL
     AND NEW.wins_and_obstacles IS NULL AND NEW.sleep_and_energy IS NULL) THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND ROW(NEW.reflection, NEW.adherence_score, NEW.wins_and_obstacles, NEW.sleep_and_energy)
     IS NOT DISTINCT FROM ROW(OLD.reflection, OLD.adherence_score, OLD.wins_and_obstacles, OLD.sleep_and_energy)
     THEN RETURN NEW; END IF;
  INSERT INTO public.app_coaching(workos_user_id,kind,activity_date,weekly_id)
    VALUES(NEW.workos_user_id,'weekly',NEW.week_start,NEW.id)
    ON CONFLICT (weekly_id) DO UPDATE SET reviewed_at=NULL,
      decision=CASE WHEN app_coaching.experiment IS NOT NULL THEN app_coaching.decision END,
      decision_at=CASE WHEN app_coaching.experiment IS NOT NULL THEN app_coaching.decision_at END;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS coaching_weekly_link ON public.app_weekly_checkins;
CREATE TRIGGER coaching_weekly_link AFTER INSERT OR UPDATE ON public.app_weekly_checkins
  FOR EACH ROW EXECUTE FUNCTION public.link_weekly_coaching();
INSERT INTO public.app_coaching(workos_user_id,kind,activity_date,weekly_id,created_at,updated_at)
  SELECT workos_user_id,'weekly',week_start,id,created_at,updated_at
  FROM public.app_weekly_checkins WHERE week_start IS NOT NULL
    AND (reflection IS NOT NULL OR sleep_and_energy IS NOT NULL OR wins_and_obstacles IS NOT NULL
         OR adherence_score IS NOT NULL)
  ON CONFLICT (weekly_id) DO NOTHING;

CREATE OR REPLACE VIEW public.app_coach_inbox WITH (security_invoker=true) AS
  SELECT c.id,c.workos_user_id,c.kind,c.activity_date,c.subject,c.item_id,c.plan_version,
         c.reason,c.note,c.weekly_id,c.reviewed_at,c.reply,c.replied_at,c.experiment,c.question,
         c.follow_up_date,c.choice,c.choice_note,c.choice_at,c.outcome,c.outcome_note,c.outcome_at,
         c.decision,c.decision_at,c.revision,c.created_at,c.updated_at,
         CASE WHEN c.lesson_shared THEN c.lesson END AS shared_lesson,
         w.reflection,w.adherence_score,w.wins_and_obstacles,w.sleep_and_energy,w.metrics_snapshot,
         c.action_dates,c.action_label,c.action_time,c.action_timezone,c.response_changed,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('action_date',d.action_date,'response',d.response)
                   ORDER BY d.action_date) FROM public.app_coaching_days d WHERE d.coaching_id=c.id),'[]'::jsonb) AS trial_days,
         c.voice_duration_ms
    FROM public.app_coaching c LEFT JOIN public.app_weekly_checkins w
      ON w.id=c.weekly_id AND w.workos_user_id=c.workos_user_id;
REVOKE ALL ON public.app_coach_inbox FROM anon, authenticated;
GRANT SELECT ON public.app_coach_inbox TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_coaching TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- 11. Habit history. Install this transaction independently on existing projects.
BEGIN;
CREATE TABLE IF NOT EXISTS public.app_habits (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  habit_key TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Training','Movement','Recovery','Consistency')),
  started_on DATE NOT NULL,
  removed BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (workos_user_id, habit_key)
);

-- Missing days take no space. An explicit undo must survive a late offline replay.
CREATE TABLE IF NOT EXISTS public.app_habit_days (
  habit_id BIGINT NOT NULL REFERENCES public.app_habits(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  stamp BIGINT NOT NULL CHECK (stamp >= 0),
  revision BIGSERIAL NOT NULL,
  PRIMARY KEY (habit_id,day,kind),
  CHECK ((kind='day' AND value IN ('done','undone')) OR
         (kind='review' AND extract(isodow FROM day)=1 AND value IN ('worked','timing','simplify','clear')))
);
CREATE INDEX IF NOT EXISTS ix_habit_days_revision ON public.app_habit_days(habit_id,revision);
ALTER TABLE public.app_habits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_habit_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_habits, public.app_habit_days FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_habits, public.app_habit_days TO service_role;
GRANT USAGE ON SEQUENCE public.app_habits_id_seq, public.app_habit_days_revision_seq TO service_role;

CREATE OR REPLACE FUNCTION public.sync_habits(
  owner_id TEXT, registrations JSONB, edits JSONB, after_revision BIGINT
) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  catalog JSONB;
  result JSONB;
BEGIN
  -- Order revision allocation and commits for this member, not for the whole table.
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=owner_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown member'; END IF;

  INSERT INTO public.app_habits AS h (workos_user_id,habit_key,title,category,started_on,removed)
    SELECT owner_id,r.key,CASE WHEN r.removed THEN '' ELSE r.title END,r.category,r.started_on,r.removed
    FROM jsonb_to_recordset(registrations) r(key TEXT,title TEXT,category TEXT,started_on DATE,removed BOOLEAN)
  ON CONFLICT (workos_user_id,habit_key) DO UPDATE SET
    started_on=least(h.started_on,excluded.started_on),
    removed=excluded.removed,
    title=CASE WHEN excluded.removed OR h.habit_key LIKE 'coach:%' THEN excluded.title ELSE h.title END
  WHERE NOT h.removed AND (excluded.removed OR excluded.started_on<h.started_on
    OR (h.habit_key LIKE 'coach:%' AND h.title<>excluded.title));

  -- A check-in also registers its habit. Only an explicit edit may rename it.
  UPDATE public.app_habits h SET title=r.title, category=r.category
    FROM jsonb_to_recordset(registrations) r(key TEXT,title TEXT,category TEXT,edit BOOLEAN)
    WHERE r.edit AND h.workos_user_id=owner_id AND h.habit_key=r.key
      AND NOT h.removed AND h.habit_key NOT LIKE 'coach:%'
      AND (h.title,h.category) IS DISTINCT FROM (r.title,r.category);

  IF EXISTS (SELECT FROM jsonb_array_elements(edits) e
             WHERE NOT EXISTS (SELECT FROM public.app_habits h
                               WHERE h.workos_user_id=owner_id AND h.habit_key=e->>'key')) THEN
    RAISE EXCEPTION 'Unregistered habit';
  END IF;

  INSERT INTO public.app_habit_days AS d (habit_id,day,kind,value,stamp)
    SELECT h.id,e.day,e.kind,e.value,e.stamp
    FROM jsonb_to_recordset(edits) e(key TEXT,day DATE,kind TEXT,value TEXT,stamp BIGINT)
    JOIN public.app_habits h ON h.workos_user_id=owner_id AND h.habit_key=e.key
    WHERE NOT h.removed
  ON CONFLICT (habit_id,day,kind) DO UPDATE SET
    value=excluded.value,stamp=excluded.stamp,revision=excluded.revision
  WHERE excluded.stamp>d.stamp;

  SELECT coalesce(jsonb_agg(jsonb_build_object('key',habit_key,'title',title,'category',category,
        'started_on',started_on,'removed',removed) ORDER BY id),'[]'::jsonb)
    INTO catalog FROM public.app_habits WHERE workos_user_id=owner_id;

  -- Echo the winner of every submitted edit, even outside this page. Only the page moves the cursor.
  WITH page AS (
    SELECT h.habit_key AS key,d.day,d.kind,d.value,d.stamp,d.revision
      FROM public.app_habits h JOIN public.app_habit_days d ON d.habit_id=h.id
      WHERE h.workos_user_id=owner_id AND d.revision>after_revision AND NOT h.removed
      ORDER BY d.revision LIMIT 500
  ), changes AS (
    SELECT * FROM page
    UNION ALL
    SELECT h.habit_key,d.day,d.kind,d.value,d.stamp,d.revision
      FROM jsonb_to_recordset(edits) e(key TEXT,day DATE,kind TEXT)
      JOIN public.app_habits h ON h.workos_user_id=owner_id AND h.habit_key=e.key
      JOIN public.app_habit_days d ON d.habit_id=h.id AND d.day=e.day AND d.kind=e.kind
      WHERE NOT h.removed AND NOT EXISTS (SELECT FROM page p WHERE p.key=e.key AND p.day=e.day AND p.kind=e.kind)
  )
  SELECT jsonb_build_object(
    'habits',catalog,
    'entries',coalesce(jsonb_agg(to_jsonb(changes)-'revision'),'[]'::jsonb),
    'cursor',coalesce((SELECT max(revision) FROM page),after_revision),
    'more',(SELECT count(*) FROM page)=500,
    'accepted',jsonb_array_length(registrations)+jsonb_array_length(edits)
  ) INTO result FROM changes;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_habits(TEXT,JSONB,JSONB,BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_habits(TEXT,JSONB,JSONB,BIGINT) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- 12. Coach workspace. Additive; installed readers still use app_clients and app_client_telemetry.
BEGIN;
ALTER TABLE public.app_clients ADD COLUMN IF NOT EXISTS target_weight_origin TEXT
  CHECK(target_weight_origin IN ('member','coach'));
CREATE TABLE IF NOT EXISTS public.app_programme_releases (
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  operation_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  selected TEXT[] NOT NULL,
  effective_on DATE NOT NULL,
  time_zone TEXT,
  published_at TIMESTAMPTZ NOT NULL,
  receipt JSONB NOT NULL,
  revision BIGSERIAL NOT NULL,
  PRIMARY KEY (workos_user_id,operation_key)
);
CREATE INDEX IF NOT EXISTS ix_app_releases_revision ON public.app_programme_releases(workos_user_id,revision);
CREATE INDEX IF NOT EXISTS ix_app_releases_effective
  ON public.app_programme_releases(workos_user_id,effective_on DESC,published_at DESC);
ALTER TABLE public.app_programme_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_programme_releases FROM anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.app_programme_releases TO service_role;
GRANT USAGE ON SEQUENCE public.app_programme_releases_revision_seq TO service_role;

CREATE OR REPLACE FUNCTION public.publish_coach_programme(
  owner_id TEXT, operation_key TEXT, request_hash TEXT, expected_updated_at TIMESTAMPTZ,
  changes JSONB, selected TEXT[], effective_on DATE, time_zone TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE
  client public.app_clients%ROWTYPE;
  prior public.app_programme_releases%ROWTYPE;
  result JSONB;
BEGIN
  SELECT * INTO client FROM public.app_clients WHERE workos_user_id=owner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown programme owner'; END IF;
  SELECT r.* INTO prior FROM public.app_programme_releases r
    WHERE r.workos_user_id=owner_id AND r.operation_key=publish_coach_programme.operation_key;
  IF FOUND THEN
    IF prior.request_hash IS DISTINCT FROM request_hash THEN RAISE EXCEPTION 'Operation key reused'; END IF;
    RETURN prior.receipt;
  END IF;
  IF client.updated_at IS DISTINCT FROM expected_updated_at THEN RETURN NULL; END IF;
  IF selected IS NULL OR cardinality(selected)=0 OR NOT selected <@ ARRAY['calendar','targets','guidance','habits','workouts']
      OR length(operation_key) NOT BETWEEN 1 AND 160 OR request_hash !~ '^[0-9a-f]{64}$'
      OR jsonb_typeof(changes) IS DISTINCT FROM 'object'
      OR NOT (changes ? 'crm_client_id') OR (changes ? 'plan_json' AND jsonb_typeof(changes->'plan_json')<>'object')
      OR changes - ARRAY['calorie_target','protein_target','step_target','target_weight_kg','plan_json',
                          'plan_ready','crm_client_id','updated_at'] <> '{}'::jsonb
      OR (NOT 'targets'=ANY(selected) AND changes ?| ARRAY['calorie_target','protein_target','step_target','target_weight_kg'])
      OR (time_zone IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=time_zone))
    THEN RAISE EXCEPTION 'Invalid programme command'; END IF;
  UPDATE public.app_clients AS c SET
    calorie_target=CASE WHEN changes ? 'calorie_target' THEN (changes->>'calorie_target')::INTEGER ELSE c.calorie_target END,
    protein_target=CASE WHEN changes ? 'protein_target' THEN (changes->>'protein_target')::INTEGER ELSE c.protein_target END,
    step_target=CASE WHEN changes ? 'step_target' THEN (changes->>'step_target')::INTEGER ELSE c.step_target END,
    target_weight_kg=CASE WHEN changes ? 'target_weight_kg' THEN (changes->>'target_weight_kg')::NUMERIC ELSE c.target_weight_kg END,
    target_weight_origin=CASE WHEN changes ? 'target_weight_kg' THEN 'coach' ELSE c.target_weight_origin END,
    plan_json=CASE WHEN changes ? 'plan_json' THEN changes->'plan_json' ELSE c.plan_json END,
    plan_ready=COALESCE((changes->>'plan_ready')::BOOLEAN,c.plan_ready),
    crm_client_id=(changes->>'crm_client_id')::INTEGER,updated_at=clock_timestamp()
    WHERE c.workos_user_id=owner_id RETURNING * INTO client;
  result := jsonb_build_object('workos_user_id',owner_id,'updated_at',client.updated_at,
    'calorie_target',client.calorie_target,'protein_target',client.protein_target,
    'step_target',client.step_target,'target_weight_kg',client.target_weight_kg,
    'target_weight_origin',client.target_weight_origin,'plan_json',client.plan_json);
  INSERT INTO public.app_programme_releases(workos_user_id,operation_key,request_hash,selected,
    effective_on,time_zone,published_at,receipt) VALUES
    (owner_id,operation_key,request_hash,selected,effective_on,time_zone,client.updated_at,result);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.publish_coach_programme(TEXT,TEXT,TEXT,TIMESTAMPTZ,JSONB,TEXT[],DATE,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_coach_programme(TEXT,TEXT,TEXT,TIMESTAMPTZ,JSONB,TEXT[],DATE,TEXT)
  TO service_role;

-- Keep the latest revision of each observation, independently of the rolling backup window.
CREATE TABLE IF NOT EXISTS public.app_coach_activity (
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  stream TEXT NOT NULL CHECK(stream IN ('workouts','nutrition','measurements','steps')),
  entity_key TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL,
  revision BIGSERIAL NOT NULL,
  PRIMARY KEY(workos_user_id,stream,entity_key)
);
CREATE INDEX IF NOT EXISTS ix_coach_activity_changes ON public.app_coach_activity(workos_user_id,revision);
ALTER TABLE public.app_coach_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_coach_activity FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.app_coach_activity TO service_role;
GRANT USAGE ON SEQUENCE public.app_coach_activity_revision_seq TO service_role;

CREATE OR REPLACE FUNCTION public.project_coach_activity(t public.app_client_telemetry)
RETURNS VOID LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  -- Allocation and commit order are serialized per owner, including explicit removals.
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=t.workos_user_id FOR NO KEY UPDATE;
  WITH inputs AS (
    SELECT 'workouts' AS stream, lower(w->>'id') AS key, w AS entry,
      ARRAY['id','dayKey','date','name','routineTemplateId','coachPlanVersion','sets','duration_min','volume','unit','prs'] AS fields
      FROM jsonb_array_elements(t.workouts_json) w
    UNION ALL
    SELECT 'nutrition', n->>'dayKey', n,
      ARRAY['dayKey','entriesCount','calories','protein','offplanMeals','loggedMealIDs','swappedMealIDs','mealEvidence']
      FROM jsonb_array_elements(t.nutrition_days_json) n
    UNION ALL
    SELECT 'measurements', lower(m->>'id'), m, ARRAY['id','dayKey','date','metric','value','weight_kg','unit']
      FROM jsonb_array_elements(t.measurements_json) m
    UNION ALL
    SELECT 'steps', t.summary_json->>'day_key',t.summary_json,ARRAY['day_key','steps_today']
      WHERE t.summary_json ? 'steps_today'
  ), projected AS (
    SELECT DISTINCT ON (stream,key) stream,key,
      (SELECT jsonb_object_agg(f,entry->f) FROM unnest(fields) f WHERE entry ? f) AS body
    FROM inputs WHERE length(key) BETWEEN 1 AND 120 AND jsonb_typeof(entry)='object'
      AND coalesce(entry->>'dayKey',entry->>'day_key',entry->>'date') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
    ORDER BY stream,key
  )
  INSERT INTO public.app_coach_activity AS a(workos_user_id,stream,entity_key,observed_at,payload)
    SELECT t.workos_user_id,p.stream,p.key,t.updated_at,p.body FROM projected p
    WHERE NOT EXISTS (SELECT FROM public.app_coach_activity prior WHERE prior.workos_user_id=t.workos_user_id
      AND prior.stream=p.stream AND prior.entity_key=p.key AND prior.payload=p.body)
    ON CONFLICT(workos_user_id,stream,entity_key) DO UPDATE SET
      observed_at=excluded.observed_at,payload=excluded.payload,revision=excluded.revision
    WHERE excluded.observed_at>=a.observed_at AND NOT (a.payload @> '{"removed":true}');
END;
$$;
REVOKE ALL ON FUNCTION public.project_coach_activity(public.app_client_telemetry) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.project_coach_activity(public.app_client_telemetry) TO service_role;

CREATE OR REPLACE FUNCTION public.capture_coach_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  IF TG_OP='INSERT' OR ROW(NEW.workouts_json,NEW.measurements_json,NEW.nutrition_days_json,NEW.summary_json)
     IS DISTINCT FROM ROW(OLD.workouts_json,OLD.measurements_json,OLD.nutrition_days_json,OLD.summary_json) THEN
    PERFORM public.project_coach_activity(NEW);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS capture_coach_activity ON public.app_client_telemetry;
CREATE TRIGGER capture_coach_activity AFTER INSERT OR UPDATE ON public.app_client_telemetry
  FOR EACH ROW EXECUTE FUNCTION public.capture_coach_activity();

CREATE OR REPLACE FUNCTION public.capture_activity_removal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE
  source TEXT := CASE WHEN NEW.event_name='workout.deleted' THEN 'workouts' ELSE 'measurements' END;
BEGIN
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=NEW.workos_user_id FOR NO KEY UPDATE;
  INSERT INTO public.app_coach_activity AS a(workos_user_id,stream,entity_key,observed_at,payload)
    VALUES(NEW.workos_user_id,source,lower(NEW.entity_id),clock_timestamp(),
      jsonb_build_object('id',NEW.entity_id,'removed',true,'dayKey',coalesce(NEW.payload->>'dayKey',NEW.client_ts::date::text)))
    ON CONFLICT(workos_user_id,stream,entity_key) DO UPDATE SET
      observed_at=excluded.observed_at,revision=excluded.revision,
      payload=excluded.payload || jsonb_build_object('dayKey',coalesce(a.payload->>'dayKey',excluded.payload->>'dayKey'));
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS capture_activity_removal ON public.app_events;
CREATE TRIGGER capture_activity_removal AFTER INSERT ON public.app_events FOR EACH ROW
  WHEN (NEW.event_name IN ('workout.deleted','measurement.deleted') AND length(NEW.entity_id) BETWEEN 1 AND 120)
  EXECUTE FUNCTION public.capture_activity_removal();

-- Backfill only the current observed window. Absent history is unknown.
SELECT public.project_coach_activity(t) FROM public.app_client_telemetry t;

-- Row counts and max(updated_at) cannot identify a hard deletion. Invalidate only the
-- affected owner's source in the same transaction; the reader still verifies the full page.
CREATE TABLE IF NOT EXISTS public.app_coach_watermarks (
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  stream TEXT NOT NULL,
  revision BIGINT NOT NULL CHECK(revision>0),
  PRIMARY KEY(workos_user_id,stream)
);
ALTER TABLE public.app_coach_watermarks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_coach_watermarks FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.app_coach_watermarks TO service_role;
INSERT INTO public.app_coach_watermarks(workos_user_id,stream,revision)
  SELECT c.workos_user_id,s,1 FROM public.app_clients c CROSS JOIN
    unnest(ARRAY['telemetry','reports','weekly_photos','weights','photo_events','coaching']) s
  ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.touch_coach_stream() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE
  owner_id TEXT;
  source TEXT := TG_ARGV[0];
BEGIN
  IF TG_OP='DELETE' THEN owner_id := OLD.workos_user_id; ELSE owner_id := NEW.workos_user_id; END IF;
  IF TG_OP='UPDATE' AND OLD.workos_user_id IS DISTINCT FROM NEW.workos_user_id THEN
    RAISE EXCEPTION 'Changing the owner of a member record is not supported';
  END IF;
  IF source='photo_events' THEN
    IF TG_OP='DELETE' AND OLD.event_name NOT IN ('progress_photo.added','progress_photo.deleted') THEN RETURN NULL; END IF;
    IF TG_OP='INSERT' AND NEW.event_name NOT IN ('progress_photo.added','progress_photo.deleted') THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO public.app_coach_watermarks AS w(workos_user_id,stream,revision)
    SELECT owner_id,source,1 FROM public.app_clients c WHERE c.workos_user_id=owner_id
    ON CONFLICT(workos_user_id,stream) DO UPDATE SET revision=w.revision+1;
  RETURN NULL;
END;
$$;
DO $$
DECLARE
  entry RECORD;
BEGIN
  FOR entry IN SELECT * FROM (VALUES ('app_client_telemetry','telemetry'),('app_blood_reports','reports'),
      ('app_weekly_checkins','weekly_photos'),('checkins','weights'),('app_events','photo_events'),
      ('app_coaching','coaching')) AS sources(name,stream) LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS touch_coach_stream ON public.%I',entry.name);
    EXECUTE format('CREATE TRIGGER touch_coach_stream AFTER INSERT OR UPDATE OR DELETE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.touch_coach_stream(%L)',entry.name,entry.stream);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.coach_deltas(cursors JSONB)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public AS $$
DECLARE result JSONB;
BEGIN
  IF jsonb_typeof(cursors) IS DISTINCT FROM 'array' OR jsonb_array_length(cursors)>40
    THEN RAISE EXCEPTION 'Supply at most 40 owner cursors'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'owner',c.workos_user_id,
    'watermarks',coalesce((SELECT jsonb_object_agg(w.stream,w.revision)
      FROM public.app_coach_watermarks w WHERE w.workos_user_id=c.workos_user_id),'{}'::jsonb),
    'releases',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.revision) FROM (
      SELECT r.revision,r.operation_key,r.request_hash,r.selected,r.effective_on,r.time_zone,r.published_at,r.receipt
      FROM public.app_programme_releases r WHERE r.workos_user_id=c.workos_user_id AND r.revision>q.releases
      ORDER BY r.revision LIMIT 1) f),'[]'::jsonb),
    'activity',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.revision) FROM (
      SELECT a.revision,a.stream,a.observed_at,a.payload FROM public.app_coach_activity a
      WHERE a.workos_user_id=c.workos_user_id AND a.revision>q.activity
      ORDER BY a.revision LIMIT 250) f),'[]'::jsonb),
    'removed',coalesce((SELECT jsonb_agg(h.habit_key) FROM public.app_habits h
      WHERE h.workos_user_id=c.workos_user_id AND h.habit_key LIKE 'coach:%' AND h.removed),'[]'::jsonb),
    'habits',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.revision) FROM (
      SELECT h.habit_key,d.day,d.kind,d.value,d.stamp,d.revision FROM public.app_habits h
      JOIN public.app_habit_days d ON d.habit_id=h.id
      WHERE h.workos_user_id=c.workos_user_id AND h.habit_key LIKE 'coach:%' AND NOT h.removed
        AND d.revision>q.habits ORDER BY d.revision LIMIT 500) f),'[]'::jsonb)
  )), '[]'::jsonb) INTO result
  FROM jsonb_to_recordset(cursors) q(owner TEXT,activity BIGINT,habits BIGINT,releases BIGINT)
  JOIN public.app_clients c ON c.workos_user_id=q.owner;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.coach_deltas(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coach_deltas(JSONB) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- 13. Private food library. Install as a separate transaction after app_clients.
BEGIN;
CREATE TABLE IF NOT EXISTS public.app_food_library (
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('food', 'recipe')),
  item_id TEXT NOT NULL CHECK (length(item_id) BETWEEN 1 AND 70),
  stamp BIGINT NOT NULL CHECK (stamp > 0),
  payload JSONB NOT NULL CHECK (
    jsonb_typeof(payload) = 'object' AND payload ? 'id' AND payload->>'id' = item_id
  ),
  revision BIGSERIAL NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workos_user_id, kind, item_id)
);
CREATE INDEX IF NOT EXISTS ix_food_library_changes ON public.app_food_library(workos_user_id, revision);
ALTER TABLE public.app_food_library ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_food_library FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.app_food_library TO service_role;
GRANT USAGE ON SEQUENCE public.app_food_library_revision_seq TO service_role;

CREATE OR REPLACE FUNCTION public.sync_food_library(owner_id TEXT, changes JSONB, after_revision BIGINT)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE result JSONB;
BEGIN
  IF jsonb_typeof(changes) IS DISTINCT FROM 'array' OR jsonb_array_length(changes) > 8
     OR after_revision IS NULL OR after_revision < 0 THEN RAISE EXCEPTION 'Invalid library batch'; END IF;
  -- Allocate revisions in commit order for this member, including simultaneous WebKit saves.
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=owner_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown member'; END IF;

  INSERT INTO public.app_food_library AS f (workos_user_id,kind,item_id,stamp,payload)
    SELECT owner_id,c.kind,c.value->>'id',c.stamp,c.value
    FROM jsonb_to_recordset(changes) c(kind TEXT,stamp BIGINT,value JSONB)
  ON CONFLICT (workos_user_id,kind,item_id) DO UPDATE SET
    stamp=excluded.stamp, payload=excluded.payload, revision=excluded.revision, updated_at=now()
    WHERE excluded.stamp > f.stamp;

  -- Return each write's winner even on retry or conflict. Only the sequential page advances the cursor.
  WITH page AS (
    SELECT revision FROM public.app_food_library WHERE workos_user_id=owner_id
      AND revision>after_revision ORDER BY revision LIMIT 8
  ), winners AS (
    SELECT f.revision FROM jsonb_to_recordset(changes) c(kind TEXT,value JSONB)
      JOIN public.app_food_library f ON f.workos_user_id=owner_id AND f.kind=c.kind AND f.item_id=c.value->>'id'
  )
  SELECT jsonb_build_object(
    'items',coalesce(jsonb_agg(jsonb_build_object('kind',f.kind,'stamp',f.stamp,'value',f.payload)
      ORDER BY f.revision), '[]'::jsonb),
    'cursor',coalesce((SELECT max(revision) FROM page),after_revision),
    'more',(SELECT count(*) FROM page)=8
  ) INTO result FROM public.app_food_library f
    WHERE f.workos_user_id=owner_id AND f.revision IN (SELECT revision FROM page UNION SELECT revision FROM winners);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_food_library(TEXT,JSONB,BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_food_library(TEXT,JSONB,BIGINT) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- 14. Food resolution. Install this transaction separately after app_clients.
BEGIN;
CREATE TABLE IF NOT EXISTS public.food_publications (
  revision BIGINT PRIMARY KEY CHECK (revision > 0),
  food_id TEXT NOT NULL CHECK (length(food_id) BETWEEN 1 AND 70),
  profile JSONB,
  identities TEXT[] NOT NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (profile IS NULL OR (jsonb_typeof(profile)='object' AND profile ? 'id'
    AND profile->>'id'=food_id AND profile ? 'catalog' AND NOT profile ? 'discovery'))
);
CREATE TABLE IF NOT EXISTS public.food_profiles (
  food_id TEXT PRIMARY KEY,
  revision BIGINT NOT NULL REFERENCES public.food_publications(revision),
  profile JSONB NOT NULL,
  identities TEXT[] NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_food_profile_identities ON public.food_profiles USING gin (identities);
CREATE TABLE IF NOT EXISTS public.app_food_requests (
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  permission_id UUID,
  provider TEXT,
  publication_revision BIGINT NOT NULL CHECK (publication_revision >= 0),
  products JSONB NOT NULL CHECK (jsonb_typeof(products)='array' AND jsonb_array_length(products) BETWEEN 1 AND 40),
  results JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workos_user_id, request_id)
);
CREATE INDEX IF NOT EXISTS ix_food_request_age ON public.app_food_requests (created_at);
CREATE UNIQUE INDEX IF NOT EXISTS ix_food_permission_once ON public.app_food_requests(workos_user_id,permission_id)
  WHERE permission_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS public.app_food_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  identity_key TEXT NOT NULL,
  product JSONB NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  use_web BOOLEAN NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','rejected','failed')),
  lease UUID,
  answer JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now()+interval '10 minutes'
);
CREATE INDEX IF NOT EXISTS ix_food_job_identity ON public.app_food_jobs(workos_user_id,identity_key,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ix_food_job_active ON public.app_food_jobs(workos_user_id,identity_key)
  WHERE state IN ('queued','running');
CREATE INDEX IF NOT EXISTS ix_food_job_queue ON public.app_food_jobs(created_at) WHERE state='queued';
CREATE INDEX IF NOT EXISTS ix_food_job_budget ON public.app_food_jobs(workos_user_id,started_at);
CREATE TABLE IF NOT EXISTS public.food_lookup_usage (
  usage_day DATE PRIMARY KEY,
  reserved BIGINT NOT NULL CHECK (reserved >= 0)
);
ALTER TABLE public.food_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_food_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_food_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_lookup_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.food_publications, public.food_profiles, public.app_food_requests,
  public.app_food_jobs, public.food_lookup_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.food_publications TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.food_profiles, public.app_food_requests, public.app_food_jobs TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.food_lookup_usage TO service_role;

CREATE OR REPLACE FUNCTION public.publish_food_changes(changes JSONB)
RETURNS BIGINT LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE head BIGINT; change RECORD; prior public.food_profiles%ROWTYPE;
BEGIN
  -- Allocate revisions in commit order, including alias-only changes and tombstones.
  PERFORM pg_advisory_xact_lock(14001);
  SELECT coalesce(max(revision),0) INTO head FROM public.food_publications;
  FOR change IN SELECT * FROM jsonb_to_recordset(changes) c(id TEXT,profile JSONB,identities TEXT[]) LOOP
    SELECT * INTO prior FROM public.food_profiles WHERE food_id=change.id;
    IF change.profile IS NOT DISTINCT FROM prior.profile AND
       (change.profile IS NULL OR change.identities=prior.identities) THEN CONTINUE; END IF;
    head := head+1;
    INSERT INTO public.food_publications(revision,food_id,profile,identities)
      VALUES(head,change.id,change.profile,change.identities);
    IF change.profile IS NULL THEN
      DELETE FROM public.food_profiles WHERE food_id=change.id;
    ELSE
      INSERT INTO public.food_profiles(food_id,revision,profile,identities)
        VALUES(change.id,head,change.profile,change.identities)
      ON CONFLICT (food_id) DO UPDATE SET
        revision=excluded.revision,profile=excluded.profile,identities=excluded.identities;
    END IF;
  END LOOP;
  RETURN head;
END;
$$;

CREATE OR REPLACE FUNCTION public.food_catalog_snapshot()
RETURNS JSONB LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT jsonb_build_object('revision',coalesce((SELECT max(revision) FROM public.food_publications),0),
    'profiles',coalesce(jsonb_agg(profile ORDER BY food_id),'[]'::jsonb)) FROM public.food_profiles;
$$;

CREATE OR REPLACE FUNCTION public.food_resolution_status(owner_id TEXT,batch_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT jsonb_build_object('requestId',r.request_id,'provider',r.provider,
    'revision',r.publication_revision,
    'items',(SELECT jsonb_agg(
      CASE WHEN NOT (line ? 'job') THEN line
      ELSE jsonb_build_object('key',line->>'key') || CASE
        WHEN job.state='rejected' THEN '{"status":"not_found"}'::jsonb
        WHEN job.id IS NULL OR job.expires_at<=now() OR job.state='failed' THEN '{"status":"unavailable"}'::jsonb
        WHEN job.state='done' THEN job.answer
        ELSE '{"status":"pending"}'::jsonb END END ORDER BY pos)
      FROM jsonb_array_elements(r.results) WITH ORDINALITY AS entries(line,pos)
      LEFT JOIN public.app_food_jobs job ON job.id=(line->>'job')::uuid AND job.workos_user_id=r.workos_user_id))
  FROM public.app_food_requests r WHERE r.workos_user_id=owner_id AND r.request_id=batch_id
    AND r.created_at>now()-interval '24 hours';
$$;

CREATE OR REPLACE FUNCTION public.request_food_resolution(
  owner_id TEXT,batch_id UUID,products JSONB,permission_id UUID,service JSONB
) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE prior public.app_food_requests%ROWTYPE; entry JSONB; results JSONB := '[]';
        answer JSONB; matches JSONB; job public.app_food_jobs%ROWTYPE;
BEGIN
  IF jsonb_typeof(products) IS DISTINCT FROM 'array' OR jsonb_array_length(products) NOT BETWEEN 1 AND 40
    THEN RAISE EXCEPTION 'Invalid lookup'; END IF;
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=owner_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO prior FROM public.app_food_requests WHERE workos_user_id=owner_id AND request_id=batch_id;
  IF FOUND THEN
    IF prior.products<>products OR prior.permission_id IS DISTINCT FROM permission_id OR
       (permission_id IS NOT NULL AND prior.provider IS DISTINCT FROM service->>'name')
      THEN RETURN '{"conflict":true}'; END IF;
    RETURN public.food_resolution_status(owner_id,batch_id);
  END IF;
  IF permission_id IS NOT NULL THEN
    SELECT * INTO prior FROM public.app_food_requests
      WHERE workos_user_id=owner_id AND request_id=request_food_resolution.permission_id AND provider=service->>'name'
        AND created_at>now()-interval '10 minutes';
    IF NOT FOUND OR EXISTS (SELECT 1 FROM public.app_food_requests r WHERE r.workos_user_id=owner_id
        AND r.permission_id=request_food_resolution.permission_id) OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(products) p WHERE NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(prior.products) previous
        CROSS JOIN jsonb_array_elements(prior.results) result
        WHERE p=previous AND result->>'key'=previous->>'key' AND result->>'status'='needs_permission'
      )
    ) THEN RETURN '{"conflict":true}'; END IF;
  END IF;
  UPDATE public.app_food_jobs SET state='failed' WHERE workos_user_id=owner_id
    AND state IN ('queued','running') AND expires_at<=now();
  DELETE FROM public.app_food_requests WHERE workos_user_id=owner_id AND created_at<=now()-interval '24 hours';
  DELETE FROM public.app_food_jobs WHERE workos_user_id=owner_id AND expires_at<now()-interval '1 day';
  PERFORM pg_advisory_xact_lock_shared(14001);
  FOR entry IN SELECT value FROM jsonb_array_elements(products) LOOP
    SELECT jsonb_agg(profile) INTO matches FROM (
      SELECT profile FROM public.food_profiles WHERE identities @> ARRAY[entry->>'identity'] ORDER BY food_id LIMIT 8
    ) candidates;
    SELECT * INTO job FROM public.app_food_jobs WHERE workos_user_id=owner_id AND identity_key=entry->>'identity'
      AND expires_at>now() ORDER BY created_at DESC LIMIT 1;
    IF jsonb_array_length(matches)=1 THEN
      answer := jsonb_build_object('status','matched','food',matches->0);
    ELSIF matches IS NOT NULL THEN
      answer := jsonb_build_object('status','choice','choices',matches);
    ELSIF job.id IS NOT NULL THEN
      answer := jsonb_build_object('job',job.id);
    ELSIF service IS NULL OR ((entry ? 'brand') AND NOT (service->>'web')::boolean) THEN
      answer := '{"status":"not_found"}';
    ELSIF permission_id IS NULL THEN
      answer := '{"status":"needs_permission"}';
    ELSE
      INSERT INTO public.app_food_jobs(workos_user_id,request_id,identity_key,product,provider,model,use_web)
        VALUES(owner_id,batch_id,entry->>'identity',entry-'key'-'identity',service->>'name',service->>'model',
          (entry ? 'brand') AND (service->>'web')::boolean) RETURNING * INTO job;
      answer := jsonb_build_object('job',job.id);
    END IF;
    results := results || jsonb_build_array(jsonb_build_object('key',entry->>'key') || answer);
  END LOOP;
  INSERT INTO public.app_food_requests(workos_user_id,request_id,permission_id,products,provider,results,publication_revision)
    VALUES(owner_id,batch_id,permission_id,products,service->>'name',results,
      coalesce((SELECT max(revision) FROM public.food_publications),0));
  RETURN public.food_resolution_status(owner_id,batch_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_food_job(service JSONB, batch_id UUID, member_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE job public.app_food_jobs%ROWTYPE; today DATE := (now() AT TIME ZONE 'UTC')::date;
        cost BIGINT; used_today BIGINT; used_month BIGINT; prior JSONB;
BEGIN
  IF service IS NULL THEN RETURN NULL; END IF;
  -- Never re-dispatch a running job after a timeout: its charge may already have been accepted.
  SELECT j.* INTO job FROM public.app_food_jobs j JOIN public.app_food_requests r
    ON r.workos_user_id=j.workos_user_id AND r.request_id=j.request_id
    WHERE j.state='queued' AND j.expires_at>now() AND r.permission_id IS NOT NULL
      AND (member_id IS NULL OR j.workos_user_id=member_id) AND (batch_id IS NULL OR j.request_id=batch_id)
      AND r.provider=j.provider AND j.provider=service->>'name' AND j.model=service->>'model'
      AND (NOT j.use_web OR (service->>'web')::boolean)
    ORDER BY j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT jsonb_agg(profile) INTO prior FROM (
    SELECT profile FROM public.food_profiles WHERE identities @> ARRAY[job.identity_key] ORDER BY food_id LIMIT 8
  ) matches;
  IF prior IS NOT NULL THEN
    UPDATE public.app_food_jobs SET state='done',answer=CASE WHEN jsonb_array_length(prior)=1
      THEN jsonb_build_object('status','matched','food',prior->0)
      ELSE jsonb_build_object('status','choice','choices',prior) END WHERE id=job.id;
    RETURN '{"skipped":true}';
  END IF;
  PERFORM pg_advisory_xact_lock(14002);
  cost := coalesce((service->>'reserve')::bigint,1);
  SELECT coalesce(sum(reserved) FILTER (WHERE usage_day=today),0),coalesce(sum(reserved),0)
    INTO used_today,used_month FROM public.food_lookup_usage WHERE usage_day>=date_trunc('month',today)::date;
  IF cost<=0 OR used_today+cost>(service->>'daily')::bigint OR used_month+cost>(service->>'monthly')::bigint
     OR (SELECT count(*) FROM public.app_food_jobs WHERE workos_user_id=job.workos_user_id
         AND started_at >= (today::timestamp AT TIME ZONE 'UTC')) >= (service->>'member')::integer THEN
    UPDATE public.app_food_jobs SET state='failed',expires_at=now()+interval '1 minute' WHERE id=job.id;
    RETURN '{"skipped":true}';
  END IF;
  INSERT INTO public.food_lookup_usage(usage_day,reserved) VALUES(today,cost)
    ON CONFLICT (usage_day) DO UPDATE SET reserved=food_lookup_usage.reserved+excluded.reserved;
  UPDATE public.app_food_jobs SET state='running',lease=gen_random_uuid(),started_at=now(),
    expires_at=now()+interval '45 seconds' WHERE id=job.id RETURNING * INTO job;
  RETURN jsonb_build_object('id',job.id,'lease',job.lease,'product',job.product,'web',job.use_web);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_food_job(job_id UUID, lease_id UUID, answer JSONB)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  IF answer->>'status' NOT IN ('matched','estimate','not_found','unavailable') THEN
    RAISE EXCEPTION 'Invalid lookup result';
  END IF;
  UPDATE public.app_food_jobs SET state=CASE WHEN finish_food_job.answer->>'status'='unavailable' THEN 'failed' ELSE 'done' END,
    answer=finish_food_job.answer,lease=NULL,expires_at=now()+CASE finish_food_job.answer->>'status'
      WHEN 'unavailable' THEN interval '1 minute' WHEN 'not_found' THEN interval '15 minutes'
      WHEN 'estimate' THEN interval '7 days' ELSE interval '30 days' END
    WHERE id=job_id AND state='running' AND lease=lease_id AND expires_at>now();
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_food_discovery(owner_id TEXT,food_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  UPDATE public.app_food_jobs SET state='rejected',expires_at=now()+interval '30 days'
    WHERE id=food_id AND workos_user_id=owner_id AND state IN ('done','rejected')
      AND answer->'food'->>'id'=food_id::text;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.publish_food_changes(JSONB), public.food_catalog_snapshot(), public.food_resolution_status(TEXT,UUID),
  public.request_food_resolution(TEXT,UUID,JSONB,UUID,JSONB), public.claim_food_job(JSONB,UUID,TEXT),
  public.finish_food_job(UUID,UUID,JSONB), public.reject_food_discovery(TEXT,UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_food_changes(JSONB), public.food_catalog_snapshot(), public.food_resolution_status(TEXT,UUID),
  public.request_food_resolution(TEXT,UUID,JSONB,UUID,JSONB), public.claim_food_job(JSONB,UUID,TEXT),
  public.finish_food_job(UUID,UUID,JSONB), public.reject_food_discovery(TEXT,UUID) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- 15. Reusable package data. Install separately after section 14.
BEGIN;
CREATE TABLE IF NOT EXISTS public.food_package_facts (
  identity_key TEXT PRIMARY KEY,
  source_host TEXT NOT NULL,
  facts JSONB NOT NULL CHECK (
    jsonb_typeof(facts)='object' AND facts ?& ARRAY['pack','nutrients','url','checkedAt']
    AND facts - ARRAY['pack','nutrients','url','checkedAt'] = '{}'::jsonb
  ),
  expires_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE public.food_package_facts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.food_package_facts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.food_package_facts TO service_role;
ALTER TABLE public.app_food_jobs ADD COLUMN IF NOT EXISTS package_domains JSONB;
ALTER TABLE public.app_food_jobs ADD COLUMN IF NOT EXISTS package_leader UUID;
ALTER TABLE public.app_food_jobs ADD COLUMN IF NOT EXISTS photo_reserved BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS ix_food_package_work ON public.app_food_jobs(identity_key)
  WHERE package_domains IS NOT NULL AND state IN ('queued','running');
CREATE INDEX IF NOT EXISTS ix_food_package_waiters ON public.app_food_jobs(package_leader)
  WHERE package_leader IS NOT NULL;

-- The section 14 worker contract stays valid. Reserve the optional photo read before sending anything.
CREATE OR REPLACE FUNCTION public.claim_food_job(service JSONB, batch_id UUID, member_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE job public.app_food_jobs%ROWTYPE; today DATE := (now() AT TIME ZONE 'UTC')::date;
        cost BIGINT; used_today BIGINT; used_month BIGINT; prior JSONB; photos BOOLEAN;
BEGIN
  IF service IS NULL THEN RETURN NULL; END IF;
  SELECT j.* INTO job FROM public.app_food_jobs j JOIN public.app_food_requests r
    ON r.workos_user_id=j.workos_user_id AND r.request_id=j.request_id
    WHERE j.state='queued' AND j.expires_at>now() AND r.permission_id IS NOT NULL
      AND (member_id IS NULL OR j.workos_user_id=member_id) AND (batch_id IS NULL OR j.request_id=batch_id)
      AND r.provider=j.provider AND j.provider=service->>'name' AND j.model=service->>'model'
      AND (NOT j.use_web OR (service->>'web')::boolean)
      AND (j.package_domains IS NULL OR j.package_domains=jsonb_build_object(
        'domains',service->'domains','retailers',coalesce(service->'retailers','[]'::jsonb)))
    ORDER BY j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT jsonb_agg(profile) INTO prior FROM (
    SELECT profile FROM public.food_profiles WHERE identities @> ARRAY[job.identity_key] ORDER BY food_id LIMIT 8
  ) matches;
  IF prior IS NOT NULL THEN
    UPDATE public.app_food_jobs SET state='done',answer=CASE WHEN jsonb_array_length(prior)=1
      THEN jsonb_build_object('status','matched','food',prior->0)
      ELSE jsonb_build_object('status','choice','choices',prior) END WHERE id=job.id;
    RETURN '{"skipped":true}';
  END IF;
  PERFORM pg_advisory_xact_lock(14002);
  photos := job.use_web AND job.provider='openai' AND coalesce(jsonb_array_length(job.package_domains->'retailers'),0)>0;
  cost := coalesce(CASE WHEN job.use_web THEN (service->>'labelReserve')::bigint END,
    (service->>'reserve')::bigint,1);
  SELECT coalesce(sum(reserved) FILTER (WHERE usage_day=today),0),coalesce(sum(reserved),0)
    INTO used_today,used_month FROM public.food_lookup_usage WHERE usage_day>=date_trunc('month',today)::date;
  IF cost<=0 OR (photos AND cost<60000) OR used_today+cost>(service->>'daily')::bigint OR used_month+cost>(service->>'monthly')::bigint
     OR (SELECT count(*)+count(*) FILTER (WHERE photo_reserved) FROM public.app_food_jobs WHERE workos_user_id=job.workos_user_id
         AND started_at >= (today::timestamp AT TIME ZONE 'UTC')) + photos::integer >= (service->>'member')::integer THEN
    UPDATE public.app_food_jobs SET state='failed',expires_at=now()+interval '1 minute' WHERE id=job.id;
    RETURN '{"skipped":true}';
  END IF;
  INSERT INTO public.food_lookup_usage(usage_day,reserved) VALUES(today,cost)
    ON CONFLICT (usage_day) DO UPDATE SET reserved=food_lookup_usage.reserved+excluded.reserved;
  UPDATE public.app_food_jobs SET state='running',lease=gen_random_uuid(),started_at=now(),photo_reserved=photos,
    expires_at=now()+interval '45 seconds' WHERE id=job.id RETURNING * INTO job;
  RETURN jsonb_build_object('id',job.id,'lease',job.lease,'product',job.product,'web',job.use_web,'photos',photos);
END;
$$;

-- Only the verified facts are reusable. Each caller gets their own ID, product spelling and receipt.
CREATE OR REPLACE FUNCTION public.package_answer(job_id UUID, product JSONB, facts JSONB)
RETURNS JSONB LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT jsonb_build_object('status','matched','food',jsonb_build_object(
    'id',job_id,'name',concat_ws(' ',product->>'brand',product->>'product'),
    'category','Discovery','aliases','[]'::jsonb,'source','catalog','unit',product->>'unit',
    'portion',100,'portionLabel','100 '||(product->>'unit'),'nutrients',facts->'nutrients','pack',facts->'pack',
    'discovery',jsonb_build_object('method','sourced','provider','openai','preparation','as-sold',
      'checkedAt',facts->'checkedAt','url',facts->>'url','note',CASE WHEN facts->'pack'->'fromPhoto'='true'::jsonb
        THEN 'Checked against the pack photo and retailer''s nutrition data.' ELSE 'Manufacturer package label.' END)))
$$;

CREATE OR REPLACE FUNCTION public.complete_package_research()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE profile JSONB := NEW.answer->'food'; host TEXT; checked JSONB;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.identity_key,15001));
  host := split_part(profile->'discovery'->>'url','/',3);
  IF NEW.state='done' AND OLD.lease IS NOT NULL AND NEW.use_web AND NEW.provider='openai' AND (NEW.package_domains->'domains') ? host
     AND (NOT ((NEW.package_domains->'retailers') ? host) OR (OLD.photo_reserved AND profile->'pack'->'fromPhoto'='true'::jsonb))
     AND NEW.product->>'preparation'='as-sold' AND NEW.product ? 'brand'
     AND NEW.answer->>'status'='matched' AND profile->'discovery'->>'method'='sourced'
     AND profile->'pack'->>'version'='1' AND profile->'pack'->>'market'=NEW.product->>'market'
     AND profile->>'unit'=NEW.product->>'unit' AND profile->>'name'=concat_ws(' ',NEW.product->>'brand',NEW.product->>'product')
     AND profile->'discovery'->>'url' ~ '^https://[^?#]+$' THEN
    checked := jsonb_build_object('pack',profile->'pack','nutrients',profile->'nutrients',
      'url',profile->'discovery'->>'url','checkedAt',profile->'discovery'->'checkedAt');
    INSERT INTO public.food_package_facts(identity_key,source_host,facts,expires_at)
      VALUES(NEW.identity_key,host,checked,NEW.expires_at)
      ON CONFLICT (identity_key) DO UPDATE SET source_host=excluded.source_host,
        facts=excluded.facts,expires_at=excluded.expires_at;
  END IF;
  UPDATE public.app_food_jobs AS follower SET
    state=CASE WHEN checked IS NOT NULL OR NEW.answer->>'status'='not_found' THEN 'done' ELSE 'failed' END,
    answer=CASE WHEN checked IS NOT NULL THEN public.package_answer(follower.id,follower.product,checked)
      WHEN NEW.answer->>'status'='not_found' THEN '{"status":"not_found"}'::jsonb ELSE '{"status":"unavailable"}'::jsonb END,
    expires_at=NEW.expires_at, package_leader=NULL
    WHERE follower.package_leader=NEW.id AND follower.state='running' AND follower.expires_at>now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS tr_complete_package_research ON public.app_food_jobs;
CREATE TRIGGER tr_complete_package_research AFTER UPDATE OF state ON public.app_food_jobs
  FOR EACH ROW WHEN (OLD.package_domains IS NOT NULL AND OLD.package_leader IS NULL
    AND OLD.state IN ('queued','running') AND NEW.state IN ('done','failed'))
  EXECUTE FUNCTION public.complete_package_research();

CREATE OR REPLACE FUNCTION public.request_package_resolution(
  owner_id TEXT,batch_id UUID,products JSONB,permission_id UUID,service JSONB
) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE response JSONB; lines JSONB; entry JSONB; line JSONB; pos INT; leader UUID; local_id UUID;
        cached public.food_package_facts%ROWTYPE; fresh BOOLEAN;
        policy JSONB := jsonb_build_object('domains',service->'domains','retailers',coalesce(service->'retailers','[]'::jsonb));
BEGIN
  -- Reserve in a consistent order. Jobs and permission checks still belong to the original member RPC.
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=owner_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.app_food_requests WHERE workos_user_id=owner_id AND request_id=batch_id)
      OR service IS NULL OR service->>'name'<>'openai' OR NOT (service ? 'domains') THEN
    RETURN public.request_food_resolution(owner_id,batch_id,products,permission_id,service);
  END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(products)
      WHERE value ? 'brand' AND value->>'preparation'='as-sold' ORDER BY value->>'identity' LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(entry->>'identity',15001));
  END LOOP;
  response := public.request_food_resolution(owner_id,batch_id,products,permission_id,service);
  IF response IS NULL OR response ? 'conflict' THEN RETURN response; END IF;
  SELECT results INTO lines FROM public.app_food_requests WHERE workos_user_id=owner_id AND request_id=batch_id;
  FOR pos IN 0..jsonb_array_length(products)-1 LOOP
    entry := products->pos; line := lines->pos;
    IF NOT entry ? 'brand' OR entry->>'preparation'<>'as-sold' THEN CONTINUE; END IF;
    SELECT EXISTS(SELECT 1 FROM public.app_food_jobs WHERE id=(line->>'job')::uuid AND
      request_id=batch_id AND workos_user_id=owner_id AND state='queued' AND use_web) INTO fresh;
    IF NOT fresh AND coalesce(line->>'status','') NOT IN ('needs_permission','not_found') THEN CONTINUE; END IF;
    SELECT * INTO cached FROM public.food_package_facts WHERE identity_key=entry->>'identity'
      AND expires_at>now() AND (policy->'domains') ? source_host
      AND (NOT ((policy->'retailers') ? source_host) OR facts->'pack'->'fromPhoto'='true'::jsonb);
    IF FOUND THEN
      IF fresh THEN
        local_id := (line->>'job')::uuid;
        UPDATE public.app_food_jobs SET state='done',answer=public.package_answer(local_id,entry,cached.facts),
          expires_at=cached.expires_at WHERE id=local_id;
      ELSE
        local_id := gen_random_uuid();
        INSERT INTO public.app_food_jobs(id,workos_user_id,request_id,identity_key,product,provider,model,use_web,state,answer,expires_at)
          VALUES(local_id,owner_id,batch_id,entry->>'identity',entry-'key'-'identity',service->>'name',
            service->>'model',false,'done',public.package_answer(local_id,entry,cached.facts),cached.expires_at);
        lines := jsonb_set(lines,ARRAY[pos::text],jsonb_build_object('key',entry->>'key','job',local_id));
      END IF;
    ELSIF fresh THEN
      SELECT id INTO leader FROM public.app_food_jobs WHERE identity_key=entry->>'identity'
        AND package_domains=policy AND package_leader IS NULL AND state IN ('queued','running')
        AND expires_at>now() ORDER BY created_at LIMIT 1;
      UPDATE public.app_food_jobs SET package_domains=policy,package_leader=leader,
        state=CASE WHEN leader IS NULL THEN 'queued' ELSE 'running' END,
        expires_at=CASE WHEN leader IS NULL THEN expires_at ELSE now()+interval '45 seconds' END
        WHERE id=(line->>'job')::uuid;
    END IF;
  END LOOP;
  UPDATE public.app_food_requests SET results=lines WHERE workos_user_id=owner_id AND request_id=batch_id;
  RETURN public.food_resolution_status(owner_id,batch_id);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_food_job(JSONB,UUID,TEXT), public.package_answer(UUID,JSONB,JSONB), public.complete_package_research(),
  public.request_package_resolution(TEXT,UUID,JSONB,UUID,JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_food_job(JSONB,UUID,TEXT), public.package_answer(UUID,JSONB,JSONB), public.complete_package_research(),
  public.request_package_resolution(TEXT,UUID,JSONB,UUID,JSONB) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- 16. Reusable generic estimates. Install separately after section 14; independent of package research.
BEGIN;
CREATE TABLE IF NOT EXISTS public.food_generic_estimates (
  identity_hash TEXT PRIMARY KEY CHECK (identity_hash ~ '^[a-f0-9]{64}$'),
  model TEXT NOT NULL CHECK (model ~ '^[A-Za-z0-9_.-]{1,100}$'),
  checked_at BIGINT NOT NULL CHECK (checked_at BETWEEN 1 AND 9007199254740991),
  unit TEXT NOT NULL CHECK (unit IN ('g','ml')),
  calories NUMERIC NOT NULL CHECK (calories BETWEEN 0 AND 950),
  protein NUMERIC NOT NULL CHECK (protein>=0),
  carbs NUMERIC NOT NULL CHECK (carbs>=0),
  fat NUMERIC NOT NULL CHECK (fat>=0),
  CHECK (protein+carbs+fat<=CASE unit WHEN 'g' THEN 102 ELSE 150 END),
  CHECK (abs(calories-4*(protein+carbs)-9*fat)<=greatest(15,calories*.25))
);
ALTER TABLE public.food_generic_estimates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.food_generic_estimates FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.food_generic_estimates TO service_role;

ALTER TABLE public.app_food_jobs ADD COLUMN IF NOT EXISTS generic_leader UUID;
CREATE INDEX IF NOT EXISTS ix_food_generic_work ON public.app_food_jobs(identity_key)
  WHERE provider='openai' AND NOT use_web AND generic_leader IS NULL AND state IN ('queued','running');
CREATE INDEX IF NOT EXISTS ix_food_generic_waiters ON public.app_food_jobs(generic_leader)
  WHERE generic_leader IS NOT NULL;

-- The API computes foodIdentity: market, normalized brand and product, preparation, unit.
-- Store only its digest, never free text from a member or the provider.
CREATE OR REPLACE FUNCTION public.generic_food_hash(identity_key TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=public AS $$
  SELECT CASE WHEN parts->>0='IN' AND parts->>1='' AND length(parts->>2) BETWEEN 1 AND 100
    AND parts->>2 !~ '\m(homemade|personal|recipe|my|by|kcal|calories)\M'
    AND parts->>3 IN ('as-sold','raw','cooked') AND parts->>4 IN ('g','ml')
    THEN encode(sha256(convert_to(identity_key,'UTF8')),'hex') END
  FROM (SELECT identity_key::jsonb AS parts) identity;
$$;

CREATE OR REPLACE FUNCTION public.generic_food_answer(job_id UUID, product JSONB, facts public.food_generic_estimates)
RETURNS JSONB LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=public AS $$
  SELECT jsonb_build_object('status','estimate','food',jsonb_build_object(
    'id',job_id,'name',product->>'product','category','Discovery','aliases','[]'::jsonb,
    'source','catalog','unit',facts.unit,'portion',100,'portionLabel','100 '||facts.unit,
    'nutrients',jsonb_build_object('calories',facts.calories,'protein',facts.protein,'carbs',facts.carbs,'fat',facts.fat),
    'discovery',jsonb_build_object('method','estimate','provider','openai','preparation',product->>'preparation',
      'checkedAt',facts.checked_at,'note','Generic estimate, not a package label. Add any extra oil or ghee separately.')))
$$;

-- Only a successful leased provider job can contribute new facts. Followers never have leases.
CREATE OR REPLACE FUNCTION public.complete_generic_research()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE profile JSONB := NEW.answer->'food'; nutrients JSONB := profile->'nutrients';
        digest TEXT := public.generic_food_hash(NEW.identity_key);
        published BOOLEAN := OLD.state='queued' AND NEW.state='done' AND NEW.answer->>'status' IN ('matched','choice');
        facts public.food_generic_estimates%ROWTYPE;
BEGIN
  IF digest IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.identity_key,16001));
  IF OLD.lease IS NOT NULL AND OLD.started_at IS NOT NULL AND NEW.state='done'
      AND NEW.answer->>'status'='estimate' AND profile->>'id'=NEW.id::text
      AND profile->>'source'='catalog' AND NOT profile ?| ARRAY['catalog','pack']
      AND profile->>'name'=NEW.product->>'product' AND profile->>'unit'=NEW.product->>'unit'
      AND profile->'portion'='100'::jsonb AND profile->'discovery'->>'provider'='openai'
      AND profile->'discovery'->>'method'='estimate' AND NOT (profile->'discovery' ? 'url')
      AND profile->'discovery'->>'preparation'=NEW.product->>'preparation'
      AND jsonb_typeof(profile->'discovery'->'checkedAt')='number'
      AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['calories','protein','carbs','fat']) k
        WHERE jsonb_typeof(nutrients->k) IS DISTINCT FROM 'number') THEN
    INSERT INTO public.food_generic_estimates(identity_hash,model,checked_at,unit,calories,protein,carbs,fat)
      VALUES(digest,NEW.model,(profile->'discovery'->>'checkedAt')::bigint,profile->>'unit',
        (nutrients->>'calories')::numeric,(nutrients->>'protein')::numeric,
        (nutrients->>'carbs')::numeric,(nutrients->>'fat')::numeric)
      ON CONFLICT (identity_hash) DO NOTHING;
    SELECT * INTO STRICT facts FROM public.food_generic_estimates WHERE identity_hash=digest;
  END IF;
  UPDATE public.app_food_jobs AS follower SET
    state=CASE WHEN published OR facts.identity_hash IS NOT NULL OR NEW.answer->>'status'='not_found' THEN 'done' ELSE 'failed' END,
    answer=CASE WHEN published THEN NEW.answer
      WHEN facts.identity_hash IS NOT NULL THEN public.generic_food_answer(follower.id,follower.product,facts)
      WHEN NEW.answer->>'status'='not_found' THEN '{"status":"not_found"}'::jsonb ELSE '{"status":"unavailable"}'::jsonb END,
    expires_at=NEW.expires_at, generic_leader=NULL
    WHERE follower.generic_leader=NEW.id AND follower.state='running' AND follower.expires_at>now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS tr_complete_generic_research ON public.app_food_jobs;
CREATE TRIGGER tr_complete_generic_research AFTER UPDATE OF state ON public.app_food_jobs
  FOR EACH ROW WHEN (OLD.provider='openai' AND NOT OLD.use_web AND NOT (OLD.product ? 'brand')
    AND OLD.generic_leader IS NULL AND OLD.state IN ('queued','running') AND NEW.state IN ('done','failed'))
  EXECUTE FUNCTION public.complete_generic_research();

-- Resolve only remaining misses, after the catalogue, private decisions and single-use consent checks.
-- A queued job cannot be claimed until its receipt commits. Lock in identity order, never during HTTP.
CREATE OR REPLACE FUNCTION public.reuse_generic_estimates()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE entry JSONB; pos INT; line JSONB; digest TEXT; local_id UUID; leader UUID;
        prior public.app_food_jobs%ROWTYPE; facts public.food_generic_estimates%ROWTYPE;
BEGIN
  FOR entry,pos IN SELECT value,ordinality-1 FROM jsonb_array_elements(NEW.products) WITH ORDINALITY
      WHERE NOT value ? 'brand' ORDER BY value->>'identity' LOOP
    line := NEW.results->pos;
    local_id := (line->>'job')::uuid;
    IF local_id IS NOT NULL THEN
      SELECT * INTO STRICT prior FROM public.app_food_jobs WHERE id=local_id AND workos_user_id=NEW.workos_user_id;
      IF prior.state='failed' OR (prior.state='done' AND prior.answer->>'status'='not_found') THEN
        local_id := NULL;
      ELSIF prior.state<>'queued' OR prior.request_id<>NEW.request_id THEN CONTINUE;
      END IF;
    ELSIF line->>'status' NOT IN ('needs_permission','not_found') THEN CONTINUE;
    END IF;
    digest := public.generic_food_hash(entry->>'identity');
    IF digest IS NULL THEN CONTINUE; END IF;
    IF local_id IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(entry->>'identity',16001));
    END IF;
    SELECT * INTO facts FROM public.food_generic_estimates WHERE identity_hash=digest AND unit=entry->>'unit';
    IF FOUND THEN
      IF local_id IS NULL THEN
        local_id := gen_random_uuid();
        INSERT INTO public.app_food_jobs(id,workos_user_id,request_id,identity_key,product,provider,model,use_web,state,answer,expires_at)
          VALUES(local_id,NEW.workos_user_id,NEW.request_id,entry->>'identity',entry-'key'-'identity',
            'openai',facts.model,false,'done',public.generic_food_answer(local_id,entry,facts),now()+interval '7 days');
        NEW.results := jsonb_set(NEW.results,ARRAY[pos::text],jsonb_build_object('key',entry->>'key','job',local_id));
      ELSE
        UPDATE public.app_food_jobs SET state='done',provider='openai',model=facts.model,
          answer=public.generic_food_answer(local_id,entry,facts),expires_at=now()+interval '7 days' WHERE id=local_id;
      END IF;
    ELSIF local_id IS NOT NULL AND NEW.provider='openai' THEN
      SELECT id INTO leader FROM public.app_food_jobs WHERE identity_key=entry->>'identity'
        AND provider='openai' AND NOT use_web AND generic_leader IS NULL AND state IN ('queued','running')
        AND id<>local_id AND expires_at>now() ORDER BY created_at,id LIMIT 1;
      IF FOUND THEN
        UPDATE public.app_food_jobs SET generic_leader=leader,state='running',expires_at=now()+interval '45 seconds'
          WHERE id=local_id;
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS tr_reuse_generic_estimates ON public.app_food_requests;
CREATE TRIGGER tr_reuse_generic_estimates BEFORE INSERT ON public.app_food_requests
  FOR EACH ROW EXECUTE FUNCTION public.reuse_generic_estimates();

-- These synthetic 21 Dec 2026 lookups were already paid for. No package evidence or catalogue publication.
INSERT INTO public.food_generic_estimates(identity_hash,model,checked_at,unit,calories,protein,carbs,fat)
  VALUES(public.generic_food_hash('["IN","","makhana","as-sold","g"]'),'gpt-5.4-mini-2026-03-17',
    1797864104538,'g',347,9.7,76.9,0.1),
    (public.generic_food_hash('["IN","","sourdough bread","as-sold","g"]'),'gpt-5.4-mini-2026-03-17',
    1797874762816,'g',289,9,55,3.3)
  ON CONFLICT (identity_hash) DO NOTHING;

REVOKE ALL ON FUNCTION public.generic_food_hash(TEXT), public.generic_food_answer(UUID,JSONB,public.food_generic_estimates),
  public.complete_generic_research(), public.reuse_generic_estimates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generic_food_hash(TEXT), public.generic_food_answer(UUID,JSONB,public.food_generic_estimates),
  public.complete_generic_research(), public.reuse_generic_estimates() TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- 17. AI meal credits. One account/day limit across devices; provider reservations remain independent.
BEGIN;
CREATE TABLE IF NOT EXISTS public.app_meal_sessions (
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  meal_id UUID NOT NULL,
  usage_day DATE NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  charged BOOLEAN NOT NULL DEFAULT false,
  closed BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (workos_user_id,meal_id)
);
CREATE INDEX IF NOT EXISTS ix_meal_sessions_day ON public.app_meal_sessions(workos_user_id,usage_day);
CREATE TABLE IF NOT EXISTS public.app_meal_turns (
  workos_user_id TEXT NOT NULL,
  meal_id UUID NOT NULL,
  request_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('read','reply','options')),
  fingerprint TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Only positions into the submitted text or validated generic choices, never a transcript.
  receipt JSONB,
  PRIMARY KEY (workos_user_id,request_id),
  FOREIGN KEY (workos_user_id,meal_id) REFERENCES public.app_meal_sessions ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_meal_turns_session ON public.app_meal_turns(workos_user_id,meal_id);
ALTER TABLE public.app_food_requests ADD COLUMN IF NOT EXISTS meal_id UUID;
CREATE INDEX IF NOT EXISTS ix_food_request_meal ON public.app_food_requests(workos_user_id,meal_id) WHERE meal_id IS NOT NULL;
ALTER TABLE public.app_meal_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_meal_turns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_meal_sessions,public.app_meal_turns FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.app_meal_sessions,public.app_meal_turns TO service_role;

CREATE OR REPLACE FUNCTION public.meal_allowance(owner_id TEXT) RETURNS JSONB
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT jsonb_build_object('limit',5,'remaining',greatest(0,5-count(*)),
    'resetAt',(((now() AT TIME ZONE 'Asia/Kolkata')::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata'))
    FROM public.app_meal_sessions
    WHERE workos_user_id=owner_id AND usage_day=(now() AT TIME ZONE 'Asia/Kolkata')::date
      AND (charged OR (NOT closed AND expires_at>now()));
$$;

CREATE OR REPLACE FUNCTION public.claim_meal_turn(
  owner_id TEXT,flow_id UUID,turn_id UUID,operation TEXT,request_hash TEXT,service JSONB
) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE
  prior public.app_meal_turns%ROWTYPE;
  flow public.app_meal_sessions%ROWTYPE;
  today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  budget_day DATE := (now() AT TIME ZONE 'UTC')::date;
  cost BIGINT := (service->>'reserve')::bigint;
  used_today BIGINT; used_month BIGINT;
BEGIN
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=owner_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  DELETE FROM public.app_meal_sessions WHERE workos_user_id=owner_id AND usage_day<today-1;
  SELECT * INTO flow FROM public.app_meal_sessions WHERE workos_user_id=owner_id AND meal_id=flow_id;
  IF operation='close' THEN
    UPDATE public.app_meal_sessions SET closed=true WHERE workos_user_id=owner_id AND meal_id=flow_id;
    RETURN public.meal_allowance(owner_id) || '{"status":"closed"}'::jsonb;
  END IF;
  IF operation NOT IN ('read','reply','options') OR request_hash IS NULL OR turn_id IS NULL
     OR (operation='read') IS DISTINCT FROM (turn_id=flow_id) THEN RETURN '{"status":"conflict"}'; END IF;
  SELECT * INTO prior FROM public.app_meal_turns WHERE workos_user_id=owner_id AND request_id=turn_id;
  IF FOUND THEN
    IF prior.meal_id<>flow_id OR prior.kind<>operation OR prior.fingerprint<>request_hash
      THEN RETURN '{"status":"conflict"}'; END IF;
    IF flow.closed OR flow.expires_at<=now() THEN RETURN '{"status":"expired"}'; END IF;
    RETURN public.meal_allowance(owner_id) || coalesce(prior.receipt,'{"status":"pending"}'::jsonb);
  END IF;
  IF operation='read' THEN
    IF flow.meal_id IS NOT NULL THEN RETURN '{"status":"conflict"}'; END IF;
    IF (public.meal_allowance(owner_id)->>'remaining')::int<1 THEN
      RETURN public.meal_allowance(owner_id) || '{"status":"limit"}'::jsonb;
    END IF;
  ELSIF flow.meal_id IS NULL OR NOT flow.charged OR flow.closed OR flow.expires_at<=now() THEN
    RETURN public.meal_allowance(owner_id) || '{"status":"expired"}'::jsonb;
  ELSIF (SELECT count(*) FROM public.app_meal_turns WHERE workos_user_id=owner_id AND meal_id=flow_id)>=12 THEN
    RETURN public.meal_allowance(owner_id) || '{"status":"context_limit"}'::jsonb;
  END IF;
  -- Share the monetary lock and ledger with food discovery, not its per-lookup counter.
  PERFORM pg_advisory_xact_lock(14002);
  SELECT coalesce(sum(reserved) FILTER (WHERE usage_day=budget_day),0),coalesce(sum(reserved),0)
    INTO used_today,used_month FROM public.food_lookup_usage WHERE usage_day>=date_trunc('month',budget_day)::date;
  IF cost IS NULL OR cost<=0 OR used_today+cost>coalesce((service->>'daily')::bigint,0)
      OR used_month+cost>coalesce((service->>'monthly')::bigint,0) THEN
    RETURN public.meal_allowance(owner_id) || '{"status":"budget"}'::jsonb;
  END IF;
  IF operation='read' THEN
    INSERT INTO public.app_meal_sessions(workos_user_id,meal_id,usage_day,expires_at)
      VALUES(owner_id,flow_id,today,now()+interval '45 seconds');
  END IF;
  INSERT INTO public.app_meal_turns(workos_user_id,meal_id,request_id,kind,fingerprint)
    VALUES(owner_id,flow_id,turn_id,operation,request_hash);
  INSERT INTO public.food_lookup_usage(usage_day,reserved) VALUES(budget_day,cost)
    ON CONFLICT (usage_day) DO UPDATE SET reserved=food_lookup_usage.reserved+excluded.reserved;
  RETURN public.meal_allowance(owner_id) || '{"status":"dispatch"}'::jsonb;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_meal_turn(owner_id TEXT,flow_id UUID,turn_id UUID,answer JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE first_turn BOOLEAN := flow_id=turn_id; accepted BOOLEAN := answer->>'status'='ok';
BEGIN
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=owner_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.app_meal_sessions SET charged=charged OR (first_turn AND accepted),
    closed=first_turn AND NOT accepted, expires_at=now()+interval '30 minutes'
    WHERE workos_user_id=owner_id AND meal_id=flow_id AND NOT closed AND expires_at>now()
      AND EXISTS (SELECT 1 FROM public.app_meal_turns WHERE workos_user_id=owner_id
        AND meal_id=flow_id AND request_id=turn_id AND receipt IS NULL);
  IF NOT FOUND THEN RETURN public.meal_allowance(owner_id) || '{"status":"expired"}'::jsonb; END IF;
  UPDATE public.app_meal_turns SET receipt=answer WHERE workos_user_id=owner_id AND request_id=turn_id;
  RETURN public.meal_allowance(owner_id) || answer;
END;
$$;

-- A paid discovery can only continue an active, already charged meal.
CREATE OR REPLACE FUNCTION public.request_meal_foods(
  owner_id TEXT,flow_id UUID,batch_id UUID,products JSONB,permission_id UUID,service JSONB,packages BOOLEAN
) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE result JSONB;
BEGIN
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=owner_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.app_food_requests r WHERE r.workos_user_id=owner_id
      AND r.request_id IN (batch_id,request_meal_foods.permission_id) AND r.meal_id IS DISTINCT FROM flow_id)
    THEN RETURN '{"conflict":true}'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_meal_sessions
      WHERE workos_user_id=owner_id AND meal_id=flow_id AND charged AND NOT closed AND expires_at>now()) THEN
    IF permission_id IS NOT NULL THEN RETURN '{"conflict":true}'; END IF;
    RETURN public.request_food_resolution(owner_id,batch_id,products,NULL,NULL);
  END IF;
  IF packages THEN
    result := public.request_package_resolution(owner_id,batch_id,products,permission_id,service);
  ELSE
    result := public.request_food_resolution(owner_id,batch_id,products,permission_id,service);
  END IF;
  IF result ? 'conflict' THEN RETURN result; END IF;
  UPDATE public.app_food_requests SET meal_id=flow_id WHERE workos_user_id=owner_id AND request_id=batch_id;
  UPDATE public.app_meal_sessions SET expires_at=now()+interval '30 minutes' WHERE workos_user_id=owner_id AND meal_id=flow_id;
  RETURN result;
END;
$$;

-- The legacy daily lookup guard remains for unlinked requests. For credited
-- sessions it limits the discovery work inside ONE meal, not meals per day.
CREATE OR REPLACE FUNCTION public.claim_food_job(service JSONB, batch_id UUID, member_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE job public.app_food_jobs%ROWTYPE; today DATE := (now() AT TIME ZONE 'UTC')::date;
        cost BIGINT; used_today BIGINT; used_month BIGINT; prior JSONB; photos BOOLEAN; flow UUID; slots BIGINT;
BEGIN
  IF service IS NULL THEN RETURN NULL; END IF;
  SELECT j.* INTO job FROM public.app_food_jobs j JOIN public.app_food_requests r
    ON r.workos_user_id=j.workos_user_id AND r.request_id=j.request_id
    WHERE j.state='queued' AND j.expires_at>now() AND r.permission_id IS NOT NULL
      AND (member_id IS NULL OR j.workos_user_id=member_id) AND (batch_id IS NULL OR j.request_id=batch_id)
      AND r.provider=j.provider AND j.provider=service->>'name' AND j.model=service->>'model'
      AND (NOT j.use_web OR (service->>'web')::boolean)
      AND (j.package_domains IS NULL OR j.package_domains=jsonb_build_object(
        'domains',service->'domains','retailers',coalesce(service->'retailers','[]'::jsonb)))
    ORDER BY j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT jsonb_agg(profile) INTO prior FROM (
    SELECT profile FROM public.food_profiles WHERE identities @> ARRAY[job.identity_key] ORDER BY food_id LIMIT 8
  ) matches;
  IF prior IS NOT NULL THEN
    UPDATE public.app_food_jobs SET state='done',answer=CASE WHEN jsonb_array_length(prior)=1
      THEN jsonb_build_object('status','matched','food',prior->0)
      ELSE jsonb_build_object('status','choice','choices',prior) END WHERE id=job.id;
    RETURN '{"skipped":true}';
  END IF;
  PERFORM pg_advisory_xact_lock(14002);
  photos := job.use_web AND job.provider='openai' AND coalesce(jsonb_array_length(job.package_domains->'retailers'),0)>0;
  cost := coalesce(CASE WHEN job.use_web THEN (service->>'labelReserve')::bigint END,
    (service->>'reserve')::bigint,1);
  SELECT coalesce(sum(reserved) FILTER (WHERE usage_day=today),0),coalesce(sum(reserved),0)
    INTO used_today,used_month FROM public.food_lookup_usage WHERE usage_day>=date_trunc('month',today)::date;
  SELECT meal_id INTO flow FROM public.app_food_requests
    WHERE workos_user_id=job.workos_user_id AND request_id=job.request_id;
  SELECT count(*)+count(*) FILTER (WHERE j.photo_reserved) INTO slots
    FROM public.app_food_jobs j LEFT JOIN public.app_food_requests r
      ON r.workos_user_id=j.workos_user_id AND r.request_id=j.request_id
    WHERE j.workos_user_id=job.workos_user_id AND j.started_at IS NOT NULL
      AND CASE WHEN flow IS NULL THEN j.started_at>=(today::timestamp AT TIME ZONE 'UTC') ELSE r.meal_id=flow END;
  IF cost<=0 OR (photos AND cost<60000) OR used_today+cost>(service->>'daily')::bigint
     OR used_month+cost>(service->>'monthly')::bigint OR slots+photos::integer >= (service->>'member')::integer THEN
    UPDATE public.app_food_jobs SET state='failed',expires_at=now()+interval '1 minute' WHERE id=job.id;
    RETURN '{"skipped":true}';
  END IF;
  INSERT INTO public.food_lookup_usage(usage_day,reserved) VALUES(today,cost)
    ON CONFLICT (usage_day) DO UPDATE SET reserved=food_lookup_usage.reserved+excluded.reserved;
  UPDATE public.app_food_jobs SET state='running',lease=gen_random_uuid(),started_at=now(),photo_reserved=photos,
    expires_at=now()+interval '45 seconds' WHERE id=job.id RETURNING * INTO job;
  RETURN jsonb_build_object('id',job.id,'lease',job.lease,'product',job.product,'web',job.use_web,'photos',photos);
END;
$$;

REVOKE ALL ON FUNCTION public.request_meal_foods(TEXT,UUID,UUID,JSONB,UUID,JSONB,BOOLEAN),
  public.meal_allowance(TEXT),public.claim_meal_turn(TEXT,UUID,UUID,TEXT,TEXT,JSONB),
  public.finish_meal_turn(TEXT,UUID,UUID,JSONB) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.request_meal_foods(TEXT,UUID,UUID,JSONB,UUID,JSONB,BOOLEAN),
  public.meal_allowance(TEXT),public.claim_meal_turn(TEXT,UUID,UUID,TEXT,TEXT,JSONB),
  public.finish_meal_turn(TEXT,UUID,UUID,JSONB) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- 18. Programme notifications. Apply programme-notifications.sql separately after section 12.
-- 19. Private encrypted Luna diagnostics. Apply luna-diagnostics.sql separately after section 17.
-- 20. Private Coach identity shadow. Apply coach-identity.sql separately after backup and restore.
-- 21. Read-only assigned cases. Apply coach-roster-read.sql separately after section 20.
-- 22. Read-only daily observations. Apply coach-daily-read.sql separately after section 21.
-- 23. Optional single-member weight pilot. Apply weight-pilot.sql separately after section 22; no enrollment.
-- 24. Private single-practice Coach store. Apply coach-store.sql separately after a verified restore.
-- 25. Preserve hidden call attachments in backups. Apply coach-transcript-retention.sql once after section 24.
-- 26. Automatic Coach updates. Apply coach-automatic.sql separately after section 25 and a verified restore.
-- 27. Member diary and training history. Apply member-activity.sql separately after section 26 and a verified restore.
-- 28. Coach announcements and private messages. Apply coach-messages.sql once after sections 18 and 27.
-- 31. Coach awards and per-member opening receipts. Apply coach-awards.sql once after section 28.
-- 32. Optional coach award voice notes. Apply coach-award-voice.sql once after sections 10 and 31.
-- 33. Apply member-health.sql and its static health-bites.sql seed together after section 32.
-- 34. Private update conversations. Apply coach-threads.sql once after section 33 and a verified restore.
