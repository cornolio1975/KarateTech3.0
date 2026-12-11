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
  onAward: (side: 'aka' | 'ao', points: Value) => void;
  onRefresh: () => void;
  onDismiss: () => void;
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
  onAward,
  onRefresh,
  onDismiss,
}: WirelessJudgePopupModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-2xl border border-amber-500/40 bg-[#0d111a] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-[#131926]">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-black uppercase tracking-wider">
              <PauseCircle className="w-4 h-4" /> Timer Stopped (Yame)
            </span>
            <div>
              <h3 className="text-base md:text-lg font-black text-white uppercase tracking-wide">
                Referee View — 4-Judge Signal Panel
              </h3>
              <p className="text-xs text-white/60">
                {akaName || 'AKA (Red)'} vs {aoName || 'AO (Blue)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close judge signal panel"
            className="p-2 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 4 Judge Boxes (J1 - J4) */}
        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {JUDGES.map(j => {
              const sig = signals[j];
              const isAka = sig?.colour === 'AKA';
              const isAo = sig?.colour === 'AO';
              return (
                <div
                  key={j}
                  className={`rounded-xl border-2 p-4 flex flex-col items-center justify-center text-center min-h-[120px] transition ${
                    isAka
                      ? 'bg-red-600/20 border-red-500 text-red-100 shadow-lg shadow-red-900/30'
                      : isAo
                        ? 'bg-blue-600/20 border-blue-500 text-blue-100 shadow-lg shadow-blue-900/30'
                        : 'bg-white/5 border-white/10 text-white/40'
                  }`}
                >
                  <span className="text-xs font-black uppercase tracking-widest mb-2 opacity-80 inline-flex items-center gap-1">
                    {j}
                    {sig && <Lock className="w-3 h-3 text-amber-300" />}
                  </span>
                  {sig ? (
                    <>
                      <span
                        className={`text-lg font-black uppercase tracking-wide ${
                          isAka ? 'text-red-300' : 'text-blue-300'
                        }`}
                      >
                        {sig.colour}
                      </span>
                      <span className="mt-1 text-sm font-extrabold text-white">
                        {formatValueLabel(sig.value)}
                      </span>
                      <span className="mt-1.5 px-2 py-0.5 rounded bg-black/40 border border-white/15 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                        Locked
                      </span>
                    </>
                  ) : (
                    <span className="text-xs font-bold uppercase tracking-wider">
                      No Signal
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* WKF Agreement Result */}
          <div
            className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
              agreement.status === 'AIUCHI_CONFLICT'
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                : agreement.colour === 'AKA'
                  ? 'bg-red-500/15 border-red-500/40 text-red-200'
                  : 'bg-blue-500/15 border-blue-500/40 text-blue-200'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {agreement.status === 'AIUCHI_CONFLICT' ? (
                <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-5 h-5 shrink-0" />
              )}
              <div>
                <div className="text-sm font-black uppercase tracking-wide">
                  {agreement.status === 'AIUCHI_CONFLICT'
                    ? `Aiuchi Conflict (${agreement.akaCount} AKA vs ${agreement.aoCount} AO)`
                    : `${agreement.colour === 'AKA' ? agreement.akaCount : agreement.aoCount}/4 Judges Agreed: ${agreement.colour} ${agreement.value ? formatValueLabel(agreement.value) : ''}`}
                </div>
                <div className="text-xs opacity-80">
                  Match clock paused. Confirm score to update the scoreboard or dismiss to continue.
                </div>
              </div>
            </div>
          </div>

          {/* Referee / Operator Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              {agreement.status === 'AGREED' && agreement.colour && agreement.value ? (
                <button
                  type="button"
                  onClick={() =>
                    onAward(agreement.colour === 'AKA' ? 'aka' : 'ao', agreement.value!)
                  }
                  className={`px-5 py-3 rounded-xl font-black text-sm uppercase tracking-wider text-white shadow-lg transition cursor-pointer ${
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
                    className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black text-xs uppercase tracking-wider cursor-pointer"
                  >
                    Award AKA +1
                  </button>
                  <button
                    type="button"
                    onClick={() => onAward('ao', 1)}
                    className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-black text-xs uppercase tracking-wider cursor-pointer"
                  >
                    Award AO +1
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onRefresh}
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-black text-xs uppercase tracking-wider cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Refresh All Judges
              </button>
              <button
                type="button"
                onClick={onDismiss}
                className="px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs uppercase tracking-wider cursor-pointer"
              >
                Dismiss / No Score
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
