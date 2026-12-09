import { validateProfile, type ControllerProfile, type LogicalButton } from './gesture';
import type { AdapterKind } from './adapters';

export interface StoredControllerProfile extends ControllerProfile {
  id: string;
  adapterType: AdapterKind;
  calibratedAt?: string | null;
  calibrationVerified: boolean;
  deviceMetadata?: {
    label?: string;
    mappingType?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_CONTROLLER_PROFILE: StoredControllerProfile = {
  id: 'default-wkf-shoulder-v1',
  version: 1,
  name: 'Standard WKF Shoulder (Uncalibrated Default)',
  adapterType: 'gamepad',
  mapping: { L1: 4, L2: 6, R1: 5, R2: 7 },
  chordMs: 150,
  activation: 0.65,
  release: 0.25,
  calibratedAt: null,
  calibrationVerified: false,
  deviceMetadata: {
    label: 'Standard Gamepad Shoulder Layout',
    mappingType: 'standard',
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const PROFILES_STORAGE_KEY = 'kt3_wireless_controller_profiles_v1';

const ALLOWED_ADAPTERS: ReadonlySet<string> = new Set([
  'gamepad',
  'usb-hid',
  'bluetooth-hid',
  'serial',
  'vendor-sdk',
  'virtual-test',
]);

export function importProfile(json: string): ControllerProfile {
  if (json.length > 16384) throw new Error('Profile too large');
  const raw: unknown = JSON.parse(json);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid profile');
  const p = raw as Record<string, unknown>;
  if (typeof p.name !== 'string' || p.name.trim().length === 0 || p.name.length > 120 || !p.mapping || typeof p.mapping !== 'object' || Array.isArray(p.mapping)) {
    throw new Error('Invalid profile');
  }
  const m = p.mapping as Record<string, unknown>;
  const clean: ControllerProfile = {
    version: p.version as 1,
    name: p.name.trim(),
    mapping: {
      L1: Number(m.L1),
      L2: Number(m.L2),
      R1: Number(m.R1),
      R2: Number(m.R2),
    },
    chordMs: Number(p.chordMs),
    activation: Number(p.activation),
    release: Number(p.release),
  };
  validateProfile(clean);
  return clean;
}

export function exportProfile(profile: ControllerProfile): string {
  return JSON.stringify(importProfile(JSON.stringify(profile)), null, 2);
}

/**
 * Strictly imports a portable JSON profile into StoredControllerProfile.
 * Imported profiles NEVER automatically verify calibration or enable wireless scoring.
 */
export function importStoredProfile(json: string): StoredControllerProfile {
  const base = importProfile(json);
  const raw = JSON.parse(json) as Record<string, unknown>;
  const adapterType = typeof raw.adapterType === 'string' && ALLOWED_ADAPTERS.has(raw.adapterType)
    ? (raw.adapterType as AdapterKind)
    : 'gamepad';
  const meta = raw.deviceMetadata && typeof raw.deviceMetadata === 'object' && !Array.isArray(raw.deviceMetadata)
    ? {
        label: typeof (raw.deviceMetadata as Record<string, unknown>).label === 'string'
          ? String((raw.deviceMetadata as Record<string, unknown>).label).slice(0, 120)
          : undefined,
        mappingType: typeof (raw.deviceMetadata as Record<string, unknown>).mappingType === 'string'
          ? String((raw.deviceMetadata as Record<string, unknown>).mappingType).slice(0, 60)
          : undefined,
      }
    : undefined;
  const now = new Date().toISOString();
  return {
    ...base,
    id: `prof-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    adapterType,
    calibratedAt: null,
    // Security requirement: imported profiles require hardware verification before activation.
    calibrationVerified: false,
    deviceMetadata: meta,
    createdAt: now,
    updatedAt: now,
  };
}

export function exportStoredProfile(profile: StoredControllerProfile): string {
  const clean = importProfile(JSON.stringify(profile));
  return JSON.stringify(
    {
      ...clean,
      adapterType: profile.adapterType,
      calibrationVerified: profile.calibrationVerified,
      calibratedAt: profile.calibratedAt ?? null,
      deviceMetadata: profile.deviceMetadata ?? undefined,
    },
    null,
    2
  );
}

export function createProfile(input: {
  name: string;
  mapping: Record<LogicalButton, number>;
  chordMs?: number;
  activation?: number;
  release?: number;
  adapterType?: AdapterKind;
  calibrationVerified?: boolean;
  deviceMetadata?: { label?: string; mappingType?: string };
}): StoredControllerProfile {
  const now = new Date().toISOString();
  const base: ControllerProfile = {
    version: 1,
    name: input.name.trim(),
    mapping: { ...input.mapping },
    chordMs: input.chordMs ?? 150,
    activation: input.activation ?? 0.65,
    release: input.release ?? 0.25,
  };
  validateProfile(base);
  return {
    ...base,
    id: `prof-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    adapterType: input.adapterType ?? 'gamepad',
    calibratedAt: input.calibrationVerified ? now : null,
    calibrationVerified: Boolean(input.calibrationVerified),
    deviceMetadata: input.deviceMetadata,
    createdAt: now,
    updatedAt: now,
  };
}

export function duplicateProfile(source: StoredControllerProfile, newName?: string): StoredControllerProfile {
  const now = new Date().toISOString();
  const copy: StoredControllerProfile = {
    ...source,
    id: `prof-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: (newName?.trim() || `${source.name} (Copy)`).slice(0, 120),
    mapping: { ...source.mapping },
    // Duplicated profile must be re-verified on target hardware
    calibrationVerified: false,
    calibratedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  validateProfile(copy);
  return copy;
}

export function renameProfile(source: StoredControllerProfile, name: string): StoredControllerProfile {
  const updated: StoredControllerProfile = {
    ...source,
    name: name.trim(),
    updatedAt: new Date().toISOString(),
  };
  validateProfile(updated);
  return updated;
}

export function restoreSafeDefaultProfile(): StoredControllerProfile {
  return {
    ...DEFAULT_CONTROLLER_PROFILE,
    mapping: { ...DEFAULT_CONTROLLER_PROFILE.mapping },
    deviceMetadata: { ...DEFAULT_CONTROLLER_PROFILE.deviceMetadata },
  };
}

export function loadStoredProfiles(): StoredControllerProfile[] {
  if (typeof window === 'undefined') return [restoreSafeDefaultProfile()];
  try {
    const raw = window.localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return [restoreSafeDefaultProfile()];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [restoreSafeDefaultProfile()];
    const valid: StoredControllerProfile[] = [];
    for (const item of parsed) {
      try {
        validateProfile(item);
        valid.push({
          ...item,
          adapterType: ALLOWED_ADAPTERS.has(item.adapterType) ? item.adapterType : 'gamepad',
          calibrationVerified: Boolean(item.calibrationVerified),
          calibratedAt: item.calibratedAt ?? null,
        });
      } catch {
        // Ignore corrupted entries
      }
    }
    return valid.length > 0 ? valid : [restoreSafeDefaultProfile()];
  } catch {
    return [restoreSafeDefaultProfile()];
  }
}

export function saveStoredProfiles(profiles: StoredControllerProfile[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // Ignore storage quota issues
  }
}
