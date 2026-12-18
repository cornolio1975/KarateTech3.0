import type { Category, Participant } from '@/db/types';

export type KumiteScoreAvatar = 'male' | 'female';

export function resolveKumiteScoreAvatar(
  categoryGender?: Category['gender'],
  athleteGender?: Participant['gender'],
): KumiteScoreAvatar {
  if (categoryGender === 'Female') return 'female';
  if (categoryGender === 'Male') return 'male';
  return athleteGender === 'Female' ? 'female' : 'male';
}
