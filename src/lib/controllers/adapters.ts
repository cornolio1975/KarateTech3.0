import type { HardwareAdapter } from './gesture';

export type AdapterKind =
  | 'gamepad'
  | 'usb-hid'
  | 'bluetooth-hid'
  | 'serial'
  | 'vendor-sdk'
  | 'virtual-test';

export interface AdapterDescriptor {
  kind: AdapterKind;
  label: string;
  transport: string;
  supportedInBrowser: () => boolean;
  physicallyVerified: boolean;
  supportsBattery: boolean;
  notes: string;
}

export interface ExtendedDeviceInfo {
  handle: string;
  id: string;
  adapterKind: AdapterKind;
  index?: number;
  mapping?: string;
  buttonsCount: number;
  axesCount: number;
  batterySupported: false;
  connected: boolean;
}

export interface ExtendedHardwareAdapter extends HardwareAdapter {
  readonly kind: AdapterKind;
  getDeviceInfo(device: string): ExtendedDeviceInfo | null;
  dispose?(): void;
}

export const ADAPTER_CATALOG: readonly AdapterDescriptor[] = [
  {
    kind: 'gamepad',
    label: 'Browser Gamepad API (Bluetooth / 2.4GHz USB / Wired)',
    transport: 'navigator.getGamepads()',
    supportedInBrowser: () => typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function',
    physicallyVerified: false, // Pending 4-controller physical acceptance test
    supportsBattery: false,
    notes: 'Standard W3C Gamepad API for Bluetooth, 2.4 GHz USB dongle, and USB wired controllers. Requires calibration per controller.',
  },
  {
    kind: 'usb-hid',
    label: 'WebHID Dedicated Referee Clicker Adapter',
    transport: 'navigator.hid',
    supportedInBrowser: () => typeof navigator !== 'undefined' && 'hid' in navigator,
    physicallyVerified: false,
    supportsBattery: false,
    notes: 'Modular interface reserved for future dedicated WebHID karate referee clickers. Not enabled for production scoring until hardware-verified.',
  },
  {
    kind: 'bluetooth-hid',
    label: 'Bluetooth GATT / HID Dedicated Clicker Adapter',
    transport: 'Web Bluetooth / HID',
    supportedInBrowser: () => typeof navigator !== 'undefined' && ('bluetooth' in navigator || 'hid' in navigator),
    physicallyVerified: false,
    supportsBattery: false,
    notes: 'Modular interface reserved for future Bluetooth Low Energy referee hardware.',
  },
  {
    kind: 'serial',
    label: 'WebSerial Wired / Receiver Hub Adapter',
    transport: 'navigator.serial',
    supportedInBrowser: () => typeof navigator !== 'undefined' && 'serial' in navigator,
    physicallyVerified: false,
    supportsBattery: false,
    notes: 'Modular interface reserved for future serial receiver hubs.',
  },
  {
    kind: 'vendor-sdk',
    label: 'Vendor SDK / Custom Hardware Bridge',
    transport: 'Local Bridge / WebSocket',
    supportedInBrowser: () => false,
    physicallyVerified: false,
    supportsBattery: false,
    notes: 'Modular interface reserved for vendor-supplied tournament hardware SDKs.',
  },
];
