import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
const db = new PGlite();
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc: async (name: string, args: any) => {
  try { const result = await db.query<{ result: any }>(name === 'kt_receive_scms_temporary_participant' ? 'select kt_receive_scms_temporary_participant($1::jsonb,$2::uuid) as result' : 'select kt_receive_scms_participant($1::jsonb,$2::uuid) as result',[JSON.stringify(args.payload),args.target_tournament]); return { data: result.rows[0].result, error:null }; }
  catch { return { data:null, error:{code:'TEST_CONSTRAINT'} }; }
}, from: () => ({ update: (flags: any) => {
  const filters: Record<string,string> = {};
  const query = { eq(k: string,v: string) { filters[k]=v; return query; }, is() { return query; }, select() { return query; },
    async single() { try {
      const r = await db.query('update participants set "isKumite"=$1,"isKata"=$2 where id=$3 and tournament_id=$4 and deleted_at is null returning id,"isKumite","isKata"', [flags.isKumite,flags.isKata,filters.id,filters.tournament_id]);
      return {data:r.rows[0],error:null};
    } catch { return {data:null,error:{code:'TEST_WRITE_FAILED'}}; } }
  }; return query;
} }) }) }));
import { POST } from '@/app/api/integration/scms/participants/route';
const tournament = '11111111-1111-4111-8111-111111111111';
const p = { scms_participant_id:'athlete-1', full_name:'Test Athlete', gender:'Female', dob:'2004-02-29', passport_ic:'TEST-001', weight:55, height:165, scms_club_id:'club-1', club_name:'Test Club' };
async function receive(payload: Record<string, unknown>, target = tournament) {
  const result = await db.query<{ result: any }>('select kt_receive_scms_participant($1::jsonb,$2::uuid) as result',[JSON.stringify(payload),target]);
  return result.rows[0].result;
}
beforeAll(async () => {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;`);
  // Use the repository's production schema; UUID generation is built into Postgres.
  const schema = (await readFile('supabase_schema.sql','utf8')).replace('CREATE EXTENSION IF NOT EXISTS "uuid-ossp";','');
  await db.exec(schema);
  await db.exec('ALTER TABLE participants ADD COLUMN tournament_id uuid REFERENCES tournaments(id);');
  await db.exec(await readFile('supabase/migrations/20260729051756_add_kumite_kata_columns.sql','utf8'));
  await db.query("INSERT INTO tournaments(id,name,organizer,date,date_iso,venue,city,registration_close,registration_close_iso) VALUES($1,'Test','Test','2027-01-01','2027-01-01','Test','Test','2026-12-31','2026-12-31')",[tournament]);
  await db.exec(await readFile('supabase/migrations/20261027090000_scms_receiver.sql','utf8'));
  await db.exec(await readFile('supabase/migrations/20261029233905_scms_update_by_ic.sql','utf8'));
  await db.exec(await readFile('supabase/migrations/20261202110000_scms_temporary_athlete_ids.sql','utf8'));
  const legacy = await receive({ ...p, scms_participant_id: 'legacy-linked', full_name: 'Legacy Athlete', passport_ic: 'LEGACY-LINKED' });
  await db.query("update participants set registration_no='REG-LEGACY' where id=$1", [legacy.karate_participant_id]);
  await db.exec(await readFile('supabase/migrations/20261202110001_mark_scms_linked_participants.sql', 'utf8'));

}, 30000);
afterAll(async () => { vi.unstubAllEnvs(); await db.close(); });
it('creates and retries without duplicate identities; preserves competition state', async () => {
  const first = await receive(p); expect(first.success).toBe(true); expect(first.status).toBe('CREATED');
  await db.query("update participants set status='Checked In', payment_status='Paid', remarks='Competition-owned note' where id=$1",[first.karate_participant_id]);
  const second = await receive({ ...p, weight:56 }); expect(second.karate_participant_id).toBe(first.karate_participant_id); expect(second.status).toBe('UPDATED');
  const rows = await db.query<any>('select * from participants where id=$1',[first.karate_participant_id]); expect(rows.rows[0].weight).toBe('56.00'); expect(rows.rows[0].status).toBe('Checked In'); expect(rows.rows[0].payment_status).toBe('Paid'); expect(rows.rows[0].remarks).toBe('Competition-owned note');
});
it('updates the same normalized IC under another source ID and preserves both aliases', async () => {
  const first = await receive(p);
  const result = await receive({ ...p, scms_participant_id:'athlete-duplicate', passport_ic:'test 001', full_name:'Updated Athlete', weight:60 });
  expect(result.success).toBe(true); expect(result.status).toBe('UPDATED');
  expect(result.karate_participant_id).toBe(first.karate_participant_id);
  expect((await db.query("select * from participants where regexp_replace(upper(passport_ic), '[^A-Z0-9]', '', 'g') = 'TEST001'")).rows).toHaveLength(1);
  const retry=await receive({...p,phone:'0123456789'});
  expect(retry.karate_participant_id).toBe(first.karate_participant_id);
  expect((await db.query('select * from kt_scms_participant_links where karate_participant_id=$1', [first.karate_participant_id])).rows).toHaveLength(2);
});
it('rolls back participant and identity link if a constraint fails', async () => {
  await expect(receive({ ...p, scms_participant_id:'rollback', passport_ic:'TEST-OTHER', full_name:'Different Athlete', nationality_code:'ZZZ' })).rejects.toThrow();
  const rows = await db.query('select * from kt_scms_participant_links where scms_participant_id=$1',['rollback']); expect(rows.rows).toHaveLength(0);
});
it('rejects an unconfigured or nonexistent destination tournament', async () => {
  await expect(receive(p,'99999999-9999-4999-8999-999999999999')).rejects.toThrow();
});
it('exposes neither mappings nor the write function to public database roles', async () => {
  const r = await db.query<any>("select has_function_privilege('anon','kt_receive_scms_participant(jsonb,uuid)','EXECUTE') as anon,has_function_privilege('authenticated','kt_receive_scms_participant(jsonb,uuid)','EXECUTE') as authenticated"); expect(r.rows[0]).toEqual({anon:false,authenticated:false});
});

it('serves the authenticated SCMS HTTP contract with confirmed IDs and per-athlete conflicts', async () => {
  vi.stubEnv('SCMS_API_KEY','test-secret'); vi.stubEnv('SCMS_TOURNAMENT_ID',tournament);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://test.example'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','test-key');
  const request = (body: unknown, key = 'test-secret') => new Request('https://receiver.example/api/integration/scms/participants',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
  expect((await POST(request(p,'wrong'))).status).toBe(401);
  expect((await POST(request({...p,passport_ic:''}))).status).toBe(422);
  const created = await POST(request({...p,scms_participant_id:'http-1',full_name:'HTTP Athlete',passport_ic:'HTTP-001'}));
  expect(created.status).toBe(200); const confirmed = await created.json(); expect(confirmed.success).toBe(true); expect(confirmed.karate_participant_id).toMatch(/^[0-9a-f-]{36}$/);
  const retried = await POST(request({...p,scms_participant_id:'http-1',full_name:'HTTP Athlete',passport_ic:'HTTP-001'})); expect((await retried.json()).karate_participant_id).toBe(confirmed.karate_participant_id);
  const alias = await POST(request({...p,scms_participant_id:'http-duplicate',full_name:'HTTP Athlete Updated',passport_ic:'http 001'}));
  expect(alias.status).toBe(200); expect((await alias.json()).karate_participant_id).toBe(confirmed.karate_participant_id);
});

it.each([['Both',true,true],['Kumite',true,false],['Kata',false,true]])('persists %s flags and updates a retry without assigning categories', async (discipline,isKumite,isKata) => {
  vi.stubEnv('SCMS_TOURNAMENT_ID',tournament); vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://test.example'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','test-key');
  const { receiveParticipant } = await import('../scms');
  const result = await receiveParticipant({...p,scms_participant_id:'discipline-test',full_name:'Discipline Test',passport_ic:'DISC-TEST',discipline,isKumite,isKata});
  expect(result.success).toBe(true);
  const rows = await db.query('select "isKumite","isKata" from participants where id=$1',[result.karate_participant_id]);
  expect(rows.rows[0]).toEqual({isKumite,isKata});
  const categories = await db.query('select * from participant_categories where participant_id=$1',[result.karate_participant_id]);
  expect(categories.rows).toHaveLength(0);
});
it('blocks inactive discipline before writing an identity',async()=>{
  const { receiveParticipant } = await import('../scms');
  const result=await receiveParticipant({...p,scms_participant_id:'inactive-test',discipline:'Non-Active',isKumite:false,isKata:false});
  expect(result.success).toBe(false); expect(result.error).toContain('Non-active athlete');
  const rows=await db.query('select * from kt_scms_participant_links where scms_participant_id=$1',['inactive-test']);expect(rows.rows).toHaveLength(0);
});

it('does not redirect a mapped source to another athlete with a conflicting IC',async()=>{
  const one=await receive({...p,scms_participant_id:'conflict-one',full_name:'Conflict One',passport_ic:'CONFLICT-1'});
  const two=await receive({...p,scms_participant_id:'conflict-two',full_name:'Conflict Two',passport_ic:'CONFLICT-2'});
  const result=await receive({...p,scms_participant_id:'conflict-one',full_name:'Changed',passport_ic:'CONFLICT-2'});
  expect(result.success).toBe(false);
  expect(result.status).toBe('SUSPECTED_DUPLICATE');
  const rows=await db.query('select id,full_name from participants where id in ($1,$2) order by full_name',[one.karate_participant_id,two.karate_participant_id]);
  expect(rows.rows.map((row:any)=>row.full_name)).toEqual(['Conflict One','Conflict Two']);
});
it('rejects an identity that normalizes to an empty value',async()=>{
  await expect(receive({...p,scms_participant_id:'empty-ic',passport_ic:'---'})).rejects.toThrow('Invalid participant');
});

it('assigns one temporary ID, upgrades it in place, and preserves the real ID on a later retry', async () => {
  vi.stubEnv('SCMS_API_KEY','test-secret'); vi.stubEnv('SCMS_TOURNAMENT_ID',tournament);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://test.example'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','test-key');
  const temporary = { ...p, scms_participant_id:'temp-athlete', full_name:'Temporary Athlete',
    passport_ic:'', temporary_id_requested:true };
  const post = async (payload: Record<string, unknown>) => {
    const request = new Request('https://receiver.example/api/integration/scms/participants', {
      method: 'POST', headers: { Authorization: 'Bearer test-secret' }, body: JSON.stringify(payload),
    });
    const response = await POST(request);
    expect(response.status).toBe(200);
    return response.json();
  };
  const first = await post(temporary);
  const id = first.karate_participant_id;
  expect((await post(temporary)).karate_participant_id).toBe(id);
  const getDocument = async () => {
    const result = await db.query<{ passport_ic: string }>('select passport_ic from participants where id=$1', [id]);
    return result.rows[0].passport_ic;
  };
  expect(await getDocument()).toMatch(/^TMP-SCMS-[A-F0-9]{32}$/);
  expect((await post({ ...temporary, temporary_id_requested: undefined, passport_ic:'LEGAL-123' })).karate_participant_id).toBe(id);
  expect((await post(temporary)).karate_participant_id).toBe(id);
  expect(await getDocument()).toBe('LEGAL-123');
});

it('marks historical links and new updates by IC without replacing registration numbers', async () => {
  const legacy = await db.query("select scms_linked from participants where registration_no='REG-LEGACY'");
  expect(legacy.rows).toEqual([{ scms_linked: true }]);

  const { rows: [existing] } = await db.query<{ id: string }>(
    "insert into participants(tournament_id,registration_no,full_name,gender,dob,passport_ic,weight,height,status) values ($1,'REG-MANUAL','Manual Athlete','Female','2004-02-29','MANUAL-LINK',60,165,'Confirmed') returning id",
    [tournament],
  );
  const result = await receive({ ...p, scms_participant_id: 'new-link', full_name: 'Manual Athlete', passport_ic: 'manual link' });
  expect(result).toMatchObject({ success: true, status: 'UPDATED', karate_participant_id: existing.id });
  const current = await db.query('select scms_linked, registration_no, status from participants where id=$1', [existing.id]);
  expect(current.rows).toEqual([{ scms_linked: true, registration_no: 'REG-MANUAL', status: 'Confirmed' }]);
});
