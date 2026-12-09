import { GestureDecoder, validateProfile, type HardwareAdapter, type ControllerProfile, type JudgeId, type JudgeSignal } from './gesture';
export type ScoringMode = 'manual' | 'wireless' | 'hybrid';
export type BoutContext = { tournamentId: string; tatamiId: string; boutId: string };
type Assignment = { adapter: HardwareAdapter; device: string; decoder: GestureDecoder };
/** Local input coordinator only. Authoritative ingress must independently authorize events. */
export class UniversalControllerManager {
  private assignments = new Map<JudgeId, Assignment>();
  private mode: ScoringMode = 'manual';
  private context: BoutContext | null = null;
  private lastPoll: number | null = null;
  constructor(private readonly deliver: (signal: JudgeSignal) => void) {}
  disable(): void {
    this.mode = 'manual'; this.context = null; this.lastPoll = null;
    for (const a of this.assignments.values()) a.decoder.reset();
  }
  assign(judge: JudgeId, adapter: HardwareAdapter, device: string, profile: ControllerProfile): void {
    if (this.mode !== 'manual') throw new Error('Disarm before assignment');
    if (!['J1','J2','J3','J4'].includes(judge) || !adapter.enumerate().includes(device)) throw new Error('Invalid judge or disconnected device');
    if ([...this.assignments].some(([j,a]) => j !== judge && a.adapter === adapter && a.device === device)) throw new Error('Device already assigned');
    validateProfile(profile);
    this.assignments.set(judge,{adapter,device,decoder:new GestureDecoder(profile)});
  }
  arm(mode: Exclude<ScoringMode,'manual'>, context: BoutContext): void {
    this.disable();
    if (!['wireless','hybrid'].includes(mode) || !context.tournamentId || !context.tatamiId || !context.boutId ||
        this.assignments.size !== 4 || [...this.assignments.values()].some(a => !a.adapter.enumerate().includes(a.device))) throw new Error('Four verified assignments and active context required');
    this.context = {...context}; this.mode = mode;
  }
  status() { return {mode:this.mode, judges:[...this.assignments].map(([judge,a])=>({judge,connected:a.adapter.enumerate().includes(a.device)}))}; }
  poll(now: number): void {
    if (!this.context || this.mode === 'manual') return;
    if (!Number.isFinite(now) || (this.lastPoll !== null && (now < this.lastPoll || now-this.lastPoll > 100))) { this.disable(); return; }
    this.lastPoll=now;
    try {
      const frames = [...this.assignments].map(([judge,a])=>({judge,a,raw:a.adapter.read(a.device)}));
      if (frames.some(f=>f.raw===null)) { this.disable(); return; }
      for (const f of frames) {
        for (const gesture of f.a.decoder.poll(f.raw!,now)) {
          if (!this.context) return;
          this.deliver({...this.context,judgeId:f.judge,eventId:crypto.randomUUID(),timestamp:new Date().toISOString(),...gesture});
        }
      }
    } catch (error) { this.disable(); throw error; }
  }
}
