'use client';

import React, { useState, useEffect } from 'react';
import { Clock, List, Settings } from 'lucide-react';
import { useTournament } from '@/context/TournamentContext';
import { db } from '@/db/dbClient';
import { isKumiteCategory, type Category } from '@/db/types';
import { MATCH_TIMER_GROUPS, MATCH_TIMER_PRESETS, categoryMatchDuration, formatMatchTimer, matchTimerGroup } from '@/lib/matchTimers';
import PageHeader from '@/components/PageHeader';

export default function TimerConsolePage() {
  const { activeTournamentId } = useTournament();
  return <TimerConsole key={activeTournamentId ?? 'default'} />;
}

function TimerConsole() {
  const { userRole, takeoverTatami, tatamiId } = useTournament();
  const effectiveTatami = String(takeoverTatami || tatamiId || 1);
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<'events' | 'config'>('config');

  const [categories, setCategories] = useState<Category[] | null>(null);
  const [selection, setSelection] = useState<Record<number, number>>({});
  const [categorySelections, setCategorySelections] = useState<Record<string, number>>({});
  const [savingTarget, setSavingTarget] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState('');
  const [loadError, setLoadError] = useState(false);
  const canSave = userRole === 'Admin' || userRole === 'Co-Admin' || userRole === 'Superadmin';

  useEffect(() => {
    let current = true;
    db.categories.list().then(items => {
      if (current) setCategories(items.filter(isKumiteCategory));
    }).catch(() => {
      if (current) setLoadError(true);
    });
    return () => {
      current = false;
    };
  }, []);

  const saveDurations = async (target: string, selectedCategories: Category[], seconds: number, label?: string) => {
    if (!canSave || savingTarget !== null) return;
    setSavingTarget(target);
    setSaveStatus('');
    const updatedAt = new Date().toISOString();
    const results = await Promise.allSettled(selectedCategories.map(category =>
      db.categories.update(category.id, {
        category_timer_seconds: seconds,
        category_timer_source: 'category',
        category_timer_updated_at: updatedAt,
      })
    ));
    const saved = new Map(results.flatMap(result =>
      result.status === 'fulfilled' && result.value.category_timer_seconds === seconds
        ? [[result.value.id, result.value] as const]
        : []
    ));
    setCategories(previous => previous?.map(category => saved.get(category.id) ?? category) ?? null);
    setCategorySelections(previous => Object.fromEntries(
      Object.entries(previous).filter(([id]) => !saved.has(id))
    ));
    setSaveStatus(saved.size === selectedCategories.length
      ? `Saved ${formatMatchTimer(seconds)} for ${label ?? `${saved.size} categories`}.`
      : `Saved ${saved.size} of ${selectedCategories.length} categories. Review category locks or connectivity and retry.`);
    setSavingTarget(null);
  };

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) return null;

  return (
    <div className="min-h-screen bg-[#07070a] text-white">
      <PageHeader
        title="Timekeeper Console"
        breadcrumbs={[
          { label: 'Scoring', href: '/dashboard/operator' },
          { label: 'Timer' }
        ]}
        contextBadges={[
          { label: 'KT3.0 Event Engine', value: 'Active', color: 'blue' },
          { label: 'Tatami', value: effectiveTatami, color: 'purple' }
        ]}
      />

      <div className="max-w-7xl mx-auto p-6">
        {/* KT3.0 Tab Bar */}
        <div className="flex items-center gap-0 overflow-x-auto scrollbar-none border-b border-white/10 mb-8">
          {([
            { id: 'config', label: 'Match Timer Setup', icon: <Settings className="h-4 w-4" /> },
            { id: 'events', label: 'Time Events', icon: <List className="h-4 w-4" /> },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`
                flex items-center gap-2 px-6 py-4 text-sm font-bold
                whitespace-nowrap border-b-2 transition-all duration-150
                ${activeTab === tab.id
                  ? 'border-yellow-400 text-yellow-400 bg-yellow-400/5'
                  : 'border-transparent text-gray-400 hover:text-white hover:bg-white/5'
                }
              `}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'config' ? (
          <section>
            <h2 className="text-xl font-bold mb-2">Kumite match durations</h2>
            <p className="text-gray-400 mb-5">Set a duration for a whole group or an individual category. Both scoring consoles apply the latest saved duration when a new bout opens.</p>
            {loadError ? <p role="alert">Could not load categories.</p> : categories === null ? <p>Loading categories…</p> : categories.length === 0 ? <p>No Kumite categories in this tournament.</p> : (
              <div className="grid gap-4 md:grid-cols-2">
                {MATCH_TIMER_GROUPS.map((group, index) => {
                  const groupTarget = `group-${index}`;
                  const members = categories.filter(category => matchTimerGroup(category) === index);
                  const durations = [...new Set(members.map(category => categoryMatchDuration(category)!))];
                  const [uniformDuration] = durations;
                  const seconds = selection[index] ?? (
                    MATCH_TIMER_PRESETS.some(preset => preset === uniformDuration) && durations.length === 1
                      ? uniformDuration
                      : group.defaultSeconds
                  );
                  return (
                    <article key={group.label} className="rounded-2xl border border-white/10 bg-white/5 p-5">
                      <h3 className="font-bold">{group.label}</h3>
                      <p className="mt-1 text-sm text-gray-400">
                        {members.length} categories · {durations.length > 1 ? 'Mixed durations' : formatMatchTimer(uniformDuration ?? group.defaultSeconds)}
                      </p>
                      <div className="mt-4 flex flex-wrap items-end gap-3">
                        <label className="grid gap-1 text-sm">
                          Duration
                          <select
                            className="rounded-lg border border-white/20 bg-gray-900 p-2"
                            value={seconds}
                            onChange={event => setSelection(previous => ({ ...previous, [index]: Number(event.target.value) }))}
                            disabled={!canSave || savingTarget !== null || !members.length}
                          >
                            {MATCH_TIMER_PRESETS.map(preset => <option key={preset} value={preset}>{formatMatchTimer(preset)}</option>)}
                          </select>
                        </label>
                        <button
                          className="rounded-lg bg-yellow-400 px-4 py-2 font-bold text-black disabled:opacity-50"
                          onClick={() => void saveDurations(groupTarget, members, seconds)}
                          disabled={!canSave || savingTarget !== null || !members.length}
                        >
                          {savingTarget === groupTarget ? 'Saving…' : 'Save Group'}
                        </button>
                      </div>
                      {!!members.length && (
                        <details className="mt-4 text-sm text-gray-300">
                          <summary className="cursor-pointer">Set individual category timers</summary>
                          <ul className="mt-2 max-h-72 divide-y divide-white/10 overflow-y-auto">
                            {members.map(category => {
                              const currentSeconds = categoryMatchDuration(category) ?? group.defaultSeconds;
                              const selectedSeconds = categorySelections[category.id] ?? currentSeconds;
                              const categoryTarget = `category-${category.id}`;
                              return (
                                <li key={category.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                  <span className="min-w-0 flex-1">{category.name}</span>
                                  <div className="flex items-center gap-2">
                                    <select
                                      aria-label={`Match duration for ${category.name}`}
                                      className="rounded-lg border border-white/20 bg-gray-900 p-2"
                                      value={selectedSeconds}
                                      onChange={event => setCategorySelections(previous => ({
                                        ...previous,
                                        [category.id]: Number(event.target.value),
                                      }))}
                                      disabled={!canSave || savingTarget !== null}
                                    >
                                      {!MATCH_TIMER_PRESETS.some(preset => preset === currentSeconds) && (
                                        <option value={currentSeconds}>{formatMatchTimer(currentSeconds)}</option>
                                      )}
                                      {MATCH_TIMER_PRESETS.map(preset => (
                                        <option key={preset} value={preset}>{formatMatchTimer(preset)}</option>
                                      ))}
                                    </select>
                                    <button
                                      aria-label={`Save match duration for ${category.name}`}
                                      className="rounded-lg border border-white/20 px-3 py-2 font-semibold text-white disabled:opacity-50"
                                      onClick={() => void saveDurations(categoryTarget, [category], selectedSeconds, category.name)}
                                      disabled={!canSave || savingTarget !== null || selectedSeconds === currentSeconds}
                                    >
                                      {savingTarget === categoryTarget ? 'Saving…' : 'Save'}
                                    </button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </details>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
            <p role="status" className="mt-4">{saveStatus}</p>
          </section>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center border border-white/10 bg-white/[0.02] rounded-2xl p-16 text-center">
            <Clock className="h-16 w-16 text-white/20 mb-6" />
            <h2 className="text-2xl font-black text-white/80 mb-2 tracking-wide uppercase">
              {activeTab} Console
            </h2>
            <p className="text-gray-400 max-w-lg mb-8">
              This specialized KT3.0 console view is currently under development. 
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
