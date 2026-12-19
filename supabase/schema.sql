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

  DELETE FROM public.app_habit_days d USING public.app_habits h
    WHERE h.workos_user_id=owner_id AND h.removed AND h.id=d.habit_id
      AND EXISTS (SELECT FROM jsonb_array_elements(registrations) r WHERE r->>'key'=h.habit_key);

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
      WHERE h.workos_user_id=owner_id AND d.revision>after_revision
      ORDER BY d.revision LIMIT 500
  ), changes AS (
    SELECT * FROM page
    UNION ALL
    SELECT h.habit_key,d.day,d.kind,d.value,d.stamp,d.revision
      FROM jsonb_to_recordset(edits) e(key TEXT,day DATE,kind TEXT)
      JOIN public.app_habits h ON h.workos_user_id=owner_id AND h.habit_key=e.key
      JOIN public.app_habit_days d ON d.habit_id=h.id AND d.day=e.day AND d.kind=e.kind
      WHERE NOT EXISTS (SELECT FROM page p WHERE p.key=e.key AND p.day=e.day AND p.kind=e.kind)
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
