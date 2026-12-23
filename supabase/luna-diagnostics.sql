-- 19. Ephemeral encrypted responses only. No provider prompts, credentials or plaintext logs.
BEGIN;
CREATE SCHEMA IF NOT EXISTS certain_private;
REVOKE ALL ON SCHEMA certain_private FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA certain_private TO service_role;

CREATE TABLE IF NOT EXISTS certain_private.luna_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workos_user_id TEXT NOT NULL REFERENCES public.app_clients(workos_user_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ciphertext TEXT NOT NULL CHECK (octet_length(ciphertext) BETWEEN 128 AND 196608
    AND ciphertext ~ '^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){4}$')
);
CREATE INDEX IF NOT EXISTS ix_luna_responses_time ON certain_private.luna_responses(created_at);
CREATE INDEX IF NOT EXISTS ix_luna_responses_owner ON certain_private.luna_responses(workos_user_id);
ALTER TABLE certain_private.luna_responses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON certain_private.luna_responses FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, DELETE ON certain_private.luna_responses TO service_role;
GRANT SELECT (created_at) ON certain_private.luna_responses TO service_role;

CREATE OR REPLACE FUNCTION public.expire_luna_responses()
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  DELETE FROM certain_private.luna_responses WHERE created_at <= now() - interval '24 hours';
$$;

CREATE OR REPLACE FUNCTION public.record_luna_response(p_owner TEXT, p_job_id UUID, p_ciphertext TEXT)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE member_id TEXT;
BEGIN
  IF (p_owner IS NULL) = (p_job_id IS NULL) THEN RAISE EXCEPTION 'Expected one response owner'; END IF;
  IF p_job_id IS NOT NULL THEN
    SELECT workos_user_id INTO STRICT member_id FROM public.app_food_jobs WHERE id=p_job_id;
  ELSE
    member_id := p_owner;
  END IF;
  PERFORM public.expire_luna_responses();
  INSERT INTO certain_private.luna_responses(workos_user_id,ciphertext) VALUES(member_id,p_ciphertext);
END;
$$;

REVOKE ALL ON FUNCTION public.record_luna_response(TEXT,UUID,TEXT),public.expire_luna_responses()
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_luna_response(TEXT,UUID,TEXT),public.expire_luna_responses()
  TO service_role;

-- PGlite rehearsals have no scheduler. On Supabase, also sweep while the app is idle.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
    PERFORM cron.schedule('certain-luna-expiry', '*/5 * * * *', 'SELECT public.expire_luna_responses()');
  ELSE
    RAISE NOTICE 'No pg_cron: do not enable hosted diagnostics without the expiry job.';
  END IF;
END;
$$;
NOTIFY pgrst, 'reload schema';
COMMIT;
