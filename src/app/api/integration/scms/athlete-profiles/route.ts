import { NextResponse } from 'next/server';
import { authorizeScms, receiverDb, unavailable } from '@/lib/integrations/scms';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  const denied = authorizeScms(request);
  if (denied) return denied;
  try {
    const body = await request.json();
    if (typeof body.source_id !== 'string' || !body.source_id.trim() || body.source_id.length > 150 ||
      typeof body.club_id !== 'string' || !body.club_id.trim() || body.club_id.length > 150 ||
      (body.branch_id != null && (typeof body.branch_id !== 'string' || body.branch_id.length > 150)) ||
      (body.expected_revision != null && (!Number.isSafeInteger(body.expected_revision) || body.expected_revision < 1)) ||
      !body.profile || typeof body.profile !== 'object' || Array.isArray(body.profile)) {
      return NextResponse.json({ success: false, error: 'Invalid profile synchronization request.' }, { status: 422 });
    }
    const p = body.profile;
    if (typeof p.full_name !== 'string' || !p.full_name.trim() || p.full_name.length > 200 ||
      typeof p.passport_ic !== 'string' || p.passport_ic.length > 50 ||
      !/^[A-Za-z0-9 -]+$/.test(p.passport_ic) || !['Male','Female'].includes(p.gender) ||
      typeof p.dob !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.dob) ||
      !Number.isFinite(Date.parse(p.dob)) || new Date(p.dob).toISOString().slice(0,10) !== p.dob || new Date(p.dob) > new Date()) {
      return NextResponse.json({ success: false, error: 'A valid athlete identity, name, gender and birth date are required.' }, { status: 422 });
    }
    for (const field of ['weight','height']) {
      if (p[field] != null && (typeof p[field] !== 'number' || !Number.isFinite(p[field]) || p[field] <= 0 || p[field] >= 1000)) {
        return NextResponse.json({ success: false, error: `Invalid ${field}.` }, { status: 422 });
      }
    }
    for (const field of ['email','phone','emergency_contact_name','emergency_contact_phone','photo_url','address']) {
      if (p[field] != null && (typeof p[field] !== 'string' || p[field].length > (field==='photo_url'?500:field==='address'?1000:150))) {
        return NextResponse.json({ success: false, error: `Invalid ${field}.` }, { status: 422 });
      }
    }
    if(p.nationality_code!=null && !/^[A-Z]{3}$/.test(p.nationality_code))return NextResponse.json({success:false,error:'Invalid nationality code.'},{status:422});
    const { data, error } = await receiverDb().rpc('kt_sync_athlete_profile', {
      source_id: body.source_id, source_club: body.club_id, source_branch: body.branch_id || null,
      profile: p, expected_revision: body.expected_revision ?? null,
    });
    if (error) return unavailable();
    return NextResponse.json(data, { status: data?.success ? 200 : 409 });
  } catch { return unavailable(); }
}
