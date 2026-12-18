'use client';

import { useEffect, useRef, useState } from 'react';
import { basePath } from '@/db/dbClient';
import type { KumiteScoreAvatar } from '@/lib/kumiteScoreAvatar';

export const WINNER_ANIMATION_DURATION_MS = 3200;

export const KUMITE_SCORE_ANIMATIONS = [
  { points: 1, label: 'Yuko', key: 'yuko', durationMs: 3500 },
  { points: 2, label: 'Waza-ari', key: 'wazaari', durationMs: 4000 },
  { points: 3, label: 'Ippon', key: 'ippon', durationMs: 5000 },
] as const;

type ScoreAnimation = typeof KUMITE_SCORE_ANIMATIONS[number];
type Side = 'AKA' | 'AO';

export interface ScoreEvent {
  fighter: string;
  points: number;
  timestamp: number;
  matchId: string;
}

interface Award {
  side: Side;
  event: ScoreEvent;
  animation: ScoreAnimation;
}

function ScoreAnimationVideo({ side, animation, avatar, className }: {
  side: Side;
  animation: ScoreAnimation;
  avatar: KumiteScoreAvatar;
  className: string;
}) {
  const assetDirectory = `${basePath}/assets/animations/kumite${avatar === 'female' ? '/female' : ''}`;
  const clip = `${assetDirectory}/${animation.key}_${side.toLowerCase()}.mp4`;
  const poster = `${assetDirectory}/guard.jpg`;
  return (
    <div
      aria-hidden="true"
      className={`relative min-w-0 overflow-hidden rounded-lg bg-contain bg-center bg-no-repeat ${className}`}
      style={{ backgroundImage: `url("${poster}")` }}
    >
      <video
        src={clip}
        poster={poster}
        autoPlay
        muted
        playsInline
        disablePictureInPicture
        className="absolute inset-0 h-full w-full object-contain motion-reduce:hidden"
      />
    </div>
  );
}

