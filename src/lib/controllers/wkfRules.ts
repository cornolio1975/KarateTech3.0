import type { Colour, JudgeId, Value } from './gesture';

export const WKF_RULE_VERSION = 'WKF-KUMITE-2024-2026-V1' as const;
export const WKF_RULE_METADATA = {
  version: WKF_RULE_VERSION,
  edition: 'WKF Kumite Competition Rules (2024/2026)',
  effectiveDate: '2024-01-01',
  articles: [
    'Article 4 (Judging Operation — 4 Corner Judges + 1 Referee)',
    'Article 12.1.1–12.1.4 (Scoring: >= 2 distinct judges; strict majority value if > half agree, else highest signalled value; Aiuchi simultaneous techniques)',
    'Electronic Scoring Protocol (1.5s / 1500ms judge agreement window & post-time grace)',
  ],
  agreementWindowMs: 1500,
  minAgreeingJudges: 2,
  totalCornerJudges: 4,
} as const;

export interface WkfJudgeSubmission {
  eventId: string;
  judgeId: JudgeId;
  colour: Colour;
  value: Value;
  receivedAtMs: number;
}

export type WkfDecisionStatus =
  | 'AWARDED'
  | 'INSUFFICIENT_VOTES'
  | 'AIUCHI_CONFLICT'
  | 'REJECTED';

export interface WkfAgreementDecision {
  ruleVersion: typeof WKF_RULE_VERSION;
  status: WkfDecisionStatus;
  awardedColour: Colour | null;
  awardedValue: Value | null;
  reason: string;
  participatingJudges: JudgeId[];
  akaVotes: WkfJudgeSubmission[];
  aoVotes: WkfJudgeSubmission[];
  usedLowerScoreRule: boolean;
  requiresRefereeDecision: boolean;
}

export interface JudgePanelAgreementSummary {
  status: 'PENDING' | 'AGREED' | 'AIUCHI_CONFLICT';
  colour: 'AKA' | 'AO' | null;
  value: Value | null;
  akaCount: number;
  aoCount: number;
  akaSuggestedValue: Value | null;
  aoSuggestedValue: Value | null;
}

/**
 * Resolve the suggested WKF score value for one athlete from >= 2 distinct judge signals.
 * - Article 12.1.4: If strictly more than half of the athlete's judges signal the same value, suggest that value.
 * - Article 12.1.3: Otherwise, suggest the highest signalled value.
 * - Returns null if fewer than 2 distinct judges signalled that athlete.
 */
