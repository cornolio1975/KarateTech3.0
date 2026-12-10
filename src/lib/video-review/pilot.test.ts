import { describe, expect, it } from 'vitest';
import { canOpenVideoReview, formatReviewClock, getClipMarkers, motionFraction, shouldMarkMotion } from './pilot';

describe('Kumite Video Review pilot', () => {
  it('requires an authorized signed-in operator', () => {
    expect(canOpenVideoReview(false, 'Admin', true)).toBe(false);
    expect(canOpenVideoReview(true, 'Club', true)).toBe(false);
    expect(canOpenVideoReview(true, 'Viewer', false)).toBe(false);
    expect(canOpenVideoReview(true, 'Viewer', true)).toBe(true);
    for (const role of ['Admin', 'Co-Admin', 'Superadmin']) {
      expect(canOpenVideoReview(true, role, false)).toBe(true);
    }
  });

  it('uses relative clip positions and excludes markers outside the clip', () => {
    const markers = [{ at: 99, clock: 1200 }, { at: 150, clock: 1190 }, { at: 901, clock: 1180 }];
    expect(getClipMarkers(markers, 100, 900)).toEqual([{ seek: 0.05, clock: 1190 }]);
    expect(formatReviewClock(1190)).toBe('1:59');
  });

  it('filters still frames, scene changes, and repeat motion alerts', () => {
    const before = new Uint8ClampedArray([0, 0, 0, 255, 20, 20, 20, 255]);
    const after = new Uint8ClampedArray([100, 100, 100, 255, 20, 20, 20, 255]);
    expect(motionFraction(before, before)).toBe(0);
    expect(motionFraction(before, after)).toBe(0.5);
    expect(shouldMarkMotion(0.04, 0.01, 1000)).toBe(true);
    expect(shouldMarkMotion(0.04, 0.01, 500)).toBe(false);
    expect(shouldMarkMotion(0.04, 0.03, 1000)).toBe(false);
    expect(shouldMarkMotion(0.5, 0.01, 1000)).toBe(false);
  });
});
