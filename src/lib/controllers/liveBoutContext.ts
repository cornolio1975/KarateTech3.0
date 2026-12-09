'use client';

import { useCallback, useEffect, useState } from 'react';
import { db } from '@/db/dbClient';
import type { Bout } from '@/db/types';
import { useTournament } from '@/context/TournamentContext';

export function useLiveScoringContext(selectedTatami?: string) {
  const { activeTournamentId, tournamentName, tatamiId, takeoverTatami } = useTournament();
  const effectiveTatami = selectedTatami || String(takeoverTatami || tatamiId || '1');
  const [activeBout, setActiveBout] = useState<Bout | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (!activeTournamentId) {
        setActiveBout(null);
        return;
      }
      const bouts = await db.bouts.list();
      const tatamiLabel = `Tatami ${effectiveTatami}`;
      const match = bouts.find(
        b =>
          (!b.tournament_id || b.tournament_id === activeTournamentId) &&
          b.status === 'Running' &&
          (!b.tatami || b.tatami === tatamiLabel || b.tatami === effectiveTatami)
      );
      setActiveBout(match || null);
    } catch {
      setActiveBout(null);
    } finally {
      setLoading(false);
    }
  }, [activeTournamentId, effectiveTatami]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    activeTournamentId: activeTournamentId || '',
    tournamentName,
    effectiveTatami,
    activeBout,
    activeBoutId: activeBout?.id || '',
    hasActiveBout: Boolean(activeTournamentId && activeBout?.id),
    loading,
    refresh,
  };
}
