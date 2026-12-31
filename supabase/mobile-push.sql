-- 36. Preserve the Swift app's APNs registrations and both existing delivery queues.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path='';

ALTER TABLE public.programme_push_devices
  ADD COLUMN installation uuid,
  DROP CONSTRAINT programme_push_devices_environment_check,
  DROP CONSTRAINT programme_push_devices_token_check,
  ADD CONSTRAINT programme_push_devices_environment_check CHECK (
    (installation IS NULL AND environment IN ('production','sandbox')) OR
    (installation IS NOT NULL AND environment IN ('apns-production','apns-sandbox','fcm'))
  ),
  ADD CONSTRAINT programme_push_devices_token_check CHECK (
    CASE WHEN environment='fcm' THEN token ~ '^[A-Za-z0-9_:-]+$' AND length(token) BETWEEN 32 AND 2048
      ELSE token ~ '^[0-9a-f]+$' AND length(token) BETWEEN 32 AND 512 AND length(token)%2=0 END
  );
CREATE UNIQUE INDEX mobile_push_installation ON public.programme_push_devices(workos_user_id,installation)
  WHERE installation IS NOT NULL;
CREATE UNIQUE INDEX mobile_push_binding ON public.programme_push_devices(binding)
  WHERE installation IS NOT NULL;

CREATE FUNCTION public.mobile_push_device(p_owner text,p_installation uuid,p_binding uuid,
  p_provider text,p_token text,p_alerts jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_installation IS NULL OR p_binding IS NULL THEN
    RAISE EXCEPTION 'Missing device binding' USING ERRCODE='23514';
  END IF;
  IF p_provider IS NULL AND p_token IS NULL AND p_alerts IS NULL THEN
    DELETE FROM public.programme_push_devices
      WHERE workos_user_id=p_owner AND installation=p_installation AND binding=p_binding;
    RETURN jsonb_build_object('binding',p_binding,'removed',FOUND);
  END IF;
  IF p_provider NOT IN ('fcm','apns-production','apns-sandbox') OR
     EXISTS (SELECT FROM unnest(ARRAY['programme','private','announcement']) k
              WHERE jsonb_typeof(p_alerts->k) IS DISTINCT FROM 'boolean') THEN
    RAISE EXCEPTION 'Invalid device preferences' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM public.app_clients WHERE workos_user_id=p_owner FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown member' USING ERRCODE='23514'; END IF;
  DELETE FROM public.programme_push_devices
    WHERE workos_user_id=p_owner AND installation=p_installation AND (environment,token)<>(p_provider,p_token);
  INSERT INTO public.programme_push_devices AS d
    (environment,token,workos_user_id,installation,binding,programme_enabled,announcement_enabled,private_enabled)
    VALUES (p_provider,p_token,p_owner,p_installation,p_binding,(p_alerts->>'programme')::boolean,
      (p_alerts->>'announcement')::boolean,(p_alerts->>'private')::boolean)
    ON CONFLICT(environment,token) DO UPDATE SET
      workos_user_id=excluded.workos_user_id,installation=excluded.installation,binding=excluded.binding,
      programme_enabled=excluded.programme_enabled,announcement_enabled=excluded.announcement_enabled,
      private_enabled=excluded.private_enabled,refreshed_at=now()
    WHERE d.binding<>excluded.binding OR
      (d.workos_user_id,d.installation)=(excluded.workos_user_id,excluded.installation);
  IF NOT FOUND THEN RAISE EXCEPTION 'Binding changed' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('binding',p_binding,'bound',true);
END;
$$;

-- Keep the original lease, opt-out, assignment and expiry checks. Deliver the binding
-- from the queued row, never a replacement binding that happens to use the same token.
CREATE FUNCTION public.claim_mobile_notifications(p_messages boolean,p_batch uuid,p_revision bigint)
RETURNS TABLE(revision bigint,message_id uuid,environment text,token text,lease uuid,binding uuid,
              kind text,headline text,body text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_messages THEN
    RETURN QUERY
      SELECT NULL::bigint,j.message_id,j.environment,j.token,j.lease,o.binding,j.kind,j.headline,j.body
      FROM public.claim_coach_messages(p_batch) j
      JOIN public.coach_message_outbox o ON (o.message_id,o.environment,o.token)=(j.message_id,j.environment,j.token)
      JOIN public.programme_push_devices d ON (d.environment,d.token,d.binding)=(o.environment,o.token,o.binding);
  ELSE
    RETURN QUERY
      SELECT j.revision,NULL::uuid,j.environment,j.token,j.lease,o.binding,'programme'::text,NULL::text,NULL::text
      FROM public.claim_programme_pushes(p_revision) j
      JOIN public.programme_push_outbox o ON (o.revision,o.environment,o.token)=(j.revision,j.environment,j.token)
      JOIN public.programme_push_devices d ON (d.environment,d.token,d.binding)=(o.environment,o.token,o.binding)
      WHERE d.programme_enabled AND d.refreshed_at>now()-interval '30 days';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.mobile_push_device(text,uuid,uuid,text,text,jsonb),
  public.claim_mobile_notifications(boolean,uuid,bigint) FROM PUBLIC,anon,authenticated,certain_coach;
GRANT EXECUTE ON FUNCTION public.mobile_push_device(text,uuid,uuid,text,text,jsonb),
  public.claim_mobile_notifications(boolean,uuid,bigint) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
