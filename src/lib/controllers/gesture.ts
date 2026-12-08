export type Colour = 'AKA' | 'AO';
export type Value = 1 | 2 | 3;
export type LogicalButton = 'L1' | 'L2' | 'R1' | 'R2';
export type JudgeId = 'J1' | 'J2' | 'J3' | 'J4';
export interface JudgeSignal {
  eventId: string; tournamentId: string; tatamiId: string; boutId: string;
  judgeId: JudgeId; colour: Colour; value: Value; timestamp: string;
}
export interface ControllerProfile {
  version: 1; name: string; mapping: Record<LogicalButton, number>;
  chordMs: number; activation: number; release: number;
}
export interface HardwareAdapter {
  enumerate(): readonly string[];
  read(device: string): readonly number[] | null;
}
export function validateProfile(p: ControllerProfile): void {
  const indices = ['L1','L2','R1','R2'].map(k => p.mapping[k as LogicalButton]);
  if (p.version !== 1 || !p.name || new Set(indices).size !== 4 ||
      indices.some(i => !Number.isSafeInteger(i) || i < 0) ||
      !Number.isFinite(p.chordMs) || p.chordMs < 50 || p.chordMs > 300 ||
      !Number.isFinite(p.activation) || !Number.isFinite(p.release) ||
      p.release < 0 || p.activation > 1 || p.release >= p.activation) throw new Error('Invalid controller profile');
}
type SideState = { down: [boolean, boolean]; pending: { at: number; button: 0 | 1 } | null; locked: boolean };
const fresh = (): SideState => ({down:[false,false],pending:null,locked:true});
/** Pure polling decoder. Reset on disconnect, context change or focus loss.
 * Starts disarmed until neutral; never sends directly to a scoreboard. */
export class GestureDecoder {
  private sides = [fresh(),fresh()];
  private last = -Infinity;
  private readonly profile: ControllerProfile;
  constructor(profile: ControllerProfile) {
    validateProfile(profile);
    this.profile = {...profile,mapping:{...profile.mapping}};
  }
  reset() { this.sides = [fresh(),fresh()]; this.last = -Infinity; }
  poll(raw: readonly number[], now: number): {colour: Colour; value: Value}[] {
    const p = this.profile;
    const keys: LogicalButton[] = ['L1','L2','R1','R2'];
    if (!Number.isFinite(now) || now < this.last || keys.some(k => {
      const v = raw[p.mapping[k]]; return !Number.isFinite(v) || v < 0 || v > 1;
    })) { this.reset(); return []; }
    this.last = now;
    const out: {colour: Colour; value: Value}[] = [];
    for (let i=0;i<2;i++) {
      const s = this.sides[i];
      const previous = s.down;
      const next = [0,1].map(j => {
        const v = raw[p.mapping[keys[i*2+j]]];
        return previous[j] ? v > p.release : v >= p.activation;
      }) as [boolean,boolean];
      s.down = next;
      const emit = (value: Value) => {
        out.push({colour:i===0?'AKA':'AO',value});
        s.pending=null; s.locked=true;
      };
      if (s.locked) { if (!next[0] && !next[1]) s.locked=false; continue; }
      if (s.pending) {
        const age = now-s.pending.at;
        if (age <= p.chordMs && next[0] && next[1] && previous[s.pending.button]) emit(3);
        else if (age >= p.chordMs) emit(s.pending.button===0?1:2);
        else if (!next[s.pending.button] && next[1-s.pending.button]) {
          // Ambiguous non-overlapping gesture: fail closed.
          s.pending=null; s.locked=true;
        }
      } else if (next[0] && next[1]) emit(3);
      else if (next[0] || next[1]) s.pending={at:now,button:next[0]?0:1};
      if (s.locked && !next[0] && !next[1]) s.locked=false;
    }
    return out;
  }
}
