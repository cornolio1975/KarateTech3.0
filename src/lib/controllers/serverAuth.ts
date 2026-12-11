import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createClient as createSsrClient } from '@/utils/supabase/server';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const BOUT_ID_RE = /^[A-Za-z0-9._:-]{1,160}$/;

export interface AuthorizedOperator {
  userId: string;
  email: string;
  role: 'Superadmin' | 'Admin' | 'Co-Admin';
  assignedTatami?: string | null;
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now >= entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

export function getServiceSupabase(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Server Supabase configuration is missing.');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function authorizeWirelessOperator(
  request: Request,
  opts?: { tournamentId?: string | null; tatamiId?: string | null; requireAdmin?: boolean }
): Promise<{ operator: AuthorizedOperator; serviceDb: SupabaseClient } | { error: NextResponse }> {
  let serviceDb: SupabaseClient;
  try {
    serviceDb = getServiceSupabase();
  } catch {
    return {
      error: NextResponse.json({ success: false, error: 'Wireless scoring service is not configured.' }, { status: 503 }),
    };
  }

  let user: { id: string; email?: string } | null = null;
  const authHeader = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (authHeader) {
    const { data } = await serviceDb.auth.getUser(authHeader);
    if (data?.user) user = { id: data.user.id, email: data.user.email };
  } else {
    try {
      const cookieStore = await cookies();
      const ssr = createSsrClient(cookieStore);
      const { data } = await ssr.auth.getUser();
      if (data?.user) user = { id: data.user.id, email: data.user.email };
    } catch {
      user = null;
    }
  }

  if (!user || !user.email) {
    return {
      error: NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 }),
    };
  }

  const email = user.email.toLowerCase();
  const { data: sysUser, error: sysErr } = await serviceDb
    .from('system_users')
    .select('email, role, status')
    .eq('email', email)
    .maybeSingle();

  if (sysErr || !sysUser || sysUser.status !== 'Active') {
    return {
      error: NextResponse.json({ success: false, error: 'Account is not active for wireless scoring.' }, { status: 403 }),
    };
  }

  const role = sysUser.role as string;
  if (!['Superadmin', 'Admin', 'Co-Admin'].includes(role)) {
    return {
      error: NextResponse.json({ success: false, error: 'Insufficient role privileges.' }, { status: 403 }),
    };
  }

  if (opts?.requireAdmin && role === 'Co-Admin') {
    return {
      error: NextResponse.json({ success: false, error: 'Administrator privileges required.' }, { status: 403 }),
    };
  }

  // Co-Admin (Tatami Operator) isolation checks
  if (role === 'Co-Admin') {
    if (opts?.tournamentId) {
      const { data: assignments } = await serviceDb
        .from('karate_tournament_assignments')
        .select('tournament_id, permission_scope, status')
        .eq('user_email', email)
        .eq('status', 'active');

      if (assignments && assignments.length > 0) {
        const match = assignments.find(a => a.tournament_id === opts.tournamentId);
        if (!match || match.permission_scope === 'read-only') {
          return {
            error: NextResponse.json({ success: false, error: 'Not authorized for this tournament.' }, { status: 403 }),
          };
        }
      }
    }

    const tatamiMatch = email.match(/^tatami[_-]?(\d+)@/i);
    if (tatamiMatch && opts?.tatamiId && tatamiMatch[1] !== String(opts.tatamiId)) {
      return {
        error: NextResponse.json(
          { success: false, error: `Operator is assigned to Tatami ${tatamiMatch[1]}, not Tatami ${opts.tatamiId}.` },
          { status: 403 }
        ),
      };
    }
  }

  return {
    operator: {
      userId: user.id,
      email,
      role: role as AuthorizedOperator['role'],
    },
    serviceDb,
  };
}
