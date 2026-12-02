import { NextResponse } from 'next/server';
import { receiverDb } from '@/lib/integrations/scms';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tournamentId = searchParams.get('tournamentId')?.trim() || '';
  if (!UUID_RE.test(tournamentId)) {
    return NextResponse.json({ success: false, error: 'Valid tournamentId is required.' }, { status: 400 });
  }
  try {
    const db = receiverDb();
    const { data, error } = await db
      .from('kt_scms_participant_links')
      .select('karate_participant_id, last_synced_at')
      .eq('tournament_id', tournamentId);
    if (error) {
      return NextResponse.json({ success: false, error: 'Unable to check SCMS intake timestamps.' }, { status: 503 });
    }
    const syncedAtById: Record<string, string> = {};
    for (const row of data || []) {
      if (row.karate_participant_id && row.last_synced_at) {
        syncedAtById[row.karate_participant_id] = row.last_synced_at;
      }
    }
    return NextResponse.json({ success: true, syncedAtById });
  } catch {
    return NextResponse.json({ success: false, error: 'SCMS intake check unavailable.' }, { status: 503 });
  }
}

