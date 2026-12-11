'use client';

import { useSyncExternalStore } from 'react';
import { useTournament } from '@/context/TournamentContext';
import { canOpenVideoReview } from './pilot';

const storageKey = 'kt_kumite_video_review_enabled';
const changeEvent = 'kt-kumite-video-review-change';

function readEnabled() {
  try {
    return localStorage.getItem(storageKey) === 'true';
  } catch {
    return false;
  }
}

function subscribe(callback: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) callback();
  }
  window.addEventListener('storage', onStorage);
  window.addEventListener(changeEvent, callback);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(changeEvent, callback);
  };
}

export function useKumiteVideoReviewAccess() {
  const { isAuthInitialized, isLoggedIn, userRole, canModify } = useTournament();
  const enabled = useSyncExternalStore(subscribe, readEnabled, () => false);
  const canConfigure = isAuthInitialized && isLoggedIn && (userRole === 'Admin' || userRole === 'Superadmin');

  function setEnabled(value: boolean) {
    if (!canConfigure) return;
    localStorage.setItem(storageKey, String(value));
    window.dispatchEvent(new Event(changeEvent));
  }

  return {
    enabled,
    canConfigure,
    canReview: enabled && isAuthInitialized && canOpenVideoReview(isLoggedIn, userRole, canModify),
    setEnabled,
  };
}
