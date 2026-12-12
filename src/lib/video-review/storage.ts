// Local-only folder storage for Kumite AI Vote evidence and manual replays.
// Only the FileSystemDirectoryHandle permission reference is stored in browser preferences.
// Video bytes never leave the scoring PC or user-selected USB/external drive.

export type FolderPermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported' | 'unconfigured';

export interface WritableFileLike {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface FileHandleLike {
  createWritable(): Promise<WritableFileLike>;
}

export interface DirectoryHandleLike {
  name: string;
  queryPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<'granted' | 'prompt' | 'denied'>;
  requestPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<'granted' | 'prompt' | 'denied'>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  removeEntry?(name: string): Promise<void>;
}

export interface StoredFolderPreference {
  folderName: string;
  handle: DirectoryHandleLike;
  updatedAt: string;
}

export interface AiVideoFolderState {
  supported: boolean;
  folderName: string | null;
  permission: FolderPermissionState;
  handle: DirectoryHandleLike | null;
  updatedAt: string | null;
  error: string | null;
}

export type SaveVideoFailureReason =
  | 'unsupported'
  | 'unconfigured'
  | 'permission-required'
  | 'permission-denied'
  | 'folder-missing'
  | 'disk-full'
  | 'queue-full'
  | 'write-failed';

export type SaveVideoResult =
  | { ok: true; filename: string; folderName: string }
  | { ok: false; filename: string; reason: SaveVideoFailureReason; message: string };

const DB_NAME = 'kt_ai_video_storage_prefs';
const DB_VERSION = 1;
const STORE_NAME = 'folder_handles';
const PREF_KEY = 'default';
const CHANGE_EVENT = 'kt-ai-video-storage-change';
const CHANNEL_NAME = 'kt-ai-video-storage-sync';

export function isFolderPickerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

export function extensionForMimeType(mimeType?: string | null): string {
  const normalized = (mimeType || '').toLowerCase();
  if (normalized.includes('mp4')) return 'mp4';
  if (normalized.includes('x-matroska') || normalized.includes('matroska')) return 'mkv';
  if (normalized.includes('quicktime')) return 'mov';
  return 'webm';
}

export function sanitizeFilenameSegment(value: string, fallback = 'camera'): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  return cleaned || fallback;
}

export function buildVideoStorageFilename(opts: {
  timestamp?: Date;
  cameraLabel: string;
  mimeType?: string | null;
  kind: 'evidence' | 'replay';
  boutLabel?: string;
  uniqueSuffix?: string;
}): string {
  const ts = (opts.timestamp ?? new Date()).toISOString().replace(/[:.]/g, '-');
  const cam = sanitizeFilenameSegment(opts.cameraLabel, 'camera');
  const bout = opts.boutLabel ? `${sanitizeFilenameSegment(opts.boutLabel, 'bout')}_` : '';
  const suffix =
    opts.uniqueSuffix ??
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 6)
      : Math.random().toString(36).slice(2, 8));
  const ext = extensionForMimeType(opts.mimeType);
  return `${ts}_${bout}${cam}_${opts.kind}_${suffix}.${ext}`;
}

function openPrefsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open folder preferences.'));
  });
}

export async function loadStoredFolderPreference(): Promise<StoredFolderPreference | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openPrefsDb();
    return await new Promise<StoredFolderPreference | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(PREF_KEY);
      req.onsuccess = () => {
        const val = req.result as StoredFolderPreference | undefined;
        resolve(val && val.handle ? val : null);
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to read folder preference.'));
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function saveStoredFolderPreference(pref: StoredFolderPreference): Promise<void> {
  const db = await openPrefsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(pref, PREF_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save folder preference.'));
    };
  });
  notifyFolderPreferenceChanged();
}

export async function clearStoredFolderPreference(): Promise<void> {
  if (typeof indexedDB !== 'undefined') {
    try {
      const db = await openPrefsDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(PREF_KEY);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('Failed to clear folder preference.'));
        };
      });
    } catch {
      // Best-effort clear if IndexedDB is blocked.
    }
  }
  notifyFolderPreferenceChanged();
}

export function notifyFolderPreferenceChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(CHANGE_EVENT));
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage({ type: 'folder-changed' });
      ch.close();
    } catch {
      // BroadcastChannel optional.
    }
  }
}

export function subscribeFolderPreferenceChanges(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onEvent = () => callback();
  window.addEventListener(CHANGE_EVENT, onEvent);
  let ch: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      ch = new BroadcastChannel(CHANNEL_NAME);
      ch.onmessage = () => callback();
    } catch {
      ch = null;
    }
  }
  return () => {
    window.removeEventListener(CHANGE_EVENT, onEvent);
    ch?.close();
  };
}

export async function queryFolderPermission(
  handle: DirectoryHandleLike,
  requestIfPrompt = false,
): Promise<'granted' | 'prompt' | 'denied'> {
  try {
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return 'granted';
      if (current === 'prompt' && requestIfPrompt && typeof handle.requestPermission === 'function') {
        return await handle.requestPermission({ mode: 'readwrite' });
      }
      return current;
    }
    return 'granted';
  } catch {
    return 'denied';
  }
}

