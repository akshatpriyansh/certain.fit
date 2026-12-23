-- 25. Hiding a call is not erasure. Keep its original available to the private backup.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
DROP TRIGGER original_removed ON certain_crm.client_transcripts;
-- A real transcript or account deletion still runs original_deleted and the case FK.
NOTIFY pgrst,'reload schema';
COMMIT;
