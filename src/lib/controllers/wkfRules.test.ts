import { describe, expect, it } from 'vitest';
import { evaluateWkfKumiteAgreement, WKF_RULE_VERSION } from './wkfRules';

describe('WKF Kumite Agreement Rule Engine', () => {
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
    expect(res.usedLowerScoreRule).toBe(false);
    expect(res.participatingJudges).toEqual(['J1', 'J3']);
  });

  it('establishes the lower score when agreeing judges submit different values for the same competitor', () => {
    const yukoAndWaza = evaluateWkfKumiteAgreement([
      { eventId: 'e1', judgeId: 'J1', colour: 'AKA', value: 1, receivedAtMs: 1000 },
      { eventId: 'e2', judgeId: 'J2', colour: 'AKA', value: 2, receivedAtMs: 1200 },
    ]);
    expect(yukoAndWaza.status).toBe('AWARDED');
    expect(yukoAndWaza.awardedColour).toBe('AKA');
    expect(yukoAndWaza.awardedValue).toBe(1);
    expect(yukoAndWaza.usedLowerScoreRule).toBe(true);

    const wazaAndIppon = evaluateWkfKumiteAgreement([
      { eventId: 'e1', judgeId: 'J2', colour: 'AO', value: 3, receivedAtMs: 1000 },
      { eventId: 'e2', judgeId: 'J4', colour: 'AO', value: 2, receivedAtMs: 1300 },
    ]);
    expect(wazaAndIppon.status).toBe('AWARDED');
    expect(wazaAndIppon.awardedColour).toBe('AO');
    expect(wazaAndIppon.awardedValue).toBe(2);
    expect(wazaAndIppon.usedLowerScoreRule).toBe(true);
  });

  it('flags Aiuchi conflict and awards NO automatic score when both AKA and AO have >= 2 votes', () => {
    const res = evaluateWkfKumiteAgreement([
      { eventId: 'e1', judgeId: 'J1', colour: 'AKA', value: 1, receivedAtMs: 1000 },
      { eventId: 'e2', judgeId: 'J2', colour: 'AKA', value: 1, receivedAtMs: 1100 },
      { eventId: 'e3', judgeId: 'J3', colour: 'AO', value: 1, receivedAtMs: 1200 },
      { eventId: 'e4', judgeId: 'J4', colour: 'AO', value: 2, receivedAtMs: 1250 },
    ]);
    expect(res.status).toBe('AIUCHI_CONFLICT');
    expect(res.awardedColour).toBeNull();
    expect(res.awardedValue).toBeNull();
    expect(res.requiresRefereeDecision).toBe(true);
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
