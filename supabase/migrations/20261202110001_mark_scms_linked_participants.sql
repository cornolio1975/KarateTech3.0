BEGIN;

ALTER TABLE public.participants
  ADD COLUMN scms_linked boolean NOT NULL DEFAULT false;

CREATE FUNCTION public.kt_mark_scms_linked_participant()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  UPDATE public.participants
  SET scms_linked = true
  WHERE id = NEW.karate_participant_id
    AND tournament_id = NEW.tournament_id
    AND NOT scms_linked;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.kt_mark_scms_linked_participant() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kt_mark_scms_linked_participant() TO service_role;

CREATE TRIGGER kt_mark_scms_linked_participant
AFTER INSERT OR UPDATE OF last_synced_at ON public.kt_scms_participant_links
FOR EACH ROW EXECUTE FUNCTION public.kt_mark_scms_linked_participant();

UPDATE public.participants AS participant
SET scms_linked = true
FROM public.kt_scms_participant_links AS link
WHERE participant.id = link.karate_participant_id
  AND participant.tournament_id = link.tournament_id
  AND NOT participant.scms_linked;

COMMIT;
