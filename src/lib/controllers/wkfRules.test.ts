import { describe, expect, it } from 'vitest';
import {
  evaluateWkfKumiteAgreement,
  resolveJudgePanelAgreement,
  resolveWkfSideScoreSuggestion,
  WKF_RULE_VERSION,
} from './wkfRules';

describe('WKF Kumite Agreement Rule Engine (Articles 12.1.3 & 12.1.4)', () => {
  it('requires at least 2 agreeing judges for the same competitor', () => {
    const single = evaluateWkfKumiteAgreement([
      { eventId: 'e1', judgeId: 'J1', colour: 'AKA', value: 1, receivedAtMs: 1000 },
    ]);
    expect(single.status).toBe('INSUFFICIENT_VOTES');
    expect(single.awardedColour).toBeNull();
    expect(single.ruleVersion).toBe(WKF_RULE_VERSION);
  });

  it('awards score when 2+ judges agree on the same competitor and value within 1500ms', () => {
    const res = evaluateWkfKumiteAgreement([
      { eventId: 'e1', judgeId: 'J1', colour: 'AO', value: 2, receivedAtMs: 1000 },
      { eventId: 'e2', judgeId: 'J3', colour: 'AO', value: 2, receivedAtMs: 1400 },
    ]);
    expect(res.status).toBe('AWARDED');
    expect(res.awardedColour).toBe('AO');
    expect(res.awardedValue).toBe(2);
    expect(res.participatingJudges).toEqual(['J1', 'J3']);
  });

  it('resolves 1 Yuko + 1 Ippon to Ippon (3 points) under Article 12.1.3 for both AKA and AO', () => {
    expect(resolveWkfSideScoreSuggestion([1, 3])).toEqual({ value: 3, usedMajorityRule: false });

    const akaPanel = resolveJudgePanelAgreement({
      J1: { colour: 'AKA', value: 1 },
      J2: { colour: 'AKA', value: 3 },
      J3: null,
      J4: null,
    });
    expect(akaPanel).toEqual({
      status: 'AGREED',
      colour: 'AKA',
      value: 3,
      akaCount: 2,
      aoCount: 0,
      akaSuggestedValue: 3,
      aoSuggestedValue: null,
    });

    const aoPanel = resolveJudgePanelAgreement({
      J1: null,
      J2: { colour: 'AO', value: 1 },
      J3: { colour: 'AO', value: 3 },
      J4: null,
    });
    expect(aoPanel).toEqual({
      status: 'AGREED',
      colour: 'AO',
      value: 3,
      akaCount: 0,
      aoCount: 2,
      akaSuggestedValue: null,
      aoSuggestedValue: 3,
    });
  });

  it('resolves 2 Yuko + 1 Ippon to Yuko (1 point) under Article 12.1.4 strict majority for both AKA and AO', () => {
    expect(resolveWkfSideScoreSuggestion([1, 1, 3])).toEqual({ value: 1, usedMajorityRule: true });

    const akaPanel = resolveJudgePanelAgreement({
      J1: { colour: 'AKA', value: 1 },
      J2: { colour: 'AKA', value: 1 },
      J3: { colour: 'AKA', value: 3 },
      J4: null,
    });
    expect(akaPanel.status).toBe('AGREED');
    expect(akaPanel.colour).toBe('AKA');
    expect(akaPanel.value).toBe(1);
    expect(akaPanel.akaSuggestedValue).toBe(1);

    const aoEval = evaluateWkfKumiteAgreement([
      { eventId: 'e1', judgeId: 'J1', colour: 'AO', value: 1, receivedAtMs: 1000 },
      { eventId: 'e2', judgeId: 'J2', colour: 'AO', value: 1, receivedAtMs: 1100 },
      { eventId: 'e3', judgeId: 'J3', colour: 'AO', value: 3, receivedAtMs: 1200 },
    ]);
    expect(aoEval.status).toBe('AWARDED');
    expect(aoEval.awardedColour).toBe('AO');
    expect(aoEval.awardedValue).toBe(1);
  });

  it('resolves 2 Yuko + 2 Waza-ari to Waza-ari (2 points) when no strict majority exists for both AKA and AO', () => {
    expect(resolveWkfSideScoreSuggestion([1, 1, 2, 2])).toEqual({ value: 2, usedMajorityRule: false });

    const akaPanel = resolveJudgePanelAgreement({
      J1: { colour: 'AKA', value: 1 },
      J2: { colour: 'AKA', value: 1 },
      J3: { colour: 'AKA', value: 2 },
      J4: { colour: 'AKA', value: 2 },
    });
    expect(akaPanel.status).toBe('AGREED');
    expect(akaPanel.colour).toBe('AKA');
    expect(akaPanel.value).toBe(2);

    const aoPanel = resolveJudgePanelAgreement({
      J1: { colour: 'AO', value: 1 },
      J2: { colour: 'AO', value: 1 },
      J3: { colour: 'AO', value: 2 },
      J4: { colour: 'AO', value: 2 },
    });
    expect(aoPanel.status).toBe('AGREED');
    expect(aoPanel.colour).toBe('AO');
    expect(aoPanel.value).toBe(2);
  });

  it('produces NO award suggestion when only 1 signal exists on each side', () => {
    const panel = resolveJudgePanelAgreement({
      J1: { colour: 'AKA', value: 3 },
      J2: { colour: 'AO', value: 2 },
      J3: null,
      J4: null,
    });
    expect(panel).toEqual({
      status: 'PENDING',
      colour: null,
      value: null,
      akaCount: 1,
      aoCount: 1,
      akaSuggestedValue: null,
      aoSuggestedValue: null,
    });
  });

  it('shows both suggested awards on Aiuchi conflict when 2 signals exist on each side', () => {
    const panel = resolveJudgePanelAgreement({
      J1: { colour: 'AKA', value: 1 },
      J2: { colour: 'AKA', value: 3 },
      J3: { colour: 'AO', value: 1 },
      J4: { colour: 'AO', value: 2 },
    });
    expect(panel).toEqual({
      status: 'AIUCHI_CONFLICT',
      colour: null,
      value: null,
      akaCount: 2,
      aoCount: 2,
      akaSuggestedValue: 3,
      aoSuggestedValue: 2,
    });

    const evalRes = evaluateWkfKumiteAgreement([
      { eventId: 'e1', judgeId: 'J1', colour: 'AKA', value: 1, receivedAtMs: 1000 },
      { eventId: 'e2', judgeId: 'J2', colour: 'AKA', value: 3, receivedAtMs: 1100 },
      { eventId: 'e3', judgeId: 'J3', colour: 'AO', value: 1, receivedAtMs: 1200 },
      { eventId: 'e4', judgeId: 'J4', colour: 'AO', value: 2, receivedAtMs: 1250 },
    ]);
    expect(evalRes.status).toBe('AIUCHI_CONFLICT');
    expect(evalRes.awardedColour).toBeNull();
    expect(evalRes.awardedValue).toBeNull();
    expect(evalRes.requiresRefereeDecision).toBe(true);
  });

  it('awards score to the side with 2+ votes even if 1 judge voted for the opposite side', () => {
    const res = evaluateWkfKumiteAgreement([
      { eventId: 'e1', judgeId: 'J1', colour: 'AKA', value: 3, receivedAtMs: 1000 },
      { eventId: 'e2', judgeId: 'J2', colour: 'AKA', value: 3, receivedAtMs: 1150 },
      { eventId: 'e3', judgeId: 'J3', colour: 'AO', value: 1, receivedAtMs: 1200 },
    ]);
    expect(res.status).toBe('AWARDED');
    expect(res.awardedColour).toBe('AKA');
    expect(res.awardedValue).toBe(3);
  });

  it('ignores duplicate signals from the same judge and ignores expired signals outside 1500ms', () => {
    const dupJudge = evaluateWkfKumiteAgreement([
      { eventId: 'e1', judgeId: 'J1', colour: 'AKA', value: 1, receivedAtMs: 1000 },
      { eventId: 'e2', judgeId: 'J1', colour: 'AKA', value: 1, receivedAtMs: 1100 },
    ]);
    expect(dupJudge.status).toBe('INSUFFICIENT_VOTES');

    const expired = evaluateWkfKumiteAgreement([
      { eventId: 'e1', judgeId: 'J1', colour: 'AKA', value: 1, receivedAtMs: 1000 },
      { eventId: 'e2', judgeId: 'J2', colour: 'AKA', value: 1, receivedAtMs: 2600 },
    ]);
    expect(expired.status).toBe('INSUFFICIENT_VOTES');
  });
});
