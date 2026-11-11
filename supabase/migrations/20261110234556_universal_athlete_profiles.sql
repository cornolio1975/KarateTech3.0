-- Athlete profiles only. No scoring, category, result or payment columns are written.
BEGIN;
CREATE SCHEMA IF NOT EXISTS athlete_private;
REVOKE ALL ON SCHEMA athlete_private FROM PUBLIC, anon, authenticated;
CREATE TABLE athlete_private.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_key text NOT NULL UNIQUE CHECK (identity_key <> ''),
  document jsonb NOT NULL,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE athlete_private.identity_aliases (
 identity_key text PRIMARY KEY,athlete_id uuid NOT NULL REFERENCES athlete_private.profiles(id)
);
ALTER TABLE athlete_private.identity_aliases ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION athlete_private.remember_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM athlete_private.identity_aliases WHERE identity_key=NEW.identity_key AND athlete_id<>NEW.id) THEN
  RAISE EXCEPTION 'ATHLETE_IDENTITY_CONFLICT';
 END IF;
 INSERT INTO athlete_private.identity_aliases VALUES(NEW.identity_key,NEW.id) ON CONFLICT DO NOTHING;
 RETURN NEW;
END;
$$;
CREATE TRIGGER athlete_identity_alias AFTER INSERT OR UPDATE OF identity_key ON athlete_private.profiles
 FOR EACH ROW EXECUTE FUNCTION athlete_private.remember_identity();
CREATE TABLE athlete_private.history (
  athlete_id uuid NOT NULL REFERENCES athlete_private.profiles(id),
  revision bigint NOT NULL,
  document jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (athlete_id,revision)
);
CREATE TABLE athlete_private.scms_links (
  source_id text PRIMARY KEY,
  athlete_id uuid NOT NULL REFERENCES athlete_private.profiles(id),
  club_id text NOT NULL,
  branch_id text,
  UNIQUE(source_id,club_id)
);
CREATE INDEX ON athlete_private.scms_links(athlete_id);
ALTER TABLE athlete_private.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE athlete_private.history ENABLE ROW LEVEL SECURITY;
ALTER TABLE athlete_private.scms_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participants ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE public.participants ADD COLUMN athlete_id uuid REFERENCES athlete_private.profiles(id);
ALTER TABLE public.participants ADD COLUMN profile_revision bigint;
ALTER TABLE public.participants ADD COLUMN scms_branch_id text;
CREATE INDEX ON public.participants(athlete_id) WHERE deleted_at IS NULL;

