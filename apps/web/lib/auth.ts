import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export async function authClient(traceId?:string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new HttpError(503,'not_configured','Supabase não configurado.');
  const jar = await cookies();
  return createServerClient(url,key,{global:{headers:traceId?{'x-hydra-trace':traceId}:{}},cookies:{
    getAll: () => jar.getAll(),
    setAll: values => {
      for (const {name,value,options} of values) {
        try { jar.set(name,value,{...options,httpOnly:true,secure:process.env.HYDRA_WEB_ORIGIN?.startsWith('https://')||options.secure,sameSite:'lax'}); }
        catch { /* Server components cannot write cookies. The proxy handles refresh. */ }
      }
    },
  }});
}
export async function session(traceId?:string) {
  const db = await authClient(traceId);
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) throw new HttpError(401,'unauthenticated','Entre para continuar.');
  const { data: memberships, error: membershipError } = await db.from('memberships').select('workspace_id,role').order('created_at').limit(100);
  if (membershipError) throw new HttpError(503,'membership_unavailable','A associação não pôde ser consultada.');
  const preferred = (await cookies()).get('hydra_workspace')?.value;
  const membership = memberships.find(item => item.workspace_id === preferred) ?? memberships[0];
  if (!membership) throw new HttpError(403,'not_member','A conta não tem acesso a um workspace.');
  return { db, workspace: String(membership.workspace_id), role: String(membership.role), memberships };
}

export function requireOrigin(request: Request) {
  const expected = process.env.HYDRA_WEB_ORIGIN || new URL(request.url).origin;
  if (request.headers.get('origin') !== expected || request.headers.get('sec-fetch-site') === 'cross-site')
    throw new HttpError(403,'invalid_origin','Origem inválida.');
}
