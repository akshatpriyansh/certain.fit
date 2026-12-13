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
  adherence_score     INTEGER NOT NULL CHECK (adherence_score BETWEEN 1 AND 10),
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

CREATE UNIQUE INDEX IF NOT EXISTS ux_weekly_checkins_user_week
  ON public.app_weekly_checkins(workos_user_id, week_start)
  WHERE week_start IS NOT NULL;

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
