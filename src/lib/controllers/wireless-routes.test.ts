import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthorize = vi.fn();
vi.mock('@/lib/controllers/serverAuth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/controllers/serverAuth')>('@/lib/controllers/serverAuth');
  return {
    ...actual,
    authorizeWirelessOperator: (...args: any[]) => mockAuthorize(...args),
  };
});

import { POST as postSignal } from '@/app/api/scoring/wireless/signal/route';
import { GET as getConfig, POST as postConfig } from '@/app/api/scoring/wireless/config/route';
import { NextResponse } from 'next/server';

const T1 = '11111111-1111-4111-8111-111111111111';
const BOUT_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SESSION_1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const EVENT_1 = '99999999-9999-4999-8999-999999999999';

describe('Wireless Scoring API Gateway Security & Validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated signal attempts with 401', async () => {
    mockAuthorize.mockResolvedValue({
      error: NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 }),
    });

    const req = new Request('http://localhost/api/scoring/wireless/signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: EVENT_1,
        tournamentId: T1,
        tatamiId: '1',
        boutId: BOUT_1,
        judgeId: 'J1',
        sessionId: SESSION_1,
        colour: 'AKA',
        value: 1,
      }),
    });

    const res = await postSignal(req);
    expect(res.status).toBe(401);
  });

  it('rejects forged or malformed payloads with 422 before hitting the database', async () => {
    const req = new Request('http://localhost/api/scoring/wireless/signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: 'not-a-uuid',
        tournamentId: 'demo-tournament',
        tatamiId: '1',
        boutId: 'live-bout-123',
        judgeId: 'J9',
        sessionId: SESSION_1,
        colour: 'GREEN',
        value: 99,
      }),
    });

    const res = await postSignal(req);
    expect(res.status).toBe(422);
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('rejects cross-tatami unauthorized operator attempts with 403', async () => {
    mockAuthorize.mockResolvedValue({
      error: NextResponse.json({ success: false, error: 'Operator is assigned to Tatami 1, not Tatami 2.' }, { status: 403 }),
    });

    const req = new Request('http://localhost/api/scoring/wireless/signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: EVENT_1,
        tournamentId: T1,
        tatamiId: '2',
        boutId: BOUT_1,
        judgeId: 'J1',
        sessionId: SESSION_1,
        colour: 'AKA',
        value: 2,
      }),
    });

    const res = await postSignal(req);
    expect(res.status).toBe(403);
  });

  it('returns default OFF config when no row exists in database', async () => {
    const mockDb = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
      }),
    };
    mockAuthorize.mockResolvedValue({
      operator: { userId: 'u1', email: 'admin@test.org', role: 'Admin' },
      serviceDb: mockDb,
    });

    const res = await getConfig(new Request(`http://localhost/api/scoring/wireless/config?tournamentId=${T1}&tatamiId=1`));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.config.wireless_enabled).toBe(false);
    expect(json.config.scoring_mode).toBe('manual');
  });

  it('prevents arming wireless mode without an active bout', async () => {
    mockAuthorize.mockResolvedValue({
      operator: { userId: 'u1', email: 'admin@test.org', role: 'Admin' },
      serviceDb: {},
    });

    const res = await postConfig(
      new Request('http://localhost/api/scoring/wireless/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tournamentId: T1,
          tatamiId: '1',
          wirelessEnabled: true,
          scoringMode: 'wireless',
          activeBoutId: null,
        }),
      })
    );
    expect(res.status).toBe(422);
  });

  it('arms wireless mode with KarateTech string bout IDs (bout-...)', async () => {
    const mockDb = {
      from: (table: string) => {
        if (table === 'tournament_databases') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { data_blob: { bouts: [{ id: 'bout-cat-1-1-1796880000000', status: 'Running' }] } },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'kt_wireless_tatami_configs') {
          return {
            upsert: (row: any) => ({
              select: () => ({
                single: async () => ({ data: { ...row, session_token_id: SESSION_1 }, error: null }),
              }),
            }),
          };
        }
        return {
          insert: async () => ({ error: null }),
        };
      },
    };
    mockAuthorize.mockResolvedValue({
      operator: { userId: 'u1', email: 'admin@test.org', role: 'Admin' },
      serviceDb: mockDb,
    });

    const res = await postConfig(
      new Request('http://localhost/api/scoring/wireless/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tournamentId: T1,
          tatamiId: '1',
          wirelessEnabled: true,
          scoringMode: 'wireless',
          activeBoutId: 'bout-cat-1-1-1796880000000',
        }),
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.config.active_bout_id).toBe('bout-cat-1-1-1796880000000');
  });
});
