import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { authorizeWirelessOperator, BOUT_ID_RE, checkRateLimit, UUID_RE } from '@/lib/controllers/serverAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tournamentId = searchParams.get('tournamentId')?.trim() || '';
  const tatamiId = searchParams.get('tatamiId')?.trim() || '';

  if (!UUID_RE.test(tournamentId) || !tatamiId || tatamiId.length > 50) {
    return NextResponse.json({ success: false, error: 'Valid tournamentId and tatamiId are required.' }, { status: 422 });
  }

  const auth = await authorizeWirelessOperator(request, { tournamentId, tatamiId });
  if ('error' in auth) return auth.error;

  const { data, error } = await auth.serviceDb
    .from('kt_wireless_tatami_configs')
    .select('tournament_id, tatami_id, wireless_enabled, scoring_mode, active_bout_id, agreement_window_ms, chord_window_ms, rule_version, judge_assignments, session_token_id, session_expires_at, updated_by, updated_at')
    .eq('tournament_id', tournamentId)
    .eq('tatami_id', tatamiId)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ success: false, error: 'Unable to load wireless configuration.' }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    config: data ?? {
      tournament_id: tournamentId,
      tatami_id: tatamiId,
      wireless_enabled: false,
      scoring_mode: 'manual',
      active_bout_id: null,
      agreement_window_ms: 1500,
      chord_window_ms: 150,
      rule_version: 'WKF-KUMITE-2024-2026-V1',
      judge_assignments: {},
      session_token_id: null,
      session_expires_at: null,
      updated_by: null,
      updated_at: null,
    },
  });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Malformed JSON payload.' }, { status: 400 });
  }

  const tournamentId = typeof body.tournamentId === 'string' ? body.tournamentId.trim() : '';
  const tatamiId = typeof body.tatamiId === 'string' ? body.tatamiId.trim() : '';
  const wirelessEnabled = body.wirelessEnabled === true;
  const scoringMode = typeof body.scoringMode === 'string' ? body.scoringMode : 'manual';
  const activeBoutId = typeof body.activeBoutId === 'string' && body.activeBoutId.trim() ? body.activeBoutId.trim() : null;
  const chordWindowMs = typeof body.chordWindowMs === 'number' ? Math.round(body.chordWindowMs) : 150;
  const agreementWindowMs = typeof body.agreementWindowMs === 'number' ? Math.round(body.agreementWindowMs) : 1500;

  if (
    !UUID_RE.test(tournamentId) ||
    !tatamiId ||
    tatamiId.length > 50 ||
    !['manual', 'wireless', 'hybrid'].includes(scoringMode) ||
    (activeBoutId && !BOUT_ID_RE.test(activeBoutId)) ||
    chordWindowMs < 50 ||
    chordWindowMs > 300 ||
    agreementWindowMs < 500 ||
    agreementWindowMs > 3000
  ) {
    return NextResponse.json({ success: false, error: 'Invalid wireless configuration parameters.' }, { status: 422 });
  }

  const auth = await authorizeWirelessOperator(request, { tournamentId, tatamiId });
  if ('error' in auth) return auth.error;

  if (!checkRateLimit(`cfg:${auth.operator.email}:${tournamentId}:${tatamiId}`, 60, 60_000)) {
    return NextResponse.json({ success: false, error: 'Rate limit exceeded.' }, { status: 429 });
  }

  const effectiveMode = wirelessEnabled ? scoringMode : 'manual';
  let sessionTokenId: string | null = null;
  let sessionExpiresAt: string | null = null;

  if (wirelessEnabled && effectiveMode !== 'manual') {
    if (!activeBoutId) {
      return NextResponse.json({ success: false, error: 'An active bout is required to arm wireless scoring.' }, { status: 422 });
    }
    let boutStatus: string | null = null;
    if (UUID_RE.test(activeBoutId)) {
      const { data: bout, error: boutErr } = await auth.serviceDb
        .from('bouts')
        .select('id, tournament_id, status')
        .eq('id', activeBoutId)
        .maybeSingle();

      if (boutErr) {
        return NextResponse.json({ success: false, error: 'Failed to verify active bout.' }, { status: 500 });
      }
      if (bout) {
        if (bout.tournament_id && bout.tournament_id !== tournamentId) {
          return NextResponse.json({ success: false, error: 'Active bout does not belong to this tournament.' }, { status: 404 });
        }
        boutStatus = bout.status;
      }
    }
    if (!boutStatus) {
      // KarateTech mockStore / Single Bout System / tournament_databases bouts may use UUIDs or string IDs stored in data_blob
      const { data: td } = await auth.serviceDb
        .from('tournament_databases')
        .select('data_blob')
        .eq('tournament_id', tournamentId)
        .maybeSingle();
      const blobBouts = Array.isArray((td as any)?.data_blob?.bouts) ? (td as any).data_blob.bouts : [];
      const blobBout = blobBouts.find((b: any) => b?.id === activeBoutId);
      if (blobBout?.status) {
        boutStatus = String(blobBout.status);
      }
    }
    if (boutStatus === 'Completed') {
      return NextResponse.json({ success: false, error: 'Cannot arm wireless scoring on a completed bout.' }, { status: 409 });
    }
    sessionTokenId = randomUUID();
    sessionExpiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  }

  const judgeAssignments =
    body.judgeAssignments && typeof body.judgeAssignments === 'object' && !Array.isArray(body.judgeAssignments)
      ? body.judgeAssignments
      : {};

  const { data: saved, error: saveErr } = await auth.serviceDb
    .from('kt_wireless_tatami_configs')
    .upsert(
      {
        tournament_id: tournamentId,
        tatami_id: tatamiId,
        wireless_enabled: wirelessEnabled,
        scoring_mode: effectiveMode,
        active_bout_id: activeBoutId,
        agreement_window_ms: agreementWindowMs,
        chord_window_ms: chordWindowMs,
        judge_assignments: judgeAssignments,
        session_token_id: sessionTokenId,
        session_expires_at: sessionExpiresAt,
        updated_by: auth.operator.email,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'tournament_id,tatami_id' }
    )
    .select()
    .single();

  if (saveErr || !saved) {
    return NextResponse.json({ success: false, error: 'Failed to save wireless configuration.' }, { status: 500 });
  }

  await auth.serviceDb.from('kt_wireless_audit_logs').insert({
    tournament_id: tournamentId,
    tatami_id: tatamiId,
    bout_id: activeBoutId,
    actor_email: auth.operator.email,
    actor_role: auth.operator.role,
    event_category: wirelessEnabled ? 'MODE_CHANGED' : 'WIRELESS_TOGGLED',
    details: {
      wireless_enabled: wirelessEnabled,
      scoring_mode: effectiveMode,
      chord_window_ms: chordWindowMs,
      agreement_window_ms: agreementWindowMs,
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 200) : null,
    },
  });

  return NextResponse.json({ success: true, config: saved });
}
