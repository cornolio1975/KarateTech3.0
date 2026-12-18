import { describe, expect, it } from 'vitest';
import { resolveKumiteScoreAvatar } from './kumiteScoreAvatar';

describe('resolveKumiteScoreAvatar', () => {
  it('uses the category for female and male bouts', () => {
    expect(resolveKumiteScoreAvatar('Female', 'Male')).toBe('female');
    expect(resolveKumiteScoreAvatar('Female')).toBe('female');
    expect(resolveKumiteScoreAvatar('Male', 'Female')).toBe('male');
  });

  it('uses the scoring athlete for mixed bouts and falls back for older records', () => {
    expect(resolveKumiteScoreAvatar('Mixed', 'Female')).toBe('female');
    expect(resolveKumiteScoreAvatar('Mixed', 'Male')).toBe('male');
    expect(resolveKumiteScoreAvatar(undefined, 'Female')).toBe('female');
    expect(resolveKumiteScoreAvatar()).toBe('male');
  });
});
