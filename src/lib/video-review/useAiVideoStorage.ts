'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AiVideoFolderState,
  buildVideoStorageFilename,
  chooseAiVideoFolder,
  clearStoredFolderPreference,
  createBoundedVideoSaveQueue,
  getAiVideoFolderState,
  reconnectAiVideoFolder,
  SaveVideoResult,
  subscribeFolderPreferenceChanges,
} from './storage';

const sharedQueue = createBoundedVideoSaveQueue();

export function useAiVideoStorage() {
  const [state, setState] = useState<AiVideoFolderState>({
    supported: true,
    folderName: null,
    permission: 'unconfigured',
    handle: null,
    updatedAt: null,
    error: null,
  });
  const [busy, setBusy] = useState(false);
  const handleRef = useRef(state.handle);

  const refresh = useCallback(async () => {
    const next = await getAiVideoFolderState();
    handleRef.current = next.handle;
    setState(next);
    return next;
  }, []);

  useEffect(() => {
    void refresh();
    return subscribeFolderPreferenceChanges(() => {
      void refresh();
    });
  }, [refresh]);

  const chooseFolder = useCallback(async () => {
    setBusy(true);
    try {
      const next = await chooseAiVideoFolder();
      handleRef.current = next.handle;
      setState(next);
      return next;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return state;
      }
      const message = err instanceof Error ? err.message : 'Could not select local folder.';
      setState((prev) => ({ ...prev, error: message }));
      throw err;
    } finally {
      setBusy(false);
    }
  }, [state]);

  const reconnectFolder = useCallback(async () => {
    setBusy(true);
    try {
      const next = await reconnectAiVideoFolder();
      handleRef.current = next.handle;
      setState(next);
      return next;
    } finally {
      setBusy(false);
    }
  }, []);

  const clearFolder = useCallback(async () => {
    setBusy(true);
    try {
      await clearStoredFolderPreference();
      const next = await getAiVideoFolderState();
      handleRef.current = next.handle;
      setState(next);
      return next;
    } finally {
      setBusy(false);
    }
  }, []);

  const saveClip = useCallback(
    async (opts: {
      blob: Blob;
      cameraLabel: string;
      kind: 'evidence' | 'replay';
      boutLabel?: string;
      timestamp?: Date;
    }): Promise<SaveVideoResult> => {
      const latest = await getAiVideoFolderState();
      handleRef.current = latest.handle;
      const filename = buildVideoStorageFilename({
        timestamp: opts.timestamp,
        cameraLabel: opts.cameraLabel,
        mimeType: opts.blob.type,
        kind: opts.kind,
        boutLabel: opts.boutLabel,
      });
      if (!latest.supported) {
        return {
          ok: false,
          filename,
          reason: 'unsupported',
          message: 'This browser lacks local folder selection. Replay stays in memory — use Download to save it.',
        };
      }
      return sharedQueue.enqueue({
        handle: latest.handle,
        blob: opts.blob,
        filename,
      });
    },
    [],
  );

  return {
    ...state,
    busy,
    refresh,
    chooseFolder,
    reconnectFolder,
    clearFolder,
    saveClip,
  };
}
