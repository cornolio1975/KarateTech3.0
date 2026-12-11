'use client';

import React from 'react';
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
  onRefresh?: () => void;
  onDismiss?: () => void;
}

const JUDGES: JudgeId[] = ['J1', 'J2', 'J3', 'J4'];

function formatValueLabel(v: Value): string {
  if (v === 1) return 'YUKO (+1)';
  if (v === 2) return 'WAZA-ARI (+2)';
  return 'IPPON (+3)';
}

export default function WirelessJudgePopupModal({
  isOpen,
  signals,
  agreement,
  akaName,
  aoName,
  readOnly = false,
  onAward,
  onRefresh,
  onDismiss,
}: WirelessJudgePopupModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9999] bg-black/90 backdrop-blur-md flex items-center justify-center p-3 md:p-6">
      <div className="w-[96vw] max-w-[1600px] rounded-3xl border-2 border-amber-500/60 bg-[#0d111a] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 md:px-10 py-5 md:py-6 border-b border-white/10 bg-[#131926]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-300 text-sm md:text-base font-black uppercase tracking-wider">
              <PauseCircle className="w-6 h-6" /> Timer Stopped (Yame)
            </span>
            <div>
              <h3 className="text-2xl md:text-3xl font-black text-white uppercase tracking-wide">
                Referee View — 4-Judge Signal Panel
              </h3>
              <p className="text-base md:text-lg text-white/75 font-semibold">
                {akaName || 'AKA (Red)'} vs {aoName || 'AO (Blue)'}
              </p>
            </div>
          </div>
          {!readOnly && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close judge signal panel"
              className="p-3 rounded-xl text-white/70 hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <X className="w-7 h-7" />
            </button>
          )}
        </div>

        {/* 4 Judge Boxes (J1 - J4) */}
        <div className="p-6 md:p-10 space-y-6 md:space-y-8">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-8">
            {JUDGES.map(j => {
              const sig = signals[j];
              const isAka = sig?.colour === 'AKA';
              const isAo = sig?.colour === 'AO';
              return (
                <div
                  key={j}
                  className={`rounded-3xl border-4 p-6 md:p-8 flex flex-col items-center justify-center text-center min-h-[220px] md:min-h-[300px] transition ${
                    isAka
                      ? 'bg-red-600/30 border-red-500 text-red-100 shadow-2xl shadow-red-900/50'
                      : isAo
                        ? 'bg-blue-600/30 border-blue-500 text-blue-100 shadow-2xl shadow-blue-900/50'
                        : 'bg-white/5 border-white/15 text-white/40'
                  }`}
                >
                  <span className="text-lg md:text-2xl font-black uppercase tracking-widest mb-4 opacity-95 inline-flex items-center gap-2">
                    {j}
                    {sig && <Lock className="w-5 h-5 text-amber-300" />}
                  </span>
                  {sig ? (
                    <>
                      <span
                        className={`text-4xl md:text-6xl font-black uppercase tracking-wide ${
                          isAka ? 'text-red-300' : 'text-blue-300'
                        }`}
                      >
                        {sig.colour}
                      </span>
                      <span className="mt-3 text-xl md:text-3xl font-extrabold text-white">
                        {formatValueLabel(sig.value)}
                      </span>
                      <span className="mt-4 px-4 py-1.5 rounded-lg bg-black/50 border border-white/20 text-xs md:text-sm font-bold uppercase tracking-wider text-amber-300">
                        Locked
                      </span>
                    </>
                  ) : (
                    <span className="text-base md:text-xl font-bold uppercase tracking-wider">
                      No Signal
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* WKF Agreement Result */}
          <div
            className={`rounded-2xl border-2 p-5 md:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 ${
              agreement.status === 'AIUCHI_CONFLICT'
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                : agreement.colour === 'AKA'
                  ? 'bg-red-500/15 border-red-500/40 text-red-200'
                  : 'bg-blue-500/15 border-blue-500/40 text-blue-200'
            }`}
          >
            <div className="flex items-center gap-4">
              {agreement.status === 'AIUCHI_CONFLICT' ? (
                <ShieldAlert className="w-8 h-8 text-amber-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-8 h-8 shrink-0" />
              )}
              <div>
                <div className="text-xl md:text-2xl font-black uppercase tracking-wide">
                  {agreement.status === 'AIUCHI_CONFLICT'
                    ? `Aiuchi Conflict (${agreement.akaCount} AKA vs ${agreement.aoCount} AO)`
                    : `${agreement.colour === 'AKA' ? agreement.akaCount : agreement.aoCount}/4 Judges Agreed: ${agreement.colour} ${agreement.value ? formatValueLabel(agreement.value) : ''}`}
                </div>
                <div className="text-sm md:text-base opacity-85">
                  {readOnly
                    ? 'Awaiting referee / operator confirmation.'
                    : 'Match clock paused. Confirm score to update the scoreboard or dismiss to continue.'}
                </div>
              </div>
            </div>
          </div>

          {/* Referee / Operator Action Buttons */}
          {!readOnly && onAward && onRefresh && onDismiss && (
            <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                {agreement.status === 'AGREED' && agreement.colour && agreement.value ? (
                  <button
                    type="button"
                    onClick={() =>
                      onAward(agreement.colour === 'AKA' ? 'aka' : 'ao', agreement.value!)
                    }
                    className={`px-7 py-4 md:px-8 md:py-5 rounded-2xl font-black text-base md:text-xl uppercase tracking-wider text-white shadow-lg transition cursor-pointer ${
                      agreement.colour === 'AKA'
                        ? 'bg-red-600 hover:bg-red-500 shadow-red-600/30'
                        : 'bg-blue-600 hover:bg-blue-500 shadow-blue-600/30'
                    }`}
                  >
                    Confirm & Award {agreement.colour} {formatValueLabel(agreement.value)}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onAward('aka', 1)}
                      className="px-6 py-4 rounded-2xl bg-red-600 hover:bg-red-500 text-white font-black text-base uppercase tracking-wider cursor-pointer"
                    >
                      Award AKA +1
                    </button>
                    <button
                      type="button"
                      onClick={() => onAward('ao', 1)}
                      className="px-6 py-4 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-black text-base uppercase tracking-wider cursor-pointer"
                    >
                      Award AO +1
                    </button>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onRefresh}
                  className="inline-flex items-center gap-2 px-6 py-4 rounded-2xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-black text-base uppercase tracking-wider cursor-pointer"
                >
                  <RefreshCw className="w-5 h-5" />
                  Refresh All Judges
                </button>
                <button
                  type="button"
                  onClick={onDismiss}
                  className="px-6 py-4 rounded-2xl bg-white/10 hover:bg-white/20 text-white font-bold text-base uppercase tracking-wider cursor-pointer"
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
