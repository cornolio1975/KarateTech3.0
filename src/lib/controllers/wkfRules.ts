import type { Colour, JudgeId, Value } from './gesture';

export const WKF_RULE_VERSION = 'WKF-KUMITE-2024-2026-V1' as const;
export const WKF_RULE_METADATA = {
  version: WKF_RULE_VERSION,
  edition: 'WKF Kumite Competition Rules (2024/2026)',
  effectiveDate: '2024-01-01',
  articles: [
    'Article 4 (Judging Operation — 4 Corner Judges + 1 Referee)',
    'Article 6 / Article 8 (Scoring: Yuko 1, Waza-ari 2, Ippon 3; Lower score on differing values; Aiuchi simultaneous techniques)',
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

/**
 * Evaluates corner judge signals inside a 1500ms WKF electronic scoring exchange window.
 *
 * Rules implemented (WKF Kumite Competition Rules 2024/2026):
 * 1. Only one vote per judge (J1..J4) is counted per exchange (first signal wins within window).
 * 2. A minimum of 2 corner judges must agree on the same competitor (AKA or AO).
 * 3. If both AKA and AO reach >= 2 agreeing judges in the same exchange (Aiuchi),
 *    no automatic score is awarded and referee review is flagged.
 * 4. If agreeing judges for the winning competitor submit different values
 *    (e.g. Yuko + Waza-ari), the LOWER score is established (Article 8).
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
  const minValue = Math.min(...values) as Value;
  const usedLowerScoreRule = uniqueValues.size > 1;

  return {
    ruleVersion: WKF_RULE_VERSION,
    status: 'AWARDED',
    awardedColour: winningColour,
    awardedValue: minValue,
    reason: usedLowerScoreRule
      ? `${winningVotes.length} judges agreed on ${winningColour} with differing values (${values.join(', ')}); established lower score ${minValue} per WKF rules.`
      : `${winningVotes.length} judges agreed on ${winningColour} (${minValue} pt${minValue > 1 ? 's' : ''}).`,
    participatingJudges: winningVotes.map(v => v.judgeId),
    akaVotes,
    aoVotes,
    usedLowerScoreRule,
    requiresRefereeDecision: false,
  };
}
