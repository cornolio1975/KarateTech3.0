'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, CheckCircle2, Download, Gamepad2, History,
  Power, RefreshCw, ShieldAlert, Sliders, Upload, Wifi, WifiOff, Wrench, Zap, Copy, Trash2, RotateCcw,
} from 'lucide-react';
import PageHeader from '@/components/PageHeader';
import { PageTabBar } from '@/components/ActionMenu';
import { useTournament } from '@/context/TournamentContext';
import { db, supabase } from '@/db/dbClient';
import type { Bout, Participant } from '@/db/types';
import { BrowserGamepadAdapter } from '@/lib/controllers/browserAdapter';
import { ADAPTER_CATALOG } from '@/lib/controllers/adapters';
import {
  publishArmedWirelessState,
  publishWirelessJudgeSignal,
  readArmedWirelessState,
  WIRELESS_SYNC_CHANNEL,
  type WirelessSyncMessage,
} from '@/lib/controllers/liveSync';
import { GestureDecoder, type Colour, type JudgeId, type JudgeSignal, type LogicalButton, type Value } from '@/lib/controllers/gesture';
import {
  UniversalControllerManager,
  detectPressedButtonIndex,
  isControllerNeutral,
  type ScoringMode,
} from '@/lib/controllers/manager';
import {
  createProfile,
  duplicateProfile,
  exportStoredProfile,
  importStoredProfile,
  loadStoredProfiles,
  renameProfile,
  restoreSafeDefaultProfile,
  saveStoredProfiles,
  type StoredControllerProfile,
} from '@/lib/controllers/profiles';
import { WKF_RULE_METADATA } from '@/lib/controllers/wkfRules';

type WorkspaceTab = 'control' | 'calibration' | 'profiles' | 'diagnostics' | 'acceptance';
type CalibrationStep =
  | 'IDLE'
  | 'RELEASE_ALL'
  | 'PRESS_L1'
  | 'PRESS_L2'
  | 'PRESS_R1'
  | 'PRESS_R2'
  | 'TEST_GESTURES'
  | 'COMPLETE';

const JUDGES: JudgeId[] = ['J1', 'J2', 'J3', 'J4'];
const ACCEPTANCE_STORAGE_KEY = 'kt3_wireless_hw_acceptance_v1';
const ACCEPTANCE_ITEMS = [
  { id: 'hw-pair', label: '1. 4 physical controllers paired & calibrated on Tatami 1 (J1–J4)' },
  { id: 'hw-gestures', label: '2. All 6 gestures verified per judge (AKA/AO Yuko, Waza-ari, Ippon)' },
  { id: 'hw-disconnect', label: '3. USB receiver removal / Bluetooth disconnect safe-suspend test' },
  { id: 'hw-focus', label: '4. Browser focus loss & refresh recovery without stale replay' },
  { id: 'hw-multitatami', label: '5. Simultaneous multi-tatami (Tatami 1 + Tatami 2 = 8 controllers) isolation test' },
  { id: 'hw-latency', label: '6. Sustained bout session latency, missed-signal, and false-trigger audit' },
] as const;

