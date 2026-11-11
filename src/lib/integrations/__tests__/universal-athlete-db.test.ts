import { afterAll,beforeAll,expect,it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile,readdir } from 'node:fs/promises';
const db=new PGlite();
const profile={address:null,nationality_code:null,full_name:'Universal Athlete',gender:'Female',dob:'2004-02-29',passport_ic:'UA001',email:null,phone:'0123456',emergency_contact_name:null,emergency_contact_phone:null,weight:55,height:165,photo_url:null};
let athleteId:string;let firstId:string;let secondId:string;
async function sync(source:string,club:string,branch:string,p:any=profile,revision:number|null=null) {
 const r=await db.query<any>('select kt_sync_athlete_profile($1,$2,$3,$4::jsonb,$5) result',[source,club,branch,JSON.stringify(p),revision]);return r.rows[0].result;
}
beforeAll(async()=>{
 await db.exec('create role anon;create role authenticated;create role service_role;');
 await db.exec((await readFile('supabase_schema.sql','utf8')).replace('CREATE EXTENSION IF NOT EXISTS "uuid-ossp";',''));
 await db.exec('alter table participants add column tournament_id uuid references tournaments(id)');
 await db.exec(await readFile('supabase/migrations/20261027090000_scms_receiver.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/20261029233905_scms_update_by_ic.sql','utf8'));
 const file=(await readdir('supabase/migrations')).find(x=>x.endsWith('_universal_athlete_profiles.sql'))!;
 await db.exec(await readFile(`supabase/migrations/${file}`,'utf8'));
},30000);
afterAll(()=>db.close());
it('links same athlete across branches while keeping distinct source memberships',async()=>{
 const a=await sync('member-a','club-a','branch-a');expect(a.success).toBe(true);athleteId=a.athlete_id;
 const b=await sync('member-b','club-a','branch-b');expect(b.athlete_id).toBe(athleteId);
 const other=await sync('other-athlete','club-a','branch-b',{...profile,full_name:'Another Athlete',passport_ic:'UA002'});
 expect(other.athlete_id).not.toBe(athleteId);
 expect((await db.query('select * from athlete_private.scms_links where athlete_id=$1',[athleteId])).rows).toHaveLength(2);
});
it('keeps tournament state and club membership while updating all linked personal details',async()=>{
 const club=(await db.query<any>("insert into clubs(name) values('Universal Club') returning id")).rows[0].id;
 const insert=async(reg:string,branch:string)=>(await db.query<any>(`insert into participants(registration_no,full_name,gender,dob,passport_ic,weight,height,phone,club_id,scms_branch_id,status,payment_status,remarks) values($1,$2,'Female','2004-02-29','UA001',55,165,'0123456',$3,$4,'Checked In','Paid','Keep result state') returning id`,[reg,profile.full_name,club,branch])).rows[0].id;
 firstId=await insert('UA-REG-A','branch-a');secondId=await insert('UA-REG-B','branch-b');
 const r=await sync('member-a','club-a','branch-a',{...profile,phone:'0199999'},1);expect(r.success).toBe(true);expect(r.revision).toBe(2);
 const rows=(await db.query<any>('select * from participants where athlete_id=$1',[athleteId])).rows;
 expect(rows).toHaveLength(2);
 for(const p of rows) expect(p).toMatchObject({phone:'0199999',status:'Checked In',payment_status:'Paid',remarks:'Keep result state',club_id:club,profile_revision:2});
 expect(rows.map(p=>p.scms_branch_id).sort()).toEqual(['branch-a','branch-b']);
});
it('accepts a KarateTech edit and projects it back into the canonical profile',async()=>{
 await db.query("update participants set phone='0188888',profile_revision=2 where id=$1",[firstId]);
 const r=await sync('member-b','club-a','branch-b',profile,1);
 expect(r.status).toBe('CONFLICT');expect(r.profile.phone).toBe('0188888');expect(r.revision).toBe(3);
 expect((await db.query<any>('select phone from participants where id=$1',[secondId])).rows[0].phone).toBe('0188888');
});
it('rejects stale writes and prevents membership reassignment',async()=>{
 const r=await sync('member-b','club-a','branch-b',{...profile,full_name:'Stale change'},1);expect(r.status).toBe('CONFLICT');
 await expect(db.query("update participants set phone='stale',profile_revision=1 where id=$1",[secondId])).rejects.toThrow('ATHLETE_REVISION_CONFLICT');
 expect((await sync('member-b','club-a','branch-a',profile,3)).status).toBe('MEMBERSHIP_CONFLICT');
 expect((await sync('member-b','club-other','branch-b',profile,3)).status).toBe('MEMBERSHIP_CONFLICT');
});
it('does not expose private athlete records or write RPCs to browser roles',async()=>{
 const r=await db.query<any>("select has_schema_privilege('anon','athlete_private','USAGE') a,has_function_privilege('authenticated','kt_sync_athlete_profile(text,text,text,jsonb,bigint)','EXECUTE') b");
 expect(r.rows[0]).toEqual({a:false,b:false});
});
it('records profile history and retries identical profiles without extra revisions',async()=>{
 const p={...profile,phone:'0188888'};
 const r=await sync('member-a','club-a','branch-a',p,1);expect(r.success).toBe(true);expect(r.revision).toBe(3);
 expect((await db.query('select * from athlete_private.history where athlete_id=$1',[athleteId])).rows).toHaveLength(3);
});

