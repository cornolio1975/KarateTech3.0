import {
  GestureDecoder,
  validateProfile,
  type HardwareAdapter,
  type ControllerProfile,
  type JudgeId,
  type JudgeSignal,
  type LogicalButton,
} from './gesture';

export type ScoringMode = 'manual' | 'wireless' | 'hybrid';
export type BoutContext = { tournamentId: string; tatamiId: string; boutId: string };
export type DisarmReason =
  | 'NONE'
  | 'MANUAL_DISABLE'
  | 'DISCONNECTED'
  | 'POLL_INTERRUPTED'
  | 'BOUT_CHANGED'
  | 'MODE_CHANGED'
  | 'ERROR';

type Assignment = {
  adapter: HardwareAdapter;
  device: string;
  profile: ControllerProfile;
  decoder: GestureDecoder;
};

export interface JudgeAssignmentStatus {
  judge: JudgeId;
  device: string;
  profileName: string;
  connected: boolean;
  neutral: boolean;
}

/** Check that all 4 mapped shoulder buttons are below the release threshold. */
export function isControllerNeutral(
  adapter: HardwareAdapter,
  device: string,
  profile: ControllerProfile
): boolean {
  const raw = adapter.read(device);
  if (!raw) return false;
  const keys: LogicalButton[] = ['L1', 'L2', 'R1', 'R2'];
  return keys.every(k => {
    const idx = profile.mapping[k];
    const v = raw[idx];
    return Number.isFinite(v) && v >= 0 && v <= profile.release;
  });
}

/** Detect the first button index currently pressed >= threshold (used for press-to-identify & calibration). */
export function detectPressedButtonIndex(
  adapter: HardwareAdapter,
  device: string,
  threshold = 0.65,
  excludedIndices: ReadonlySet<number> = new Set()
): number | null {
  const raw = adapter.read(device);
  if (!raw) return null;
  for (let i = 0; i < raw.length; i++) {
    if (excludedIndices.has(i)) continue;
    const v = raw[i];
    if (Number.isFinite(v) && v >= threshold) return i;
  }
  return null;
}

/** Local input coordinator only. Authoritative ingress must independently authorize events. */
export class UniversalControllerManager {
  private assignments = new Map<JudgeId, Assignment>();
  private mode: ScoringMode = 'manual';
  private context: BoutContext | null = null;
  private lastPoll: number | null = null;
  private disarmReason: DisarmReason = 'NONE';
  private maxPollGapMs: number;

  constructor(
    private readonly deliver: (signal: JudgeSignal) => void,
    options?: { maxPollGapMs?: number }
  ) {
    this.maxPollGapMs = options?.maxPollGapMs ?? 150;
  }

  disable(reason: DisarmReason = 'MANUAL_DISABLE'): void {
    this.mode = 'manual';
    this.context = null;
    this.lastPoll = null;
    this.disarmReason = reason;
    for (const a of this.assignments.values()) a.decoder.reset();
  }

  unassign(judge: JudgeId): void {
    if (this.mode !== 'manual') throw new Error('Disarm before changing judge assignments');
    this.assignments.delete(judge);
  }

  clearAssignments(): void {
    if (this.mode !== 'manual') throw new Error('Disarm before clearing assignments');
    this.assignments.clear();
  }

  assign(judge: JudgeId, adapter: HardwareAdapter, device: string, profile: ControllerProfile): void {
    if (this.mode !== 'manual') throw new Error('Disarm before assignment');
    if (!['J1', 'J2', 'J3', 'J4'].includes(judge) || !adapter.enumerate().includes(device)) {
      throw new Error('Invalid judge or disconnected device');
    }
    if ([...this.assignments].some(([j, a]) => j !== judge && a.adapter === adapter && a.device === device)) {
      throw new Error('Device already assigned');
    }
    validateProfile(profile);
    this.assignments.set(judge, {
      adapter,
      device,
      profile: { ...profile, mapping: { ...profile.mapping } },
      decoder: new GestureDecoder(profile),
    });
  }

  /**
   * Arm wireless or hybrid scoring only when:
   * 1. Valid active context (tournamentId, tatamiId, boutId) is provided.
   * 2. All 4 judges (J1..J4) are assigned and connected.
   * 3. Every controller passes neutral-button verification (no held buttons).
   */
  arm(mode: Exclude<ScoringMode, 'manual'>, context: BoutContext): void {
    this.disable('MODE_CHANGED');
    if (
      !['wireless', 'hybrid'].includes(mode) ||
      !context.tournamentId ||
      !context.tatamiId ||
      !context.boutId ||
      this.assignments.size !== 4 ||
      [...this.assignments.values()].some(a => !a.adapter.enumerate().includes(a.device))
    ) {
      throw new Error('Four verified assignments and active context required');
    }
    const nonNeutral = [...this.assignments].filter(
      ([, a]) => !isControllerNeutral(a.adapter, a.device, a.profile)
    );
    if (nonNeutral.length > 0) {
      throw new Error(
        `Neutral-button verification failed for ${nonNeutral.map(([j]) => j).join(', ')}. Release all buttons before arming.`
      );
    }
    this.context = { ...context };
    this.mode = mode;
    this.disarmReason = 'NONE';
  }

  getDisarmReason(): DisarmReason {
    return this.disarmReason;
  }

  getContext(): BoutContext | null {
    return this.context ? { ...this.context } : null;
  }

  status(): {
    mode: ScoringMode;
    disarmReason: DisarmReason;
    context: BoutContext | null;
    judges: JudgeAssignmentStatus[];
  } {
    return {
      mode: this.mode,
      disarmReason: this.disarmReason,
      context: this.context ? { ...this.context } : null,
      judges: [...this.assignments].map(([judge, a]) => {
        const connected = a.adapter.enumerate().includes(a.device);
        const neutral = connected ? isControllerNeutral(a.adapter, a.device, a.profile) : false;
        return {
          judge,
          device: a.device,
          profileName: a.profile.name,
          connected,
          neutral,
        };
      }),
    };
  }

  poll(now: number): void {
    if (!this.context || this.mode === 'manual') return;
    if (!Number.isFinite(now) || (this.lastPoll !== null && (now < this.lastPoll || now - this.lastPoll > this.maxPollGapMs))) {
      this.disable('POLL_INTERRUPTED');
      return;
    }
    this.lastPoll = now;
    try {
      const frames = [...this.assignments].map(([judge, a]) => ({
        judge,
        a,
        raw: a.adapter.read(a.device),
      }));
      if (frames.some(f => f.raw === null)) {
        this.disable('DISCONNECTED');
        return;
      }
      for (const f of frames) {
        for (const gesture of f.a.decoder.poll(f.raw!, now)) {
          if (!this.context) return;
          this.deliver({
            ...this.context,
            judgeId: f.judge,
            eventId: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
            ...gesture,
          });
        }
      }
    } catch (error) {
      this.disable('ERROR');
      throw error;
    }
  }
}
