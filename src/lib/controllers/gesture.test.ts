import { describe, expect, it } from 'vitest';
import { GestureDecoder, validateProfile, type ControllerProfile } from './gesture';

const profile: ControllerProfile = {
  version: 1,
  name: 'test fixture',
  mapping: { L1: 4, L2: 7, R1: 2, R2: 9 },
  chordMs: 150,
  activation: 0.65,
  release: 0.25,
};

const frame = (...indices: number[]) =>
  Array.from({ length: 10 }, (_, i) => (indices.includes(i) ? 1 : 0));

const analogFrame = (overrides: Record<number, number>) =>
  Array.from({ length: 10 }, (_, i) => overrides[i] ?? 0);

describe('wireless gesture decoder', () => {
  for (const [buttons, colour, value] of [
    [[4], 'AKA', 1],
    [[7], 'AKA', 2],
    [[4, 7], 'AKA', 3],
    [[2], 'AO', 1],
    [[9], 'AO', 2],
    [[2, 9], 'AO', 3],
  ] as const) {
    it('decodes ' + colour + ' ' + value + ' once', () => {
      const d = new GestureDecoder(profile);
      expect(d.poll(frame(), 0)).toEqual([]);
      const first = d.poll(frame(...buttons), 10);
      const second = d.poll(frame(...buttons), 160);
      expect([...first, ...second]).toEqual([{ colour, value }]);
      expect(d.poll(frame(...buttons), 500)).toEqual([]);
    });
  }

  it('combines overlapping presses without awarding singles', () => {
    const d = new GestureDecoder(profile);
    d.poll(frame(), 0);
    expect(d.poll(frame(4), 10)).toEqual([]);
    expect(d.poll(frame(4, 7), 100)).toEqual([{ colour: 'AKA', value: 3 }]);
    expect(d.poll(frame(4, 7), 200)).toEqual([]);
  });

  it('handles 149ms, 150ms, and 151ms combination window boundaries accurately', () => {
    // 149ms: still pending -> combining at 149ms produces Ippon (3)
    const d149 = new GestureDecoder(profile);
    d149.poll(frame(), 0);
    expect(d149.poll(frame(4), 1000)).toEqual([]);
    expect(d149.poll(frame(4), 1149)).toEqual([]); // 149ms: not emitted yet
    expect(d149.poll(frame(4, 7), 1149)).toEqual([{ colour: 'AKA', value: 3 }]);

    // 150ms exact boundary: L1+L2 pressed at 150ms combines into Ippon (3)
    const d150 = new GestureDecoder(profile);
    d150.poll(frame(), 0);
    expect(d150.poll(frame(4), 1000)).toEqual([]);
    expect(d150.poll(frame(4, 7), 1150)).toEqual([{ colour: 'AKA', value: 3 }]);

    // 150ms exact boundary without second button: emits single Yuko (1)
    const d150Single = new GestureDecoder(profile);
    d150Single.poll(frame(), 0);
    expect(d150Single.poll(frame(4), 1000)).toEqual([]);
    expect(d150Single.poll(frame(4), 1150)).toEqual([{ colour: 'AKA', value: 1 }]);

    // 151ms: window expired -> L1 awarded as Yuko (1), L2 ignored until release
    const d151 = new GestureDecoder(profile);
    d151.poll(frame(), 0);
    expect(d151.poll(frame(4), 1000)).toEqual([]);
    expect(d151.poll(frame(4, 7), 1151)).toEqual([{ colour: 'AKA', value: 1 }]);
    expect(d151.poll(frame(4, 7), 1300)).toEqual([]);
  });

  it('requires full release before accepting a subsequent gesture', () => {
    const d = new GestureDecoder(profile);
    d.poll(frame(), 0);
    d.poll(frame(2), 10);
    expect(d.poll(frame(2), 160)).toEqual([{ colour: 'AO', value: 1 }]);
    // Held button should never re-trigger
    expect(d.poll(frame(2), 350)).toEqual([]);
    // Release below threshold unlocks
    expect(d.poll(frame(), 360)).toEqual([]);
    // Repress works cleanly
    expect(d.poll(frame(9), 370)).toEqual([]);
    expect(d.poll(frame(9), 520)).toEqual([{ colour: 'AO', value: 2 }]);
  });

  it('prevents analog trigger noise from creating false or duplicate signals via hysteresis', () => {
    const d = new GestureDecoder(profile);
    d.poll(analogFrame({}), 0);
    // Below activation (0.65) -> no trigger
    expect(d.poll(analogFrame({ 4: 0.64 }), 10)).toEqual([]);
    expect(d.poll(analogFrame({ 4: 0.50 }), 200)).toEqual([]);
    // Cross activation threshold
    expect(d.poll(analogFrame({ 4: 0.70 }), 210)).toEqual([]);
    // Jitter between release (0.25) and activation (0.65) stays held
    expect(d.poll(analogFrame({ 4: 0.30 }), 250)).toEqual([]);
    expect(d.poll(analogFrame({ 4: 0.30 }), 360)).toEqual([{ colour: 'AKA', value: 1 }]);
    // Still above release threshold (0.26 > 0.25) -> stays locked, cannot re-trigger
    expect(d.poll(analogFrame({ 4: 0.26 }), 400)).toEqual([]);
    expect(d.poll(analogFrame({ 4: 0.90 }), 420)).toEqual([]);
    // Drop to <= release (0.25) -> unlocks
    expect(d.poll(analogFrame({ 4: 0.25 }), 430)).toEqual([]);
    expect(d.poll(analogFrame({ 4: 0.80 }), 440)).toEqual([]);
    expect(d.poll(analogFrame({ 4: 0.80 }), 590)).toEqual([{ colour: 'AKA', value: 1 }]);
  });

  it('fails closed on non-overlapping different-button sequence within chord window', () => {
    const d = new GestureDecoder(profile);
    d.poll(frame(), 0);
    expect(d.poll(frame(4), 10)).toEqual([]); // L1 down
    expect(d.poll(frame(7), 50)).toEqual([]); // L1 released, L2 pressed without overlap -> fail closed
    expect(d.poll(frame(7), 300)).toEqual([]);
    // Must release all before next valid input
    expect(d.poll(frame(), 310)).toEqual([]);
    expect(d.poll(frame(7), 320)).toEqual([]);
    expect(d.poll(frame(7), 470)).toEqual([{ colour: 'AKA', value: 2 }]);
  });

  it('supports simultaneous AKA and AO inputs on the same controller frame independently', () => {
    const d = new GestureDecoder(profile);
    d.poll(frame(), 0);
    expect(d.poll(frame(4, 2), 10)).toEqual([]);
    expect(d.poll(frame(4, 2), 160)).toEqual([
      { colour: 'AKA', value: 1 },
      { colour: 'AO', value: 1 },
    ]);
  });

  it('ignores unrelated buttons', () => {
    const d = new GestureDecoder(profile);
    d.poll(frame(), 0);
    expect(d.poll(frame(0, 1, 3, 5, 6, 8), 200)).toEqual([]);
  });

  it('requires neutral after reset or malformed frame or non-monotonic clock', () => {
    const d = new GestureDecoder(profile);
    d.poll(frame(), 0);
    d.poll(frame(4), 10);
    d.reset();
    expect(d.poll(frame(4), 200)).toEqual([]);
    expect(d.poll(frame(4), 400)).toEqual([]);
    d.poll(frame(), 410);
    d.poll(frame(4), 420);
    expect(d.poll(frame(4), 570)).toEqual([{ colour: 'AKA', value: 1 }]);

    // Malformed NaN frame resets and requires neutral
    d.poll(frame(), 580);
    expect(d.poll(analogFrame({ 4: Number.NaN }), 590)).toEqual([]);
    expect(d.poll(frame(4), 600)).toEqual([]);
    expect(d.poll(frame(4), 800)).toEqual([]);

    // Non-monotonic timestamp resets and requires neutral
    d.poll(frame(), 810);
    d.poll(frame(4), 820);
    expect(d.poll(frame(4), 815)).toEqual([]);
    expect(d.poll(frame(4), 1000)).toEqual([]);
  });

  it('validates chordMs range 50-300ms and unique indices', () => {
    expect(() => validateProfile({ ...profile, chordMs: 49 })).toThrow();
    expect(() => validateProfile({ ...profile, chordMs: 301 })).toThrow();
    expect(() => validateProfile({ ...profile, mapping: { L1: 4, L2: 4, R1: 2, R2: 9 } })).toThrow();
    expect(() => validateProfile({ ...profile, chordMs: 50 })).not.toThrow();
    expect(() => validateProfile({ ...profile, chordMs: 300 })).not.toThrow();
  });
});