it('keeps a single stable identity after an IC correction and retains old aliases',async()=>{
 const before=await sync('member-a','club-a','branch-a',{...profile,phone:'0188888'},3);
 const corrected=await sync('member-a','club-a','branch-a',{...before.profile,passport_ic:'UA-CORRECTED'},before.revision);
 expect(corrected.success).toBe(true);expect(corrected.athlete_id).toBe(athleteId);
 const aliases=(await db.query<any>('select identity_key from athlete_private.identity_aliases where athlete_id=$1',[athleteId])).rows;
 expect(aliases.map(a=>a.identity_key).sort()).toEqual(['UA001','UACORRECTED']);
 const rows=(await db.query<any>('select passport_ic from participants where athlete_id=$1',[athleteId])).rows;
 expect(rows.every(p=>p.passport_ic==='UACORRECTED')).toBe(true);
});
it('refuses an IC correction that belongs to a different athlete',async()=>{
 const master=(await db.query<any>('select * from athlete_private.profiles where id=$1',[athleteId])).rows[0];
 const result=await sync('member-a','club-a','branch-a',{...master.document,passport_ic:'UA002'},master.revision);
 expect(result.status).toBe('IDENTITY_CONFLICT');
});
it('blocks a tournament entry from switching its branch representation',async()=>{
 const t='99999999-9999-4999-8999-999999999999';
 await db.query("INSERT INTO tournaments(id,name,organizer,date,date_iso,venue,city,registration_close,registration_close_iso) VALUES($1,'Profile Test','Test','2027-01-01','2027-01-01','Test','Test','2026-12-31','2026-12-31')",[t]);
 const payload={...profile,passport_ic:'TOURNAMENT-ATHLETE',full_name:'Tournament Athlete',scms_participant_id:'t-member-a',scms_club_id:'t-club',club_name:'Tournament Club',branch_id:'t-branch-a'};
 const receive=async(p:any)=>(await db.query<any>('select kt_receive_scms_participant($1::jsonb,$2::uuid) result',[JSON.stringify(p),t])).rows[0].result;
 const first=await receive(payload);expect(first.success).toBe(true);
 const second=await receive({...payload,scms_participant_id:'t-member-b',branch_id:'t-branch-b'});expect(second.success).toBe(false);
 const row=(await db.query<any>('select scms_branch_id from participants where id=$1',[first.karate_participant_id])).rows[0];expect(row.scms_branch_id).toBe('t-branch-a');
});
it('rejects conflicting initial identities without linking them',async()=>{
 const result=await sync('unlinked-conflict','club-a','branch-z',{...profile,passport_ic:'UA002',full_name:'Wrong person'});
 expect(result.status).toBe('CONFLICT');
 expect((await db.query("select * from athlete_private.scms_links where source_id='unlinked-conflict'")).rows).toHaveLength(0);
});
