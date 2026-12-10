// Keep capture and its experimental motion markers entirely outside match scoring.
export type ReviewMarker = { at: number; clock: number };

export function canOpenVideoReview(loggedIn: boolean, role: string | null, canModify: boolean) {
  return loggedIn && (role === 'Superadmin' || role === 'Admin' || role === 'Co-Admin' || (role === 'Viewer' && canModify));
}

export function motionFraction(before: Uint8ClampedArray, after: Uint8ClampedArray) {
  if (!before.length || before.length !== after.length) return 0;
  let changed = 0;
  for (let i = 0; i < after.length; i += 4) {
    const delta = Math.abs(after[i] - before[i]) +
      Math.abs(after[i + 1] - before[i + 1]) + Math.abs(after[i + 2] - before[i + 2]);
    if (delta >= 105) changed++;
  }
  return changed / (after.length / 4);
}

export function shouldMarkMotion(fraction: number, baseline: number, sinceLastMs: number) {
  // Large changes are more likely a camera move/lighting change than an exchange.
  return sinceLastMs >= 900 && fraction >= Math.max(0.018, baseline * 2.2) && fraction < 0.2;
}

export function getClipMarkers(markers: ReviewMarker[], startedAt: number, endedAt: number) {
  return markers.filter(({ at }) => at >= startedAt && at <= endedAt)
    .map(({ at, clock }) => ({ seek: (at - startedAt) / 1000, clock }));
}

export function formatReviewClock(tenths: number) {
  const sec = Math.max(0, Math.floor(tenths / 10));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
