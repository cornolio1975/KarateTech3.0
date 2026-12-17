import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildUniqueSegmentFilename,
  createDiskReviewBuffer,
  DiskDirectoryHandleLike,
  verifyDirectoryWritable,
} from './diskReplay';

class FakeDiskRecorder {
  static instances: FakeDiskRecorder[] = [];
  static isTypeSupported() {
    return true;
  }
  state = 'inactive';
  mimeType = 'video/webm';
  ondataavailable?: (event: { data: Blob }) => void;
  onstop?: () => void;
  onerror?: () => void;

  constructor() {
    FakeDiskRecorder.instances.push(this);
  }
  start() {
    this.state = 'recording';
  }
  emitChunk(text = 'chunk-bytes') {
    this.ondataavailable?.({ data: new Blob([text], { type: this.mimeType }) });
  }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['final-chunk'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

function createMockDiskDirectory(opts?: {
  permission?: 'granted' | 'prompt' | 'denied';
  writeGate?: () => Promise<void>;
  writeError?: Error;
}) {
  const files = new Map<string, Blob[]>();
  const removed: string[] = [];
  const closedFiles = new Set<string>();
  let abortedCount = 0;

  const handle: DiskDirectoryHandleLike = {
    name: 'KarateTech_SSD',
    async queryPermission() {
      return opts?.permission ?? 'granted';
    },
    async requestPermission() {
      return opts?.permission ?? 'granted';
    },
    async getFileHandle(filename: string) {
      if (!files.has(filename)) files.set(filename, []);
      return {
        async createWritable() {
          return {
            async write(data: Blob) {
              if (opts?.writeGate) await opts.writeGate();
              if (opts?.writeError) throw opts.writeError;
              files.get(filename)?.push(data);
            },
            async close() {
              closedFiles.add(filename);
            },
            async abort() {
              abortedCount++;
            },
          };
        },
        async getFile() {
          const parts = files.get(filename) ?? [];
          return new File(parts, filename, { type: 'video/webm' });
        },
      };
    },
    async removeEntry(filename: string) {
      removed.push(filename);
      files.delete(filename);
    },
  };

  return {
    handle,
    files,
    removed,
    closedFiles,
    getAbortedCount: () => abortedCount,
  };
}

describe('Direct-to-disk Kumite AI Vote replay buffer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('MediaRecorder', FakeDiskRecorder);
    FakeDiskRecorder.instances = [];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('prevents filename collisions across camera angles and rapid calls', () => {
    const ts = new Date('2026-12-15T11:30:00.000Z');
    const a = buildUniqueSegmentFilename({ cameraLabel: 'AKA', boutLabel: 'Tatami 1', mimeType: 'video/webm', timestamp: ts });
    const b = buildUniqueSegmentFilename({ cameraLabel: 'AO', boutLabel: 'Tatami 1', mimeType: 'video/mp4', timestamp: ts });
    const c = buildUniqueSegmentFilename({ cameraLabel: 'AKA', boutLabel: 'Tatami 1', mimeType: 'video/webm', timestamp: ts });
    expect(new Set([a, b, c]).size).toBe(3);
    expect(a.endsWith('.webm')).toBe(true);
    expect(b.endsWith('.mp4')).toBe(true);
  });

  it('streams chunks directly to disk and finalizes a playable disk-backed File on capture', async () => {
    const disk = createMockDiskDirectory();
    const onError = vi.fn();
    const buffer = createDiskReviewBuffer({
      stream: {} as MediaStream,
      directoryHandle: disk.handle,
      cameraLabel: 'AKA',
      boutLabel: 'Bout 1',
      onError,
      rotationMs: 8_000,
    });

    const firstRecorder = FakeDiskRecorder.instances[0];
    firstRecorder.emitChunk('part-1|');
    firstRecorder.emitChunk('part-2|');
    vi.advanceTimersByTime(2_000);

    const replay = await buffer.capture();
    expect(replay).not.toBeNull();
    expect(replay!.filename).toContain('_aka_');
    expect(disk.closedFiles.has(replay!.filename)).toBe(true);
    expect(await replay!.file.text()).toBe('part-1|part-2|final-chunk');
    expect(disk.files.has(replay!.filename)).toBe(true);
    expect(onError).not.toHaveBeenCalled();

    await buffer.close();
    // Captured replay remains preserved on disk after close.
    expect(disk.files.has(replay!.filename)).toBe(true);
  });

  it('cleans up unused rolling segments when they expire and when recording stops', async () => {
    const disk = createMockDiskDirectory();
    const buffer = createDiskReviewBuffer({
      stream: {} as MediaStream,
      directoryHandle: disk.handle,
      cameraLabel: 'Overview',
      onError: vi.fn(),
      rotationMs: 8_000,
    });

    // Trigger two rotations so the first segment expires without capture.
    await vi.advanceTimersByTimeAsync(8_000);
    await vi.advanceTimersByTimeAsync(8_000);

    expect(disk.removed.length).toBeGreaterThanOrEqual(1);

    await buffer.close();
    // All uncaptured segments are cleaned up on close.
    expect(disk.files.size).toBe(0);
  });

  it('stops recording and releases camera when disk writes cannot keep up', async () => {
    let releaseWrites!: () => void;
    const stalledGate = new Promise<void>((resolve) => {
      releaseWrites = resolve;
    });
    const disk = createMockDiskDirectory({ writeGate: () => stalledGate });
    const onError = vi.fn();

    createDiskReviewBuffer({
      stream: {} as MediaStream,
      directoryHandle: disk.handle,
      cameraLabel: 'AO',
      onError,
      maxPendingWrites: 2,
    });

    const recorder = FakeDiskRecorder.instances[0];
    // 2 writes stay in flight; the 3rd overflows maxPendingWrites=2.
    recorder.emitChunk('c1');
    recorder.emitChunk('c2');
    recorder.emitChunk('c3');

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toContain('Disk writes cannot keep up');
    expect(recorder.state).toBe('inactive');

    releaseWrites();
    await Promise.resolve();
  });

  it('stops recording when drive is disconnected or permission is denied', async () => {
    const deniedDisk = createMockDiskDirectory({ permission: 'denied' });
    expect(await verifyDirectoryWritable(deniedDisk.handle, false)).toBe(false);

    const disconnectedErr = Object.assign(new Error('Drive removed'), { name: 'NotFoundError' });
    const unpluggedDisk = createMockDiskDirectory({ writeError: disconnectedErr });
    const onError = vi.fn();

    createDiskReviewBuffer({
      stream: {} as MediaStream,
      directoryHandle: unpluggedDisk.handle,
      cameraLabel: 'AKA',
      onError,
    });

    FakeDiskRecorder.instances[0].emitChunk('c1');
    await vi.advanceTimersByTimeAsync(10);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toContain('disconnected');
  });
});
