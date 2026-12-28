'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { db, resolveActiveTournamentDb, supabase } from '@/db/dbClient';
import { isKumiteCategory, type Bout, type Category, type Participant } from '@/db/types';
import { useTournament } from '@/context/TournamentContext';
import { officialBoutScores, savedPointHistory, validateScoreCorrection, type BoutReviewEntry } from '@/lib/boutReview';
import { loadBoutReviewEvents, type BoutJudgeSignal, type BoutTimelineEvent } from '@/lib/boutReviewEvents';
import { formatMatchTimer } from '@/lib/matchTimers';
import { buildAiVideoConsoleUrl } from '@/lib/aiVideoConsoleUrl';
import { useKumiteVideoReviewAccess } from '@/lib/video-review/access';
import { readArmedWirelessState, WIRELESS_SYNC_CHANNEL, type WirelessSyncMessage } from '@/lib/controllers/liveSync';
import PageHeader from '@/components/PageHeader';

const supervisorTabs = ['Live Monitor', 'Judge Signals', 'Official Scores', 'Timer Events', 'Corrections', 'Discrepancies', 'Event Timeline'] as const;

const inputClass = 'min-w-0 w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground';
const buttonClass = 'rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50';

export default function TournamentBoutRecords({ supervisor = false }: { supervisor?: boolean }) {
  const { activeTournamentId } = useTournament();
  return <TournamentBoutReview key={activeTournamentId ?? 'none'} supervisor={supervisor} />;
}

