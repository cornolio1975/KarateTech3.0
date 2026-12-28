import { describe, expect, it } from 'vitest';
import type { Bout, Category } from '@/db/types';
import { categoryMatchDuration, loadMatchTimer, matchTimerGroup } from './matchTimers';

const category: Category = {
  id: 'u14',
  name: 'Female Under-14 Kumite',
  gender: 'Female',
  min_age: 12,
  max_age: 13,
  min_weight: 0,
  max_weight: 100,
  status: 'Open',
};

const bout: Bout = {
  id: 'bout',
  category_id: category.id,
  bout_no: 1,
  round_no: 1,
  participant_a_id: null,
  participant_b_id: null,
  winner_id: null,
  score_a: 0,
  score_b: 0,
  status: 'Scheduled',
  timer_seconds: 180,
};

describe('match timer setup', () => {
  it.each([
    ['U12 Male', 11, 0],
    ['Female Under-14 Kumite', 13, 0],
    ['Youth Girls', 13, 0],
    ['U.14 Female', 14, 0],
    ['U10 Male', 9, 0],
    ['8&9 Female Kumite', 9, 0],
    ['8 & 9 Female Kumite', 0, 0],
    ['Cadet Male', 15, 1],
    ['Junior Female', 17, 1],
    ['U21 Female', 20, 1],
    ['Senior Male', 99, 1],
  ])('assigns %s to the expected group', (name, max_age, group) => {
    expect(matchTimerGroup({ ...category, name, max_age })).toBe(group);
  });

  it('applies group defaults and saved durations to fresh bouts', () => {
    expect(loadMatchTimer(bout, category)).toBe(120);
    expect(categoryMatchDuration({ ...category, name: 'Cadet', max_age: 15 })).toBe(180);
    expect(loadMatchTimer(bout, { ...category, category_timer_seconds: 90 })).toBe(90);
  });

  it('loads 2:00 for the 8–9 female division on a fresh or legacy unstarted bout', () => {
    const girls = { ...category, name: '8&9 Female Kumite', min_age: 8, max_age: 9 };
    expect(loadMatchTimer(bout, girls)).toBe(120);
    expect(loadMatchTimer({ ...bout, status: 'Running', timer_active: false }, girls)).toBe(120);
    expect(loadMatchTimer(bout, { ...girls, category_timer_seconds: 90 })).toBe(90);
  });

  it('handles youth age ranges imported with inclusive division labels', () => {
    expect(matchTimerGroup({ ...category, name: 'Girls 12–14', min_age: 12, max_age: 14 })).toBe(0);
    expect(matchTimerGroup({ ...category, name: 'Boys 10–12', min_age: 10, max_age: 12 })).toBe(0);
  });

  it('replaces the old starting clock on an unstarted bout already marked Running', () => {
    const legacyBout = { ...bout, status: 'Running' as const, timer_active: false };
    expect(loadMatchTimer(legacyBout, category)).toBe(120);
    expect(loadMatchTimer(legacyBout, { ...category, category_timer_seconds: 90 })).toBe(90);
    expect(loadMatchTimer({ ...legacyBout, timer_active: true }, category)).toBe(180);
    expect(loadMatchTimer({ ...legacyBout, score_a: 1 }, category)).toBe(180);
  });

  it.each(['Kata', 'Team Kata'] as const)('ignores presets already saved for %s', discipline => {
    const kata = { ...category, discipline, category_timer_seconds: 90 };
    expect(categoryMatchDuration(kata)).toBeUndefined();
    expect(loadMatchTimer(bout, kata)).toBe(180);
  });

  it('ignores presets for older Kata categories identified by name', () => {
    expect(categoryMatchDuration({ ...category, name: 'U14 Female Kata' })).toBeUndefined();
  });

  it('applies presets to Team Kumite', () => {
    expect(categoryMatchDuration({ ...category, discipline: 'Team Kumite', category_timer_seconds: 90 })).toBe(90);
  });

  it('preserves a paused, active, or finished bout clock including zero', () => {
    const configured = { ...category, category_timer_seconds: 90 };
    expect(loadMatchTimer({ ...bout, status: 'Running', timer_seconds: 47 }, configured)).toBe(47);
    expect(loadMatchTimer({ ...bout, status: 'Running', timer_active: true, timer_seconds: 37 }, configured)).toBe(37);
    expect(loadMatchTimer({ ...bout, status: 'Completed', timer_seconds: 0 }, configured)).toBe(0);
  });
});
