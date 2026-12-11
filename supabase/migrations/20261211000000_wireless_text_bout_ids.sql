-- KarateTech 3.0 — Support KarateTech string bout IDs (e.g. bout-<catId>-<no>-<ts>)
-- in wireless controller config, judge signals, and audit logs.

ALTER TABLE public.kt_wireless_tatami_configs
  DROP CONSTRAINT IF EXISTS kt_wireless_tatami_configs_active_bout_id_fkey;

ALTER TABLE public.kt_wireless_judge_signals
  DROP CONSTRAINT IF EXISTS kt_wireless_judge_signals_bout_id_fkey;

ALTER TABLE public.kt_wireless_tatami_configs
  ALTER COLUMN active_bout_id TYPE TEXT USING active_bout_id::text;

ALTER TABLE public.kt_wireless_judge_signals
  ALTER COLUMN bout_id TYPE TEXT USING bout_id::text;

ALTER TABLE public.kt_wireless_audit_logs
  ALTER COLUMN bout_id TYPE TEXT USING bout_id::text;

DROP FUNCTION IF EXISTS public.kt_process_wireless_signal(
  UUID, UUID, TEXT, UUID, TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TIMESTAMPTZ, TEXT, TEXT
);

CREATE OR REPLACE FUNCTION public.kt_process_wireless_signal(
  p_event_id UUID,
  p_tournament_id UUID,
  p_tatami_id TEXT,
  p_bout_id TEXT,
  p_judge_id TEXT,
  p_session_id UUID,
  p_controller_session_id TEXT,
  p_colour TEXT,
  p_score_value INTEGER,
  p_input_source TEXT DEFAULT 'wireless_gamepad',
  p_client_timestamp TIMESTAMPTZ DEFAULT NOW(),
  p_actor_email TEXT DEFAULT NULL,
  p_actor_role TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cfg public.kt_wireless_tatami_configs%ROWTYPE;
  v_bout public.bouts%ROWTYPE;
  v_has_sql_bout BOOLEAN := FALSE;
  v_existing UUID;
  v_now TIMESTAMPTZ := NOW();
  v_cutoff TIMESTAMPTZ;
  v_aka_count INTEGER := 0;
  v_ao_count INTEGER := 0;
  v_aka_min INTEGER := NULL;
  v_ao_min INTEGER := NULL;
  v_award_colour TEXT := NULL;
  v_award_value INTEGER := NULL;
  v_exchange_id UUID := gen_random_uuid();
  v_new_score_a INTEGER := 0;
  v_new_score_b INTEGER := 0;
  v_history_str TEXT;
BEGIN
  IF p_judge_id NOT IN ('J1', 'J2', 'J3', 'J4')
     OR p_colour NOT IN ('AKA', 'AO')
     OR p_score_value NOT IN (1, 2, 3)
     OR COALESCE(btrim(p_bout_id), '') = '' THEN
    RETURN jsonb_build_object('accepted', false, 'status', 'REJECTED', 'reason', 'INVALID_SIGNAL_PARAMETERS');
  END IF;

  -- Idempotent deduplication check
  SELECT id INTO v_existing
  FROM public.kt_wireless_judge_signals
  WHERE tournament_id = p_tournament_id AND event_id = p_event_id;

  IF v_existing IS NOT NULL THEN
    INSERT INTO public.kt_wireless_audit_logs (
      tournament_id, tatami_id, bout_id, judge_id, actor_email, actor_role, event_category, details
    ) VALUES (
      p_tournament_id, p_tatami_id, p_bout_id, p_judge_id, p_actor_email, p_actor_role, 'SIGNAL_DUPLICATE',
      jsonb_build_object('event_id', p_event_id)
    );
    RETURN jsonb_build_object('accepted', false, 'status', 'DUPLICATE', 'reason', 'DUPLICATE_EVENT_ID');
  END IF;

  -- Lock tatami wireless config
  SELECT * INTO v_cfg
  FROM public.kt_wireless_tatami_configs
  WHERE tournament_id = p_tournament_id AND tatami_id = p_tatami_id
  FOR UPDATE;

  IF NOT FOUND OR v_cfg.wireless_enabled IS DISTINCT FROM TRUE OR v_cfg.scoring_mode = 'manual' THEN
    INSERT INTO public.kt_wireless_audit_logs (
      tournament_id, tatami_id, bout_id, judge_id, actor_email, actor_role, event_category, details
    ) VALUES (
      p_tournament_id, p_tatami_id, p_bout_id, p_judge_id, p_actor_email, p_actor_role, 'SIGNAL_REJECTED',
      jsonb_build_object('event_id', p_event_id, 'reason', 'WIRELESS_DISABLED')
    );
    RETURN jsonb_build_object('accepted', false, 'status', 'REJECTED', 'reason', 'WIRELESS_DISABLED');
  END IF;

  IF v_cfg.active_bout_id IS DISTINCT FROM p_bout_id THEN
    INSERT INTO public.kt_wireless_audit_logs (
      tournament_id, tatami_id, bout_id, judge_id, actor_email, actor_role, event_category, details
    ) VALUES (
      p_tournament_id, p_tatami_id, p_bout_id, p_judge_id, p_actor_email, p_actor_role, 'SIGNAL_REJECTED',
      jsonb_build_object('event_id', p_event_id, 'reason', 'INACTIVE_OR_MISMATCHED_BOUT')
    );
    RETURN jsonb_build_object('accepted', false, 'status', 'REJECTED', 'reason', 'INACTIVE_OR_MISMATCHED_BOUT');
  END IF;

  IF v_cfg.session_token_id IS DISTINCT FROM p_session_id
     OR v_cfg.session_expires_at IS NULL
     OR v_cfg.session_expires_at <= v_now THEN
    INSERT INTO public.kt_wireless_audit_logs (
      tournament_id, tatami_id, bout_id, judge_id, actor_email, actor_role, event_category, details
    ) VALUES (
      p_tournament_id, p_tatami_id, p_bout_id, p_judge_id, p_actor_email, p_actor_role, 'SIGNAL_REJECTED',
      jsonb_build_object('event_id', p_event_id, 'reason', 'INVALID_OR_EXPIRED_SESSION')
    );
    RETURN jsonb_build_object('accepted', false, 'status', 'REJECTED', 'reason', 'INVALID_OR_EXPIRED_SESSION');
  END IF;

  -- Lock authoritative SQL bout record when p_bout_id is a UUID in public.bouts
  IF p_bout_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT * INTO v_bout
    FROM public.bouts
    WHERE id = p_bout_id::uuid AND tournament_id = p_tournament_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('accepted', false, 'status', 'REJECTED', 'reason', 'BOUT_NOT_FOUND');
    END IF;

    v_has_sql_bout := TRUE;

    IF v_bout.status = 'Completed' THEN
      INSERT INTO public.kt_wireless_audit_logs (
        tournament_id, tatami_id, bout_id, judge_id, actor_email, actor_role, event_category, details
      ) VALUES (
        p_tournament_id, p_tatami_id, p_bout_id, p_judge_id, p_actor_email, p_actor_role, 'SIGNAL_REJECTED',
        jsonb_build_object('event_id', p_event_id, 'reason', 'BOUT_FINALIZED')
      );
      RETURN jsonb_build_object('accepted', false, 'status', 'REJECTED', 'reason', 'BOUT_FINALIZED');
    END IF;
  END IF;

  -- Record accepted raw judge signal
  INSERT INTO public.kt_wireless_judge_signals (
    event_id, tournament_id, tatami_id, bout_id, judge_id, session_id,
    controller_session_id, colour, score_value, input_source, rule_version,
    client_timestamp, server_received_at, accepted, agreement_status
  ) VALUES (
    p_event_id, p_tournament_id, p_tatami_id, p_bout_id, p_judge_id, p_session_id,
    p_controller_session_id, p_colour, p_score_value, COALESCE(NULLIF(btrim(p_input_source), ''), 'wireless_gamepad'),
    v_cfg.rule_version, p_client_timestamp, v_now, TRUE, 'PENDING_AGREEMENT'
  );

  INSERT INTO public.kt_wireless_audit_logs (
    tournament_id, tatami_id, bout_id, judge_id, actor_email, actor_role, event_category, details
  ) VALUES (
    p_tournament_id, p_tatami_id, p_bout_id, p_judge_id, p_actor_email, p_actor_role, 'SIGNAL_ACCEPTED',
    jsonb_build_object('event_id', p_event_id, 'colour', p_colour, 'score_value', p_score_value, 'rule_version', v_cfg.rule_version)
  );

  -- Evaluate WKF agreement window (one vote per judge within agreement_window_ms)
  v_cutoff := v_now - make_interval(secs => (v_cfg.agreement_window_ms::numeric / 1000.0));

  WITH dedup AS (
    SELECT DISTINCT ON (judge_id)
      judge_id, colour, score_value
    FROM public.kt_wireless_judge_signals
    WHERE tournament_id = p_tournament_id
      AND tatami_id = p_tatami_id
      AND bout_id = p_bout_id
      AND session_id = p_session_id
      AND accepted = TRUE
      AND exchange_group_id IS NULL
      AND server_received_at >= v_cutoff
    ORDER BY judge_id, server_received_at ASC
  )
  SELECT
    COUNT(*) FILTER (WHERE colour = 'AKA'),
    COUNT(*) FILTER (WHERE colour = 'AO'),
    MIN(score_value) FILTER (WHERE colour = 'AKA'),
    MIN(score_value) FILTER (WHERE colour = 'AO')
  INTO v_aka_count, v_ao_count, v_aka_min, v_ao_min
  FROM dedup;

  -- Simultaneous >=2 AKA and >=2 AO -> Aiuchi conflict (no automatic award)
  IF v_aka_count >= 2 AND v_ao_count >= 2 THEN
    UPDATE public.kt_wireless_judge_signals
    SET agreement_status = 'AIUCHI_CONFLICT',
        exchange_group_id = v_exchange_id
    WHERE tournament_id = p_tournament_id
      AND tatami_id = p_tatami_id
      AND bout_id = p_bout_id
      AND session_id = p_session_id
      AND accepted = TRUE
      AND exchange_group_id IS NULL
      AND server_received_at >= v_cutoff;

    INSERT INTO public.kt_wireless_audit_logs (
      tournament_id, tatami_id, bout_id, actor_email, actor_role, event_category, details
    ) VALUES (
      p_tournament_id, p_tatami_id, p_bout_id, p_actor_email, p_actor_role, 'AIUCHI_CONFLICT',
      jsonb_build_object('exchange_group_id', v_exchange_id, 'aka_votes', v_aka_count, 'ao_votes', v_ao_count)
    );

    RETURN jsonb_build_object(
      'accepted', true,
      'status', 'AIUCHI_CONFLICT',
      'awarded_colour', NULL,
      'awarded_value', NULL,
      'exchange_group_id', v_exchange_id,
      'score_a', COALESCE(v_bout.score_a, 0),
      'score_b', COALESCE(v_bout.score_b, 0)
    );
  END IF;

  IF v_aka_count >= 2 THEN
    v_award_colour := 'AKA';
    v_award_value := v_aka_min;
  ELSIF v_ao_count >= 2 THEN
    v_award_colour := 'AO';
    v_award_value := v_ao_min;
  END IF;

  IF v_award_colour IS NOT NULL THEN
    IF v_has_sql_bout THEN
      v_new_score_a := COALESCE(v_bout.score_a, 0) + CASE WHEN v_award_colour = 'AKA' THEN v_award_value ELSE 0 END;
      v_new_score_b := COALESCE(v_bout.score_b, 0) + CASE WHEN v_award_colour = 'AO' THEN v_award_value ELSE 0 END;

      IF v_award_colour = 'AKA' THEN
        v_history_str := CASE
          WHEN COALESCE(v_bout.points_aka_history, '') = '' THEN v_award_value::text
          WHEN left(v_bout.points_aka_history, 1) = '[' THEN v_bout.points_aka_history
          ELSE v_bout.points_aka_history || ',' || v_award_value::text
        END;
        UPDATE public.bouts
        SET score_a = v_new_score_a,
            points_aka_history = v_history_str
        WHERE id = p_bout_id::uuid;
      ELSE
        v_history_str := CASE
          WHEN COALESCE(v_bout.points_ao_history, '') = '' THEN v_award_value::text
          WHEN left(v_bout.points_ao_history, 1) = '[' THEN v_bout.points_ao_history
          ELSE v_bout.points_ao_history || ',' || v_award_value::text
        END;
        UPDATE public.bouts
        SET score_b = v_new_score_b,
            points_ao_history = v_history_str
        WHERE id = p_bout_id::uuid;
      END IF;
    END IF;

    UPDATE public.kt_wireless_judge_signals
    SET agreement_status = 'AWARDED',
        awarded_colour = v_award_colour,
        awarded_value = v_award_value,
        exchange_group_id = v_exchange_id
    WHERE tournament_id = p_tournament_id
      AND tatami_id = p_tatami_id
      AND bout_id = p_bout_id
      AND session_id = p_session_id
      AND accepted = TRUE
      AND exchange_group_id IS NULL
      AND server_received_at >= v_cutoff;

    INSERT INTO public.kt_wireless_audit_logs (
      tournament_id, tatami_id, bout_id, actor_email, actor_role, event_category, details
    ) VALUES (
      p_tournament_id, p_tatami_id, p_bout_id, p_actor_email, p_actor_role, 'AGREEMENT_AWARDED',
      jsonb_build_object(
        'exchange_group_id', v_exchange_id,
        'awarded_colour', v_award_colour,
        'awarded_value', v_award_value,
        'score_a', v_new_score_a,
        'score_b', v_new_score_b,
        'rule_version', v_cfg.rule_version
      )
    );

    RETURN jsonb_build_object(
      'accepted', true,
      'status', 'AWARDED',
      'awarded_colour', v_award_colour,
      'awarded_value', v_award_value,
      'exchange_group_id', v_exchange_id,
      'score_a', v_new_score_a,
      'score_b', v_new_score_b
    );
  END IF;

  RETURN jsonb_build_object(
    'accepted', true,
    'status', 'PENDING_AGREEMENT',
    'aka_votes', v_aka_count,
    'ao_votes', v_ao_count,
    'score_a', COALESCE(v_bout.score_a, 0),
    'score_b', COALESCE(v_bout.score_b, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.kt_process_wireless_signal(
  UUID, UUID, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TIMESTAMPTZ, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.kt_process_wireless_signal(
  UUID, UUID, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TIMESTAMPTZ, TEXT, TEXT
) TO service_role;

NOTIFY pgrst, 'reload schema';
