import { describe, expect, it, vi } from 'vitest';
import {
  buildVideoStorageFilename,
  createBoundedVideoSaveQueue,
  DirectoryHandleLike,
  extensionForMimeType,
  saveBlobToFolder,
} from './storage';

function createMockDirectoryHandle(opts?: {
  name?: string;
  permission?: 'granted' | 'prompt' | 'denied';
  writeError?: Error;
  closeError?: Error;
}) {
  const files = new Map<string, Blob>();
  const removed: string[] = [];
  let abortedCount = 0;

  const handle: DirectoryHandleLike = {
    name: opts?.name ?? 'KarateTech_SSD',
    async queryPermission() {
      return opts?.permission ?? 'granted';
    },
    async requestPermission() {
      return opts?.permission ?? 'granted';
    },
    async getFileHandle(filename: string) {
      let pendingBlob: Blob | null = null;
      return {
        async createWritable() {
          return {
            async write(blob: Blob) {
              if (opts?.writeError) throw opts.writeError;
              pendingBlob = blob;
            },
            async close() {
              if (opts?.closeError) throw opts.closeError;
              if (pendingBlob) files.set(filename, pendingBlob);
            },
            async abort() {
              abortedCount++;
            },
          };
        },
      };
    },
    async removeEntry(filename: string) {
      removed.push(filename);
      files.delete(filename);
    },
  };

  return { handle, files, removed, getAbortedCount: () => abortedCount };
}

