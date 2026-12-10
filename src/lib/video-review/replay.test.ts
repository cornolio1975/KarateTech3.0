import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReviewBuffer } from './replay';

class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported() { return true; }
  state = 'inactive';
  mimeType = 'video/webm';
  ondataavailable?: (event: { data: Blob }) => void;
  onstop?: () => void;

  constructor() { FakeRecorder.instances.push(this); }
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['clip']) });
    this.onstop?.();
  }
}

describe('rolling camera replay', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] });
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    FakeRecorder.instances = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('waits for a clip, preserves overlap, and stops recording on close', async () => {
    const buffer = createReviewBuffer({} as MediaStream, vi.fn());
    expect(await buffer.capture()).toBeNull();
    vi.advanceTimersByTime(9_000);
    expect(FakeRecorder.instances.filter(r => r.state === 'recording')).toHaveLength(2);
    const replay = await buffer.capture();
    expect(await replay?.blob.text()).toBe('clip');
    expect(replay && replay.endedAt - replay.startedAt).toBe(9_000);
    expect(FakeRecorder.instances.filter(r => r.state === 'recording')).toHaveLength(2);
    buffer.close();
    vi.advanceTimersByTime(32_000);
    expect(FakeRecorder.instances).toHaveLength(3);
    expect(FakeRecorder.instances.every(r => r.state === 'inactive')).toBe(true);
    expect(await buffer.capture()).toBeNull();
  });

  it('discards expired recorder segments while a fresh segment keeps running', async () => {
    const buffer = createReviewBuffer({} as MediaStream, vi.fn());
    vi.advanceTimersByTime(41_000);
    const replay = await buffer.capture();
    expect(replay && replay.endedAt - replay.startedAt).toBe(9_000);
    expect(FakeRecorder.instances.filter(r => r.state === 'recording')).toHaveLength(2);
    buffer.close();
  });
});
