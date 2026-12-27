import type { Bout, Category } from '@/db/types';

export const MATCH_TIMER_PRESETS = [60, 90, 120, 180] as const;

export const MATCH_TIMER_GROUPS = [
  { label: 'U12 & U14', defaultSeconds: 120 },
  { label: 'All other categories', defaultSeconds: 180 },
] as const;

export function matchTimerGroup(category: Category): 0 | 1 {
  const underAge = category.name.match(/\b(?:u|under)[\s-]*(\d{1,2})\b/i);
  if (underAge) return ['12', '14'].includes(underAge[1]) ? 0 : 1;
  return category.max_age === 11 || category.max_age === 13 ? 0 : 1;
}

export function formatMatchTimer(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function categoryMatchDuration(category?: Category | null): number | undefined {
  if (!category) return undefined;
  const legacyDuration = (category as Category & { time_duration?: number }).time_duration;
  return category.category_timer_seconds || legacyDuration || MATCH_TIMER_GROUPS[matchTimerGroup(category)].defaultSeconds;
}

export function loadMatchTimer(bout: Bout, category?: Category | null) {
  const duration = categoryMatchDuration(category);
  if (bout.status === 'Scheduled' && !bout.timer_active && duration !== undefined) return duration;
  return bout.timer_seconds ?? duration ?? 180;
}
