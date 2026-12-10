import { describe, expect, it } from 'vitest';
import { filterNavByRole, flattenNavItems, NAV_MODULES } from '../navigation';
import { canOpenVideoReview } from './pilot';

function hasReview(role: Parameters<typeof filterNavByRole>[1], canReview: boolean) {
  return flattenNavItems(filterNavByRole(NAV_MODULES, role, canReview))
    .some(item => item.id === 'video-review');
}

describe('Kumite Video Review navigation', () => {
  it('hides Video Review while disabled, including for administrators', () => {
    for (const role of [null, 'Superadmin', 'Admin', 'Co-Admin'] as const) {
      expect(hasReview(role, false)).toBe(false);
    }
  });

  it('exposes Video Review to authorized operators when enabled', () => {
    for (const role of ['Superadmin', 'Admin', 'Co-Admin'] as const) {
      expect(hasReview(role, canOpenVideoReview(true, role, false))).toBe(true);
    }
    expect(hasReview('Viewer', canOpenVideoReview(true, 'Viewer', false))).toBe(false);
    expect(hasReview('Co-Admin', canOpenVideoReview(false, 'Co-Admin', true))).toBe(false);
  });
});
