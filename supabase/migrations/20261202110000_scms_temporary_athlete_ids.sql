BEGIN;

CREATE OR REPLACE FUNCTION public.kt_receive_scms_temporary_participant(payload jsonb, target_tournament uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  source_id text := btrim(coalesce(payload->>'scms_participant_id', ''));
  existing_document text;
  temporary_document text;
BEGIN
  IF source_id = '' OR payload->'temporary_id_requested' IS DISTINCT FROM 'true'::jsonb
      OR nullif(btrim(payload->>'passport_ic'), '') IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid temporary athlete ID request';
  END IF;

  -- Use the same transaction lock as the receiver to serialize provisional and legal IDs.
  PERFORM pg_advisory_xact_lock(hashtextextended('kt-scms:' || target_tournament::text, 0));
  SELECT participant.passport_ic INTO existing_document
    FROM kt_scms_participant_links link
    JOIN participants participant
      ON participant.id = link.karate_participant_id AND participant.tournament_id = link.tournament_id
    WHERE link.scms_participant_id = source_id AND link.tournament_id = target_tournament
      AND participant.deleted_at IS NULL
    FOR UPDATE OF participant;

  temporary_document := 'TMP-SCMS-' || upper(md5(source_id || ':' || target_tournament::text));
  RETURN public.kt_receive_scms_participant(
    jsonb_set(payload, '{passport_ic}', to_jsonb(coalesce(nullif(btrim(existing_document), ''), temporary_document))),
    target_tournament
  );
END;
$$;

REVOKE ALL ON FUNCTION public.kt_receive_scms_temporary_participant(jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kt_receive_scms_temporary_participant(jsonb,uuid) TO service_role;

COMMIT;
