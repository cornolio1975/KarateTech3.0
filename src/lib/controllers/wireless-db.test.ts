import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

const db = new PGlite();
const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const BOUT_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOUT_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BOUT_DONE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SESSION_1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SESSION_2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

async function sendSignal(opts: {
  eventId: string;
  tournamentId?: string;
  tatamiId?: string;
  boutId?: string;
  judgeId: string;
  sessionId?: string;
  colour: 'AKA' | 'AO';
  value: 1 | 2 | 3;
}) {
  const res = await db.query<any>(
    `SELECT public.kt_process_wireless_signal(
      $1::uuid, $2::uuid, $3::text, $4::uuid, $5::text, $6::uuid,
      'ctrl-sess-1', $7::text, $8::integer, 'wireless_gamepad', NOW(), 'op@tatami1.test', 'Co-Admin'
    ) AS result`,
    [
      opts.eventId,
      opts.tournamentId ?? T1,
      opts.tatamiId ?? '1',
      opts.boutId ?? BOUT_1,
      opts.judgeId,
      opts.sessionId ?? SESSION_1,
      opts.colour,
      opts.value,
    ]
  );
  return res.rows[0].result;
}

describe('Wireless Kumite Controller Database Migration & Security', () => {
  beforeAll(async () => {
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
    await db.exec((await readFile('supabase_schema.sql', 'utf8')).replace('CREATE EXTENSION IF NOT EXISTS "uuid-ossp";', ''));
    await db.exec(await readFile('supabase/migrations/20260721_add_bout_penalty_history_columns.sql', 'utf8'));
    await db.exec(await readFile('supabase/migrations/20260909120000_add_tournament_id_isolation.sql', 'utf8'));
    await db.exec(await readFile('supabase/migrations/20260909120100_create_bracket_versions.sql', 'utf8'));
    await db.exec(await readFile('supabase/migrations/20260909120200_enable_tournament_rls.sql', 'utf8'));
    await db.exec(await readFile('supabase/migrations/20261209120000_wireless_kumite_controller_v1.sql', 'utf8'));

    await db.query(
      `INSERT INTO tournaments(id,name,organizer,date,date_iso,venue,city,registration_close,registration_close_iso)
       VALUES ($1,'Tournament 1','Org','2026-12-09','2026-12-09','Arena','KL','2026-12-01','2026-12-01'),
              ($2,'Tournament 2','Org','2026-12-09','2026-12-09','Arena','KL','2026-12-01','2026-12-01')`,
      [T1, T2]
    );
    await db.query(
      `INSERT INTO bouts(id,tournament_id,round_no,bout_no,status,score_a,score_b)
       VALUES ($1,$4,5,1,'Running',0,0),
              ($2,$4,5,2,'Running',0,0),
              ($3,$4,5,3,'Completed',5,2)`,
      [BOUT_1, BOUT_2, BOUT_DONE, T1]
    );
  }, 30000);

  afterAll(() => db.close());

  it('denies anon and authenticated direct writes or RPC execution', async () => {
    const privs = (
      await db.query<any>(
        `SELECT
           has_table_privilege('anon', 'public.kt_wireless_tatami_configs', 'SELECT') AS anon_cfg,
           has_table_privilege('anon', 'public.kt_wireless_judge_signals', 'SELECT') AS anon_sig,
           has_table_privilege('anon', 'public.kt_wireless_audit_logs', 'SELECT') AS anon_aud,
           has_table_privilege('authenticated', 'public.kt_wireless_tatami_configs', 'INSERT') AS auth_cfg_ins,
           has_function_privilege('authenticated', 'public.kt_process_wireless_signal(uuid,uuid,text,uuid,text,uuid,text,text,integer,text,timestamptz,text,text)', 'EXECUTE') AS auth_rpc,
           has_function_privilege('anon', 'public.kt_process_wireless_signal(uuid,uuid,text,uuid,text,uuid,text,text,integer,text,timestamptz,text,text)', 'EXECUTE') AS anon_rpc`
      )
    ).rows[0];
    expect(privs).toEqual({
      anon_cfg: false,
      anon_sig: false,
      anon_aud: false,
      auth_cfg_ins: false,
      auth_rpc: false,
      anon_rpc: false,
    });
  });

  it('rejects signals when wireless is OFF by default, then accepts after arming and enforces dedup + WKF agreement', async () => {
    // No config yet -> OFF by default
    const offRes = await sendSignal({ eventId: '00000000-0000-4000-8000-000000000001', judgeId: 'J1', colour: 'AKA', value: 1 });
    expect(offRes.accepted).toBe(false);
    expect(offRes.reason).toBe('WIRELESS_DISABLED');

    // Configure Tatami 1 armed in wireless mode
    await db.query(
      `INSERT INTO public.kt_wireless_tatami_configs(tournament_id, tatami_id, wireless_enabled, scoring_mode, active_bout_id, session_token_id, session_expires_at)
       VALUES ($1, '1', TRUE, 'wireless', $2, $3, NOW() + INTERVAL '1 hour')`,
      [T1, BOUT_1, SESSION_1]
    );

    // Single judge -> PENDING_AGREEMENT
    const j1 = await sendSignal({ eventId: '00000000-0000-4000-8000-000000000002', judgeId: 'J1', colour: 'AKA', value: 2 });
    expect(j1).toMatchObject({ accepted: true, status: 'PENDING_AGREEMENT', score_a: 0 });

    // Duplicate eventId -> DUPLICATE
    const dup = await sendSignal({ eventId: '00000000-0000-4000-8000-000000000002', judgeId: 'J1', colour: 'AKA', value: 2 });
    expect(dup).toMatchObject({ accepted: false, status: 'DUPLICATE' });

    // Second judge sends AKA Yuko (1) -> Lower score rule awards 1 pt!
    const j2 = await sendSignal({ eventId: '00000000-0000-4000-8000-000000000003', judgeId: 'J2', colour: 'AKA', value: 1 });
    expect(j2).toMatchObject({ accepted: true, status: 'AWARDED', awarded_colour: 'AKA', awarded_value: 1, score_a: 1, score_b: 0 });
  });

  it('enforces tatami isolation, session validation, and finalized bout rejection', async () => {
    // Wrong tatami (Tatami 2 not armed)
    const wrongTatami = await sendSignal({ eventId: '00000000-0000-4000-8000-000000000004', tatamiId: '2', judgeId: 'J1', colour: 'AO', value: 1 });
    expect(wrongTatami).toMatchObject({ accepted: false, reason: 'WIRELESS_DISABLED' });

    // Wrong bout ID
    const wrongBout = await sendSignal({ eventId: '00000000-0000-4000-8000-000000000005', boutId: BOUT_2, judgeId: 'J1', colour: 'AO', value: 1 });
    expect(wrongBout).toMatchObject({ accepted: false, reason: 'INACTIVE_OR_MISMATCHED_BOUT' });

    // Wrong session ID
    const wrongSession = await sendSignal({ eventId: '00000000-0000-4000-8000-000000000006', sessionId: SESSION_2, judgeId: 'J1', colour: 'AO', value: 1 });
    expect(wrongSession).toMatchObject({ accepted: false, reason: 'INVALID_OR_EXPIRED_SESSION' });

    // Finalized bout even if config points to it
    await db.query(
      `UPDATE public.kt_wireless_tatami_configs SET active_bout_id = $2 WHERE tournament_id = $1 AND tatami_id = '1'`,
      [T1, BOUT_DONE]
    );
    const finalized = await sendSignal({ eventId: '00000000-0000-4000-8000-000000000007', boutId: BOUT_DONE, judgeId: 'J1', colour: 'AO', value: 1 });
    expect(finalized).toMatchObject({ accepted: false, reason: 'BOUT_FINALIZED' });
  });

  it('enforces immutability of audit logs', async () => {
    await expect(db.query('DELETE FROM public.kt_wireless_audit_logs')).rejects.toThrow('immutable');
  });
});
