import type { Bout } from '@/db/types';

export type BoutReviewEntry = {
  id: string;
  at: string;
  actor: string;
  text: string;
} & (
  | { kind: 'Referee note' | 'Correction request' | 'Video review decision' }
  | { kind: 'Correction'; discipline: 'Kumite' | 'Kata'; before: [number, number]; after: [number, number] }
);

export function officialBoutScores(bout: Bout, discipline: 'Kumite' | 'Kata'): [number, number] {
  return discipline === 'Kata'
    ? [bout.total_score_a ?? bout.score_a, bout.total_score_b ?? bout.score_b]
    : [bout.score_a, bout.score_b];
}

export function validateScoreCorrection(bout: Bout, aka: number, ao: number, discipline: 'Kumite' | 'Kata' = 'Kumite') {
  if (bout.status !== 'Completed' || !bout.winner_id) throw new Error('Select a completed bout with a recorded winner.');
  if (![aka, ao].every(value => Number.isFinite(value) && value >= 0 && value <= 2147483647
    && (discipline === 'Kata' || Number.isSafeInteger(value)))) {
    throw new Error(discipline === 'Kata' ? 'Enter valid non-negative totals.' : 'Enter a valid non-negative whole number for each score.');
  }
  const [previousAka, previousAo] = officialBoutScores(bout, discipline);
  if (aka === previousAka && ao === previousAo) throw new Error('Change at least one score.');
  const winnerIsAka = bout.winner_id === bout.participant_a_id;
  const winnerIsAo = bout.winner_id === bout.participant_b_id;
  if ((!winnerIsAka && !winnerIsAo) || (winnerIsAka && aka < ao) || (winnerIsAo && ao < aka)) {
    throw new Error('This correction conflicts with the recorded winner. Review the result and bracket before changing the winner.');
  }
}

export function savedPointHistory(bout: Bout) {
  return ([['AKA', bout.points_aka_history], ['AO', bout.points_ao_history]] as const)
    .flatMap(([side, raw]) => {
      try {
        const entries: unknown = JSON.parse(raw || '[]');
        if (!Array.isArray(entries)) return [];
        return entries.flatMap((entry: unknown, index) => {
          if (!entry || typeof entry !== 'object' || !('points' in entry) || typeof entry.points !== 'number') return [];
          const timestamp = 'timestamp' in entry && typeof entry.timestamp === 'number' ? new Date(entry.timestamp) : null;
          const at = timestamp && Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null;
          return [{ id: `${side}-${index}`, kind: 'Score', at, text: `${side} +${entry.points}${'technique' in entry && typeof entry.technique === 'string' ? ` · ${entry.technique}` : ''}` }];
        });
      } catch {
        return [];
      }
    });
}