export function resolveWkfSideScoreSuggestion(values: readonly Value[]): {
  value: Value | null;
  usedMajorityRule: boolean;
} {
  if (values.length < 2) {
    return { value: null, usedMajorityRule: false };
  }
  const counts = new Map<Value, number>();
  for (const v of values) {
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const half = values.length / 2;
  for (const [val, count] of counts.entries()) {
    if (count > half) {
      return { value: val, usedMajorityRule: true };
    }
  }
  return {
    value: Math.max(...values) as Value,
    usedMajorityRule: false,
  };
}

/**
 * Shared 4-judge panel agreement resolver used by Operator Console, Referee Display, and Award Popup.
 */
export function resolveJudgePanelAgreement(
  boxes: Record<JudgeId, { colour: 'AKA' | 'AO'; value: Value } | null>
): JudgePanelAgreementSummary {
  const judges: JudgeId[] = ['J1', 'J2', 'J3', 'J4'];
  const akaValues: Value[] = [];
  const aoValues: Value[] = [];

  for (const j of judges) {
    const sig = boxes[j];
    if (!sig) continue;
    if (sig.colour === 'AKA') akaValues.push(sig.value);
    else if (sig.colour === 'AO') aoValues.push(sig.value);
  }

  const akaSuggestedValue = resolveWkfSideScoreSuggestion(akaValues).value;
  const aoSuggestedValue = resolveWkfSideScoreSuggestion(aoValues).value;

  if (akaSuggestedValue !== null && aoSuggestedValue !== null) {
    return {
      status: 'AIUCHI_CONFLICT',
      colour: null,
      value: null,
      akaCount: akaValues.length,
      aoCount: aoValues.length,
      akaSuggestedValue,
      aoSuggestedValue,
    };
  }
  if (akaSuggestedValue !== null) {
    return {
      status: 'AGREED',
      colour: 'AKA',
      value: akaSuggestedValue,
      akaCount: akaValues.length,
      aoCount: aoValues.length,
      akaSuggestedValue,
      aoSuggestedValue: null,
    };
  }
  if (aoSuggestedValue !== null) {
    return {
      status: 'AGREED',
      colour: 'AO',
      value: aoSuggestedValue,
      akaCount: akaValues.length,
      aoCount: aoValues.length,
      akaSuggestedValue: null,
      aoSuggestedValue,
    };
  }
  return {
    status: 'PENDING',
    colour: null,
    value: null,
    akaCount: akaValues.length,
    aoCount: aoValues.length,
    akaSuggestedValue: null,
    aoSuggestedValue: null,
  };
}

/**
 * Evaluates corner judge signals inside a 1500ms WKF electronic scoring exchange window.
 *
 * Rules implemented (WKF Kumite Competition Rules 2026 Articles 12.1.1–12.1.4):
 * 1. Only one vote per judge (J1..J4) is counted per exchange (first signal wins within window).
 * 2. A minimum of 2 distinct corner judges must signal the same competitor (AKA or AO).
 * 3. If both AKA and AO reach >= 2 agreeing judges in the same exchange (Aiuchi),
 *    no automatic score is awarded and referee review is flagged.
 * 4. When more than half of that athlete's judges signal the same value (Article 12.1.4),
 *    that value is suggested; otherwise the highest signalled value is suggested (Article 12.1.3).
 */
export function evaluateWkfKumiteAgreement(
  submissions: readonly WkfJudgeSubmission[],
  options?: {
    windowMs?: number;
    referenceNowMs?: number;
    minAgreeingJudges?: number;
  }
): WkfAgreementDecision {
  const windowMs = options?.windowMs ?? WKF_RULE_METADATA.agreementWindowMs;
  const minAgree = options?.minAgreeingJudges ?? WKF_RULE_METADATA.minAgreeingJudges;

  if (submissions.length === 0) {
    return {
      ruleVersion: WKF_RULE_VERSION,
      status: 'INSUFFICIENT_VOTES',
      awardedColour: null,
      awardedValue: null,
      reason: 'No judge signals in the current exchange window.',
      participatingJudges: [],
      akaVotes: [],
      aoVotes: [],
      usedLowerScoreRule: false,
      requiresRefereeDecision: false,
    };
  }

  const sorted = [...submissions].sort((a, b) => a.receivedAtMs - b.receivedAtMs);
  const latestMs = options?.referenceNowMs ?? sorted[sorted.length - 1].receivedAtMs;
  const cutoffMs = latestMs - windowMs;

  // Deduplicate: one vote per judgeId within the active window (earliest in window kept)
  const byJudge = new Map<JudgeId, WkfJudgeSubmission>();
  for (const s of sorted) {
    if (s.receivedAtMs < cutoffMs || s.receivedAtMs > latestMs) continue;
    if (!byJudge.has(s.judgeId)) {
      byJudge.set(s.judgeId, s);
    }
  }

  const activeVotes = [...byJudge.values()];
  const akaVotes = activeVotes.filter(v => v.colour === 'AKA');
  const aoVotes = activeVotes.filter(v => v.colour === 'AO');

  const akaQualified = akaVotes.length >= minAgree;
  const aoQualified = aoVotes.length >= minAgree;

  if (akaQualified && aoQualified) {
    return {
      ruleVersion: WKF_RULE_VERSION,
      status: 'AIUCHI_CONFLICT',
      awardedColour: null,
      awardedValue: null,
      reason: `Simultaneous agreement (${akaVotes.length} AKA vs ${aoVotes.length} AO) — Aiuchi / Referee decision required.`,
      participatingJudges: activeVotes.map(v => v.judgeId),
      akaVotes,
      aoVotes,
      usedLowerScoreRule: false,
      requiresRefereeDecision: true,
    };
  }

  if (!akaQualified && !aoQualified) {
    return {
      ruleVersion: WKF_RULE_VERSION,
      status: 'INSUFFICIENT_VOTES',
      awardedColour: null,
      awardedValue: null,
      reason: `Waiting for panel agreement (AKA: ${akaVotes.length}/${minAgree}, AO: ${aoVotes.length}/${minAgree}).`,
      participatingJudges: activeVotes.map(v => v.judgeId),
      akaVotes,
      aoVotes,
      usedLowerScoreRule: false,
      requiresRefereeDecision: false,
    };
  }

  const winningColour: Colour = akaQualified ? 'AKA' : 'AO';
  const winningVotes = akaQualified ? akaVotes : aoVotes;
  const values = winningVotes.map(v => v.value);
  const uniqueValues = new Set(values);
  const { value: resolvedValue, usedMajorityRule } = resolveWkfSideScoreSuggestion(values);
  const finalValue = (resolvedValue ?? values[0]) as Value;
  const usedLowerScoreRule = uniqueValues.size > 1 && usedMajorityRule;

  return {
    ruleVersion: WKF_RULE_VERSION,
    status: 'AWARDED',
    awardedColour: winningColour,
    awardedValue: finalValue,
    reason:
      uniqueValues.size > 1
        ? usedMajorityRule
          ? `${winningVotes.length} judges agreed on ${winningColour} with differing values (${values.join(', ')}); strict majority established ${finalValue} per WKF Article 12.1.4.`
          : `${winningVotes.length} judges agreed on ${winningColour} with differing values (${values.join(', ')}); highest value ${finalValue} established per WKF Article 12.1.3.`
        : `${winningVotes.length} judges agreed on ${winningColour} (${finalValue} pt${finalValue > 1 ? 's' : ''}).`,
    participatingJudges: winningVotes.map(v => v.judgeId),
    akaVotes,
    aoVotes,
    usedLowerScoreRule,
    requiresRefereeDecision: false,
  };
}
