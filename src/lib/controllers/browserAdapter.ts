import type { ExtendedDeviceInfo, ExtendedHardwareAdapter } from './adapters';

/** Session-local handles only; never use these as persistent judge identities. */
export class BrowserGamepadAdapter implements ExtendedHardwareAdapter {
  readonly kind = 'gamepad' as const;
  private devices = new Map<number, { handle: string; id: string }>();
  private generation = 0;
  private invalidate = (event: GamepadEvent) => {
    if (event.type === 'gamepaddisconnected') {
      this.devices.delete(event.gamepad.index);
    } else if (event.type === 'gamepadconnected') {
      this.scan();
    }
  };
  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('gamepadconnected', this.invalidate);
      window.addEventListener('gamepaddisconnected', this.invalidate);
    }
  }
  private scan(): Map<string, Gamepad> {
    const result = new Map<string, Gamepad>();
    if (typeof document === 'undefined' || typeof navigator === 'undefined' || !navigator.getGamepads) {
      return result;
    }
    const seen = new Set<number>();
    for (const pad of navigator.getGamepads()) {
      if (!pad?.connected) continue;
      seen.add(pad.index);
      let entry = this.devices.get(pad.index);
      if (!entry || entry.id !== pad.id) {
        entry = { handle: 'gamepad-session-' + (++this.generation), id: pad.id };
        this.devices.set(pad.index, entry);
      }
      result.set(entry.handle, pad);
    }
    for (const index of [...this.devices.keys()]) {
      if (!seen.has(index)) this.devices.delete(index);
    }
    return result;
  }
  enumerate(): readonly string[] {
    return [...this.scan().keys()];
  }
  read(device: string): readonly number[] | null {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return null;
    }
    const pad = this.scan().get(device);
    return pad ? Array.from(pad.buttons, b => b.value) : null;
  }
  getDeviceInfo(device: string): ExtendedDeviceInfo | null {
    const pad = this.scan().get(device);
    if (!pad) return null;
    return {
      handle: device,
      id: pad.id,
      adapterKind: this.kind,
      index: pad.index,
      mapping: pad.mapping || 'unknown',
      buttonsCount: pad.buttons.length,
      axesCount: pad.axes.length,
      batterySupported: false,
      connected: pad.connected,
    };
  }
  dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('gamepadconnected', this.invalidate);
      window.removeEventListener('gamepaddisconnected', this.invalidate);
    }
    this.devices.clear();
  }
}
