'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Gamepad2, Wifi, WifiOff } from 'lucide-react';
import { BrowserGamepadAdapter } from '@/lib/controllers/browserAdapter';
import type { JudgeId } from '@/lib/controllers/gesture';
import {
  readArmedWirelessState,
  WIRELESS_ARMED_STORAGE_KEY,
  WIRELESS_SYNC_CHANNEL,
  type ArmedWirelessState,
  type WirelessSyncMessage,
} from '@/lib/controllers/liveSync';

const JUDGES: JudgeId[] = ['J1', 'J2', 'J3', 'J4'];

interface WirelessClickersStatusBarProps {
  compact?: boolean;
  boutId?: string | null;
}

export default function WirelessClickersStatusBar({
  compact = false,
  boutId,
}: WirelessClickersStatusBarProps) {
  const [armedState, setArmedState] = useState<ArmedWirelessState | null>(() =>
    readArmedWirelessState()
  );
  const [connectedCount, setConnectedCount] = useState<number>(0);

  useEffect(() => {
    const adapter = new BrowserGamepadAdapter();
    const updatePads = () => {
      const live = adapter.enumerate();
      setConnectedCount(prev => (prev === live.length ? prev : live.length));
    };
    updatePads();
    const iv = window.setInterval(updatePads, 1500);
    window.addEventListener('gamepadconnected', updatePads);
    window.addEventListener('gamepaddisconnected', updatePads);

    const onStorage = (e: StorageEvent) => {
      if (e.key === WIRELESS_ARMED_STORAGE_KEY) {
        setArmedState(readArmedWirelessState());
      }
    };
    window.addEventListener('storage', onStorage);

    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(WIRELESS_SYNC_CHANNEL);
      ch.onmessage = (ev: MessageEvent<WirelessSyncMessage>) => {
        if (ev.data?.type === 'ARMED_STATE') {
          setArmedState(ev.data.state);
        }
      };
    } catch {
      // BroadcastChannel unavailable
    }

    return () => {
      window.clearInterval(iv);
      window.removeEventListener('gamepadconnected', updatePads);
      window.removeEventListener('gamepaddisconnected', updatePads);
      window.removeEventListener('storage', onStorage);
      ch?.close();
      adapter.dispose();
    };
  }, []);

  const isArmed = Boolean(
    armedState?.wirelessEnabled &&
      armedState.scoringMode !== 'manual' &&
      (!boutId || armedState.boutId === boutId)
  );
  const modeLabel = isArmed
    ? armedState!.scoringMode === 'hybrid'
      ? 'HYBRID'
      : 'WIRELESS'
    : 'MANUAL';

  return (
    <Link
      href="/scoring/wireless-clickers"
      className={`inline-flex items-center gap-2 rounded-lg border transition cursor-pointer ${
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
      } ${
        isArmed && connectedCount >= 4
          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
          : isArmed
            ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
            : connectedCount > 0
              ? 'bg-sky-500/10 border-sky-500/30 text-sky-300 hover:bg-sky-500/20'
              : 'bg-white/5 border-white/10 text-white/60 hover:bg-white/10'
      }`}
      title="Open Wireless Clickers setup & diagnostics"
    >
      {connectedCount > 0 ? (
        <Wifi className="w-3 h-3 shrink-0" />
      ) : (
        <WifiOff className="w-3 h-3 shrink-0 opacity-70" />
      )}
      <Gamepad2 className="w-3 h-3 shrink-0" />
      <span className="font-black uppercase tracking-wider">{modeLabel}</span>
      <span className="inline-flex items-center gap-1 font-bold">
        {JUDGES.map((j, idx) => {
          const online = idx < connectedCount;
          return (
            <span
              key={j}
              className={`inline-flex items-center gap-0.5 px-1 rounded text-[9px] font-black ${
                online
                  ? 'bg-emerald-500/25 text-emerald-200'
                  : isArmed
                    ? 'bg-red-500/25 text-red-300'
                    : 'bg-black/30 text-white/40'
              }`}
            >
              {j}
            </span>
          );
        })}
      </span>
      <span className="font-mono text-[10px] opacity-80">
        {Math.min(connectedCount, 4)}/4
      </span>
    </Link>
  );
}
