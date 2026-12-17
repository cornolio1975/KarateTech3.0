// Direct-to-disk rolling replay buffer using the File System Access API.
// Chunks are streamed straight to disk as they arrive; no chunk array or full recording is accumulated in RAM.

export interface DiskWritableLike {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface DiskFileHandleLike {
  createWritable(): Promise<DiskWritableLike>;
  getFile(): Promise<File>;
}

export interface DiskDirectoryHandleLike {
  name: string;
  queryPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<'granted' | 'prompt' | 'denied'>;
  requestPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<'granted' | 'prompt' | 'denied'>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<DiskFileHandleLike>;
  removeEntry(name: string): Promise<void>;
}

const DEFAULT_ROTATION_MS = 8_000;
const DEFAULT_TIMESLICE_MS = 500;
const DEFAULT_MAX_PENDING_WRITES = 6;
const FINALIZE_TIMEOUT_MS = 3_000;
const FORMATS = ['video/webm;codecs=vp8', 'video/mp4', 'video/webm'];

export function isDiskDirectoryPickerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

export async function pickWritableDirectory(): Promise<DiskDirectoryHandleLike> {
  if (!isDiskDirectoryPickerSupported()) {
    throw new Error('Folder selection requires desktop Chrome or Edge over HTTPS or localhost.');
  }
  const picker = (window as unknown as {
    showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<DiskDirectoryHandleLike>;
  }).showDirectoryPicker;
  const handle = await picker({ mode: 'readwrite', id: 'karatetech-ai-vote-disk' });
  const writable = await verifyDirectoryWritable(handle, true);
  if (!writable) {
    throw new Error('Write permission to the selected folder was denied.');
  }
  return handle;
}

export async function verifyDirectoryWritable(
  handle: DiskDirectoryHandleLike | null,
  requestIfPrompt = false,
): Promise<boolean> {
  if (!handle) return false;
  try {
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return true;
      if (current === 'prompt' && requestIfPrompt && typeof handle.requestPermission === 'function') {
        const next = await handle.requestPermission({ mode: 'readwrite' });
        return next === 'granted';
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function extensionForMimeType(mimeType?: string | null): string {
  const normalized = (mimeType || '').toLowerCase();
  if (normalized.includes('mp4')) return 'mp4';
  if (normalized.includes('x-matroska') || normalized.includes('matroska')) return 'mkv';
  return 'webm';
}

export function sanitizeSegmentLabel(value: string, fallback = 'camera'): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  return cleaned || fallback;
}

let uniqueCounter = 0;

export function buildUniqueSegmentFilename(opts: {
  cameraLabel: string;
  boutLabel?: string;
  mimeType?: string | null;
  timestamp?: Date;
  uniqueSuffix?: string;
}): string {
  const ts = (opts.timestamp ?? new Date()).toISOString().replace(/[:.]/g, '-');
  const cam = sanitizeSegmentLabel(opts.cameraLabel, 'camera');
  const bout = opts.boutLabel ? `${sanitizeSegmentLabel(opts.boutLabel, 'bout')}_` : '';
  uniqueCounter = (uniqueCounter + 1) % 100_000;
  const suffix =
    opts.uniqueSuffix ??
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `${crypto.randomUUID().slice(0, 6)}-${uniqueCounter}`
      : `${Math.random().toString(36).slice(2, 8)}-${uniqueCounter}`);
  const ext = extensionForMimeType(opts.mimeType);
  return `kt_ai_${ts}_${bout}${cam}_${suffix}.${ext}`;
}

function classifyDiskError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Folder write permission was revoked. Re-select a writable folder before restarting the camera.';
  }
  if (name === 'NotFoundError') {
    return 'The selected folder or external drive was disconnected. Reconnect the drive or choose another folder.';
  }
  if (name === 'QuotaExceededError' || /space|full|quota/i.test(msg)) {
    return 'The selected drive is full. Free disk space or choose another folder before restarting the camera.';
  }
  return 'Disk write failed. Recording was stopped and the camera was released.';
}

type Segment = {
  filename: string;
  recorder: MediaRecorder;
  startedAt: number;
  retained: boolean;
  failed: boolean;
  fileHandlePromise: Promise<DiskFileHandleLike>;
  writablePromise: Promise<DiskWritableLike>;
  writeChain: Promise<void>;
  pendingWrites: number;
  stopDone: Promise<void>;
  resolveStop: () => void;
};

export interface DiskReviewBufferOptions {
  stream: MediaStream;
  directoryHandle: DiskDirectoryHandleLike;
  cameraLabel: string;
  boutLabel?: string;
  onError: (message: string) => void;
  rotationMs?: number;
  timesliceMs?: number;
  maxPendingWrites?: number;
}

