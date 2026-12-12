'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Lock, PauseCircle, RefreshCw, ShieldAlert, X } from 'lucide-react';
import type { JudgeId, Value } from '@/lib/controllers/gesture';

export interface JudgeBoxSignal {
  colour: 'AKA' | 'AO';
  value: Value;
  at: number;
}

export interface WirelessAgreementSummary {
  status: 'PENDING' | 'AGREED' | 'AIUCHI_CONFLICT';
  colour: 'AKA' | 'AO' | null;
  value: Value | null;
  akaCount: number;
  aoCount: number;
}

interface WirelessJudgePopupModalProps {
  isOpen: boolean;
  signals: Record<JudgeId, JudgeBoxSignal | null>;
  agreement: WirelessAgreementSummary;
  akaName?: string;
  aoName?: string;
  readOnly?: boolean;
  onAward?: (side: 'aka' | 'ao', points: Value) => void;
  onAwardBoth?: (akaPoints: Value | 0, aoPoints: Value | 0) => void;
  onRefresh?: () => void;
  onDismiss?: () => void;
}

const JUDGES: JudgeId[] = ['J1', 'J2', 'J3', 'J4'];

function formatValueLabel(v: Value): string {
  if (v === 1) return 'YUKO (+1)';
  if (v === 2) return 'WAZA-ARI (+2)';
  return 'IPPON (+3)';
}

