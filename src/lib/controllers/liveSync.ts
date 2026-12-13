'use client';

import type { JudgeId } from './gesture';
import type { StoredControllerProfile } from './profiles';

export const WIRELESS_SYNC_CHANNEL = 'kt3-wireless-scoreboard-sync';
export const WIRELESS_ARMED_STORAGE_KEY = 'kt3_wireless_armed_state_v1';
export const WIRELESS_JUDGE_PANEL_STORAGE_KEY = 'kt3_wireless_judge_panel_v1';

export interface ArmedWirelessState {
  tournamentId: string;
  tatamiId: string;
  boutId: string;
  scoringMode: 'manual' | 'wireless' | 'hybrid';
  wirelessEnabled: boolean;
  sessionTokenId: string | null;
  chordWindowMs: number;
  agreementWindowMs: number;
  judgeDevices: Record<JudgeId, string>;
  judgeProfileIds: Record<JudgeId, string>;
  profiles: StoredControllerProfile[];
  updatedAt: number;
}

export type WirelessSyncMessage =
  | { type: 'ARMED_STATE'; state: ArmedWirelessState }
  | {
      type: 'JUDGE_SIGNAL';
      tournamentId: string;
      tatamiId: string;
      boutId: string;
      eventId: string;
      judgeId: JudgeId;
      colour: 'AKA' | 'AO';
      value: 1 | 2 | 3;
      timestamp: number;
    }
  | { type: 'REFRESH_JUDGES' }
  | {
      type: 'JUDGE_PANEL_STATE';
      isOpen: boolean;
      signals: Record<JudgeId, { colour: 'AKA' | 'AO'; value: 1 | 2 | 3; at: number } | null>;
      agreement: {
        status: 'PENDING' | 'AGREED' | 'AIUCHI_CONFLICT';
        colour: 'AKA' | 'AO' | null;
        value: 1 | 2 | 3 | null;
        akaCount: number;
        aoCount: number;
        akaSuggestedValue?: 1 | 2 | 3 | null;
        aoSuggestedValue?: 1 | 2 | 3 | null;
      };
      akaName?: string;
      aoName?: string;
    };

export function readArmedWirelessState(): ArmedWirelessState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(WIRELESS_ARMED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ArmedWirelessState;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function publishArmedWirelessState(state: ArmedWirelessState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WIRELESS_ARMED_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
  try {
    const ch = new BroadcastChannel(WIRELESS_SYNC_CHANNEL);
    ch.postMessage({ type: 'ARMED_STATE', state } satisfies WirelessSyncMessage);
    ch.close();
  } catch {
    // BroadcastChannel unavailable
  }
}

export function publishWirelessJudgeSignal(
  msg: Omit<Extract<WirelessSyncMessage, { type: 'JUDGE_SIGNAL' }>, 'type'>
): void {
  if (typeof window === 'undefined') return;
  try {
    const ch = new BroadcastChannel(WIRELESS_SYNC_CHANNEL);
    ch.postMessage({ type: 'JUDGE_SIGNAL', ...msg } satisfies WirelessSyncMessage);
    ch.close();
  } catch {
    // BroadcastChannel unavailable
  }
}

export type JudgePanelStatePayload = Extract<WirelessSyncMessage, { type: 'JUDGE_PANEL_STATE' }>;

export function readJudgePanelState(): JudgePanelStatePayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(WIRELESS_JUDGE_PANEL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as JudgePanelStatePayload;
    return parsed?.isOpen ? parsed : null;
  } catch {
    return null;
  }
}

export function publishJudgePanelState(
  payload: Omit<JudgePanelStatePayload, 'type'>
): void {
  if (typeof window === 'undefined') return;
  const msg: JudgePanelStatePayload = { type: 'JUDGE_PANEL_STATE', ...payload };
  try {
    if (msg.isOpen) {
      window.localStorage.setItem(WIRELESS_JUDGE_PANEL_STORAGE_KEY, JSON.stringify(msg));
    } else {
      window.localStorage.removeItem(WIRELESS_JUDGE_PANEL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
  try {
    const ch = new BroadcastChannel(WIRELESS_SYNC_CHANNEL);
    ch.postMessage(msg);
    ch.close();
  } catch {
    // BroadcastChannel unavailable
  }
}
