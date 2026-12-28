import { basePath, supabase } from '@/db/dbClient';

export interface BoutTimelineEvent {
  id: string;
  kind: string;
  at: string | null;
  text: string;
}

export async function loadBoutReviewEvents(tournamentId: string, boutId: string, tatamiId?: string) {
  if (!supabase) return { events: [], failed: [] };
  const client = supabase;
  const sources = [
    { table: 'karate_scoring_events', label: 'Scoring event', date: 'event_at', details: 'event_type,side,score_type,score_value' },
    { table: 'karate_referee_decisions', label: 'Referee decision', date: 'decided_at', details: 'decision_type,side,score_type,notes' },
    { table: 'karate_timer_events', label: 'Timer', date: 'event_at', details: 'event_type,remaining_seconds' },
    { table: 'karate_video_review_events', label: 'Video review', date: 'event_at', details: 'event_type,requested_side,reviewer_notes' },
  ];
  const results = await Promise.allSettled(sources.map(async source => {
    const { data, error } = await client.from(source.table)
      .select(`id,${source.date},${source.details}`)
      .eq('tournament_id', tournamentId).eq('bout_id', boutId)
      .order(source.date, { ascending: false }).limit(200);
    if (error) throw error;
    return (data as unknown as Record<string, unknown>[]).map(row => ({
      id: `${source.table}-${row.id}`, kind: source.label, at: String(row[source.date]),
      text: source.details.split(',').flatMap(field => {
        const value = row[field];
        if (value == null || value === '') return [];
        return [field === 'remaining_seconds' ? `${value}s remaining` : String(value)];
      }).join(' · '),
    }));
  }));
  const events = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  const failed = sources.filter((_, index) => results[index].status === 'rejected').map(source => source.label);

  if (tatamiId) {
    try {
      const { data } = await client.auth.getSession();
      const token = data.session?.access_token;
      const params = new URLSearchParams({ tournamentId, boutId, tatamiId });
      const response = await fetch(`${basePath}/api/scoring/wireless/audit?${params}`, {
        cache: 'no-store',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!response.ok) throw new Error('Judge signals unavailable.');
      const { signals } = await response.json() as {
        signals: { id: string; server_received_at: string; judge_id: string; colour: string; score_value: number; accepted: boolean; rejection_reason?: string }[];
      };
      events.push(...signals.map(signal => ({
        id: `judge-${signal.id}`, kind: 'Judge signal', at: signal.server_received_at,
        text: `${signal.judge_id} · ${signal.colour} +${signal.score_value} · ${signal.accepted ? 'Accepted' : (signal.rejection_reason || 'Rejected')}`,
      })));
    } catch {
      failed.push('Judge signals');
    }
  }
  return { events, failed };
}
