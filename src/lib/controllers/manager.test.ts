import { describe, expect, it, vi } from 'vitest';
import { UniversalControllerManager } from './manager';
import type { ControllerProfile, HardwareAdapter, JudgeSignal } from './gesture';
import {
  DEFAULT_CONTROLLER_PROFILE,
  duplicateProfile,
  exportStoredProfile,
  importProfile,
  importStoredProfile,
} from './profiles';

class VirtualHardwareAdapter implements HardwareAdapter {
  public devices = new Map<string, number[]>();
  enumerate(): readonly string[] {
    return [...this.devices.keys()];
  }
  read(device: string): readonly number[] | null {
    return this.devices.get(device) ?? null;
  }
}

const profile: ControllerProfile = {
  version: 1,
  name: 'Test Pad',
  mapping: { L1: 4, L2: 6, R1: 5, R2: 7 },
  chordMs: 150,
  activation: 0.65,
  release: 0.25,
};

const neutral = () => Array(10).fill(0);
const pressed = (...idxs: number[]) => Array.from({ length: 10 }, (_, i) => (idxs.includes(i) ? 1 : 0));

describe('UniversalControllerManager', () => {
  it('assigns 4 independent judges, prevents duplicates, and requires neutral state before arming', () => {
    const adapter = new VirtualHardwareAdapter();
    adapter.devices.set('dev-1', neutral());
    adapter.devices.set('dev-2', neutral());
    adapter.devices.set('dev-3', neutral());
    adapter.devices.set('dev-4', neutral());

    const signals: JudgeSignal[] = [];
    const manager = new UniversalControllerManager(s => signals.push(s));

    manager.assign('J1', adapter, 'dev-1', profile);
    expect(() => manager.assign('J2', adapter, 'dev-1', profile)).toThrow('Device already assigned');
    manager.assign('J2', adapter, 'dev-2', profile);
    manager.assign('J3', adapter, 'dev-3', profile);
    // Incomplete assignments cannot arm
    expect(() => manager.arm('wireless', { tournamentId: 't1', tatamiId: '1', boutId: 'b1' })).toThrow();

    // Non-neutral button held on dev-4 prevents arming
    adapter.devices.set('dev-4', pressed(4));
    manager.assign('J4', adapter, 'dev-4', profile);
    expect(() => manager.arm('wireless', { tournamentId: 't1', tatamiId: '1', boutId: 'b1' })).toThrow('Neutral-button verification failed');

    // Release all buttons -> arms cleanly
    adapter.devices.set('dev-4', neutral());
    manager.arm('wireless', { tournamentId: 't1', tatamiId: '1', boutId: 'b1' });
    expect(manager.status().mode).toBe('wireless');
  });

  it('safely disarms on disconnection, polling gap, or manual disable and prevents stale replay', () => {
    const adapter = new VirtualHardwareAdapter();
    ['dev-1', 'dev-2', 'dev-3', 'dev-4'].forEach(d => adapter.devices.set(d, neutral()));

    const signals: JudgeSignal[] = [];
    const manager = new UniversalControllerManager(s => signals.push(s), { maxPollGapMs: 100 });
    manager.assign('J1', adapter, 'dev-1', profile);
    manager.assign('J2', adapter, 'dev-2', profile);
    manager.assign('J3', adapter, 'dev-3', profile);
    manager.assign('J4', adapter, 'dev-4', profile);

    manager.arm('hybrid', { tournamentId: 't1', tatamiId: '1', boutId: 'b1' });
    manager.poll(0);
    // J1 presses L1
    adapter.devices.set('dev-1', pressed(4));
    manager.poll(20);
    // Disconnect J2 before 150ms chord completes -> must disarm & discard pending gesture
    adapter.devices.delete('dev-2');
    manager.poll(40);

    expect(manager.status().mode).toBe('manual');
    expect(manager.getDisarmReason()).toBe('DISCONNECTED');
    expect(signals).toHaveLength(0);

    // Reconnect J2 with L1 still held on J1 -> cannot arm until J1 neutral
    adapter.devices.set('dev-2', neutral());
    expect(() => manager.arm('hybrid', { tournamentId: 't1', tatamiId: '1', boutId: 'b1' })).toThrow();

    // Neutralize J1, rearm, and test polling interruption > maxPollGapMs
    adapter.devices.set('dev-1', neutral());
    manager.arm('hybrid', { tournamentId: 't1', tatamiId: '1', boutId: 'b1' });
    manager.poll(100);
    manager.poll(250); // 150ms > 100ms gap
    expect(manager.status().mode).toBe('manual');
    expect(manager.getDisarmReason()).toBe('POLL_INTERRUPTED');
  });

  it('delivers signals with validated context when armed and polled cleanly', () => {
    const adapter = new VirtualHardwareAdapter();
    ['dev-1', 'dev-2', 'dev-3', 'dev-4'].forEach(d => adapter.devices.set(d, neutral()));

    const deliver = vi.fn();
    const manager = new UniversalControllerManager(deliver);
    manager.assign('J1', adapter, 'dev-1', profile);
    manager.assign('J2', adapter, 'dev-2', profile);
    manager.assign('J3', adapter, 'dev-3', profile);
    manager.assign('J4', adapter, 'dev-4', profile);
    manager.arm('wireless', { tournamentId: 't-abc', tatamiId: '2', boutId: 'bout-9' });

    manager.poll(10);
    adapter.devices.set('dev-3', pressed(5, 7)); // AO R1+R2 Ippon
    manager.poll(20);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0][0]).toMatchObject({
      tournamentId: 't-abc',
      tatamiId: '2',
      boutId: 'bout-9',
      judgeId: 'J3',
      colour: 'AO',
      value: 3,
    });
  });
});

describe('controller profiles management', () => {
  it('strictly validates imported profiles and never auto-verifies calibration', () => {
    const exported = exportStoredProfile({ ...DEFAULT_CONTROLLER_PROFILE, calibrationVerified: true });
    const imported = importStoredProfile(exported);
    expect(imported.calibrationVerified).toBe(false);
    expect(imported.calibratedAt).toBeNull();

    const dup = duplicateProfile({ ...DEFAULT_CONTROLLER_PROFILE, calibrationVerified: true });
    expect(dup.calibrationVerified).toBe(false);

    expect(() => importProfile('not json')).toThrow();
    expect(() => importProfile('{"version":2,"name":"Bad","mapping":{"L1":0,"L2":1,"R1":2,"R2":3},"chordMs":150,"activation":0.65,"release":0.25}')).toThrow();
    expect(() => importProfile('{"version":1,"name":"Dup","mapping":{"L1":0,"L2":0,"R1":2,"R2":3},"chordMs":150,"activation":0.65,"release":0.25}')).toThrow();
    expect(() => importProfile('x'.repeat(20000))).toThrow();
  });
});
