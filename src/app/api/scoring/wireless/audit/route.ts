import { NextResponse } from 'next/server';
import { authorizeWirelessOperator, BOUT_ID_RE, UUID_RE } from '@/lib/controllers/serverAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tournamentId = searchParams.get('tournamentId')?.trim() || '';
  const tatamiId = searchParams.get('tatamiId')?.trim() || '';
  const boutId = searchParams.get('boutId')?.trim() || '';
  const judgeId = searchParams.get('judgeId')?.trim() || '';
  const acceptedParam = searchParams.get('accepted')?.trim() || '';
  const search = searchParams.get('search')?.trim().toLowerCase() || '';
  const format = searchParams.get('format')?.trim() || 'json';

  if (tournamentId && !UUID_RE.test(tournamentId)) {
    return NextResponse.json({ success: false, error: 'Invalid tournamentId.' }, { status: 422 });
  }
  if (boutId && !BOUT_ID_RE.test(boutId)) {
    return NextResponse.json({ success: false, error: 'Invalid boutId.' }, { status: 422 });
  }

  const auth = await authorizeWirelessOperator(request, { tournamentId: tournamentId || null, tatamiId: tatamiId || null });
  if ('error' in auth) return auth.error;

  let auditQuery = auth.serviceDb
    .from('kt_wireless_audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);

  if (tournamentId) auditQuery = auditQuery.eq('tournament_id', tournamentId);
  if (tatamiId) auditQuery = auditQuery.eq('tatami_id', tatamiId);
  if (boutId) auditQuery = auditQuery.eq('bout_id', boutId);
  if (judgeId) auditQuery = auditQuery.eq('judge_id', judgeId);

  let signalQuery = auth.serviceDb
    .from('kt_wireless_judge_signals')
    .select('*')
    .order('server_received_at', { ascending: false })
    .limit(200);

  if (tournamentId) signalQuery = signalQuery.eq('tournament_id', tournamentId);
  if (tatamiId) signalQuery = signalQuery.eq('tatami_id', tatamiId);
  if (boutId) signalQuery = signalQuery.eq('bout_id', boutId);
  if (judgeId) signalQuery = signalQuery.eq('judge_id', judgeId);
  if (acceptedParam === 'true') signalQuery = signalQuery.eq('accepted', true);
  if (acceptedParam === 'false') signalQuery = signalQuery.eq('accepted', false);

  const [auditResult, signalResult] = await Promise.all([auditQuery, signalQuery]);
  if (auditResult.error || signalResult.error) {
    return NextResponse.json({ success: false, error: 'Wireless audit records are temporarily unavailable.' }, { status: 503 });
  }
  const auditRows = auditResult.data;
  const signalRows = signalResult.data;

  const filterText = (row: Record<string, unknown>) =>
    !search || JSON.stringify(row).toLowerCase().includes(search);

  const logs = (auditRows || []).filter(filterText);
  const signals = (signalRows || []).filter(filterText);

  if (format === 'csv') {
    const header = 'timestamp,type,tournament_id,tatami_id,bout_id,judge_id,actor_email,category_or_status,details\n';
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ...logs.map(l =>
        [l.created_at, 'AUDIT', l.tournament_id, l.tatami_id, l.bout_id, l.judge_id, l.actor_email, l.event_category, JSON.stringify(l.details)].map(esc).join(',')
      ),
      ...signals.map(s =>
        [s.server_received_at, 'SIGNAL', s.tournament_id, s.tatami_id, s.bout_id, s.judge_id, s.input_source, `${s.colour}:${s.score_value}:${s.agreement_status || (s.accepted ? 'ACCEPTED' : s.rejection_reason)}`, s.event_id].map(esc).join(',')
      ),
    ];
    return new NextResponse(header + lines.join('\n'), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="wireless-audit-${tournamentId || 'all'}.csv"`,
      },
    });
  }

  return NextResponse.json({ success: true, logs, signals });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Malformed JSON payload.' }, { status: 400 });
  }

  const tournamentId = typeof body.tournamentId === 'string' && UUID_RE.test(body.tournamentId) ? body.tournamentId : null;
  const tatamiId = typeof body.tatamiId === 'string' ? body.tatamiId.slice(0, 50) : null;
  const boutId = typeof body.boutId === 'string' && UUID_RE.test(body.boutId) ? body.boutId : null;
  const judgeId = typeof body.judgeId === 'string' && ['J1', 'J2', 'J3', 'J4'].includes(body.judgeId) ? body.judgeId : null;
  const eventCategory = typeof body.eventCategory === 'string' ? body.eventCategory.trim().slice(0, 60) : '';

  if (!eventCategory) {
    return NextResponse.json({ success: false, error: 'eventCategory is required.' }, { status: 422 });
  }

  const auth = await authorizeWirelessOperator(request, { tournamentId, tatamiId });
  if ('error' in auth) return auth.error;

  const { error } = await auth.serviceDb.from('kt_wireless_audit_logs').insert({
    tournament_id: tournamentId,
    tatami_id: tatamiId,
    bout_id: boutId,
    judge_id: judgeId,
    actor_email: auth.operator.email,
    actor_role: auth.operator.role,
    event_category: eventCategory,
    details: body.details && typeof body.details === 'object' ? body.details : {},
  });

  if (error) {
    return NextResponse.json({ success: false, error: 'Failed to record audit log.' }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
