import { isKumiteCategory, type Bout, type Category } from '@/db/types';

export const MATCH_TIMER_PRESETS = [60, 90, 120, 180] as const;

export const MATCH_TIMER_GROUPS = [
  { label: 'U14 and younger', defaultSeconds: 120 },
  { label: 'All other Kumite categories', defaultSeconds: 180 },
] as const;

export function matchTimerGroup(category: Category): 0 | 1 {
  const underAge = category.name.match(/\b(?:u|under)[\s._–-]*(\d{1,2})\b/i);
  if (underAge) return Number(underAge[1]) <= 14 ? 0 : 1;
  const ageRange = category.name.match(/\b(\d{1,2})\s*(?:[-–—/&]|to|and)\s*(\d{1,2})(?![\d.])(?:\s*(?:years?|yrs?|y\.?o\.?)\b|(?=\s+(?:male|female|boys?|girls?)\b))/i);
  if (ageRange && Number(ageRange[1]) <= Number(ageRange[2]) && Number(ageRange[2]) <= 13) return 0;
  const isYouthRange = (category.min_age === 10 && category.max_age === 12)
    || (category.min_age === 12 && category.max_age === 14);
  return (category.max_age > 0 && category.max_age <= 13) || isYouthRange ? 0 : 1;
}

export function formatMatchTimer(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function categoryMatchDuration(category?: Category | null): number | undefined {
  if (!category || !isKumiteCategory(category)) return undefined;
  const legacyDuration = (category as Category & { time_duration?: number }).time_duration;
  return category.category_timer_seconds || legacyDuration || MATCH_TIMER_GROUPS[matchTimerGroup(category)].defaultSeconds;
}

export function loadMatchTimer(bout: Bout, category?: Category | null) {
  const duration = categoryMatchDuration(category);
  // The previous bracket launcher marked a bout Running before the clock started.
  const hasLegacyStartingClock = bout.status === 'Running'
    && (bout.timer_seconds == null || bout.timer_seconds === 180)
    && bout.score_a === 0 && bout.score_b === 0
    && !Number(bout.penalties_c1_a) && !Number(bout.penalties_c1_b);
  if (!bout.timer_active && (bout.status === 'Scheduled' || hasLegacyStartingClock) && duration !== undefined) {
    return duration;
  }
  return bout.timer_seconds ?? duration ?? 180;
}