function TournamentBoutReview({ supervisor }: { supervisor: boolean }) {
  const { canReview: canReviewVideo } = useKumiteVideoReviewAccess();
  const player = useRef<HTMLVideoElement>(null);
  const [live, setLive] = useState<{ id: string; seconds: number; at: number; running: boolean } | null>(null);
  const [panel, setPanel] = useState<{ id: string; state: Extract<WirelessSyncMessage, { type: 'JUDGE_PANEL_STATE' }> } | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  const [recordsUnavailable, setRecordsUnavailable] = useState(false);
  const { activeTournamentId, userRole, userEmail, tatamiId, takeoverTatami } = useTournament();
  const operatorTatami = takeoverTatami || tatamiId;
  const title = supervisor ? 'Score Supervisor Console' : 'Referee Console';
  const [tab, setTab] = useState<(typeof supervisorTabs)[number]>('Live Monitor');
  const [data, setData] = useState<{ local: boolean; bouts: Bout[]; categories: Category[]; participants: Pick<Participant, 'id' | 'full_name'>[] } | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [kind, setKind] = useState('All events');
  const [remote, setRemote] = useState<{ boutId?: string; events: BoutTimelineEvent[]; failed: string[]; signals: BoutJudgeSignal[] } | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [correctionMessage, setCorrectionMessage] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    let loading = false;
    async function load() {
      if (!activeTournamentId || loading) return;
      loading = true;
      try {
        const local = await resolveActiveTournamentDb();
        if (local?.tournament.id === activeTournamentId) {
          if (current) {
            setReadAt(Date.now());
            setRecordsUnavailable(false);
            setData({
            local: true,
            bouts: (local.bouts ?? []).filter(bout => !bout.tournament_id || bout.tournament_id === activeTournamentId),
            categories: local.categories ?? [],
            participants: local.participants ?? [],
            });
          }
          return;
        }
        if (!supabase) throw new Error('Tournament database is unavailable.');
        const [bouts, categories, participants] = await Promise.all([
          supabase.from('bouts').select('*').eq('tournament_id', activeTournamentId).order('round_no').order('bout_no'),
          supabase.from('categories').select('*').eq('tournament_id', activeTournamentId).order('name'),
          supabase.from('participants').select('id,full_name').eq('tournament_id', activeTournamentId),
        ]);
        if (bouts.error || categories.error || participants.error) throw new Error('Could not load tournament bouts.');
        if (current) {
          setReadAt(Date.now());
          setRecordsUnavailable(false);
          setData({ local: false, bouts: bouts.data ?? [], categories: categories.data ?? [], participants: participants.data ?? [] });
        }
      } catch {
        if (current) setRecordsUnavailable(true);
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = !supervisor && !saving ? setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 5000) : undefined;
    return () => { current = false; clearInterval(timer); };
  }, [activeTournamentId, version, supervisor, saving]);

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

  const canWrite = Boolean(userEmail) && (userRole === 'Admin' || userRole === 'Superadmin'
      || (userRole === 'Co-Admin' && Boolean(operatorTatami) && String(operatorTatami) === boutTatami));

  const mayCorrect = supervisor && canWrite && Boolean(category && bout?.status === 'Completed' && bout.winner_id);
  const canSaveReview = Boolean(data?.local || (bout && 'review_log' in bout));

  useEffect(() => {
    if (supervisor || !bout?.id || !boutTatami || typeof BroadcastChannel === 'undefined') return;
    const scoreboard = new BroadcastChannel('wkf-scoreboard-sync');
    const wireless = new BroadcastChannel(WIRELESS_SYNC_CHANNEL);
    scoreboard.onmessage = ({ data: message }) => {
      if (message?.type !== 'SYNC_MATCH_STATE' || message.boutId !== bout.id
        || String(message.tatami) !== `Tatami ${boutTatami}` || !Number.isFinite(message.timeLeft)) return;
      setLive({ id: bout.id, seconds: Math.ceil(message.timeLeft / 10), at: Date.now(), running: Boolean(message.timerActive) });
    };
    wireless.onmessage = ({ data: message }: MessageEvent<WirelessSyncMessage>) => {
      const armed = readArmedWirelessState();
      if (message?.type !== 'JUDGE_PANEL_STATE' || armed?.tournamentId !== activeTournamentId
        || armed?.boutId !== bout.id || armed?.tatamiId !== boutTatami) return;
      setPanel({ id: bout.id, state: message });
    };
    return () => { scoreboard.close(); wireless.close(); };
  }, [supervisor, activeTournamentId, bout?.id, boutTatami]);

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

  async function saveRefereeEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeTournamentId || !bout || supervisor || !canWrite || !canSaveReview || saving) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const text = String(fields.get('note') ?? '').trim();
    const kind = fields.get('entryKind');
    setError('');
    setCorrectionMessage('');
    if (!text || text.length > 1000) { setError('Enter 1 to 1,000 characters.'); return; }
    if (kind !== 'Referee note' && !(kind === 'Correction request' && bout.status === 'Completed')
      && !(kind === 'Video review decision' && canReviewVideo && discipline === 'Kumite')) return;
    setSaving(true);
    try {
      const updated = await db.bouts.appendReview(bout, {
        id: crypto.randomUUID(), kind, at: new Date().toISOString(), actor: userEmail, text,
      }, activeTournamentId);
      setData(previous => previous && { ...previous, bouts: previous.bouts.map(item => item.id === updated.id ? updated : item) });
      form.reset();
      setCorrectionMessage(kind === 'Correction request' ? 'Request saved for Score Supervisor.' : 'Review entry saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the review entry.');
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!activeTournamentId || !bout?.id) return;
    let current = true;
    let loading = false;
    async function loadEvents(tournamentId: string, boutId: string) {
      if (loading) return;
      loading = true;
      try {
        const result = await loadBoutReviewEvents(tournamentId, boutId, boutTatami);
        if (current) setRemote({ ...result, boutId });
      } catch {
        if (current) setRemote({ boutId, events: [], signals: [], failed: ['Bout timeline'] });
      } finally {
        loading = false;
      }
    }
    void loadEvents(activeTournamentId, bout.id);
    const timer = supervisor ? undefined : setInterval(() => {
      if (document.visibilityState === 'visible') void loadEvents(activeTournamentId, bout.id);
    }, 4000);
    return () => { current = false; clearInterval(timer); };
  }, [activeTournamentId, bout?.id, boutTatami, version, supervisor]);

  const nameOf = (id: string | null) => data?.participants.find(participant => participant.id === id)?.full_name ?? '—';
  const refresh = useCallback(() => {
    setError('');
    setRecordsUnavailable(false);
    setRemote(null);
    setVersion(previous => previous + 1);
  }, []);

  const selectedEvents = remote?.boutId === bout?.id ? remote : null;
  const liveClock = live && live.id === bout?.id && bout?.status === 'Running' && readAt && live.at + 6000 >= readAt ? live : null;
  const judgePanel = panel && panel.id === bout?.id && panel.state.isOpen && bout?.status === 'Running' ? panel.state : null;
  const award = selectedEvents?.signals.find(signal => signal.agreement_status === 'AWARDED' && signal.awarded_colour && signal.awarded_value);
  const aiReviewUrl = bout && boutTatami && canReviewVideo && discipline === 'Kumite'
    ? buildAiVideoConsoleUrl({ tournament: activeTournamentId, bout: bout.id, tatami: boutTatami }) : null;
  const replayUrl = canReviewVideo && bout?.vr_file_url && /^(https:\/\/|\/(?![/\\]))/i.test(bout.vr_file_url) ? bout.vr_file_url : null;

  function seekReplay(at: string) {
    const start = typeof bout?.vr_metadata?.startedAt === 'string' ? Date.parse(bout.vr_metadata.startedAt) : NaN;
    const offset = (Date.parse(at) - start) / 1000;
    const video = player.current;
    if (!video || !Number.isFinite(offset) || offset < 0 || (Number.isFinite(video.duration) && offset > video.duration)) {
      setError('This event falls outside the saved recording, or its start time is unavailable.');
      return;
    }
    setError('');
    video.currentTime = offset;
    video.scrollIntoView({ block: 'nearest' });
  }

  const reviewLog = (bout as (Bout & { review_log?: BoutReviewEntry[] }) | undefined)?.review_log ?? [];
  const timeline: BoutTimelineEvent[] = bout ? [
    ...savedPointHistory(bout),
    ...reviewLog.map(entry => ({
      ...entry,
      text: entry.kind === 'Correction'
        ? `${entry.before.join('–')} → ${entry.after.join('–')} · ${entry.text} · ${entry.actor}`
        : `${entry.text} · ${entry.actor}`,
    })),
    ...(selectedEvents?.events ?? []),
  ].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')) : [];

  const supervisorFilter = { 'Judge Signals': 'Judge signal', 'Timer Events': 'Timer', Corrections: 'Correction' } as const;
  const eventKind = supervisor && tab in supervisorFilter
    ? supervisorFilter[tab as keyof typeof supervisorFilter]
    : kind;
  const visibleEvents = timeline.filter(item => !eventKind || eventKind === 'All events' || item.kind === eventKind || (tab === 'Corrections' && item.kind === 'Correction request'));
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
                setError('');
                setRemote(null);
                setKind('All events');
              }}>
                <option value="">{!data ? (recordsUnavailable ? 'Bouts unavailable' : 'Loading bouts…') : visibleBouts.length ? 'Select a bout' : data.bouts.length && (statusFilter !== 'All' || categoryFilter) ? 'No bouts match these filters' : userRole === 'Co-Admin' && data.bouts.length ? 'No bouts assigned to this tatami' : 'No saved bouts in this tournament'}</option>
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
        {recordsUnavailable && <p role="status">Tournament records unavailable. Displayed data may be out of date.</p>}
        {!supervisor && readAt && <p className="text-sm text-muted-foreground">Records checked at {new Date(readAt).toLocaleTimeString()} · {data?.local ? 'Tournament snapshot' : 'Cloud records'}{liveClock ? ' · Tatami clock connected' : ''}</p>}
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
                {isKumiteCategory(category) && (liveClock || bout.timer_seconds != null) && <div><dt>{liveClock ? 'Tatami clock' : 'Saved clock'}</dt><dd>{formatMatchTimer(liveClock?.seconds ?? bout.timer_seconds ?? 0)}{liveClock?.running ? ' · Running' : ''}</dd></div>}
              </dl>
              {bout.notes && <p className="whitespace-pre-wrap">{bout.notes}</p>}
            </section>}
            {!supervisor && discipline === 'Kumite' && (
              <section className="space-y-3 rounded-xl border border-border p-4">
                <h2 className="text-lg font-bold">Four-judge panel</h2>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(['J1', 'J2', 'J3', 'J4'] as const).map(judge => {
                    const signal = selectedEvents?.signals.find(item => item.judge_id === judge);
                    const recent = judgePanel?.signals[judge];
                    return <div key={judge} className="rounded border border-border p-2">
                      <strong>{judge}</strong>
                      <p>{recent ? `${recent.colour} +${recent.value}` : signal ? `${signal.colour} +${signal.score_value} · ${signal.accepted ? 'Accepted' : 'Rejected'}` : 'No signal'}</p>
                    </div>;
                  })}
                </div>
                <p>{judgePanel?.agreement.status === 'AGREED'
                  ? `Suggested award · ${judgePanel.agreement.colour} +${judgePanel.agreement.value}`
                  : judgePanel?.agreement.status === 'AIUCHI_CONFLICT' ? 'Both sides signalled agreement. Referee decision required.' : 'No live award suggestion.'}</p>
                {award && <p>Last recorded wireless award · {award.awarded_colour} +{award.awarded_value}</p>}
              </section>
            )}
            {!supervisor && canReviewVideo && discipline === 'Kumite' && (
              <section className="space-y-3 rounded-xl border border-border p-4">
                <h2 className="text-lg font-bold">Video review</h2>
                {replayUrl ? <video key={replayUrl} ref={player} className="w-full rounded bg-black" src={replayUrl} controls playsInline preload="metadata" />
                  : <p>No playable recording is attached to this bout.</p>}
                {aiReviewUrl && <a href={aiReviewUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">Open AI suggestions for this bout</a>}
              </section>
            )}
            {!supervisor && canWrite && (canSaveReview ? (
              <form key={bout.id} onSubmit={saveRefereeEntry} className="space-y-3 rounded-xl border border-border p-4">
                <h2 className="text-lg font-bold">Add bout record</h2>
                <label className="grid gap-1">Record type
                  <select name="entryKind" className={inputClass}>
                    <option>Referee note</option>
                    {bout.status === 'Completed' && <option>Correction request</option>}
                    {canReviewVideo && discipline === 'Kumite' && <option>Video review decision</option>}
                  </select>
                </label>
                <label className="grid gap-1">Note, decision or reason
                  <textarea name="note" className={inputClass} rows={3} maxLength={1000} required />
                </label>
                <button type="submit" className={buttonClass} disabled={saving}>{saving ? 'Saving…' : 'Save bout record'}</button>
                {correctionMessage && <p role="status">{correctionMessage}</p>}
              </form>
            ) : <p>Saving referee records requires the correction-history update for this tournament database.</p>)}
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
                  {['All events', 'Score', 'Scoring event', 'Judge signal', 'Referee decision', 'Timer', 'Video review', 'Referee note', 'Correction request', 'Video review decision'].map(item => <option key={item}>{item}</option>)}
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
                      {!supervisor && replayUrl && item.at && <button type="button" className="text-primary underline" onClick={() => seekReplay(item.at!)}>Go to replay time</button>}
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