CREATE FUNCTION athlete_private.personal(row_data jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT jsonb_object_agg(key,value) FROM jsonb_each(row_data)
 WHERE key = ANY(ARRAY['full_name','gender','dob','passport_ic','email','phone',
 'emergency_contact_name','emergency_contact_phone','weight','height','photo_url','address','nationality_code']);
$$;

CREATE FUNCTION athlete_private.capture_participant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE master athlete_private.profiles; doc jsonb; original_doc jsonb; identity text;
BEGIN
 IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
 doc := athlete_private.personal(to_jsonb(NEW));
 identity := regexp_replace(upper(NEW.passport_ic),'[^A-Z0-9]','','g');
 -- Incomplete legacy records remain local until a real identity is entered.
 IF coalesce(identity,'') = '' OR identity IN ('NA','PENDING','NONE') THEN
   IF NEW.athlete_id IS NOT NULL THEN RAISE EXCEPTION 'ATHLETE_IDENTITY_REQUIRED'; END IF;
   RETURN NEW;
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('athlete-profile',0));
 IF TG_OP = 'UPDATE' AND OLD.athlete_id IS NOT NULL AND NEW.athlete_id IS DISTINCT FROM OLD.athlete_id THEN
   RAISE EXCEPTION 'ATHLETE_IDENTITY_RELINK_REQUIRES_REVIEW';
 END IF;
 IF NEW.athlete_id IS NOT NULL THEN
   SELECT * INTO master FROM athlete_private.profiles WHERE id=NEW.athlete_id FOR UPDATE;
 ELSE
   SELECT p.* INTO master FROM athlete_private.profiles p JOIN athlete_private.identity_aliases a ON a.athlete_id=p.id WHERE a.identity_key=identity FOR UPDATE OF p;
 END IF;
 IF master.id IS NULL THEN
   INSERT INTO athlete_private.profiles(identity_key,document) VALUES(identity,doc) RETURNING * INTO master;
   INSERT INTO athlete_private.history VALUES(master.id,master.revision,master.document,now());
 ELSE
   IF identity=master.identity_key THEN doc:=jsonb_set(doc,'{passport_ic}',master.document->'passport_ic'); NEW.passport_ic:=master.document->>'passport_ic'; END IF;
   IF doc IS DISTINCT FROM master.document THEN
   -- Backfill/import never picks a winner between conflicting existing identities.
   IF TG_OP = 'INSERT' THEN
     IF doc->'full_name' IS DISTINCT FROM master.document->'full_name' OR doc->'dob' IS DISTINCT FROM master.document->'dob'
       OR doc->'gender' IS DISTINCT FROM master.document->'gender' THEN
       RAISE EXCEPTION 'ATHLETE_INITIAL_CONFLICT: matching IC has different identity details';
     END IF;
     NEW:=jsonb_populate_record(NEW,master.document);
     NEW.athlete_id:=master.id; NEW.profile_revision:=master.revision;
     RETURN NEW;
   ELSIF OLD.athlete_id IS NULL THEN
     RAISE EXCEPTION 'ATHLETE_INITIAL_CONFLICT: matching IC has different personal details';
   END IF;
   IF NEW.profile_revision IS DISTINCT FROM master.revision THEN
     RAISE EXCEPTION 'ATHLETE_REVISION_CONFLICT: reload the latest athlete details';
   END IF;
   UPDATE athlete_private.profiles SET identity_key=identity, document=doc,
     revision=revision+1,updated_at=now() WHERE id=master.id RETURNING * INTO master;
   INSERT INTO athlete_private.history VALUES(master.id,master.revision,master.document,now());
   END IF;
 END IF;
 NEW.athlete_id := master.id;
 NEW.profile_revision := master.revision;
 RETURN NEW;
END;
$$;
CREATE FUNCTION athlete_private.project_profile(master athlete_private.profiles) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 -- Only already-linked athletes. Club/branch IDs and competition state are excluded.
 UPDATE public.participants p SET
   full_name=master.document->>'full_name', gender=master.document->>'gender',
   dob=(master.document->>'dob')::date, passport_ic=master.document->>'passport_ic',
   email=master.document->>'email',phone=master.document->>'phone',
   emergency_contact_name=master.document->>'emergency_contact_name',
   emergency_contact_phone=master.document->>'emergency_contact_phone',
   weight=(master.document->>'weight')::numeric,height=(master.document->>'height')::numeric,
   address=master.document->>'address',nationality_code=master.document->>'nationality_code',
   photo_url=master.document->>'photo_url',profile_revision=master.revision
 WHERE p.athlete_id=master.id AND p.deleted_at IS NULL
   AND (p.profile_revision IS DISTINCT FROM master.revision OR athlete_private.personal(to_jsonb(p)) IS DISTINCT FROM master.document);

END;
$$;
CREATE TRIGGER athlete_capture BEFORE INSERT OR UPDATE ON public.participants
 FOR EACH ROW EXECUTE FUNCTION athlete_private.capture_participant();
CREATE FUNCTION athlete_private.project_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE master athlete_private.profiles;
BEGIN
 IF pg_catalog.pg_trigger_depth()>1 THEN RETURN NULL; END IF;
 FOR master IN SELECT p.* FROM athlete_private.profiles p JOIN
   (SELECT DISTINCT athlete_id FROM changed_rows WHERE athlete_id IS NOT NULL) c ON c.athlete_id=p.id
 LOOP PERFORM athlete_private.project_profile(master); END LOOP;
 RETURN NULL;
