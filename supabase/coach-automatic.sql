-- 26. A private work list for the Coach service. No background work on member write paths.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = '';

DO $$
BEGIN
  IF EXISTS (SELECT FROM certain_crm.setting_edits) THEN
    RAISE EXCEPTION 'Resolve pre-existing settings drafts before enabling automatic delivery';
  END IF;
END;
$$;

-- The section 24 coach_settings trigger stages only changed keys, with their previous values.
-- AFTER triggers run in name order. A conflict rolls back the case edit and its receipt too.
CREATE FUNCTION certain_crm.deliver_settings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.workos_user_id IS NULL OR NEW.deleted_at IS NOT NULL OR NEW.status='archived' THEN
    RETURN NULL;
  END IF;
  IF ROW(NEW.app_tier,NEW.coach_directive,NEW.weekly_review_date,NEW.weekly_review_weekday)
     IS DISTINCT FROM ROW(OLD.app_tier,OLD.coach_directive,OLD.weekly_review_date,OLD.weekly_review_weekday)
     AND NEW.status='active' THEN
    PERFORM certain_crm.send_settings(NEW.id,NEW.workos_user_id);
  END IF;
  IF (OLD.setup_completed_at IS NULL AND NEW.setup_completed_at IS NOT NULL)
     OR (OLD.coaching_started_at IS NULL AND NEW.coaching_started_at IS NOT NULL) THEN
    UPDATE public.app_clients m SET baseline_completed=true,initial_onboarding_completed=true,
      setup_completed_at=coalesce(m.setup_completed_at,NEW.setup_completed_at::timestamptz,clock_timestamp()),
      crm_client_id=NEW.id,updated_at=clock_timestamp()
    WHERE m.workos_user_id=NEW.workos_user_id AND (m.crm_client_id IS NULL OR m.crm_client_id=NEW.id)
      AND EXISTS (SELECT FROM certain_crm.member_links l
                  WHERE l.client_id=NEW.id AND l.workos_user_id=m.workos_user_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'Member link changed' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER deliver_settings AFTER UPDATE OF app_tier,coach_directive,weekly_review_date,
  weekly_review_weekday,setup_completed_at,coaching_started_at ON certain_crm.clients
  FOR EACH ROW EXECUTE FUNCTION certain_crm.deliver_settings();

-- A verified attachment acknowledges receipt, not clinical approval. Only confirmation
-- status is shared, never results, private notes or OCR text.
CREATE FUNCTION certain_crm.deliver_report() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  rid bigint;
  review certain_crm.blood_reports%ROWTYPE;
  confirmed boolean;
BEGIN
  IF TG_TABLE_NAME='report_links' THEN
    rid:=NEW.report_id;
  ELSE
    rid:=NEW.id;
    IF NOT EXISTS (SELECT FROM certain_crm.report_links WHERE report_id=rid) THEN RETURN NULL; END IF;
  END IF;
  SELECT * INTO STRICT review FROM certain_crm.blood_reports WHERE id=rid;
  confirmed:=review.deleted_at IS NULL AND review.parse_status='confirmed'
    AND review.confirmed_at IS NOT NULL AND jsonb_array_length(review.results_json::jsonb)>0;
  IF review.deleted_at IS NULL AND NOT EXISTS (
    SELECT FROM certain_crm.originals o WHERE o.client_id=review.client_id AND o.kind='reports'
      AND o.storage_name=review.storage_name AND o.sha256=review.sha256 AND o.size_bytes=review.size_bytes
  ) THEN RAISE EXCEPTION 'Unverified original' USING ERRCODE='23514'; END IF;
  UPDATE public.app_blood_reports r SET
    synced_to_crm_at=coalesce(r.synced_to_crm_at,clock_timestamp()),
    confirmed_by_coach=confirmed,confirmed_at=CASE WHEN confirmed THEN review.confirmed_at::timestamptz END
    FROM certain_crm.report_links f JOIN certain_crm.member_links l USING(workos_user_id)
    WHERE f.report_id=rid AND f.cloud_id=r.id AND r.workos_user_id=f.workos_user_id
      AND l.client_id=review.client_id AND r.upload_status='uploaded' AND r.size_bytes=review.size_bytes
      AND split_part(r.storage_path,'/',1)=r.workos_user_id
      AND (r.synced_to_crm_at IS NULL OR r.confirmed_by_coach IS DISTINCT FROM confirmed);
  IF TG_TABLE_NAME='report_links' THEN
    IF NOT EXISTS (
      SELECT FROM public.app_blood_reports r JOIN certain_crm.member_links l USING(workos_user_id)
      WHERE r.id=NEW.cloud_id AND r.workos_user_id=NEW.workos_user_id AND r.upload_status='uploaded'
        AND l.client_id=review.client_id AND r.size_bytes=review.size_bytes
        AND split_part(r.storage_path,'/',1)=r.workos_user_id
    ) THEN RAISE EXCEPTION 'Report owner changed' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER acknowledge_original AFTER INSERT ON certain_crm.report_links
  FOR EACH ROW EXECUTE FUNCTION certain_crm.deliver_report();
CREATE TRIGGER deliver_confirmation AFTER UPDATE OF confirmed_at,deleted_at,parse_status,results_json
  ON certain_crm.blood_reports FOR EACH ROW EXECUTE FUNCTION certain_crm.deliver_report();

-- Hide a removed photo immediately. Only the sender can clear a pending Coach
-- cleanup after both the weekly pointer and the private object are gone.
CREATE OR REPLACE FUNCTION certain_crm.forget_photo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE certain_crm.client_progress_photos SET deleted_at=coalesce(deleted_at,now()::text)
    WHERE app_owner=NEW.workos_user_id AND cloud_storage_path=coalesce(nullif(NEW.entity_id,''),NEW.payload->>'storage_path');
  RETURN NULL;
END;
$$;

-- Return at most 40 linked accounts, plus small pages of as-yet unprocessed practice events.
-- Missing-key joins, rather than max(id), also find older transactions that committed late.
CREATE FUNCTION certain_crm.automatic_updates(after_client bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  result jsonb;
BEGIN
  IF NOT certain_crm.practice_ready() OR EXISTS (
    SELECT FROM certain_crm.member_links l JOIN public.app_clients m USING(workos_user_id)
    WHERE m.crm_client_id IS NOT NULL AND m.crm_client_id<>l.client_id
  ) THEN
    RAISE EXCEPTION 'Practice scope changed' USING ERRCODE='42501';
  END IF;
  WITH allowed AS MATERIALIZED (
    SELECT l.client_id,l.workos_user_id,m.updated_at
    FROM certain_crm.member_links l JOIN public.app_clients m USING(workos_user_id)
    WHERE m.crm_client_id IS NULL OR m.crm_client_id=l.client_id
  ), cohort AS (
    SELECT * FROM allowed WHERE client_id>after_client ORDER BY client_id LIMIT 40
  ), members AS (
    SELECT c.client_id,c.workos_user_id,certain_crm.utc_stamp(c.updated_at) AS profile,
      coalesce((SELECT jsonb_object_agg(w.stream,w.revision) FROM public.app_coach_watermarks w
                WHERE w.workos_user_id=c.workos_user_id),'{}') AS versions,
      coalesce((SELECT max(r.revision) FROM public.app_programme_releases r
                WHERE r.workos_user_id=c.workos_user_id),0) AS releases,
      coalesce((SELECT max(d.revision) FROM public.app_habits h JOIN public.app_habit_days d ON h.id=d.habit_id
                WHERE h.workos_user_id=c.workos_user_id AND NOT h.removed AND h.habit_key LIKE 'coach:%'),0) AS habits,
      coalesce((SELECT max(a.revision) FROM public.app_coach_activity a WHERE a.workos_user_id=c.workos_user_id),0) AS activity,
      coalesce((SELECT jsonb_object_agg(s.stream,CASE WHEN s.stream='programme' THEN to_jsonb(s.observed_at)
                                                     ELSE to_jsonb(s.cursor) END)
                FROM certain_crm.coach_sync_state s WHERE s.client_id=c.client_id
                  AND s.workos_user_id=c.workos_user_id AND s.succeeded_at IS NOT NULL AND s.error_code IS NULL
                  AND s.stream IN ('reports','photo_events','weekly_photos','coaching','programme','releases')),'{}') AS applied,
      EXISTS (SELECT FROM certain_crm.client_progress_photos p WHERE p.client_id=c.client_id
              AND p.app_owner=c.workos_user_id AND (p.removal_pending=1 OR
              (p.deleted_at IS NULL AND p.synced_at IS NULL AND p.source IN ('whatsapp','coach')))) AS outgoing
    FROM cohort c
  ), events AS (
    SELECT e.id,e.event_uuid,e.workos_user_id,e.event_name,e.category,e.entity_type,e.entity_id,e.payload,
           e.client_ts,e.app_build,e.created_at FROM public.app_events e JOIN allowed l USING(workos_user_id)
    WHERE after_client=0 AND NOT EXISTS (SELECT FROM certain_crm.app_event_notifications n WHERE n.cloud_event_id=e.id)
    ORDER BY e.id LIMIT 100
  ), leads AS (
    SELECT a.id,a.workos_user_id,a.name,a.email,a.phone,a.goal,a.notes,a.status,a.created_at
    FROM public.app_consultation_leads a LEFT JOIN certain_crm.consultation_leads l ON l.cloud_id=a.id
    WHERE after_client=0 AND (l.id IS NULL OR (l.converted_client_id IS NULL AND l.status<>a.status))
      AND NOT EXISTS (SELECT FROM certain_private.weight_pilots p
                      WHERE p.subject_hash=sha256(convert_to(a.workos_user_id,'UTF8')))
      AND NOT EXISTS (SELECT FROM certain_crm.removals r
                      WHERE r.subject_hash=sha256(convert_to(a.workos_user_id,'UTF8')))
    ORDER BY a.id LIMIT 100
  ), readership AS (
    SELECT e.id,e.event_uuid,e.slug,e.visitor_hash,e.session_id,e.event_type,e.source_channel,e.device_type,
           e.country,e.scroll_pct,e.active_seconds,e.copied_text,e.cta_target,e.created_at
    FROM public.editorial_events e WHERE after_client=0 AND NOT EXISTS (
      SELECT FROM certain_crm.editorial_analytics_events a WHERE a.cloud_id=e.id)
    ORDER BY e.id LIMIT 100
  )
  SELECT jsonb_build_object(
    'members',coalesce((SELECT jsonb_agg(m ORDER BY client_id) FROM members m),'[]'),
    'events',coalesce((SELECT jsonb_agg(e ORDER BY id) FROM events e),'[]'),
    'leads',coalesce((SELECT jsonb_agg(l ORDER BY id) FROM leads l),'[]'),
    'editorials',coalesce((SELECT jsonb_agg(a ORDER BY id) FROM readership a),'[]')
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION certain_crm.deliver_settings(),certain_crm.deliver_report(),
  certain_crm.automatic_updates(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION certain_crm.automatic_updates(bigint) TO certain_coach;
NOTIFY pgrst,'reload schema';
COMMIT;