function JudgeFlagSvg({ side, className = 'w-8 h-8' }: { side: 'AKA' | 'AO'; className?: string }) {
  const fill = side === 'AKA' ? '#ef4444' : '#3b82f6';
  const stroke = side === 'AKA' ? '#fca5a5' : '#93c5fd';
  return (
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" className={className}>
      {/* Flag pole */}
      <rect x="6" y="4" width="3" height="28" rx="1.5" fill="#e2e8f0" />
      <circle cx="7.5" cy="4" r="2" fill="#f8fafc" />
      {/* Waving flag cloth */}
      <path
        d="M9 6.5C13.5 5 18 8.5 23 6.5C26 5.3 28.5 6 30.5 7.2V19.5C28.5 18.3 26 17.6 23 18.8C18 20.8 13.5 17.3 9 18.8V6.5Z"
        fill={fill}
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function WirelessJudgePopupModal({
  isOpen,
  signals,
  agreement,
  akaName,
  aoName,
  readOnly = false,
  onAward,
  onAwardBoth,
  onRefresh,
  onDismiss,
}: WirelessJudgePopupModalProps) {
  const [selectedAka, setSelectedAka] = useState<Value | 0>(0);
  const [selectedAo, setSelectedAo] = useState<Value | 0>(0);

  useEffect(() => {
    if (!isOpen || agreement.status === 'AGREED') return;
    const akaVotes = JUDGES.map(j => signals[j]).filter((s): s is JudgeBoxSignal => !!s && s.colour === 'AKA');
    const aoVotes = JUDGES.map(j => signals[j]).filter((s): s is JudgeBoxSignal => !!s && s.colour === 'AO');
    setSelectedAka(akaVotes.length > 0 ? (Math.min(...akaVotes.map(v => v.value)) as Value) : 0);
    setSelectedAo(aoVotes.length > 0 ? (Math.min(...aoVotes.map(v => v.value)) as Value) : 0);
  }, [isOpen, agreement.status, agreement.akaCount, agreement.aoCount, signals]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9999] bg-black/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="w-[96vw] max-w-[1600px] max-h-[94dvh] flex flex-col rounded-3xl border-2 border-amber-500/60 bg-[#0d111a] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 md:px-8 py-3.5 md:py-4 border-b border-white/10 bg-[#131926] shrink-0">
          <div className="flex flex-wrap items-center gap-3 md:gap-4">
            <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-300 text-xs md:text-sm font-black uppercase tracking-wider">
              <PauseCircle className="w-5 h-5" /> Timer Stopped (Yame)
            </span>
            <div>
              <h3 className="text-lg md:text-2xl font-black text-white uppercase tracking-wide">
                Referee View — 4-Judge Signal Panel
              </h3>
              <p className="text-xs md:text-base text-white/75 font-semibold">
                {akaName || 'AKA (Red)'} vs {aoName || 'AO (Blue)'}
              </p>
            </div>
          </div>
          {!readOnly && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close judge signal panel"
              className="p-2.5 rounded-xl text-white/70 hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <X className="w-6 h-6" />
            </button>
          )}
        </div>

        {/* 4 Judge Boxes (J1 - J4) */}
        <div className="p-4 md:p-7 space-y-4 md:space-y-5 overflow-y-auto">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-6">
            {JUDGES.map(j => {
              const sig = signals[j];
              const isAka = sig?.colour === 'AKA';
              const isAo = sig?.colour === 'AO';
              return (
                <div
                  key={j}
                  className={`rounded-2xl border-4 p-4 md:p-6 flex flex-col items-center justify-center text-center min-h-[150px] md:min-h-[210px] transition ${
                    isAka
                      ? 'bg-red-600/30 border-red-500 text-red-100 shadow-2xl shadow-red-900/50'
                      : isAo
                        ? 'bg-blue-600/30 border-blue-500 text-blue-100 shadow-2xl shadow-blue-900/50'
                        : 'bg-white/5 border-white/15 text-white/40'
                  }`}
                >
                  <span className="text-base md:text-xl font-black uppercase tracking-widest mb-2 opacity-95 inline-flex items-center gap-2">
                    {j}
                    {sig && <Lock className="w-4 h-4 text-amber-300" />}
                  </span>
                  {sig ? (
                    <>
                      <div className="flex items-center justify-center gap-2.5">
                        <JudgeFlagSvg side={sig.colour} className="w-9 h-9 md:w-12 md:h-12 drop-shadow-lg shrink-0" />
                        <span
                          className={`text-3xl md:text-5xl font-black uppercase tracking-wide ${
                            isAka ? 'text-red-300' : 'text-blue-300'
                          }`}
                        >
                          {sig.colour}
                        </span>
                      </div>
                      <span className="mt-2 text-lg md:text-2xl font-extrabold text-white">
                        {formatValueLabel(sig.value)}
                      </span>
                      <span className="mt-3 px-3 py-1 rounded-lg bg-black/50 border border-white/20 text-xs font-bold uppercase tracking-wider text-amber-300">
                        Locked
                      </span>
                    </>
                  ) : (
                    <span className="text-sm md:text-lg font-bold uppercase tracking-wider">
                      No Signal
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Small Result Summary Panel (Point | Flag Count in Red & Blue) */}
          {(() => {
            const akaSignals = JUDGES.map(j => ({ j, sig: signals[j] })).filter((x): x is { j: JudgeId; sig: JudgeBoxSignal } => x.sig?.colour === 'AKA');
            const aoSignals = JUDGES.map(j => ({ j, sig: signals[j] })).filter((x): x is { j: JudgeId; sig: JudgeBoxSignal } => x.sig?.colour === 'AO');
            const formatSidePoints = (list: Array<{ j: JudgeId; sig: JudgeBoxSignal }>) => {
              if (list.length === 0) return '—';
              const uniquePts = Array.from(new Set(list.map(x => x.sig.value))).sort((a, b) => a - b);
              return uniquePts.map(v => formatValueLabel(v)).join(' / ');
            };
            return (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className={`rounded-xl border px-4 py-2.5 flex items-center justify-between gap-3 ${
                  akaSignals.length > 0
                    ? 'bg-red-600/20 border-red-500/60 text-red-100'
                    : 'bg-white/[0.03] border-white/10 text-white/40'
                }`}>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[11px] font-black uppercase tracking-wider shrink-0">
                      AKA
                    </span>
                    <span className="text-xs md:text-sm font-black truncate">
                      {formatSidePoints(akaSignals)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-extrabold uppercase tracking-wider">
                      {akaSignals.length} {akaSignals.length === 1 ? 'Flag' : 'Flags'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {akaSignals.map(({ j }) => (
                        <span key={j} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-950/80 border border-red-400/50 text-white text-[10px] font-black">
                          <JudgeFlagSvg side="AKA" className="w-4 h-4 shrink-0" />
                          {j}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className={`rounded-xl border px-4 py-2.5 flex items-center justify-between gap-3 ${
                  aoSignals.length > 0
                    ? 'bg-blue-600/20 border-blue-500/60 text-blue-100'
                    : 'bg-white/[0.03] border-white/10 text-white/40'
                }`}>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-2 py-0.5 rounded bg-blue-600 text-white text-[11px] font-black uppercase tracking-wider shrink-0">
                      AO
                    </span>
                    <span className="text-xs md:text-sm font-black truncate">
                      {formatSidePoints(aoSignals)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-extrabold uppercase tracking-wider">
                      {aoSignals.length} {aoSignals.length === 1 ? 'Flag' : 'Flags'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {aoSignals.map(({ j }) => (
                        <span key={j} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-950/80 border border-blue-400/50 text-white text-[10px] font-black">
                          <JudgeFlagSvg side="AO" className="w-4 h-4 shrink-0" />
                          {j}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* WKF Agreement Result */}
          <div
            className={`rounded-2xl border-2 p-4 md:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
              agreement.status === 'AIUCHI_CONFLICT'
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                : agreement.colour === 'AKA'
                  ? 'bg-red-500/15 border-red-500/40 text-red-200'
                  : 'bg-blue-500/15 border-blue-500/40 text-blue-200'
            }`}
          >
            <div className="flex items-center gap-3">
              {agreement.status === 'AIUCHI_CONFLICT' ? (
                <ShieldAlert className="w-7 h-7 text-amber-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-7 h-7 shrink-0" />
              )}
              <div>
                <div className="text-lg md:text-xl font-black uppercase tracking-wide">
                  {agreement.status === 'AIUCHI_CONFLICT'
                    ? `Aiuchi Conflict (${agreement.akaCount} AKA vs ${agreement.aoCount} AO)`
                    : `${agreement.colour === 'AKA' ? agreement.akaCount : agreement.aoCount}/4 Judges Agreed: ${agreement.colour} ${agreement.value ? formatValueLabel(agreement.value) : ''}`}
                </div>
                <div className="text-xs md:text-sm opacity-85">
                  {readOnly
                    ? 'Awaiting referee / operator confirmation.'
                    : 'Match clock paused. Confirm score to update the scoreboard or dismiss to continue.'}
                </div>
              </div>
            </div>
          </div>

          {/* Referee / Operator Action Buttons */}
          {!readOnly && onAward && onRefresh && onDismiss && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                {agreement.status === 'AGREED' && agreement.colour && agreement.value ? (
                  <button
                    type="button"
                    onClick={() =>
                      onAward(agreement.colour === 'AKA' ? 'aka' : 'ao', agreement.value!)
                    }
                    className={`px-6 py-3.5 md:px-7 md:py-4 rounded-xl font-black text-sm md:text-lg uppercase tracking-wider text-white shadow-lg transition cursor-pointer ${
                      agreement.colour === 'AKA'
                        ? 'bg-red-600 hover:bg-red-500 shadow-red-600/30'
                        : 'bg-blue-600 hover:bg-blue-500 shadow-blue-600/30'
                    }`}
                  >
                    Confirm & Award {agreement.colour} {formatValueLabel(agreement.value)}
                  </button>
                ) : (
                  <div className="flex flex-col gap-3 w-full">
                    <div className="flex flex-wrap items-center gap-3">
                      {/* AKA Selector */}
                      <div className="flex items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 p-1.5">
                        <span className="px-2 text-xs font-black uppercase text-red-300">AKA</span>
                        {([0, 1, 2, 3] as const).map(val => (
                          <button
                            key={`aka-${val}`}
                            type="button"
                            onClick={() => setSelectedAka(val)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-black uppercase transition cursor-pointer ${
                              selectedAka === val
                                ? 'bg-red-600 text-white shadow'
                                : 'bg-black/30 text-red-200/70 hover:bg-red-500/20'
                            }`}
                          >
                            {val === 0 ? 'None' : `+${val}`}
                          </button>
                        ))}
                      </div>

                      {/* AO Selector */}
                      <div className="flex items-center gap-1.5 rounded-xl border border-blue-500/40 bg-blue-500/10 p-1.5">
                        <span className="px-2 text-xs font-black uppercase text-blue-300">AO</span>
                        {([0, 1, 2, 3] as const).map(val => (
                          <button
                            key={`ao-${val}`}
                            type="button"
                            onClick={() => setSelectedAo(val)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-black uppercase transition cursor-pointer ${
                              selectedAo === val
                                ? 'bg-blue-600 text-white shadow'
                                : 'bg-black/30 text-blue-200/70 hover:bg-blue-500/20'
                            }`}
                          >
                            {val === 0 ? 'None' : `+${val}`}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        disabled={selectedAka === 0 && selectedAo === 0}
                        onClick={() => {
                          if (selectedAka === 0 && selectedAo === 0) return;
                          if (onAwardBoth) {
                            onAwardBoth(selectedAka, selectedAo);
                          } else if (selectedAka > 0) {
                            onAward('aka', selectedAka as Value);
                          } else if (selectedAo > 0) {
                            onAward('ao', selectedAo as Value);
                          }
                        }}
                        className="px-5 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black font-black text-sm uppercase tracking-wider shadow-lg transition cursor-pointer"
                      >
                        {selectedAka > 0 && selectedAo > 0
                          ? `Send Both (AKA +${selectedAka} & AO +${selectedAo}) to Scoreboard`
                          : selectedAka > 0
                            ? `Send AKA +${selectedAka} to Scoreboard`
                            : selectedAo > 0
                              ? `Send AO +${selectedAo} to Scoreboard`
                              : 'Select Award to Send'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onRefresh}
                  className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-black text-sm uppercase tracking-wider cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  Refresh All Judges
                </button>
                <button
                  type="button"
                  onClick={onDismiss}
                  className="px-5 py-3.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm uppercase tracking-wider cursor-pointer"
                >
                  Dismiss / No Score
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