export function ScoreAnimationCard({ side, animation, fighter, avatar, placement = 'referee' }: {
  side: Side;
  animation: ScoreAnimation;
  fighter?: string;
  avatar: KumiteScoreAvatar;
  placement?: 'referee' | 'player-details';
}) {
  const sideColor = side === 'AKA' ? 'border-red-500 text-red-400' : 'border-blue-500 text-blue-400';

  if (placement === 'player-details') {
    return (
      <div role="status" className={`pointer-events-none absolute inset-0 z-10 flex items-center gap-2 overflow-hidden rounded-xl border bg-[#101a2c] px-2.5 py-1 ${sideColor}`}>
        <div className="shrink-0 font-black leading-tight">
          <div className="text-[9px] tracking-wider">{side}</div>
          <div className="text-[9px] uppercase text-white">{animation.label}</div>
          <div className="text-2xl leading-none">+{animation.points}</div>
        </div>
        <ScoreAnimationVideo side={side} animation={animation} avatar={avatar} className="h-full flex-1" />
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-[100] grid place-items-center bg-black/70 p-3 sm:p-6" role="status">
      <div className={`@container flex w-full max-w-[1360px] items-center gap-2 overflow-hidden rounded-2xl border-2 bg-[#101a2c] p-3 shadow-2xl motion-safe:animate-[scale-in_180ms_ease-out] sm:gap-5 sm:p-6 ${sideColor}`}>
        <div className="min-w-0 basis-2/5 space-y-1 font-black">
          <div className="text-[clamp(0.75rem,3cqw,2rem)] tracking-widest">{side}</div>
          <div className="text-[clamp(1rem,5cqw,4rem)] leading-tight text-white uppercase">{animation.label}</div>
          <div className="text-[clamp(1.5rem,9cqw,8rem)] leading-none">+{animation.points}</div>
          {fighter && <div className="truncate text-[clamp(0.75rem,3cqw,2rem)] font-bold text-white">{fighter}</div>}
        </div>
        <ScoreAnimationVideo side={side} animation={animation} avatar={avatar} className="aspect-[556/360] basis-3/5" />
      </div>
    </div>
  );
}

export default function RefereeScoreAnimation({ boutId, eventsAka, eventsAo, visible, avatars, placement }: {
  boutId: string;
  eventsAka: ScoreEvent[];
  eventsAo: ScoreEvent[];
  visible: boolean;
  avatars?: Record<Side, KumiteScoreAvatar>;
  placement?: 'referee' | 'player-details';
}) {
  const lastSeen = useRef<number | null>(null);
  const [award, setAward] = useState<Award | null>(null);

  useEffect(() => {
    const now = Date.now();
    // The first snapshot establishes the baseline. Loading or reopening a bout should not replay its history.
    if (lastSeen.current === null) {
      lastSeen.current = now - 1;
      return;
    }

    let latest: Award | undefined;
    const histories = [['AKA', eventsAka], ['AO', eventsAo]] as const;
    for (const [side, events] of histories) {
      const event = events.at(-1);
      if (!event || event.matchId !== boutId || event.timestamp <= (latest?.event.timestamp ?? lastSeen.current)) continue;
      const animation = KUMITE_SCORE_ANIMATIONS.find(({ points }) => points === event.points);
      if (animation) latest = { side, event, animation };
    }
    if (!latest) return;

    lastSeen.current = latest.event.timestamp;
    const age = now - latest.event.timestamp;
    if (visible && age <= 3000) setAward(latest);
  }, [boutId, eventsAka, eventsAo, visible]);

  const history = award?.side === 'AKA' ? eventsAka : eventsAo;
  const showAward = visible && !!award && history.some(event =>
    event.matchId === boutId && event.timestamp === award.event.timestamp && event.points === award.event.points
  );

  useEffect(() => {
    if (!award) return;
    if (!showAward) {
      setAward(null);
      return;
    }
    const timeout = window.setTimeout(() => setAward(null), award.animation.durationMs);
    return () => window.clearTimeout(timeout);
  }, [award, showAward]);

  if (!showAward || !award) return null;
  return <ScoreAnimationCard key={award.event.timestamp} side={award.side} animation={award.animation} fighter={award.event.fighter} avatar={avatars?.[award.side] ?? 'male'} placement={placement} />;
}

export function WinnerAnimationCard({ side, avatar, fighter, winMethod, placement = 'referee' }: {
  side: Side;
  avatar: KumiteScoreAvatar;
  fighter?: string;
  winMethod?: string;
  placement?: 'referee' | 'player-details';
}) {
  const sideColor = side === 'AKA' ? 'border-red-500 text-red-400' : 'border-blue-500 text-blue-400';
  const assetBase = `${basePath}/assets/animations/kumite/winner/${avatar}_${side.toLowerCase()}`;
  const clip = `${assetBase}.mp4`;
  const poster = `${assetBase}.jpg`;

  if (placement === 'player-details') {
    return (
      <div role="status" className={`pointer-events-none absolute inset-0 z-10 flex items-center gap-2 overflow-hidden rounded-xl border bg-[#101a2c] px-2.5 py-1 ${sideColor}`}>
        <div className="shrink-0 font-black leading-tight">
          <div className="text-[9px] tracking-wider">{side}</div>
          <div className="text-[9px] uppercase text-amber-300">WINNER</div>
          <div className="text-base leading-none text-white">KACHI</div>
        </div>
        <div
          aria-hidden="true"
          className="relative h-full flex-1 min-w-0 overflow-hidden rounded-lg bg-contain bg-center bg-no-repeat"
          style={{ backgroundImage: `url("${poster}")` }}
        >
          <video
            src={clip}
            poster={poster}
            autoPlay
            muted
            playsInline
            disablePictureInPicture
            className="absolute inset-0 h-full w-full object-contain motion-reduce:hidden"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-[110] grid place-items-center bg-black/80 p-3 sm:p-6" role="status">
      <div className={`@container flex w-full max-w-[1360px] items-center gap-3 overflow-hidden rounded-2xl border-2 bg-[#101a2c] p-4 shadow-2xl motion-safe:animate-[scale-in_220ms_ease-out] sm:gap-6 sm:p-6 ${sideColor}`}>
        <div className="min-w-0 basis-2/5 space-y-2 font-black">
          <div className="text-[clamp(0.85rem,3cqw,2.25rem)] tracking-widest uppercase">{side} WINNER</div>
          <div className="text-[clamp(1.25rem,5.5cqw,4.5rem)] leading-tight text-amber-300 uppercase">KACHI</div>
          {fighter && <div className="truncate text-[clamp(0.9rem,3.4cqw,2.5rem)] font-bold text-white">{fighter}</div>}
          {winMethod && <div className="truncate text-[clamp(0.75rem,2cqw,1.4rem)] font-semibold text-white/75 uppercase">{winMethod}</div>}
        </div>
        <div
          aria-hidden="true"
          className="relative aspect-[16/9] basis-3/5 min-w-0 overflow-hidden rounded-xl bg-contain bg-center bg-no-repeat"
          style={{ backgroundImage: `url("${poster}")` }}
        >
          <video
            src={clip}
            poster={poster}
            autoPlay
            muted
            playsInline
            disablePictureInPicture
            className="absolute inset-0 h-full w-full object-contain motion-reduce:hidden"
          />
        </div>
      </div>
    </div>
  );
}