export async function getAiVideoFolderState(): Promise<AiVideoFolderState> {
  const supported = isFolderPickerSupported();
  if (!supported) {
    return {
      supported: false,
      folderName: null,
      permission: 'unsupported',
      handle: null,
      updatedAt: null,
      error: null,
    };
  }
  const pref = await loadStoredFolderPreference();
  if (!pref) {
    return {
      supported: true,
      folderName: null,
      permission: 'unconfigured',
      handle: null,
      updatedAt: null,
      error: null,
    };
  }
  const permission = await queryFolderPermission(pref.handle, false);
  return {
    supported: true,
    folderName: pref.folderName || pref.handle.name,
    permission,
    handle: pref.handle,
    updatedAt: pref.updatedAt,
    error: null,
  };
}

export async function chooseAiVideoFolder(): Promise<AiVideoFolderState> {
  if (!isFolderPickerSupported()) {
    throw new Error('This browser does not support local folder selection. Use Chrome or Edge on desktop.');
  }
  const picker = (window as unknown as {
    showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<DirectoryHandleLike>;
  }).showDirectoryPicker;
  const handle = await picker({ mode: 'readwrite', id: 'karatetech-ai-video' });
  const permission = await queryFolderPermission(handle, true);
  if (permission !== 'granted') {
    throw new Error('Write permission to the selected folder was not granted.');
  }
  const pref: StoredFolderPreference = {
    folderName: handle.name,
    handle,
    updatedAt: new Date().toISOString(),
  };
  await saveStoredFolderPreference(pref);
  return {
    supported: true,
    folderName: pref.folderName,
    permission: 'granted',
    handle,
    updatedAt: pref.updatedAt,
    error: null,
  };
}

export async function reconnectAiVideoFolder(): Promise<AiVideoFolderState> {
  const pref = await loadStoredFolderPreference();
  if (!pref) {
    return getAiVideoFolderState();
  }
  const permission = await queryFolderPermission(pref.handle, true);
  if (permission === 'granted') {
    await saveStoredFolderPreference({
      ...pref,
      updatedAt: new Date().toISOString(),
    });
  } else {
    notifyFolderPreferenceChanged();
  }
  return {
    supported: isFolderPickerSupported(),
    folderName: pref.folderName || pref.handle.name,
    permission,
    handle: pref.handle,
    updatedAt: pref.updatedAt,
    error: permission === 'granted' ? null : 'Folder permission was denied. Choose or reconnect the folder.',
  };
}

function classifyWriteError(err: unknown): { reason: SaveVideoFailureReason; message: string } {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return {
      reason: 'permission-denied',
      message: 'Folder permission was revoked. Reconnect the folder in Settings → AI Video Storage, or download this clip.',
    };
  }
  if (name === 'NotFoundError') {
    return {
      reason: 'folder-missing',
      message: 'Selected folder or external drive is missing. Reconnect the drive/folder, or download this clip.',
    };
  }
  if (name === 'QuotaExceededError' || /space|full|quota/i.test(msg)) {
    return {
      reason: 'disk-full',
      message: 'Storage drive is full. Free space or choose another folder, or download this clip.',
    };
  }
  return {
    reason: 'write-failed',
    message: 'Could not write video to the selected folder. Replay stays in memory — use Download to save it.',
  };
}

export async function saveBlobToFolder(opts: {
  handle: DirectoryHandleLike | null;
  blob: Blob;
  filename: string;
}): Promise<SaveVideoResult> {
  const { handle, blob, filename } = opts;
  if (!handle) {
    return {
      ok: false,
      filename,
      reason: 'unconfigured',
      message: 'No AI Video Storage folder is configured. Replay stays in memory — use Download or select a folder in Settings.',
    };
  }

  const perm = await queryFolderPermission(handle, false);
  if (perm !== 'granted') {
    return {
      ok: false,
      filename,
      reason: perm === 'prompt' ? 'permission-required' : 'permission-denied',
      message:
        perm === 'prompt'
          ? 'Folder permission needs reconnection in Settings → AI Video Storage. Replay stays in memory for download.'
          : 'Folder write permission was denied. Replay stays in memory for download.',
    };
  }

  let writable: WritableFileLike | null = null;
  let fileCreated = false;
  try {
    const fileHandle = await handle.getFileHandle(filename, { create: true });
    fileCreated = true;
    writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    writable = null;
    return { ok: true, filename, folderName: handle.name };
  } catch (err) {
    if (writable?.abort) {
      await writable.abort().catch(() => {});
    }
    if (fileCreated && typeof handle.removeEntry === 'function') {
      await handle.removeEntry(filename).catch(() => {});
    }
    const classified = classifyWriteError(err);
    return {
      ok: false,
      filename,
      reason: classified.reason,
      message: classified.message,
    };
  }
}

export function createBoundedVideoSaveQueue(
  writer: (job: { handle: DirectoryHandleLike | null; blob: Blob; filename: string }) => Promise<SaveVideoResult> = saveBlobToFolder,
  maxPending = 8,
) {
  let pending = 0;
  let tail: Promise<void> = Promise.resolve();

  return {
    get pendingCount() {
      return pending;
    },
    enqueue(job: { handle: DirectoryHandleLike | null; blob: Blob; filename: string }): Promise<SaveVideoResult> {
      if (pending >= maxPending) {
        return Promise.resolve({
          ok: false,
          filename: job.filename,
          reason: 'queue-full',
          message: 'Local save queue is full. Replay stays in memory — use Download to save this clip.',
        });
      }
      pending++;
      const run = tail.then(() => writer(job));
      tail = run.then(
        () => {
          pending = Math.max(0, pending - 1);
        },
        () => {
          pending = Math.max(0, pending - 1);
        },
      );
      return run;
    },
  };
}
