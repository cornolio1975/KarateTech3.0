import { NextResponse } from 'next/server';
import { authorizeWirelessOperator, BOUT_ID_RE, checkRateLimit, UUID_RE } from '@/lib/controllers/serverAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Malformed JSON payload.' }, { status: 400 });
  }

  const eventId = typeof body.eventId === 'string' ? body.eventId.trim() : '';
  const tournamentId = typeof body.tournamentId === 'string' ? body.tournamentId.trim() : '';
  const tatamiId = typeof body.tatamiId === 'string' ? body.tatamiId.trim() : '';
  const boutId = typeof body.boutId === 'string' ? body.boutId.trim() : '';
  const judgeId = typeof body.judgeId === 'string' ? body.judgeId.trim() : '';
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const controllerSessionId =
    typeof body.controllerSessionId === 'string' && body.controllerSessionId.trim()
      ? body.controllerSessionId.trim().slice(0, 120)
      : 'unknown';
  const colour = typeof body.colour === 'string' ? body.colour.trim() : '';
  const value = Number(body.value);
  const inputSource = typeof body.inputSource === 'string' ? body.inputSource.trim().slice(0, 60) : 'wireless_gamepad';
  const clientTimestamp = typeof body.clientTimestamp === 'string' ? body.clientTimestamp : new Date().toISOString();

  if (
    !UUID_RE.test(eventId) ||
    !UUID_RE.test(tournamentId) ||
    !tatamiId ||
    tatamiId.length > 50 ||
    !BOUT_ID_RE.test(boutId) ||
    !['J1', 'J2', 'J3', 'J4'].includes(judgeId) ||
    !UUID_RE.test(sessionId) ||
    !['AKA', 'AO'].includes(colour) ||
    ![1, 2, 3].includes(value) ||
    !Number.isFinite(Date.parse(clientTimestamp))
  ) {
    return NextResponse.json({ success: false, error: 'Invalid wireless scoring signal payload.' }, { status: 422 });
  }

  const auth = await authorizeWirelessOperator(request, { tournamentId, tatamiId });
  if ('error' in auth) return auth.error;

  if (!checkRateLimit(`sig:${auth.operator.email}:${tournamentId}:${tatamiId}:${judgeId}`, 30, 5_000)) {
    return NextResponse.json({ success: false, error: 'Signal rate limit exceeded.' }, { status: 429 });
  }

  const { data, error } = await auth.serviceDb.rpc('kt_process_wireless_signal', {
    p_event_id: eventId,
    p_tournament_id: tournamentId,
    p_tatami_id: tatamiId,
    p_bout_id: boutId,
    p_judge_id: judgeId,
    p_session_id: sessionId,
    p_controller_session_id: controllerSessionId,
    p_colour: colour,
    p_score_value: value,
    p_input_source: inputSource,
    p_client_timestamp: new Date(clientTimestamp).toISOString(),
    p_actor_email: auth.operator.email,
    p_actor_role: auth.operator.role,
  });

  if (error) {
    return NextResponse.json({ success: false, error: 'Failed to process wireless signal.' }, { status: 500 });
  }

  const accepted = Boolean(data?.accepted);
  return NextResponse.json(
    { success: accepted, result: data },
    { status: accepted ? 200 : 409 }
  );
}