describe('AI Video local folder storage', () => {
  it('maps recording mime types to the correct file extension', () => {
    expect(extensionForMimeType('video/webm;codecs=vp8')).toBe('webm');
    expect(extensionForMimeType('video/webm')).toBe('webm');
    expect(extensionForMimeType('video/mp4')).toBe('mp4');
    expect(extensionForMimeType('video/x-matroska')).toBe('mkv');
    expect(extensionForMimeType('')).toBe('webm');
  });

  it('generates unique filenames per camera angle, timestamp, and format', () => {
    const ts = new Date('2026-12-12T10:15:30.123Z');
    const aka = buildVideoStorageFilename({
      timestamp: ts,
      cameraLabel: 'AKA',
      mimeType: 'video/mp4',
      kind: 'evidence',
      boutLabel: 'Tatami 1 · Bout 4',
      uniqueSuffix: 'u1',
    });
    const ao = buildVideoStorageFilename({
      timestamp: ts,
      cameraLabel: 'AO',
      mimeType: 'video/webm;codecs=vp8',
      kind: 'evidence',
      boutLabel: 'Tatami 1 · Bout 4',
      uniqueSuffix: 'u2',
    });
    const overview = buildVideoStorageFilename({
      timestamp: ts,
      cameraLabel: 'Overview',
      mimeType: 'video/webm',
      kind: 'replay',
      uniqueSuffix: 'u3',
    });

    expect(aka).toBe('2026-12-12T10-15-30-123Z_tatami-1-bout-4_aka_evidence_u1.mp4');
    expect(ao).toBe('2026-12-12T10-15-30-123Z_tatami-1-bout-4_ao_evidence_u2.webm');
    expect(overview).toBe('2026-12-12T10-15-30-123Z_overview_replay_u3.webm');
    expect(new Set([aka, ao, overview]).size).toBe(3);
  });

  it('saves multiple camera angles separately and preserves existing files', async () => {
    const { handle, files } = createMockDirectoryHandle({ name: 'USB_EVIDENCE' });
    const existingBlob = new Blob(['previous-footage'], { type: 'video/webm' });
    files.set('existing_match_clip.webm', existingBlob);

    const akaBlob = new Blob(['aka-bytes'], { type: 'video/webm' });
    const aoBlob = new Blob(['ao-bytes'], { type: 'video/mp4' });

    const f1 = buildVideoStorageFilename({ cameraLabel: 'AKA', mimeType: akaBlob.type, kind: 'evidence' });
    const f2 = buildVideoStorageFilename({ cameraLabel: 'AO', mimeType: aoBlob.type, kind: 'evidence' });

    const [r1, r2] = await Promise.all([
      saveBlobToFolder({ handle, blob: akaBlob, filename: f1 }),
      saveBlobToFolder({ handle, blob: aoBlob, filename: f2 }),
    ]);

    expect(r1).toEqual({ ok: true, filename: f1, folderName: 'USB_EVIDENCE' });
    expect(r2).toEqual({ ok: true, filename: f2, folderName: 'USB_EVIDENCE' });
    expect(files.get('existing_match_clip.webm')).toBe(existingBlob);
    expect(files.get(f1)).toBe(akaBlob);
    expect(files.get(f2)).toBe(aoBlob);
  });

  it('reports success only after writable.close() completes', async () => {
    let closed = false;
    const handle: DirectoryHandleLike = {
      name: 'LocalSSD',
      async queryPermission() {
        return 'granted';
      },
      async getFileHandle() {
        return {
          async createWritable() {
            return {
              async write() {},
              async close() {
                await new Promise((r) => setTimeout(r, 15));
                closed = true;
              },
            };
          },
        };
      },
    };

    const res = await saveBlobToFolder({
      handle,
      blob: new Blob(['clip'], { type: 'video/webm' }),
      filename: 'test.webm',
    });

    expect(closed).toBe(true);
    expect(res.ok).toBe(true);
  });

  it('fails gracefully when folder is unconfigured or permission is revoked/prompt', async () => {
    const blob = new Blob(['clip'], { type: 'video/webm' });

    const noFolder = await saveBlobToFolder({ handle: null, blob, filename: 'a.webm' });
    expect(noFolder.ok).toBe(false);
    if (!noFolder.ok) expect(noFolder.reason).toBe('unconfigured');

    const promptMock = createMockDirectoryHandle({ permission: 'prompt' });
    const promptRes = await saveBlobToFolder({ handle: promptMock.handle, blob, filename: 'b.webm' });
    expect(promptRes.ok).toBe(false);
    if (!promptRes.ok) expect(promptRes.reason).toBe('permission-required');
    expect(promptMock.files.size).toBe(0);

    const deniedMock = createMockDirectoryHandle({ permission: 'denied' });
    const deniedRes = await saveBlobToFolder({ handle: deniedMock.handle, blob, filename: 'c.webm' });
    expect(deniedRes.ok).toBe(false);
    if (!deniedRes.ok) expect(deniedRes.reason).toBe('permission-denied');
    expect(deniedMock.files.size).toBe(0);
  });

  it('cleans up incomplete files when write fails (unplugged drive or disk full)', async () => {
    const missingErr = Object.assign(new Error('Drive disconnected'), { name: 'NotFoundError' });
    const unpluggedMock = createMockDirectoryHandle({ writeError: missingErr });
    const res1 = await saveBlobToFolder({
      handle: unpluggedMock.handle,
      blob: new Blob(['x'], { type: 'video/webm' }),
      filename: 'partial-1.webm',
    });
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.reason).toBe('folder-missing');
    expect(unpluggedMock.getAbortedCount()).toBe(1);
    expect(unpluggedMock.removed).toContain('partial-1.webm');

    const fullErr = Object.assign(new Error('No space left'), { name: 'QuotaExceededError' });
    const fullMock = createMockDirectoryHandle({ closeError: fullErr });
    const res2 = await saveBlobToFolder({
      handle: fullMock.handle,
      blob: new Blob(['x'], { type: 'video/webm' }),
      filename: 'partial-2.webm',
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.reason).toBe('disk-full');
    expect(fullMock.getAbortedCount()).toBe(1);
    expect(fullMock.removed).toContain('partial-2.webm');
  });

  it('bounds the async save queue to prevent unbounded memory buildup', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const writer = vi.fn(async (job: { filename: string }) => {
      await firstGate;
      return { ok: true as const, filename: job.filename, folderName: 'SSD' };
    });

    const queue = createBoundedVideoSaveQueue(writer, 2);
    const p1 = queue.enqueue({ handle: null, blob: new Blob(['1']), filename: '1.webm' });
    const p2 = queue.enqueue({ handle: null, blob: new Blob(['2']), filename: '2.webm' });
    const p3 = queue.enqueue({ handle: null, blob: new Blob(['3']), filename: '3.webm' });

    const r3 = await p3;
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.reason).toBe('queue-full');

    releaseFirst();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(queue.pendingCount).toBe(0);
  });
});