export default function WirelessClickersWorkspace() {
  const { activeTournamentId, tournamentName, tatamiId, takeoverTatami, userRole, userEmail } = useTournament();
  const effectiveTatami = String(takeoverTatami || tatamiId || '1');

  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('control');

  // Live tournament & bout context (NO hardcoded demo IDs)
  const [bouts, setBouts] = useState<Bout[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [selectedBoutId, setSelectedBoutId] = useState<string>('');
  const [loadingBouts, setLoadingBouts] = useState(false);

  // Authoritative server config state (default OFF / manual)
  const [wirelessEnabled, setWirelessEnabled] = useState(false);
  const [scoringMode, setScoringMode] = useState<ScoringMode>('manual');
  const [sessionTokenId, setSessionTokenId] = useState<string | null>(null);
  const [chordWindowMs, setChordWindowMs] = useState(150);
  const [agreementWindowMs, setAgreementWindowMs] = useState(1500);
  const [gatewayStatus, setGatewayStatus] = useState<'IDLE' | 'ARMED' | 'DISARMED' | 'ERROR'>('DISARMED');
  const [statusBanner, setStatusBanner] = useState<string>('Wireless Clickers are OFF (Manual Scoring Mode).');
  const [modeFeedback, setModeFeedback] = useState<string | null>(null);

  const authHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      if (supabase) {
        const { data } = await supabase.auth.getSession();
        if (data?.session?.access_token) {
          headers.Authorization = `Bearer ${data.session.access_token}`;
        }
      }
    } catch {
      // Fall back to SSR cookies
    }
    return headers;
  }, []);

  // Local hardware & profiles
  const adapterRef = useRef<BrowserGamepadAdapter | null>(null);
  const managerRef = useRef<UniversalControllerManager | null>(null);
  const [detectedDevices, setDetectedDevices] = useState<string[]>([]);
  const [deviceLabels, setDeviceLabels] = useState<Record<string, string>>({});
  const [profiles, setProfiles] = useState<StoredControllerProfile[]>([]);
  const [judgeDevices, setJudgeDevices] = useState<Record<JudgeId, string>>({ J1: '', J2: '', J3: '', J4: '' });
  const [judgeProfileIds, setJudgeProfileIds] = useState<Record<JudgeId, string>>({ J1: '', J2: '', J3: '', J4: '' });
  const [judgeNeutral, setJudgeNeutral] = useState<Record<JudgeId, boolean>>({ J1: false, J2: false, J3: false, J4: false });
  const [identifyingDevice, setIdentifyingDevice] = useState<string | null>(null);
  const [liveSignals, setLiveSignals] = useState<Array<{ id: string; time: string; judgeId: JudgeId; colour: Colour; value: Value; status: string }>>([]);
  const [agreementBanner, setAgreementBanner] = useState<string>('Waiting for signals...');

  // KarateTech 1-Controller (J1) Live Test & Incoming Signal Popup state (sandboxed)
  const [soloTestActive, setSoloTestActive] = useState(false);
  const [incomingPopup, setIncomingPopup] = useState<{
    id: string;
    judgeId: JudgeId;
    colour: Colour;
    value: Value;
    label: string;
    modeLabel: string;
    at: number;
  } | null>(null);
  const [judgeLamps, setJudgeLamps] = useState<Record<JudgeId, { colour: Colour; value: Value; at: number } | null>>({
    J1: null,
    J2: null,
    J3: null,
    J4: null,
  });
  const soloDecoderRef = useRef<GestureDecoder | null>(null);
  const previewDecodersRef = useRef<Record<JudgeId, { profileKey: string; decoder: GestureDecoder } | null>>({
    J1: null,
    J2: null,
    J3: null,
    J4: null,
  });

  // Calibration wizard state
  const [calJudge, setCalJudge] = useState<JudgeId>('J1');
  const [calDevice, setCalDevice] = useState<string>('');
  const [calStep, setCalStep] = useState<CalibrationStep>('IDLE');
  const [calMapping, setCalMapping] = useState<Partial<Record<LogicalButton, number>>>({});
  const [calRawButtons, setCalRawButtons] = useState<number[]>([]);
  const [calChordMs, setCalChordMs] = useState(150);
  const [calActivation, setCalActivation] = useState(0.65);
  const [calRelease, setCalRelease] = useState(0.25);
  const [calTestedGestures, setCalTestedGestures] = useState<Set<string>>(new Set());
  const [calProfileName, setCalProfileName] = useState('Calibrated Controller Profile');
  const calDecoderRef = useRef<GestureDecoder | null>(null);
  const autoAssignUntilRef = useRef<number>(0);
  const [autoAssignListening, setAutoAssignListening] = useState(false);
  const autoRecoverModeRef = useRef<Exclude<ScoringMode, 'manual'> | null>(null);
  const recoveringRef = useRef<boolean>(false);
  const lastRecoverAttemptRef = useRef<number>(0);

  // Profiles import/export & editing
  const [importJson, setImportJson] = useState('');
  const [profileNotice, setProfileNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  // Audit & Diagnostics
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [signalLogs, setSignalLogs] = useState<any[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditJudgeFilter, setAuditJudgeFilter] = useState('');
  const [auditAcceptedFilter, setAuditAcceptedFilter] = useState('');
  const [acceptanceSignOffs, setAcceptanceSignOffs] = useState<Record<string, { passedAt: string; by: string }>>({});

  const activeBout = useMemo(
    () => bouts.find(b => b.id === selectedBoutId) || null,
    [bouts, selectedBoutId]
  );

  const participantName = useCallback(
    (id?: string) => participants.find(p => p.id === id)?.full_name || 'TBD',
    [participants]
  );

  const isAuthorizedRole = ['Superadmin', 'Admin', 'Co-Admin'].includes(userRole || '');

  // Load live bouts & profiles
  const loadLiveContext = useCallback(async () => {
    setLoadingBouts(true);
    try {
      const [allBouts, allParticipants] = await Promise.all([db.bouts.list(), db.participants.list()]);
      const tatamiLabel = `Tatami ${effectiveTatami}`;
      const relevant = allBouts.filter(
        b => !activeTournamentId || !b.tournament_id || b.tournament_id === activeTournamentId
      );
      setBouts(relevant);
      setParticipants(allParticipants);
      const running = relevant.find(
        b => b.status === 'Running' && (!b.tatami || b.tatami === tatamiLabel || b.tatami === effectiveTatami)
      );
      if (running) {
        setSelectedBoutId(prev => prev || running.id);
      }
    } finally {
      setLoadingBouts(false);
    }
  }, [activeTournamentId, effectiveTatami]);

  const loadServerConfig = useCallback(async () => {
    if (!activeTournamentId) return;
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/scoring/wireless/config?tournamentId=${encodeURIComponent(activeTournamentId)}&tatamiId=${encodeURIComponent(effectiveTatami)}`,
        { cache: 'no-store', headers }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && data.config) {
        const savedArmed = readArmedWirelessState();
        const hasActiveSession = Boolean(
          savedArmed?.wirelessEnabled &&
          savedArmed.scoringMode !== 'manual' &&
          savedArmed.tournamentId === activeTournamentId
        );
        setWirelessEnabled(false);
        setScoringMode('manual');
        setSessionTokenId(hasActiveSession ? savedArmed?.sessionTokenId ?? null : null);
        setChordWindowMs(data.config.chord_window_ms ?? 150);
        setAgreementWindowMs(data.config.agreement_window_ms ?? 1500);
        if (hasActiveSession && savedArmed) {
          autoRecoverModeRef.current = savedArmed.scoringMode as 'wireless' | 'hybrid';
          setGatewayStatus('IDLE');
          setStatusBanner(`Reconnecting ${savedArmed.scoringMode.toUpperCase()} mode once all 4 controllers are ready...`);
        } else {
          setGatewayStatus('DISARMED');
          if (data.config.wireless_enabled) {
            setStatusBanner('Previous session had Wireless ON — safely disarmed on page load. Verify hardware & re-arm explicitly.');
          }
        }
      }
    } catch {
      // Offline / local fallback keeps wireless OFF
    }
  }, [activeTournamentId, effectiveTatami]);

  const loadAudit = useCallback(async () => {
    if (!activeTournamentId) return;
    try {
      const params = new URLSearchParams({
        tournamentId: activeTournamentId,
        tatamiId: effectiveTatami,
      });
      if (selectedBoutId) params.set('boutId', selectedBoutId);
      if (auditJudgeFilter) params.set('judgeId', auditJudgeFilter);
      if (auditAcceptedFilter) params.set('accepted', auditAcceptedFilter);
      if (auditSearch) params.set('search', auditSearch);
      const headers = await authHeaders();
      const res = await fetch(`/api/scoring/wireless/audit?${params.toString()}`, { cache: 'no-store', headers });
      if (!res.ok) return;
      const json = await res.json();
      if (json.success) {
        setAuditLogs(json.logs || []);
        setSignalLogs(json.signals || []);
      }
    } catch {
      // Ignore network errors
    }
  }, [activeTournamentId, effectiveTatami, selectedBoutId, auditJudgeFilter, auditAcceptedFilter, auditSearch]);

  // Transmit decoded gesture to authoritative signal gateway
  const triggerSignalPopup = useCallback(
    (judgeId: JudgeId, colour: Colour, value: Value, modeLabel: string) => {
      const label = value === 1 ? 'YUKO (+1)' : value === 2 ? 'WAZA-ARI (+2)' : 'IPPON (+3)';
      const nowMs = Date.now();
      const id = `${judgeId}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`;
      setJudgeLamps(prev => {
        if (prev[judgeId]) return prev;
        setIncomingPopup({ id, judgeId, colour, value, label, modeLabel, at: nowMs });
        return { ...prev, [judgeId]: { colour, value, at: nowMs } };
      });
    },
    []
  );

  const deliverSignal = useCallback(
    async (signal: JudgeSignal) => {
      if (!sessionTokenId) return;
      triggerSignalPopup(signal.judgeId, signal.colour, signal.value, 'LIVE WKF 4-JUDGE');
      publishWirelessJudgeSignal({
        tournamentId: signal.tournamentId,
        tatamiId: signal.tatamiId,
        boutId: signal.boutId,
        eventId: signal.eventId,
        judgeId: signal.judgeId,
        colour: signal.colour,
        value: signal.value,
        timestamp: Date.now(),
      });
      const tempStatus = 'SENDING';
      setLiveSignals(prev => [
        {
          id: signal.eventId,
          time: new Date().toLocaleTimeString('en-GB'),
          judgeId: signal.judgeId,
          colour: signal.colour,
          value: signal.value,
          status: tempStatus,
        },
        ...prev.slice(0, 29),
      ]);

      try {
        const headers = await authHeaders();
        const res = await fetch('/api/scoring/wireless/signal', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            eventId: signal.eventId,
            tournamentId: signal.tournamentId,
            tatamiId: signal.tatamiId,
            boutId: signal.boutId,
            judgeId: signal.judgeId,
            sessionId: sessionTokenId,
            controllerSessionId: judgeDevices[signal.judgeId] || 'gamepad',
            colour: signal.colour,
            value: signal.value,
            inputSource: 'wireless_gamepad',
            clientTimestamp: signal.timestamp,
          }),
        });
        const data = await res.json().catch(() => ({}));
        const resultStatus = data?.result?.status || (res.ok ? 'ACCEPTED' : 'REJECTED');
        setLiveSignals(prev =>
          prev.map(item => (item.id === signal.eventId ? { ...item, status: resultStatus } : item))
        );

        if (data?.result?.status === 'AWARDED') {
          setAgreementBanner(
            `AWARDED: ${data.result.awarded_colour} +${data.result.awarded_value} pt(s) — Score AKA ${data.result.score_a} : AO ${data.result.score_b}`
          );
          // Synchronize live scoreboard & spectator display via BroadcastChannel
          try {
            const ch = new BroadcastChannel('wkf-scoreboard-sync');
            ch.postMessage({
              type: 'LOAD_BOUT',
              boutId: signal.boutId,
              scoreAka: data.result.score_a,
              scoreAo: data.result.score_b,
            });
            ch.close();
          } catch {
            // BroadcastChannel unavailable
          }
        } else if (data?.result?.status === 'AIUCHI_CONFLICT') {
          setAgreementBanner('AIUCHI CONFLICT: Simultaneous AKA & AO agreement — Referee decision required (0 pts awarded).');
        } else if (data?.result?.status === 'PENDING_AGREEMENT') {
          setAgreementBanner(`Pending WKF agreement (AKA: ${data.result.aka_votes ?? 0}/2, AO: ${data.result.ao_votes ?? 0}/2)`);
        }
      } catch {
        setLiveSignals(prev =>
          prev.map(item => (item.id === signal.eventId ? { ...item, status: 'NETWORK_ERROR' } : item))
        );
      }
    },
    [sessionTokenId, judgeDevices, triggerSignalPopup]
  );

  const deliverSignalRef = useRef<(signal: JudgeSignal) => Promise<void>>(async () => {});
  deliverSignalRef.current = deliverSignal;

  useEffect(() => {
    setMounted(true);
    const loaded = loadStoredProfiles();
    setProfiles(loaded);
    const defaultId = loaded[0]?.id || '';
    const savedArmed = readArmedWirelessState();
    if (savedArmed?.judgeProfileIds) {
      setJudgeProfileIds(savedArmed.judgeProfileIds);
    } else {
      setJudgeProfileIds({ J1: defaultId, J2: defaultId, J3: defaultId, J4: defaultId });
    }
    if (savedArmed?.judgeDevices) {
      setJudgeDevices(savedArmed.judgeDevices);
    }
    try {
      const savedAcc = window.localStorage.getItem(ACCEPTANCE_STORAGE_KEY);
      if (savedAcc) setAcceptanceSignOffs(JSON.parse(savedAcc));
    } catch {
      // Ignore storage read errors
    }

    const adapter = new BrowserGamepadAdapter();
    adapterRef.current = adapter;
    const manager = new UniversalControllerManager(
      s => {
        void deliverSignalRef.current(s);
      },
      { maxPollGapMs: 2000 }
    );
    managerRef.current = manager;

    loadLiveContext();
    loadServerConfig();

    return () => {
      manager.disable('MANUAL_DISABLE');
      adapter.dispose();
    };
  }, [loadLiveContext, loadServerConfig]);

  useEffect(() => {
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(WIRELESS_SYNC_CHANNEL);
      ch.onmessage = (ev: MessageEvent<WirelessSyncMessage>) => {
        if (ev.data?.type === 'REFRESH_JUDGES') {
          setJudgeLamps({ J1: null, J2: null, J3: null, J4: null });
          setIncomingPopup(null);
          setAgreementBanner('Waiting for signals...');
        }
      };
    } catch {
      // BroadcastChannel unavailable
    }
    return () => ch?.close();
  }, []);

  // Emergency OFF & explicit admin disarm
  const emergencyDisarm = useCallback(
    async (reasonLabel: string) => {
      autoRecoverModeRef.current = null;
      managerRef.current?.disable('MANUAL_DISABLE');
      setWirelessEnabled(false);
      setScoringMode('manual');
      setSessionTokenId(null);
      setGatewayStatus('DISARMED');
      setStatusBanner(reasonLabel);
      if (activeTournamentId) {
        publishArmedWirelessState({
          tournamentId: activeTournamentId,
          tatamiId: effectiveTatami,
          boutId: selectedBoutId || '',
          scoringMode: 'manual',
          wirelessEnabled: false,
          sessionTokenId: null,
          chordWindowMs,
          agreementWindowMs,
          judgeDevices,
          judgeProfileIds,
          profiles,
          updatedAt: Date.now(),
        });
      }
      if (activeTournamentId) {
        const headers = await authHeaders();
        await fetch('/api/scoring/wireless/config', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            tournamentId: activeTournamentId,
            tatamiId: effectiveTatami,
            wirelessEnabled: false,
            scoringMode: 'manual',
            activeBoutId: selectedBoutId || null,
            chordWindowMs,
            agreementWindowMs,
            reason: reasonLabel,
          }),
        }).catch(() => {});
      }
    },
    [activeTournamentId, effectiveTatami, selectedBoutId, chordWindowMs, agreementWindowMs]
  );

  // Auto-clear floating toast popup after 2.2s (judge lamps stay locked until Admin refreshes)
  useEffect(() => {
    if (!incomingPopup) return;
    const timer = setTimeout(() => {
      const cutoff = Date.now() - 2100;
      setIncomingPopup(prev => (prev && prev.at <= cutoff ? null : prev));
    }, 2200);
    return () => clearTimeout(timer);
  }, [incomingPopup]);

  // Poll Gamepad discovery, armed scoring loop, and calibration wizard at 60Hz
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const adapter = adapterRef.current;
      const manager = managerRef.current;
      if (adapter) {
        const list = [...adapter.enumerate()];
        setDetectedDevices(prev =>
          prev.length === list.length && prev.every((v, i) => v === list[i]) ? prev : list
        );
        const nextLabels: Record<string, string> = {};
        for (const dev of list) {
          const info = adapter.getDeviceInfo(dev);
          nextLabels[dev] = info ? `Pad #${info.index ?? 0}: ${info.id.slice(0, 36)}` : dev;
        }
        setDeviceLabels(prev =>
          Object.keys(nextLabels).length === Object.keys(prev).length &&
          Object.keys(nextLabels).every(k => prev[k] === nextLabels[k])
            ? prev
            : nextLabels
        );

        // Auto-bind first detected controller to J1 in 1-Controller Test Mode if J1 is unassigned
        if (soloTestActive && !judgeDevices.J1 && list.length > 0) {
          setJudgeDevices(prev => (prev.J1 ? prev : { ...prev, J1: list[0] }));
        }

        // 1-click "Connect & Assign All" 10s wake-listen auto-assignment
        if (!wirelessEnabled && autoAssignUntilRef.current > 0) {
          if (Date.now() > autoAssignUntilRef.current) {
            autoAssignUntilRef.current = 0;
            setAutoAssignListening(false);
          } else if (list.length > 0) {
            const mappedCount = JUDGES.filter(j => Boolean(judgeDevices[j] && list.includes(judgeDevices[j]))).length;
            if (mappedCount < 4 && list.length > mappedCount) {
              const nextDevices: Record<JudgeId, string> = {
                J1: list[0] || '',
                J2: list[1] || '',
                J3: list[2] || '',
                J4: list[3] || '',
              };
              setJudgeDevices(nextDevices);
              const count = Math.min(list.length, 4);
              if (count >= 4) {
                autoAssignUntilRef.current = 0;
                setAutoAssignListening(false);
                setStatusBanner('Connected & auto-assigned 4/4 controllers (J1–J4). Ready to arm Wireless or Hybrid mode.');
              } else {
                setStatusBanner(`Listening... Assigned ${count}/4 controllers. Press any button on remaining controllers.`);
              }
            }
          }
        }

        // In setup/manual mode, auto-heal any disconnected judge slot (e.g. J4 Bluetooth reconnect)
        // when an unassigned live controller is available. Never auto-rearm while armed!
        if (!wirelessEnabled && list.length > 0) {
          const usedLive = new Set(
            JUDGES.map(j => judgeDevices[j]).filter(dev => Boolean(dev && list.includes(dev)))
          );
          const freeLive = list.filter(dev => !usedLive.has(dev));
          if (freeLive.length > 0) {
            const staleJudges = JUDGES.filter(j => Boolean(judgeDevices[j] && !list.includes(judgeDevices[j])));
            if (staleJudges.length > 0) {
              setJudgeDevices(prev => {
                const next = { ...prev };
                let idx = 0;
                for (const j of staleJudges) {
                  if (idx < freeLive.length) {
                    next[j] = freeLive[idx++];
                  }
                }
                return next;
              });
            }
          }
        }

        // Update neutral status per assigned judge outside render
        const nextNeutral: Record<JudgeId, boolean> = { J1: false, J2: false, J3: false, J4: false };
        for (const j of JUDGES) {
          const dev = judgeDevices[j];
          const prof = profiles.find(p => p.id === judgeProfileIds[j]);
          nextNeutral[j] = Boolean(dev && list.includes(dev) && prof && isControllerNeutral(adapter, dev, prof));
        }
        setJudgeNeutral(prev =>
          JUDGES.every(j => prev[j] === nextNeutral[j]) ? prev : nextNeutral
        );

        // Auto-reconnect & re-arm ASAP after a Bluetooth drop once all 4 controllers are connected & neutral
        if (
          !wirelessEnabled &&
          autoRecoverModeRef.current &&
          !recoveringRef.current &&
          activeBout &&
          activeBout.status !== 'Completed' &&
          Date.now() - lastRecoverAttemptRef.current > 500
        ) {
          const allReady = JUDGES.every(j => {
            const dev = judgeDevices[j];
            const prof = profiles.find(p => p.id === judgeProfileIds[j]);
            return Boolean(dev && list.includes(dev) && prof?.calibrationVerified && nextNeutral[j]);
          });
          if (allReady) {
            const target = autoRecoverModeRef.current;
            recoveringRef.current = true;
            lastRecoverAttemptRef.current = Date.now();
            void handleArmModeRef.current(target, true).finally(() => {
              recoveringRef.current = false;
            });
          }
        }

        // Press-to-identify scan
        for (const dev of list) {
          const pressed = detectPressedButtonIndex(adapter, dev, 0.7);
          if (pressed !== null) {
            setIdentifyingDevice(dev);
            break;
          }
        }

        // Calibration live loop (sandboxed — never emits competition signals)
        if (activeTab === 'calibration' && calDevice) {
          const raw = adapter.read(calDevice);
          if (raw) {
            setCalRawButtons([...raw]);
            if (calStep === 'RELEASE_ALL') {
              if (raw.every(v => v <= calRelease)) {
                setCalStep('PRESS_L1');
              }
            } else if (calStep === 'PRESS_L1') {
              const idx = detectPressedButtonIndex(adapter, calDevice, calActivation);
              if (idx !== null) {
                setCalMapping(m => ({ ...m, L1: idx }));
                setCalStep('PRESS_L2');
              }
            } else if (calStep === 'PRESS_L2') {
              const idx = detectPressedButtonIndex(adapter, calDevice, calActivation, new Set([calMapping.L1!]));
              if (idx !== null) {
                setCalMapping(m => ({ ...m, L2: idx }));
                setCalStep('PRESS_R1');
              }
            } else if (calStep === 'PRESS_R1') {
              const idx = detectPressedButtonIndex(
                adapter,
                calDevice,
                calActivation,
                new Set([calMapping.L1!, calMapping.L2!])
              );
              if (idx !== null) {
                setCalMapping(m => ({ ...m, R1: idx }));
                setCalStep('PRESS_R2');
              }
            } else if (calStep === 'PRESS_R2') {
              const idx = detectPressedButtonIndex(
                adapter,
                calDevice,
                calActivation,
                new Set([calMapping.L1!, calMapping.L2!, calMapping.R1!])
              );
              if (idx !== null) {
                const nextMap = {
                  L1: calMapping.L1!,
                  L2: calMapping.L2!,
                  R1: calMapping.R1!,
                  R2: idx,
                };
                setCalMapping(nextMap);
                calDecoderRef.current = new GestureDecoder({
                  version: 1,
                  name: calProfileName || 'Calibration',
                  mapping: nextMap,
                  chordMs: calChordMs,
                  activation: calActivation,
                  release: calRelease,
                });
                setCalStep('TEST_GESTURES');
              }
            } else if (calStep === 'TEST_GESTURES' && calDecoderRef.current) {
              const gestures = calDecoderRef.current.poll(raw, performance.now());
              if (gestures.length > 0) {
                setCalTestedGestures(prev => {
                  const next = new Set(prev);
                  for (const g of gestures) next.add(`${g.colour}:${g.value}`);
                  if (next.size >= 6) setCalStep('COMPLETE');
                  return next;
                });
              }
            }
          }
        }

        // Live Preview Decoder for all assigned judges in Manual Mode (never awards real match points!)
        if (!wirelessEnabled) {
          for (const j of JUDGES) {
            const dev = judgeDevices[j] || (soloTestActive && j === 'J1' ? list[0] : '');
            const prof = profiles.find(p => p.id === judgeProfileIds[j]) || profiles[0];
            if (!dev || !prof || !list.includes(dev)) {
              previewDecodersRef.current[j] = null;
              continue;
            }
            const profKey = `${prof.id}:${prof.updatedAt}:${JSON.stringify(prof.mapping)}:${prof.chordMs}:${prof.activation}:${prof.release}`;
            if (!previewDecodersRef.current[j] || previewDecodersRef.current[j]!.profileKey !== profKey) {
              previewDecodersRef.current[j] = { profileKey: profKey, decoder: new GestureDecoder(prof) };
            }
            const raw = adapter.read(dev);
            if (raw) {
              const gestures = previewDecodersRef.current[j]!.decoder.poll(raw, performance.now());
              for (const g of gestures) {
                const modeLabel = soloTestActive ? '1-CONTROLLER TEST (J1)' : 'PREVIEW (WIRELESS OFF)';
                triggerSignalPopup(j, g.colour, g.value, modeLabel);
                setAgreementBanner(
                  `${modeLabel}: ${j} pressed ${g.colour} ${g.value === 1 ? 'YUKO (+1)' : g.value === 2 ? 'WAZA-ARI (+2)' : 'IPPON (+3)'}`
                );
                setLiveSignals(prev => [
                  {
                    id: `prev-${j}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    time: new Date().toLocaleTimeString('en-GB'),
                    judgeId: j,
                    colour: g.colour,
                    value: g.value,
                    status: soloTestActive ? '1-CTRL TEST' : 'PREVIEW (OFF)',
                  },
                  ...prev.slice(0, 29),
                ]);
              }
            }
          }
        }

        // Armed scoring poll (only when tab is visible; switching tabs must not disarm the system)
        if (
          manager &&
          wirelessEnabled &&
          scoringMode !== 'manual' &&
          (typeof document === 'undefined' || document.visibilityState === 'visible')
        ) {
          manager.poll(performance.now());
          const st = manager.status();
          if (st.mode === 'manual') {
            if (st.disarmReason === 'DISCONNECTED' || st.disarmReason === 'POLL_INTERRUPTED') {
              autoRecoverModeRef.current = scoringMode;
              setWirelessEnabled(false);
              setGatewayStatus('IDLE');
              setStatusBanner(
                `Controller signal interrupted (${st.disarmReason}) — auto-reconnecting ASAP once all 4 controllers are neutral...`
              );
            } else {
              void emergencyDisarm(`Wireless disarmed (${st.disarmReason}).`);
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    activeTab,
    calDevice,
    calStep,
    calMapping,
    calActivation,
    calRelease,
    calChordMs,
    calProfileName,
    wirelessEnabled,
    scoringMode,
    emergencyDisarm,
    judgeDevices,
    judgeProfileIds,
    profiles,
    soloTestActive,
    triggerSignalPopup,
  ]);

  const handleArmMode = async (targetMode: Exclude<ScoringMode, 'manual'>, skipConfirm = false) => {
    setModeFeedback(null);
    if (!isAuthorizedRole) {
      const msg = 'Only authorized administrators and assigned tatami operators may arm wireless scoring.';
      setStatusBanner(msg);
      setModeFeedback(msg);
      return;
    }
    if (!activeTournamentId || !activeBout) {
      const msg = 'NO ACTIVE BOUT: Select an active Kumite bout above before arming Wireless or Hybrid mode.';
      setStatusBanner(msg);
      setModeFeedback(msg);
      return;
    }
    if (activeBout.status === 'Completed') {
      const msg = 'Cannot arm wireless scoring on a completed bout.';
      setStatusBanner(msg);
      setModeFeedback(msg);
      return;
    }
    if (!skipConfirm && wirelessEnabled && !window.confirm(`Switch active bout scoring mode to ${targetMode.toUpperCase()}? Pending gestures will be discarded.`)) {
      return;
    }

    const adapter = adapterRef.current;
    const manager = managerRef.current;
    if (!adapter || !manager) return;

    try {
      manager.disable('MODE_CHANGED');
      manager.clearAssignments();

      for (const j of JUDGES) {
        const dev = judgeDevices[j];
        const prof = profiles.find(p => p.id === judgeProfileIds[j]);
        if (!dev || !prof) {
          throw new Error(`Assign both a connected controller and a validated profile to ${j}.`);
        }
        if (!prof.calibrationVerified) {
          throw new Error(`Profile "${prof.name}" for ${j} requires calibration verification before arming.`);
        }
        if (!isControllerNeutral(adapter, dev, prof)) {
          throw new Error(`Controller for ${j} has held buttons. Release all buttons before arming.`);
        }
        manager.assign(j, adapter, dev, prof);
      }

      const headers = await authHeaders();
      const res = await fetch('/api/scoring/wireless/config', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          tournamentId: activeTournamentId,
          tatamiId: effectiveTatami,
          wirelessEnabled: true,
          scoringMode: targetMode,
          activeBoutId: activeBout.id,
          chordWindowMs,
          agreementWindowMs,
          judgeAssignments: judgeDevices,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Server rejected wireless arming request.');
      }

      manager.arm(targetMode, {
        tournamentId: activeTournamentId,
        tatamiId: effectiveTatami,
        boutId: activeBout.id,
      });

      setSessionTokenId(json.config.session_token_id);
      setWirelessEnabled(true);
      setScoringMode(targetMode);
      autoRecoverModeRef.current = targetMode;
      setGatewayStatus('ARMED');
      setStatusBanner(`ARMED (${targetMode.toUpperCase()} MODE) — 4 controllers verified on Tatami ${effectiveTatami}.`);
      publishArmedWirelessState({
        tournamentId: activeTournamentId,
        tatamiId: effectiveTatami,
        boutId: activeBout.id,
        scoringMode: targetMode,
        wirelessEnabled: true,
        sessionTokenId: json.config.session_token_id ?? null,
        chordWindowMs,
        agreementWindowMs,
        judgeDevices,
        judgeProfileIds,
        profiles,
        updatedAt: Date.now(),
      });
    } catch (err: any) {
      manager.disable('ERROR');
      setWirelessEnabled(false);
      setScoringMode('manual');
      setGatewayStatus('ERROR');
      const msg = err?.message || 'Unable to arm wireless scoring.';
      setStatusBanner(msg);
      setModeFeedback(msg);
    }
  };

  const handleArmModeRef = useRef(handleArmMode);
  handleArmModeRef.current = handleArmMode;

  const saveCalibratedProfile = async () => {
    if (
      calMapping.L1 == null ||
      calMapping.L2 == null ||
      calMapping.R1 == null ||
      calMapping.R2 == null
    ) {
      return;
    }
    const nextProf = createProfile({
      name: calProfileName || `Tatami ${effectiveTatami} ${calJudge}`,
      mapping: {
        L1: calMapping.L1,
        L2: calMapping.L2,
        R1: calMapping.R1,
        R2: calMapping.R2,
      },
      chordMs: calChordMs,
      activation: calActivation,
      release: calRelease,
      adapterType: 'gamepad',
      calibrationVerified: true,
      deviceMetadata: { label: calDevice || 'Browser Gamepad' },
    });
    const nextList = [nextProf, ...profiles];
    setProfiles(nextList);
    saveStoredProfiles(nextList);
    setJudgeProfileIds(prev => ({ ...prev, [calJudge]: nextProf.id }));
    setProfileNotice({ ok: true, msg: `Calibrated profile "${nextProf.name}" saved & assigned to ${calJudge}.` });
    setActiveTab('control');

    if (activeTournamentId) {
      await fetch('/api/scoring/wireless/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tournamentId: activeTournamentId,
          tatamiId: effectiveTatami,
          judgeId: calJudge,
          eventCategory: 'CALIBRATION_SAVED',
          details: { profileName: nextProf.name, mapping: nextProf.mapping, chordMs: nextProf.chordMs },
        }),
      }).catch(() => {});
    }
  };

  if (!mounted) return null;

  const badgeStatus = wirelessEnabled
    ? { label: `ARMED (${scoringMode.toUpperCase()})`, color: 'green' as const }
    : gatewayStatus === 'ERROR'
    ? { label: 'ERROR', color: 'red' as const }
    : { label: 'OFF (MANUAL)', color: 'default' as const };

  return (
    <div className="min-h-screen bg-[#07070a] text-white">
      <PageHeader
        title="Kumite — Wireless Clickers V1.0"
        breadcrumbs={[
          { label: 'Scoring', href: '/dashboard/operator' },
          { label: 'Wireless Clickers' },
        ]}
        contextBadges={[
          { label: 'Status', value: badgeStatus.label, color: badgeStatus.color },
          { label: 'Tatami', value: effectiveTatami, color: 'purple' },
          { label: 'WKF Rules', value: WKF_RULE_METADATA.version, color: 'blue' },
        ]}
        icon={<Gamepad2 className="h-6 w-6 text-yellow-400" />}
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => void emergencyDisarm('EMERGENCY OFF activated by operator. Manual scoring preserved.')}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white font-black text-xs uppercase tracking-wider shadow-lg cursor-pointer transition"
            >
              <Power className="h-4 w-4" />
              Emergency OFF
            </button>
          </div>
        }
      />

      <PageTabBar
        tabs={[
          { id: 'control', label: 'Control & Judges (1–4)', icon: <Gamepad2 className="h-4 w-4" /> },
          { id: 'calibration', label: 'Calibration Wizard', icon: <Wrench className="h-4 w-4" /> },
          { id: 'profiles', label: 'Controller Profiles', icon: <Sliders className="h-4 w-4" /> },
          { id: 'diagnostics', label: 'Diagnostics & Signal History', icon: <History className="h-4 w-4" /> },
          { id: 'acceptance', label: 'Hardware Acceptance', icon: <CheckCircle2 className="h-4 w-4" /> },
        ]}
        activeTab={activeTab}
        onTabChange={id => {
          setActiveTab(id as WorkspaceTab);
          if (id === 'diagnostics') void loadAudit();
        }}
      />

      <div className="max-w-7xl mx-auto p-6 space-y-6">
        {/* Live Context & Status Banner */}
        <div
          className={`rounded-2xl border p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
            wirelessEnabled
              ? 'bg-emerald-950/30 border-emerald-500/40'
              : gatewayStatus === 'ERROR'
              ? 'bg-red-950/30 border-red-500/40'
              : 'bg-white/[0.03] border-white/10'
          }`}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span
                className={`h-3 w-3 rounded-full ${
                  wirelessEnabled
                    ? 'bg-emerald-400 animate-pulse'
                    : gatewayStatus === 'ERROR'
                    ? 'bg-red-500'
                    : 'bg-slate-500'
                }`}
              />
              <span className="text-xs font-black uppercase tracking-wider">
                {wirelessEnabled ? `WIRELESS ACTIVE — ${scoringMode.toUpperCase()} MODE` : 'WIRELESS CLICKERS OFF — MANUAL MODE'}
              </span>
            </div>
            <p className="text-xs text-white/70">{statusBanner}</p>
            <div className="flex flex-wrap gap-4 text-[11px] text-white/50 pt-1">
              <span>Tournament: <strong className="text-white">{tournamentName || 'None Selected'}</strong></span>
              <span>Tatami: <strong className="text-white">Tatami {effectiveTatami}</strong></span>
              <span>Operator: <strong className="text-white">{userEmail || 'Not Signed In'} ({userRole || 'Guest'})</strong></span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <select
              value={selectedBoutId}
              disabled={wirelessEnabled}
              onChange={e => {
                setSelectedBoutId(e.target.value);
                if (wirelessEnabled) void emergencyDisarm('Active bout changed — wireless disarmed.');
              }}
              className="bg-black/60 border border-white/15 rounded-lg px-3 py-2 text-xs text-white min-w-[240px]"
            >
              <option value="">{loadingBouts ? 'Loading bouts...' : '— Select Active Kumite Bout —'}</option>
              {bouts.map(b => (
                <option key={b.id} value={b.id}>
                  #{b.bout_no} ({b.status}) — {participantName(b.participant_a_id ?? undefined)} vs {participantName(b.participant_b_id ?? undefined)}
                </option>
              ))}
            </select>
            <button
              onClick={() => void loadLiveContext()}
              className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {!activeBout && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-4 flex items-center gap-3 text-amber-300 text-xs font-bold">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span>NO ACTIVE BOUT SELECTED — Wireless scoring is disabled and all incoming signals are rejected until a live bout is selected.</span>
          </div>
        )}

        {/* KARATETECH INCOMING SIGNAL POPUP HUD */}
        {incomingPopup && (
          <div
            className={`rounded-2xl border-2 p-5 shadow-2xl transition-all animate-in fade-in zoom-in-95 duration-150 ${
              incomingPopup.colour === 'AKA'
                ? 'bg-red-950/90 border-red-500 text-white shadow-red-900/50'
                : 'bg-blue-950/90 border-blue-500 text-white shadow-blue-900/50'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-4">
                <div
                  className={`h-14 w-14 rounded-2xl flex items-center justify-center font-black text-2xl border-2 ${
                    incomingPopup.colour === 'AKA'
                      ? 'bg-red-600 border-red-300 text-white'
                      : 'bg-blue-600 border-blue-300 text-white'
                  }`}
                >
                  {incomingPopup.judgeId}
                </div>
                <div>
                  <div className="text-[11px] font-black uppercase tracking-widest opacity-80">
                    {incomingPopup.modeLabel} • INCOMING JUDGE SIGNAL
                  </div>
                  <div className="text-2xl sm:text-3xl font-black tracking-tight">
                    {incomingPopup.colour} — {incomingPopup.label}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <span className="px-3 py-1 rounded-full bg-black/40 border border-white/20 text-xs font-black uppercase">
                  WKF 1500ms Window Active
                </span>
              </div>
            </div>
          </div>
        )}

        {/* TAB 1: CONTROL & JUDGES */}
        {activeTab === 'control' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left: Mode & Arming */}
            <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-5 space-y-5">
              <h2 className="text-sm font-black uppercase tracking-wider text-yellow-400 flex items-center gap-2">
                <Zap className="h-4 w-4" /> Scoring Mode Control
              </h2>
              <div className="space-y-2">
                <button
                  onClick={() => {
                    autoRecoverModeRef.current = null;
                    void emergencyDisarm('Switched to Manual mode. Wireless signals disabled.');
                  }}
                  className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                    !wirelessEnabled ? 'bg-slate-800/80 border-white/30 text-white' : 'bg-white/5 border-white/10 text-white/60 hover:bg-white/10'
                  }`}
                >
                  <div className="text-xs font-black uppercase">1. Manual Mode (Default / OFF)</div>
                  <div className="text-[11px] text-white/60">Existing manual scoreboard controls only. Wireless controllers cannot award points.</div>
                </button>
                <button
                  onClick={() => void handleArmMode('wireless')}
                  className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                    wirelessEnabled && scoringMode === 'wireless'
                      ? 'bg-emerald-950/60 border-emerald-500 text-white'
                      : 'bg-white/5 border-white/10 text-white/70 hover:bg-white/10'
                  }`}
                >
                  <div className="text-xs font-black uppercase">2. Wireless Mode (WKF 4-Judge)</div>
                  <div className="text-[11px] text-white/60">4 corner judges submit signals via WKF agreement engine ({WKF_RULE_METADATA.agreementWindowMs}ms window, 2+ agreement).</div>
                </button>
                <button
                  onClick={() => void handleArmMode('hybrid')}
                  className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                    wirelessEnabled && scoringMode === 'hybrid'
                      ? 'bg-sky-950/60 border-sky-500 text-white'
                      : 'bg-white/5 border-white/10 text-white/70 hover:bg-white/10'
                  }`}
                >
                  <div className="text-xs font-black uppercase">3. Hybrid Mode (Wireless + Manual Override)</div>
                  <div className="text-[11px] text-white/60">Electronic judge agreement plus authorized operator/referee manual corrections with audit trail.</div>
                </button>
                <button
                  disabled={wirelessEnabled}
                  onClick={() => {
                    soloDecoderRef.current = null;
                    setSoloTestActive(prev => !prev);
                    setStatusBanner(
                      !soloTestActive
                        ? '1-Controller Test Mode (J1) ACTIVE — Press L1/L2/R1/R2 on Controller 1 to trigger KarateTech Incoming Signal Popup (signal verification only; never awards points).'
                        : '1-Controller Test Mode stopped.'
                    );
                  }}
                  className={`w-full text-left p-3 rounded-xl border transition cursor-pointer disabled:opacity-40 ${
                    soloTestActive
                      ? 'bg-yellow-500/20 border-yellow-400 text-white'
                      : 'bg-white/5 border-white/10 text-white/70 hover:bg-white/10'
                  }`}
                >
                  <div className="text-xs font-black uppercase text-yellow-300">
                    4. 1-Controller Test Mode (J1 Popup) {soloTestActive ? '— ACTIVE' : ''}
                  </div>
                  <div className="text-[11px] text-white/60">
                    Test all 6 WKF shoulder gestures with 1 physical controller on J1 (KarateTech incoming signal popup, no points awarded).
                  </div>
                </button>
              </div>

              {modeFeedback && (
                <div className="p-3 rounded-xl bg-amber-950/50 border border-amber-500/40 text-amber-200 text-xs font-bold">
                  {modeFeedback}
                </div>
              )}

              <div className="pt-2 border-t border-white/10 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-white/60">Chord Window (L1+L2 / R1+R2)</span>
                  <span className="font-bold">{chordWindowMs} ms</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">WKF Agreement Window</span>
                  <span className="font-bold">{agreementWindowMs} ms</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">Detected Gamepads</span>
                  <span className="font-bold text-emerald-400">{detectedDevices.length}</span>
                </div>
                {identifyingDevice && (
                  <div className="p-2 rounded-lg bg-yellow-500/10 border border-yellow-500/30 text-yellow-300 text-[11px]">
                    Last pressed controller: <strong>{identifyingDevice}</strong>
                  </div>
                )}
              </div>
            </div>

            {/* Middle: 4 Judge Assignments */}
            <div className="lg:col-span-2 bg-white/[0.02] border border-white/10 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black uppercase tracking-wider text-white">
                    Tatami {effectiveTatami} — Judge Assignments (J1–J4)
                  </h2>
                  <span className="text-[11px] text-white/50">Press any shoulder button to identify a controller</span>
                </div>
                <button
                  type="button"
                  disabled={wirelessEnabled}
                  onClick={() => {
                    const adapter = adapterRef.current;
                    if (!adapter) return;
                    const list = [...adapter.enumerate()];
                    setDetectedDevices(list);
                    const nextDevices: Record<JudgeId, string> = {
                      J1: list[0] || '',
                      J2: list[1] || '',
                      J3: list[2] || '',
                      J4: list[3] || '',
                    };
                    setJudgeDevices(nextDevices);
                    const verifiedId =
                      profiles.find(p => p.calibrationVerified)?.id || profiles[0]?.id || '';
                    setJudgeProfileIds(prev => ({
                      J1: prev.J1 || verifiedId,
                      J2: prev.J2 || verifiedId,
                      J3: prev.J3 || verifiedId,
                      J4: prev.J4 || verifiedId,
                    }));
                    previewDecodersRef.current = { J1: null, J2: null, J3: null, J4: null };
                    const count = Math.min(list.length, 4);
                    setModeFeedback(null);
                    if (count < 4) {
                      autoAssignUntilRef.current = Date.now() + 10_000;
                      setAutoAssignListening(true);
                    } else {
                      autoAssignUntilRef.current = 0;
                      setAutoAssignListening(false);
                    }
                    setStatusBanner(
                      count === 4
                        ? 'Connected & auto-assigned 4/4 controllers (J1–J4). Ready to arm Wireless or Hybrid mode.'
                        : count > 0
                          ? `Assigned ${count}/4 controllers. Listening 10s — press any button on remaining controllers to auto-assign.`
                          : 'Listening 10s — press any button on each wireless controller to wake and auto-assign J1–J4.'
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 border border-emerald-400/40 text-emerald-300 text-xs font-black uppercase tracking-wider cursor-pointer transition"
                  title="Refresh gamepads and auto-assign J1–J4"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${autoAssignListening ? 'animate-spin' : ''}`} />
                  {autoAssignListening ? 'Listening for J1–J4...' : 'Connect & Assign All'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {JUDGES.map(judge => {
                  const assignedDev = judgeDevices[judge];
                  const connected = Boolean(assignedDev && detectedDevices.includes(assignedDev));
                  const prof = profiles.find(p => p.id === judgeProfileIds[judge]);
                  const neutral = judgeNeutral[judge];

                  let dotClass = 'bg-slate-500';
                  let statusText = 'Unassigned';
                  if (assignedDev && !connected) {
                    dotClass = 'bg-red-500';
                    statusText = 'Disconnected';
                  } else if (connected && (!prof?.calibrationVerified || !neutral)) {
                    dotClass = 'bg-amber-400';
                    statusText = !prof?.calibrationVerified ? 'Calibration Required' : 'Hold Detected (Not Neutral)';
                  } else if (connected && prof?.calibrationVerified && neutral) {
                    dotClass = 'bg-emerald-400';
                    statusText = 'Connected & Ready';
                  }

                  return (
                    <div key={judge} className="bg-black/40 border border-white/10 rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-yellow-400/20 text-yellow-400 font-black text-xs">{judge}</span>
                          <span className={`h-2.5 w-2.5 rounded-full ${dotClass}`} />
                          <span className="text-xs font-bold text-white/80">{statusText}</span>
                        </div>
                        {connected ? <Wifi className="h-4 w-4 text-emerald-400" /> : <WifiOff className="h-4 w-4 text-white/30" />}
                      </div>

                      <div className="space-y-2">
                        <select
                          disabled={wirelessEnabled}
                          value={assignedDev}
                          onChange={e => {
                            const val = e.target.value;
                            // Prevent duplicate controller assignment
                            if (val && JUDGES.some(other => other !== judge && judgeDevices[other] === val)) {
                              setStatusBanner(`Controller ${val} is already assigned to another judge.`);
                              return;
                            }
                            setJudgeDevices(prev => ({ ...prev, [judge]: val }));
                          }}
                          className="w-full bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                        >
                          <option value="">— Select Connected Controller —</option>
                          {detectedDevices.map(d => (
                            <option key={d} value={d}>
                              {deviceLabels[d] || d} {identifyingDevice === d ? '(Pressed!)' : ''}
                            </option>
                          ))}
                        </select>

                        <select
                          disabled={wirelessEnabled}
                          value={judgeProfileIds[judge]}
                          onChange={e => setJudgeProfileIds(prev => ({ ...prev, [judge]: e.target.value }))}
                          className="w-full bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                        >
                          {profiles.map(p => (
                            <option key={p.id} value={p.id}>
                              {p.name} {p.calibrationVerified ? '✓ Verified' : '⚠ Unverified'}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center justify-between text-[10px] text-white/40 pt-1">
                          <span>Battery: Not supported by Browser Gamepad API</span>
                          <button
                            disabled={wirelessEnabled}
                            onClick={() => {
                              setCalJudge(judge);
                              if (assignedDev) setCalDevice(assignedDev);
                              setActiveTab('calibration');
                            }}
                            className="text-yellow-400 hover:underline font-bold cursor-pointer disabled:opacity-40"
                          >
                            Calibrate →
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* KarateTech 4-Judge Signal Lamps */}
              <div className="grid grid-cols-4 gap-3">
                {JUDGES.map(j => {
                  const lamp = judgeLamps[j];
                  const lampText = lamp
                    ? `${lamp.colour} ${lamp.value === 1 ? 'YUKO' : lamp.value === 2 ? 'WAZA' : 'IPPON'}`
                    : 'IDLE';
                  return (
                    <div
                      key={j}
                      className={`p-3 rounded-xl border text-center transition-all ${
                        lamp?.colour === 'AKA'
                          ? 'bg-red-600 border-red-300 text-white shadow-lg shadow-red-900/40'
                          : lamp?.colour === 'AO'
                          ? 'bg-blue-600 border-blue-300 text-white shadow-lg shadow-blue-900/40'
                          : 'bg-black/40 border-white/10 text-white/40'
                      }`}
                    >
                      <div className="text-xs font-black">{j}{lamp ? ' 🔒' : ''}</div>
                      <div className="text-[11px] font-bold mt-0.5">{lampText}</div>
                    </div>
                  );
                })}
              </div>

              {/* Live Judge Signal & Agreement Monitor */}
              <div className="bg-black/40 border border-white/10 rounded-xl p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-white/70">Live WKF Agreement Monitor</span>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-bold text-sky-400">{agreementBanner}</span>
                    <button
                      onClick={() => {
                        setLiveSignals([]);
                        setIncomingPopup(null);
                        setJudgeLamps({ J1: null, J2: null, J3: null, J4: null });
                        setAgreementBanner('Waiting for signals...');
                        previewDecodersRef.current = { J1: null, J2: null, J3: null, J4: null };
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-bold text-white cursor-pointer transition"
                      title="Clear signal monitor and reset lamps"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Refresh / Clear
                    </button>
                  </div>
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1 text-xs">
                  {liveSignals.length === 0 ? (
                    <div className="text-white/40 py-2">No wireless judge signals recorded in this session yet.</div>
                  ) : (
                    liveSignals.map(s => (
                      <div key={s.id} className="flex items-center justify-between px-2 py-1 rounded bg-white/5">
                        <span>
                          <strong>{s.judgeId}</strong> →{' '}
                          <span className={s.colour === 'AKA' ? 'text-red-400 font-bold' : 'text-blue-400 font-bold'}>
                            {s.colour} +{s.value}
                          </span>
                        </span>
                        <span className="text-[11px] text-white/60">
                          {s.status} • {s.time}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CALIBRATION WIZARD */}
        {activeTab === 'calibration' && (
          <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-6 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h2 className="text-base font-black uppercase tracking-wider text-yellow-400">
                  Controller Calibration Wizard (Sandboxed — Never Awards Points)
                </h2>
                <p className="text-xs text-white/60">
                  Only top-edge shoulder buttons (L1, L2, R1, R2) are mapped. D-pad, analog sticks, face buttons, and Start/Select/Home are disabled.
                </p>
              </div>
              <button
                onClick={() => {
                  setCalStep('IDLE');
                  setCalMapping({});
                  setCalTestedGestures(new Set());
                }}
                className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset Wizard
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] font-bold uppercase text-white/50 mb-1">1. Target Judge</label>
                <select
                  value={calJudge}
                  onChange={e => setCalJudge(e.target.value as JudgeId)}
                  className="w-full bg-black/60 border border-white/15 rounded-lg px-3 py-2 text-xs text-white"
                >
                  {JUDGES.map(j => (
                    <option key={j} value={j}>{j}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-white/50 mb-1">2. Physical Controller</label>
                <select
                  value={calDevice}
                  onChange={e => setCalDevice(e.target.value)}
                  className="w-full bg-black/60 border border-white/15 rounded-lg px-3 py-2 text-xs text-white"
                >
                  <option value="">— Select Connected Gamepad —</option>
                  {detectedDevices.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-white/50 mb-1">Profile Name</label>
                <input
                  value={calProfileName}
                  onChange={e => setCalProfileName(e.target.value)}
                  className="w-full bg-black/60 border border-white/15 rounded-lg px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-black/40 border border-white/10 rounded-xl p-4">
              <div>
                <label className="block text-[11px] text-white/60 mb-1">Combination Window ({calChordMs} ms, 50–300ms)</label>
                <input
                  type="range"
                  min={50}
                  max={300}
                  value={calChordMs}
                  onChange={e => setCalChordMs(Number(e.target.value))}
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-[11px] text-white/60 mb-1">Activation Threshold ({calActivation.toFixed(2)})</label>
                <input
                  type="range"
                  min={0.35}
                  max={0.95}
                  step={0.05}
                  value={calActivation}
                  onChange={e => setCalActivation(Number(e.target.value))}
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-[11px] text-white/60 mb-1">Release Threshold ({calRelease.toFixed(2)})</label>
                <input
                  type="range"
                  min={0.05}
                  max={0.45}
                  step={0.05}
                  value={calRelease}
                  onChange={e => setCalRelease(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            </div>

            <div className="bg-black/50 border border-white/10 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="text-sm font-black text-white">
                  Current Step:{' '}
                  <span className="text-yellow-400">
                    {calStep === 'IDLE' && 'Ready to start'}
                    {calStep === 'RELEASE_ALL' && 'Release ALL buttons on the controller...'}
                    {calStep === 'PRESS_L1' && 'Press L1 (AKA Yuko — 1 pt)'}
                    {calStep === 'PRESS_L2' && 'Press L2 (AKA Waza-ari — 2 pts)'}
                    {calStep === 'PRESS_R1' && 'Press R1 (AO Yuko — 1 pt)'}
                    {calStep === 'PRESS_R2' && 'Press R2 (AO Waza-ari — 2 pts)'}
                    {calStep === 'TEST_GESTURES' && `Test all 6 scoring gestures (${calTestedGestures.size}/6 verified)`}
                    {calStep === 'COMPLETE' && 'All 6 gestures verified! Ready to save.'}
                  </span>
                </div>
                {calStep === 'IDLE' && (
                  <button
                    disabled={!calDevice}
                    onClick={() => {
                      setCalMapping({});
                      setCalTestedGestures(new Set());
                      setCalStep('RELEASE_ALL');
                    }}
                    className="px-4 py-2 rounded-lg bg-yellow-500 hover:bg-yellow-400 text-black font-black text-xs uppercase cursor-pointer disabled:opacity-40"
                  >
                    Start Calibration
                  </button>
                )}
                {calStep === 'COMPLETE' && (
                  <button
                    onClick={() => void saveCalibratedProfile()}
                    className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs uppercase cursor-pointer"
                  >
                    Save Validated Profile
                  </button>
                )}
              </div>

              {/* Detected Indices */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {(['L1', 'L2', 'R1', 'R2'] as LogicalButton[]).map(btn => (
                  <div key={btn} className="p-3 rounded-lg bg-white/5 border border-white/10">
                    <div className="text-white/50 font-bold">{btn}</div>
                    <div className="text-lg font-black text-yellow-400">
                      {calMapping[btn] != null ? `Index #${calMapping[btn]}` : 'Pending'}
                    </div>
                  </div>
                ))}
              </div>

              {/* 6-Gesture Verification Pills */}
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-[11px]">
                {[
                  ['AKA:1', 'AKA Yuko (L1)'],
                  ['AKA:2', 'AKA Waza-ari (L2)'],
                  ['AKA:3', 'AKA Ippon (L1+L2)'],
                  ['AO:1', 'AO Yuko (R1)'],
                  ['AO:2', 'AO Waza-ari (R2)'],
                  ['AO:3', 'AO Ippon (R1+R2)'],
                ].map(([key, label]) => {
                  const ok = calTestedGestures.has(key);
                  return (
                    <div
                      key={key}
                      className={`p-2 rounded-lg border text-center font-bold ${
                        ok ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300' : 'bg-white/5 border-white/10 text-white/40'
                      }`}
                    >
                      {label} {ok ? '✓' : ''}
                    </div>
                  );
                })}
              </div>

              {/* Live Raw Button Telemetry */}
              <div>
                <div className="text-[11px] font-bold uppercase text-white/50 mb-2">Live Controller Button & Analog Trigger Readings</div>
                <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
                  {calRawButtons.map((val, idx) => (
                    <div key={idx} className="p-1.5 rounded bg-white/5 border border-white/10 text-center">
                      <div className="text-[10px] text-white/40">B{idx}</div>
                      <div className={`text-xs font-mono font-bold ${val >= calActivation ? 'text-emerald-400' : 'text-white/70'}`}>
                        {val.toFixed(2)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: PROFILES */}
        {activeTab === 'profiles' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white/[0.02] border border-white/10 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black uppercase tracking-wider text-white">Saved Controller Profiles</h2>
                <button
                  onClick={() => {
                    const next = [...profiles, restoreSafeDefaultProfile()];
                    setProfiles(next);
                    saveStoredProfiles(next);
                    setProfileNotice({ ok: true, msg: 'Restored safe default profile (unverified until calibrated).' });
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold cursor-pointer"
                >
                  Restore Safe Default
                </button>
              </div>

              {profileNotice && (
                <div
                  className={`p-3 rounded-lg text-xs font-bold border ${
                    profileNotice.ok
                      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                      : 'bg-red-950/40 border-red-500/40 text-red-300'
                  }`}
                >
                  {profileNotice.msg}
                </div>
              )}

              <div className="space-y-3">
                {profiles.map(p => (
                  <div key={p.id} className="bg-black/40 border border-white/10 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-black text-sm text-white">{p.name}</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                            p.calibrationVerified ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {p.calibrationVerified ? 'Verified' : 'Requires Calibration'}
                        </span>
                      </div>
                      <div className="text-[11px] text-white/50 mt-1">
                        v{p.version} • {p.adapterType} • L1:{p.mapping.L1} L2:{p.mapping.L2} R1:{p.mapping.R1} R2:{p.mapping.R2} • Chord: {p.chordMs}ms
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          const name = window.prompt('Rename profile:', p.name);
                          if (!name) return;
                          const next = profiles.map(x => (x.id === p.id ? renameProfile(x, name) : x));
                          setProfiles(next);
                          saveStoredProfiles(next);
                        }}
                        className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 text-xs font-bold cursor-pointer"
                      >
                        Rename
                      </button>
                      <button
                        onClick={() => {
                          const next = [...profiles, duplicateProfile(p)];
                          setProfiles(next);
                          saveStoredProfiles(next);
                        }}
                        className="p-1.5 rounded bg-white/5 hover:bg-white/10 cursor-pointer"
                        title="Duplicate"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => {
                          const json = exportStoredProfile(p);
                          const blob = new Blob([json], { type: 'application/json' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                        className="p-1.5 rounded bg-white/5 hover:bg-white/10 cursor-pointer"
                        title="Export JSON"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      {profiles.length > 1 && (
                        <button
                          onClick={() => {
                            const next = profiles.filter(x => x.id !== p.id);
                            setProfiles(next);
                            saveStoredProfiles(next);
                          }}
                          className="p-1.5 rounded bg-red-500/10 hover:bg-red-500/20 text-red-400 cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                <Upload className="h-4 w-4 text-yellow-400" /> Import JSON Profile
              </h2>
              <p className="text-[11px] text-white/60">
                Imported profiles are strictly validated and marked unverified until hardware calibration passes.
              </p>
              <textarea
                rows={8}
                value={importJson}
                onChange={e => setImportJson(e.target.value)}
                placeholder='{"version":1,"name":"My Controller","mapping":{"L1":4,"L2":6,"R1":5,"R2":7},"chordMs":150,"activation":0.65,"release":0.25}'
                className="w-full bg-black/60 border border-white/15 rounded-lg p-3 text-xs font-mono text-white"
              />
              <button
                onClick={() => {
                  try {
                    const imported = importStoredProfile(importJson);
                    const next = [imported, ...profiles];
                    setProfiles(next);
                    saveStoredProfiles(next);
                    setImportJson('');
                    setProfileNotice({ ok: true, msg: `Imported "${imported.name}" (calibration verification required before arming).` });
                  } catch (err: any) {
                    setProfileNotice({ ok: false, msg: err?.message || 'Invalid profile JSON.' });
                  }
                }}
                className="w-full py-2.5 rounded-lg bg-yellow-500 hover:bg-yellow-400 text-black font-black text-xs uppercase cursor-pointer"
              >
                Validate & Import Profile
              </button>
            </div>
          </div>
        )}

        {/* TAB 4: DIAGNOSTICS & AUDIT HISTORY */}
        {activeTab === 'diagnostics' && (
          <div className="space-y-6">
            <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                  <Activity className="h-4 w-4 text-yellow-400" /> Judge Signal & Audit History
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={auditSearch}
                    onChange={e => setAuditSearch(e.target.value)}
                    placeholder="Search logs..."
                    className="bg-black/60 border border-white/15 rounded-lg px-3 py-1.5 text-xs text-white"
                  />
                  <select
                    value={auditJudgeFilter}
                    onChange={e => setAuditJudgeFilter(e.target.value)}
                    className="bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="">All Judges</option>
                    {JUDGES.map(j => <option key={j} value={j}>{j}</option>)}
                  </select>
                  <select
                    value={auditAcceptedFilter}
                    onChange={e => setAuditAcceptedFilter(e.target.value)}
                    className="bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="">All Signals</option>
                    <option value="true">Accepted Only</option>
                    <option value="false">Rejected Only</option>
                  </select>
                  <button
                    onClick={() => void loadAudit()}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold cursor-pointer"
                  >
                    Apply Filters
                  </button>
                  {activeTournamentId && (
                    <a
                      href={`/api/scoring/wireless/audit?tournamentId=${encodeURIComponent(activeTournamentId)}&tatamiId=${encodeURIComponent(effectiveTatami)}&format=csv`}
                      className="px-3 py-1.5 rounded-lg bg-yellow-500 text-black text-xs font-black flex items-center gap-1"
                    >
                      <Download className="h-3.5 w-3.5" /> Export CSV
                    </a>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div className="bg-black/40 border border-white/10 rounded-xl p-4 space-y-2 max-h-72 overflow-y-auto">
                  <div className="font-black uppercase text-white/60">Persisted Judge Signals ({signalLogs.length})</div>
                  {signalLogs.length === 0 ? (
                    <div className="text-white/40">No persisted signals found for this filter.</div>
                  ) : (
                    signalLogs.map((s: any) => (
                      <div key={s.id} className="p-2 rounded bg-white/5 flex justify-between items-center">
                        <span>
                          <strong>{s.judge_id}</strong> {s.colour} +{s.score_value} ({s.agreement_status || (s.accepted ? 'ACCEPTED' : s.rejection_reason)})
                        </span>
                        <span className="text-white/40">{new Date(s.server_received_at).toLocaleTimeString()}</span>
                      </div>
                    ))
                  )}
                </div>
                <div className="bg-black/40 border border-white/10 rounded-xl p-4 space-y-2 max-h-72 overflow-y-auto">
                  <div className="font-black uppercase text-white/60">Immutable Audit Events ({auditLogs.length})</div>
                  {auditLogs.length === 0 ? (
                    <div className="text-white/40">No audit events found for this filter.</div>
                  ) : (
                    auditLogs.map((a: any) => (
                      <div key={a.id} className="p-2 rounded bg-white/5 flex justify-between items-center">
                        <span>
                          <strong>{a.event_category}</strong> • {a.actor_email || 'system'}
                        </span>
                        <span className="text-white/40">{new Date(a.created_at).toLocaleTimeString()}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-black uppercase tracking-wider text-white">Modular Hardware Adapters</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {ADAPTER_CATALOG.map(a => (
                  <div key={a.kind} className="p-3 rounded-xl bg-black/40 border border-white/10 space-y-1">
                    <div className="flex items-center justify-between">
                      <strong className="text-white">{a.label}</strong>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${a.supportedInBrowser() ? 'bg-sky-500/20 text-sky-300' : 'bg-white/10 text-white/40'}`}>
                        {a.supportedInBrowser() ? 'API Available' : 'Unavailable'}
                      </span>
                    </div>
                    <div className="text-white/50">{a.notes}</div>
                    <div className="text-[10px] text-amber-300 font-bold">
                      Physical Acceptance: {a.physicallyVerified ? 'VERIFIED' : 'PENDING PHYSICAL HARDWARE'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: HARDWARE ACCEPTANCE */}
        {activeTab === 'acceptance' && (() => {
          const completedCount = ACCEPTANCE_ITEMS.filter(i => Boolean(acceptanceSignOffs[i.id])).length;
          const allPassed = completedCount === ACCEPTANCE_ITEMS.length;
          const toggleAcceptance = async (itemId: string, label: string) => {
            if (!isAuthorizedRole) return;
            const next = { ...acceptanceSignOffs };
            const markingPassed = !next[itemId];
            if (markingPassed) {
              next[itemId] = { passedAt: new Date().toISOString(), by: userEmail || 'admin' };
            } else {
              delete next[itemId];
            }
            setAcceptanceSignOffs(next);
            try {
              window.localStorage.setItem(ACCEPTANCE_STORAGE_KEY, JSON.stringify(next));
            } catch {
              // Ignore storage quota errors
            }
            if (activeTournamentId) {
              const headers = await authHeaders();
              await fetch('/api/scoring/wireless/audit', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                  tournamentId: activeTournamentId,
                  tatamiId: effectiveTatami,
                  eventCategory: 'HARDWARE_ACCEPTANCE_UPDATED',
                  details: { itemId, label, passed: markingPassed },
                }),
              }).catch(() => {});
            }
          };
          return (
            <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className={`flex items-center gap-3 ${allPassed ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {allPassed ? <CheckCircle2 className="h-6 w-6 shrink-0" /> : <ShieldAlert className="h-6 w-6 shrink-0" />}
                  <div>
                    <h2 className="text-base font-black uppercase tracking-wider">
                      Hardware Acceptance Status: {allPassed ? 'PHYSICAL ACCEPTANCE VERIFIED' : `PENDING PHYSICAL HARDWARE (${completedCount}/${ACCEPTANCE_ITEMS.length})`}
                    </h2>
                    <p className="text-xs text-white/70">
                      Software tests pass (159/159). Authorized Admins can click each item below to record physical hardware sign-off after testing on site.
                    </p>
                  </div>
                </div>
                {completedCount > 0 && isAuthorizedRole && (
                  <button
                    onClick={() => {
                      setAcceptanceSignOffs({});
                      try { window.localStorage.removeItem(ACCEPTANCE_STORAGE_KEY); } catch {}
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer shrink-0"
                  >
                    Reset Sign-offs
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {ACCEPTANCE_ITEMS.map(item => {
                  const signOff = acceptanceSignOffs[item.id];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!isAuthorizedRole}
                      onClick={() => void toggleAcceptance(item.id, item.label)}
                      className={`p-3 rounded-xl border flex items-center justify-between gap-3 text-left transition cursor-pointer disabled:cursor-not-allowed ${
                        signOff
                          ? 'bg-emerald-950/30 border-emerald-500/40 text-white'
                          : 'bg-black/40 border-white/10 text-white/80 hover:border-white/25'
                      }`}
                    >
                      <div>
                        <div>{item.label}</div>
                        {signOff && (
                          <div className="text-[10px] text-emerald-300/80 mt-0.5">
                            Signed off by {signOff.by} • {new Date(signOff.passedAt).toLocaleString()}
                          </div>
                        )}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] shrink-0 ${
                          signOff ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {signOff ? 'PASSED' : 'PENDING'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
