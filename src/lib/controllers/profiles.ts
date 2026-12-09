import { validateProfile, type ControllerProfile } from './gesture';
export function importProfile(json: string): ControllerProfile {
  if (json.length > 16384) throw new Error('Profile too large');
  const raw: unknown = JSON.parse(json);
  if (!raw || typeof raw !== 'object') throw new Error('Invalid profile');
  const p = raw as ControllerProfile;
  if (typeof p.name !== 'string' || p.name.length > 120 || !p.mapping || typeof p.mapping !== 'object') throw new Error('Invalid profile');
  const clean: ControllerProfile = {version:p.version,name:p.name.trim(),mapping:{L1:p.mapping.L1,L2:p.mapping.L2,R1:p.mapping.R1,R2:p.mapping.R2},chordMs:p.chordMs,activation:p.activation,release:p.release};
  validateProfile(clean);
  return clean;
}
export function exportProfile(profile: ControllerProfile): string {
  return JSON.stringify(importProfile(JSON.stringify(profile)),null,2);
}