END;
$$;
CREATE TRIGGER athlete_project_insert AFTER INSERT ON public.participants
 REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION athlete_private.project_changed();
CREATE TRIGGER athlete_project_update AFTER UPDATE ON public.participants
 REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION athlete_private.project_changed();
-- Atomic preflight/backfill: conflicting pre-existing ICs fail and roll everything back.
UPDATE public.participants SET passport_ic=passport_ic WHERE deleted_at IS NULL;

CREATE FUNCTION public.kt_sync_athlete_profile(source_id text, source_club text, source_branch text,
 profile jsonb, expected_revision bigint DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE master athlete_private.profiles; link athlete_private.scms_links; doc jsonb; identity text;
BEGIN
 IF coalesce(btrim(source_id),'')='' OR coalesce(btrim(source_club),'')='' THEN RAISE EXCEPTION 'SOURCE_REQUIRED'; END IF;
 doc := athlete_private.personal(profile);
 identity := regexp_replace(upper(doc->>'passport_ic'),'[^A-Z0-9]','','g');
 IF coalesce(identity,'')='' OR identity IN ('NA','PENDING','NONE') OR coalesce(btrim(doc->>'full_name'),'')=''
   OR coalesce(doc->>'gender','') NOT IN ('Male','Female')
   OR nullif(doc->>'dob','') IS NULL OR (doc->>'dob')::date > current_date
 THEN RAISE EXCEPTION 'INVALID_ATHLETE_PROFILE'; END IF;
 -- Complete document, explicit nulls for optional fields; no unknown field can propagate.
 doc := jsonb_build_object('full_name',doc->'full_name','gender',doc->'gender','dob',doc->'dob',
 'passport_ic',doc->'passport_ic','email',doc->'email','phone',doc->'phone',
 'emergency_contact_name',doc->'emergency_contact_name','emergency_contact_phone',doc->'emergency_contact_phone',
 'weight',doc->'weight','height',doc->'height','photo_url',doc->'photo_url',
 'address',doc->'address','nationality_code',doc->'nationality_code');
 -- Normalize formatting only; never identify an athlete by name, email or club.
 doc := jsonb_set(doc,'{passport_ic}',to_jsonb(identity));
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('athlete-profile',0));
 SELECT * INTO link FROM athlete_private.scms_links l WHERE l.source_id=kt_sync_athlete_profile.source_id;
 IF link.source_id IS NOT NULL AND (link.club_id IS DISTINCT FROM source_club OR link.branch_id IS DISTINCT FROM source_branch) THEN
   RETURN jsonb_build_object('success',false,'status','MEMBERSHIP_CONFLICT');
 END IF;
 IF link.source_id IS NOT NULL THEN
   SELECT * INTO master FROM athlete_private.profiles WHERE id=link.athlete_id FOR UPDATE;
 ELSE
   SELECT p.* INTO master FROM athlete_private.profiles p JOIN athlete_private.identity_aliases a ON a.athlete_id=p.id WHERE a.identity_key=identity FOR UPDATE OF p;
 END IF;
 IF master.id IS NULL THEN
   IF expected_revision IS NOT NULL THEN RETURN jsonb_build_object('success',false,'status','IDENTITY_CONFLICT'); END IF;
   INSERT INTO athlete_private.profiles(identity_key,document) VALUES(identity,doc) RETURNING * INTO master;
   INSERT INTO athlete_private.history VALUES(master.id,master.revision,master.document,now());
 ELSE
   -- Compare normalized IC formatting, but preserve the stored representation on unchanged identities.
   IF identity=master.identity_key THEN doc:=jsonb_set(doc,'{passport_ic}',master.document->'passport_ic'); END IF;
   IF doc IS DISTINCT FROM master.document THEN
     IF expected_revision IS DISTINCT FROM master.revision THEN
       RETURN jsonb_build_object('success',false,'status','CONFLICT','athlete_id',master.id,
         'revision',master.revision,'profile',master.document);
     END IF;
     IF EXISTS(SELECT 1 FROM athlete_private.identity_aliases WHERE identity_key=identity AND athlete_id<>master.id) THEN
       RETURN jsonb_build_object('success',false,'status','IDENTITY_CONFLICT');
     END IF;
     UPDATE athlete_private.profiles SET document=doc,identity_key=identity,revision=revision+1,updated_at=now()
       WHERE id=master.id RETURNING * INTO master;
     INSERT INTO athlete_private.history VALUES(master.id,master.revision,master.document,now());
   END IF;
 END IF;
 PERFORM athlete_private.project_profile(master);
 INSERT INTO athlete_private.scms_links VALUES(source_id,master.id,source_club,source_branch) ON CONFLICT DO NOTHING;
 RETURN jsonb_build_object('success',true,'status','SYNCED','athlete_id',master.id,'revision',master.revision,'profile',master.document);
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA athlete_private FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.kt_sync_athlete_profile(text,text,text,jsonb,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.kt_sync_athlete_profile(text,text,text,jsonb,bigint) TO service_role;
ALTER FUNCTION public.kt_receive_scms_participant(jsonb,uuid) RENAME TO kt_receive_scms_participant_legacy;
REVOKE ALL ON FUNCTION public.kt_receive_scms_participant_legacy(jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.kt_receive_scms_participant(payload jsonb,target_tournament uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb; synced jsonb; source_club text; existing_branch text; existing_id uuid; existing_club uuid; mapped_club uuid;
BEGIN
 source_club:=coalesce(payload->>'scms_club_id',payload->>'club_id');
 IF coalesce(source_club,'')='' THEN RAISE EXCEPTION 'SOURCE_CLUB_REQUIRED'; END IF;
 -- Do not turn a tournament registration into a branch transfer.
 SELECT p.id,p.scms_branch_id,p.club_id INTO existing_id,existing_branch,existing_club FROM public.participants p
 WHERE p.tournament_id=target_tournament AND p.deleted_at IS NULL AND (
 EXISTS(SELECT 1 FROM public.kt_scms_participant_links l WHERE l.karate_participant_id=p.id AND l.tournament_id=target_tournament AND l.scms_participant_id=payload->>'scms_participant_id')
 OR regexp_replace(upper(p.passport_ic),'[^A-Z0-9]','','g')=regexp_replace(upper(payload->>'passport_ic'),'[^A-Z0-9]','','g')) LIMIT 1;
 SELECT karate_club_id INTO mapped_club FROM public.kt_scms_club_links WHERE scms_club_id=source_club;
 IF existing_club IS NOT NULL AND existing_club IS DISTINCT FROM mapped_club THEN
   RETURN jsonb_build_object('success',false,'status','SUSPECTED_DUPLICATE','error','Tournament club representation requires review.');
 END IF;
 IF existing_id IS NOT NULL AND existing_branch IS DISTINCT FROM nullif(payload->>'branch_id','') THEN
   RETURN jsonb_build_object('success',false,'status','SUSPECTED_DUPLICATE','error','Branch membership change requires review.');
 END IF;
 synced:=public.kt_sync_athlete_profile(payload->>'scms_participant_id',source_club,nullif(payload->>'branch_id',''),
   payload,(payload->>'profile_revision')::bigint);
 IF NOT coalesce((synced->>'success')::boolean,false) THEN
   RETURN synced || jsonb_build_object('status','SUSPECTED_DUPLICATE','error','Athlete profile or membership conflict requires review.');
 END IF;
 result:=public.kt_receive_scms_participant_legacy(payload || (synced->'profile'),target_tournament);
 IF coalesce((result->>'success')::boolean,false) THEN
   UPDATE public.participants SET scms_branch_id=nullif(payload->>'branch_id','')
     WHERE id=(result->>'karate_participant_id')::uuid;
 ELSE
   RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='Registration conflict';
 END IF;
 RETURN result || jsonb_build_object('profile_revision',synced->'revision','athlete_id',synced->'athlete_id');
EXCEPTION WHEN SQLSTATE 'P0002' THEN RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.kt_receive_scms_participant(jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.kt_receive_scms_participant(jsonb,uuid) TO service_role;
COMMIT;
