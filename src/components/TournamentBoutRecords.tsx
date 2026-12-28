'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { db, resolveActiveTournamentDb, supabase } from '@/db/dbClient';
import { isKumiteCategory, type Bout, type Category, type Participant } from '@/db/types';
import { useTournament } from '@/context/TournamentContext';
import { officialBoutScores, savedPointHistory, validateScoreCorrection, type BoutReviewEntry } from '@/lib/boutReview';
import { loadBoutReviewEvents, type BoutTimelineEvent } from '@/lib/boutReviewEvents';
import { formatMatchTimer } from '@/lib/matchTimers';
import PageHeader from '@/components/PageHeader';

const supervisorTabs = ['Live Monitor', 'Judge Signals', 'Official Scores', 'Timer Events', 'Corrections', 'Discrepancies', 'Event Timeline'] as const;

const inputClass = 'min-w-0 w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground';
const buttonClass = 'rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50';

export default function TournamentBoutRecords({ supervisor = false }: { supervisor?: boolean }) {
  const { activeTournamentId } = useTournament();
  return <TournamentBoutReview key={activeTournamentId ?? 'none'} supervisor={supervisor} />;
}

function TournamentBoutReview({ supervisor }: { supervisor: boolean }) {
  const { activeTournamentId, userRole, userEmail, tatamiId, takeoverTatami } = useTournament();
  const operatorTatami = takeoverTatami || tatamiId;
  const title = supervisor ? 'Score Supervisor Console' : 'Referee Console';
  const [tab, setTab] = useState<(typeof supervisorTabs)[number]>('Live Monitor');
  const [data, setData] = useState<{ local: boolean; bouts: Bout[]; categories: Category[]; participants: Pick<Participant, 'id' | 'full_name'>[] } | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [kind, setKind] = useState('All events');
  const [remote, setRemote] = useState<{ boutId?: string; events: BoutTimelineEvent[]; failed: string[] } | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [correctionMessage, setCorrectionMessage] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    async function load() {
      if (!activeTournamentId) return;
      try {
        const local = await resolveActiveTournamentDb();
        if (local?.tournament.id === activeTournamentId) {
          if (current) setData({
            local: true,
            bouts: (local.bouts ?? []).filter(bout => !bout.tournament_id || bout.tournament_id === activeTournamentId),
            categories: local.categories ?? [],
            participants: local.participants ?? [],
          });
          return;
        }
        if (!supabase) throw new Error('Tournament database is unavailable.');
        const [bouts, categories, participants] = await Promise.all([
          supabase.from('bouts').select('*').eq('tournament_id', activeTournamentId).order('round_no').order('bout_no'),
          supabase.from('categories').select('*').eq('tournament_id', activeTournamentId).order('name'),
          supabase.from('participants').select('id,full_name').eq('tournament_id', activeTournamentId),
        ]);
        if (bouts.error || categories.error || participants.error) throw new Error('Could not load tournament bouts.');
        if (current) setData({ local: false, bouts: bouts.data ?? [], categories: categories.data ?? [], participants: participants.data ?? [] });
      } catch {
        if (current) setError('Could not load tournament bouts. Refresh records to try again.');
      }
    }
    void load();
    return () => { current = false; };
  }, [activeTournamentId, version]);

  const visibleBouts = data?.bouts.filter(bout =>
    (userRole !== 'Co-Admin' || String(operatorTatami ?? '') === bout.tatami?.match(/\d+/)?.[0]) &&
    (statusFilter === 'All' || bout.status === statusFilter) && (!categoryFilter || bout.category_id === categoryFilter)
  ) ?? [];
  const bout = visibleBouts.find(item => item.id === selectedId)
    ?? visibleBouts.find(item => item.status === 'Running')
    ?? (visibleBouts.length === 1 ? visibleBouts[0] : undefined);
  const category = data?.categories.find(item => item.id === bout?.category_id);
  const discipline = isKumiteCategory(category) ? 'Kumite' : 'Kata';
  const scores: [number, number] = bout ? officialBoutScores(bout, discipline) : [0, 0];
  const boutTatami = bout?.tatami?.match(/\d+/)?.[0];

  const mayCorrect = supervisor && Boolean(userEmail && category && bout?.status === 'Completed' && bout.winner_id)
    && (userRole === 'Admin' || userRole === 'Superadmin'
      || (userRole === 'Co-Admin' && Boolean(operatorTatami) && String(operatorTatami) === boutTatami));

  const correctionStorageReady = Boolean(data?.local || (bout && 'review_log' in bout
    && (discipline === 'Kumite' || ('total_score_a' in bout && 'total_score_b' in bout))));

  async function saveCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeTournamentId || !bout || !mayCorrect || !correctionStorageReady || saving) return;
    setError('');
    setCorrectionMessage('');
    const form = event.currentTarget;
    const fields = new FormData(form);
    const text = String(fields.get('reason') ?? '').trim();
    if (!text || text.length > 1000) {
      setError('Enter a correction reason of 1 to 1,000 characters.');
      return;
    }
    const aka = Number.parseFloat(String(fields.get('aka') ?? ''));
    const ao = Number.parseFloat(String(fields.get('ao') ?? ''));
    setSaving(true);
    try {
      validateScoreCorrection(bout, aka, ao, discipline);
      const updated = await db.bouts.appendReview(bout, {
        id: crypto.randomUUID(), kind: 'Correction', at: new Date().toISOString(),
        actor: userEmail, text, discipline, before: scores, after: [aka, ao],
      }, activeTournamentId);
      setData(previous => previous && {
        ...previous,
        bouts: previous.bouts.map(item => item.id === updated.id ? updated : item),
      });
      form.reset();
      setCorrectionMessage('Corrected score saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the score correction.');
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    let current = true;
    if (activeTournamentId && bout?.id) {
      loadBoutReviewEvents(activeTournamentId, bout.id, boutTatami).then(result => {
        if (current) setRemote({ ...result, boutId: bout.id });
      }).catch(() => {
        if (current) setRemote({ boutId: bout.id, events: [], failed: ['Bout timeline'] });
      });
    }
    return () => { current = false; };
  }, [activeTournamentId, bout?.id, boutTatami, version]);

  const nameOf = (id: string | null) => data?.participants.find(participant => participant.id === id)?.full_name ?? '—';
  const refresh = useCallback(() => {
    setError('');
    setRemote(null);
    setVersion(previous => previous + 1);
  }, []);

  const selectedEvents = remote?.boutId === bout?.id ? remote : null;
  const reviewLog = (bout as (Bout & { review_log?: BoutReviewEntry[] }) | undefined)?.review_log ?? [];
  const timeline: BoutTimelineEvent[] = bout ? [
    ...savedPointHistory(bout),
    ...reviewLog.map(entry => ({
      ...entry,
      text: entry.kind === 'Correction'
        ? `${entry.before.join('–')} → ${entry.after.join('–')} · ${entry.text} · ${entry.actor}`
        : entry.text,
    })),
    ...(selectedEvents?.events ?? []),
  ].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')) : [];

  const supervisorFilter = { 'Judge Signals': 'Judge signal', 'Timer Events': 'Timer', Corrections: 'Correction' } as const;
  const eventKind = supervisor && tab in supervisorFilter
    ? supervisorFilter[tab as keyof typeof supervisorFilter]
    : kind;
  const visibleEvents = timeline.filter(item => !eventKind || eventKind === 'All events' || item.kind === eventKind);
  const showScore = !supervisor || tab === 'Live Monitor' || tab === 'Official Scores';
  const showEvents = !supervisor || tab === 'Event Timeline' || tab in supervisorFilter;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <PageHeader title={title} breadcrumbs={[{ label: 'Scoring', href: '/dashboard/operator' }, { label: title }]} />
      <main className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
        {!activeTournamentId ? <p>Open a tournament to recall its bouts.</p> : (
          <fieldset disabled={saving} className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-border p-4 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1">Bout status
              <select className={inputClass} value={statusFilter} onChange={event => { setStatusFilter(event.target.value); setSelectedId(''); }}>
                {['All', 'Scheduled', 'Running', 'Completed', 'Walkover'].map(status => <option key={status}>{status}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 gap-1">Category
              <select className={inputClass} value={categoryFilter} onChange={event => { setCategoryFilter(event.target.value); setSelectedId(''); }}>
                <option value="">All categories</option>
                {data?.categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 sm:col-span-2">Bout
              <select className={inputClass} value={bout?.id ?? ''} disabled={!visibleBouts.length} onChange={event => {
                setSelectedId(event.target.value);
                setCorrectionMessage('');
                setRemote(null);
                setKind('All events');
              }}>
                <option value="">{!data ? (error ? 'Bouts unavailable' : 'Loading bouts…') : visibleBouts.length ? 'Select a bout' : data.bouts.length && (statusFilter !== 'All' || categoryFilter) ? 'No bouts match these filters' : userRole === 'Co-Admin' && data.bouts.length ? 'No bouts assigned to this tatami' : 'No saved bouts in this tournament'}</option>
                {visibleBouts.map(item => (
                  <option key={item.id} value={item.id}>
                    {data?.categories.find(cat => cat.id === item.category_id)?.name} · R{item.round_no} B{item.bout_no} · {nameOf(item.participant_a_id)} / {nameOf(item.participant_b_id)}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className={buttonClass} onClick={refresh}>Refresh records</button>
          </fieldset>
        )}
        {error && <p role="alert">{error}</p>}
        {supervisor && (
          <nav aria-label="Score Supervisor views" className="flex flex-wrap gap-2">
            {supervisorTabs.map(view => (
              <button key={view} type="button" aria-pressed={tab === view} onClick={() => setTab(view)}
                className="rounded-lg border border-border px-3 py-2 aria-pressed:bg-primary aria-pressed:text-primary-foreground">
                {view}
              </button>
            ))}
          </nav>
        )}
        {supervisor && !bout && activeTournamentId && visibleBouts.length > 0 && <p>Select a bout to view {tab.toLowerCase()}.</p>}

        {bout && (
          <>
            {showScore && <section className="rounded-xl border border-border p-4">
              <h2 className="text-lg font-bold">R{bout.round_no} B{bout.bout_no} · {bout.status}</h2>
              <p>{category?.name} · {bout.tatami || 'Unassigned tatami'}</p>
              <dl className="my-4 grid gap-2 sm:grid-cols-2">
                <div><dt>AKA · {nameOf(bout.participant_a_id)}</dt><dd className="text-xl font-bold">{scores[0]}</dd></div>
                <div><dt>AO · {nameOf(bout.participant_b_id)}</dt><dd className="text-xl font-bold">{scores[1]}</dd></div>
                {bout.winner_id && <div><dt>Winner</dt><dd>{nameOf(bout.winner_id)}{bout.victory_method && ` · ${bout.victory_method}`}</dd></div>}
                {isKumiteCategory(category) && bout.timer_seconds != null && <div><dt>Saved clock</dt><dd>{formatMatchTimer(bout.timer_seconds)}</dd></div>}
              </dl>
              {bout.notes && <p className="whitespace-pre-wrap">{bout.notes}</p>}
            </section>}
            {supervisor && tab === 'Discrepancies' && (
              <section className="rounded-xl border border-border p-4">
                <h2 className="text-lg font-bold">Result checks</h2>
                <p>{bout.status !== 'Completed' ? 'Result checks are available after the bout is completed.'
                  : !bout.winner_id ? 'This completed bout has no recorded winner.'
                  : ![bout.participant_a_id, bout.participant_b_id].includes(bout.winner_id) ? 'The recorded winner is outside the bout lineup.'
                  : 'The recorded winner matches the bout lineup.'}</p>
              </section>
            )}

            {supervisor && tab === 'Corrections' && (
              mayCorrect && correctionStorageReady ? (
                <form key={`${bout.id}-${scores.join('-')}`} onSubmit={saveCorrection} className="space-y-3 rounded-xl border border-border p-4">
                  <h2 className="text-lg font-bold">Correct saved score</h2>
                  <p>Enter the official totals and the reason for the change. If the correction changes the winner, review the bracket before updating the result.</p>
                  <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
                    <label className="grid min-w-0 gap-1">AKA score
                      <input className={inputClass} name="aka" type="number" min="0" step={discipline === 'Kata' ? 'any' : 1} defaultValue={scores[0]} required />
                    </label>
                    <label className="grid min-w-0 gap-1">AO score
                      <input className={inputClass} name="ao" type="number" min="0" step={discipline === 'Kata' ? 'any' : 1} defaultValue={scores[1]} required />
                    </label>
                    <label className="grid min-w-0 gap-1 sm:col-span-2">Correction reason
                      <textarea className={inputClass} name="reason" maxLength={1000} rows={3} required />
                    </label>
                    <button className={buttonClass} type="submit">{saving ? 'Saving…' : 'Save corrected score'}</button>
                  </fieldset>
                </form>
              ) : <p>{mayCorrect
                ? 'This tournament database needs the score correction history update before corrections can be saved.'
                : 'Score corrections are available to authorized staff for completed bouts with a recorded winner.'}</p>
            )}
            {tab === 'Corrections' && correctionMessage && <p role="status">{correctionMessage}</p>}

            {showEvents && <section className="space-y-3 rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold">{supervisor ? tab : 'Bout timeline'}</h2>
                {(!supervisor || tab === 'Event Timeline') && <select aria-label="Filter timeline" className={inputClass} value={kind} onChange={event => setKind(event.target.value)}>
                  {['All events', 'Score', 'Scoring event', 'Judge signal', 'Referee decision', 'Timer', 'Video review'].map(item => <option key={item}>{item}</option>)}
                </select>}
              </div>
              {!selectedEvents && tab !== 'Corrections' && <p>Loading event records…</p>}
              {!!selectedEvents?.failed.length && <p>Unavailable event sources · {selectedEvents.failed.join(', ')}</p>}
              {visibleEvents.length ? (
                <ul className="divide-y divide-border">
                  {visibleEvents.map(item => (
                    <li key={item.id} className="py-2">
                      <span className="font-semibold">{item.kind}</span>{item.at && <time className="ml-2 text-sm text-muted-foreground" dateTime={item.at}>{new Date(item.at).toLocaleString()}</time>}
                      <p className="whitespace-pre-wrap break-words">{item.text}</p>
                    </li>
                  ))}
                </ul>
              ) : tab === 'Corrections' ? <p>No saved corrections for this bout.</p>
                : selectedEvents && (tab === 'Judge Signals'
                  ? !selectedEvents.failed.includes('Judge signals')
                  : !selectedEvents.failed.length) && <p>No saved events for this view.</p>}
            </section>}
          </>
        )}
      </main>
    </div>
  );
}