export function createDiskReviewBuffer(opts: DiskReviewBufferOptions) {
  const {
    stream,
    directoryHandle,
    cameraLabel,
    boutLabel,
    onError,
    rotationMs = DEFAULT_ROTATION_MS,
    timesliceMs = DEFAULT_TIMESLICE_MS,
    maxPendingWrites = DEFAULT_MAX_PENDING_WRITES,
  } = opts;

  const maxClipMs = rotationMs * 2 + 1_000;
  let active: Segment[] = [];
  let closed = false;
  let errored = false;
  const mimeType = FORMATS.find((format) => MediaRecorder.isTypeSupported(format)) || 'video/webm';

  function failAll(message: string) {
    if (closed || errored) return;
    errored = true;
    closed = true;
    window.clearInterval(rotation);
    const segments = active;
    active = [];
    for (const seg of segments) {
      void discardSegment(seg, true);
    }
    onError(message);
  }

  async function discardSegment(seg: Segment, abortWrite = false) {
    try {
      if (seg.recorder.state !== 'inactive') {
        seg.recorder.stop();
      }
    } catch {
      // ignore recorder stop errors during cleanup
    }
    try {
      await Promise.race([
        seg.stopDone,
        new Promise<void>((r) => setTimeout(r, FINALIZE_TIMEOUT_MS)),
      ]);
      await seg.writeChain;
      const writable = await seg.writablePromise;
      if (abortWrite && typeof writable.abort === 'function') {
        await writable.abort().catch(() => {});
      } else {
        await writable.close().catch(() => {});
      }
    } catch {
      // best-effort close/abort
    }
    if (!seg.retained) {
      await directoryHandle.removeEntry(seg.filename).catch(() => {});
    }
  }

  function startSegment(): Segment {
    const filename = buildUniqueSegmentFilename({
      cameraLabel,
      boutLabel,
      mimeType,
    });
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_800_000 });

    let resolveStop!: () => void;
    const stopDone = new Promise<void>((resolve) => {
      resolveStop = resolve;
    });

    const fileHandlePromise = directoryHandle.getFileHandle(filename, { create: true });
    const writablePromise = fileHandlePromise.then((fh) => fh.createWritable());

    const seg: Segment = {
      filename,
      recorder,
      startedAt: performance.now(),
      retained: false,
      failed: false,
      fileHandlePromise,
      writablePromise,
      writeChain: Promise.resolve(),
      pendingWrites: 0,
      stopDone,
      resolveStop,
    };

    // Ensure initial file/writable open errors trigger failAll cleanly.
    writablePromise.catch((err) => {
      seg.failed = true;
      failAll(classifyDiskError(err));
    });

    recorder.ondataavailable = ({ data }) => {
      if (closed || seg.failed || !data || data.size === 0) return;

      if (seg.pendingWrites >= maxPendingWrites) {
        seg.failed = true;
        failAll('Disk writes cannot keep up with camera recording. Recording stopped and camera released.');
        return;
      }

      seg.pendingWrites++;
      seg.writeChain = seg.writeChain
        .then(async () => {
          if (seg.failed) return;
          const writable = await seg.writablePromise;
          await writable.write(data);
        })
        .catch((err) => {
          seg.failed = true;
          failAll(classifyDiskError(err));
        })
        .finally(() => {
          seg.pendingWrites = Math.max(0, seg.pendingWrites - 1);
        });
    };

    recorder.onstop = () => {
      seg.resolveStop();
    };

    recorder.onerror = () => {
      seg.failed = true;
      seg.resolveStop();
      failAll('Camera recorder error. Recording stopped and camera released.');
    };

    recorder.start(timesliceMs);
    active.push(seg);
    return seg;
  }

  startSegment();
  const rotation = window.setInterval(() => {
    if (closed) return;
    try {
      if (active.length >= 2) {
        const expired = active.shift()!;
        void discardSegment(expired, false);
      }
      startSegment();
    } catch (err) {
      failAll(classifyDiskError(err));
    }
  }, rotationMs);

  return {
    async capture(): Promise<{ file: File; filename: string; startedAt: number; endedAt: number } | null> {
      const previous = active[0];
      if (closed || !previous || performance.now() - previous.startedAt < 600) return null;
      const endedAt = performance.now();
      if (endedAt - previous.startedAt > maxClipMs) {
        active.shift();
        void discardSegment(previous, false);
        if (!active.length && !closed) startSegment();
        return null;
      }

      previous.retained = true;
      active.shift();
      if (!closed) {
        startSegment();
      }

      try {
        if (previous.recorder.state !== 'inactive') {
          previous.recorder.stop();
        }
        await Promise.race([
          previous.stopDone,
          new Promise<void>((r) => setTimeout(r, FINALIZE_TIMEOUT_MS)),
        ]);
        await previous.writeChain;
        if (previous.failed) return null;

        const writable = await previous.writablePromise;
        await writable.close();
        const fileHandle = await previous.fileHandlePromise;
        const file = await fileHandle.getFile();
        return file.size > 0
          ? { file, filename: previous.filename, startedAt: previous.startedAt, endedAt }
          : null;
      } catch (err) {
        previous.retained = false;
        await directoryHandle.removeEntry(previous.filename).catch(() => {});
        failAll(classifyDiskError(err));
        return null;
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      window.clearInterval(rotation);
      const segments = active;
      active = [];
      await Promise.all(segments.map((seg) => discardSegment(seg, false)));
    },
  };
}
