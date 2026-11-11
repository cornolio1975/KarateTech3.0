import {beforeEach,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock('../scms',()=>({
 authorizeScms:(request:Request)=>request.headers.get('authorization')==='Bearer test-only'?null:Response.json({success:false},{status:401}),
 receiverDb:()=>({rpc:mocks.rpc}),unavailable:()=>Response.json({success:false},{status:503}),
}));
import {POST} from '@/app/api/integration/scms/athlete-profiles/route';
const body={source_id:'member-a',club_id:'club-a',branch_id:'branch-a',profile:{full_name:'Test Athlete',passport_ic:'ABC001',gender:'Female',dob:'2004-02-29',weight:55,height:165}};
const request=(value:unknown,authorized=true)=>new Request('https://example.test/api/integration/scms/athlete-profiles',{method:'POST',headers:{Authorization:authorized?'Bearer test-only':'Bearer invalid','Content-Type':'application/json'},body:JSON.stringify(value)});
beforeEach(()=>mocks.rpc.mockReset());
it('rejects unauthenticated requests before touching the database',async()=>{expect((await POST(request(body,false))).status).toBe(401);expect(mocks.rpc).not.toHaveBeenCalled();});
it.each([{...body,expected_revision:0},{...body,profile:{...body.profile,dob:'2004-02-30'}},{...body,profile:{...body.profile,weight:-1}},{...body,branch_id:{id:'invalid'}}])('rejects invalid sync requests',async(value)=>{expect((await POST(request(value))).status).toBe(422);expect(mocks.rpc).not.toHaveBeenCalled();});
it('keeps branch metadata separate from the profile RPC and reports conflicts as 409',async()=>{
 mocks.rpc.mockResolvedValue({data:{success:false,status:'CONFLICT',revision:2},error:null});
 const response=await POST(request({...body,expected_revision:1}));expect(response.status).toBe(409);
 expect(mocks.rpc).toHaveBeenCalledWith('kt_sync_athlete_profile',expect.objectContaining({source_id:'member-a',source_club:'club-a',source_branch:'branch-a',expected_revision:1}));
});
