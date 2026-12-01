BEGIN;

ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS scms_linked boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.kt_mark_scms_linked_participant()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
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

DROP TRIGGER IF EXISTS kt_mark_scms_linked_participant ON public.kt_scms_participant_links;
CREATE TRIGGER kt_mark_scms_linked_participant
AFTER INSERT ON public.kt_scms_participant_links
FOR EACH ROW EXECUTE FUNCTION public.kt_mark_scms_linked_participant();

UPDATE public.participants AS participant
SET scms_linked = true
WHERE NOT participant.scms_linked
  AND EXISTS (
    SELECT 1 FROM public.kt_scms_participant_links AS link
    WHERE link.karate_participant_id = participant.id
      AND link.tournament_id = participant.tournament_id
  );

COMMIT;
