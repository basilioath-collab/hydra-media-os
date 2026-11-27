import { z } from 'zod';
import { assessment, channel, importedTopics, score, topic, uuid } from '../../../../../packages/domain/editorial';
import { authClient, HttpError, requireOrigin, session } from '../../../lib/auth';
import { operations } from '../../../lib/operations';
import { failure, jsonBody, result } from '../../../lib/response';

type Context = { params: Promise<{parts:string[]}> };
const pageNumber = z.coerce.number().int().min(0).max(200);
const pageSize = 30;

async function dispatch(request: Request, context: Context) {
  const traceId = crypto.randomUUID();
  try {
    const { parts } = await context.params;
    const [resource,id,action] = parts;
    const method = request.method;
    const query = new URL(request.url).searchParams;
    if (method !== 'GET') requireOrigin(request);
    if (resource === 'auth' && method === 'POST') {
      const db = await authClient();
      if (id === 'logout') {
        await db.auth.signOut({ scope:'local' });
        return Response.json({ok:true});
      }
      if (id === 'confirm') {
        const {token_hash,type}=z.strictObject({token_hash:z.string().regex(/^[A-Za-z0-9_-]{8,150}$/),type:z.enum(['invite','recovery'])}).parse(await jsonBody(request));
        const {error}=await db.auth.verifyOtp({token_hash,type});
        if (error) throw new HttpError(401,'invalid_invite','Convite ou link de recuperação inválido ou expirado.');
        return Response.json({ok:true});
      }
      if (id === 'password') {
        await session(traceId);
        const {password}=z.strictObject({password:z.string().min(12).max(256)}).parse(await jsonBody(request));
        const {error}=await db.auth.updateUser({password});
        if (error) throw new HttpError(422,'password_rejected','O provedor rejeitou a nova senha.');
        return Response.json({ok:true});
      }
      if (id === 'login') {
        const credentials = z.object({email:z.email().max(254),password:z.string().min(1).max(256)}).strict().parse(await jsonBody(request));
        const {error} = await db.auth.signInWithPassword(credentials);
        if (error) throw new HttpError(error.status === 429 ? 429 : 401,'login_failed','Não foi possível entrar.');
        return Response.json({ok:true});
      }
    }
    const ctx = await session(traceId);
    const { db, workspace, role, memberships } = ctx;
    if (resource === 'workspace' && method === 'POST') {
      const {workspace_id} = z.object({workspace_id:uuid}).parse(await jsonBody(request));
      if (!memberships.some(item => item.workspace_id === workspace_id)) throw new HttpError(403,'forbidden','Workspace indisponível.');
      return Response.json({ok:true},{headers:{'Set-Cookie':`hydra_workspace=${workspace_id}; Path=/; HttpOnly; SameSite=Lax${new URL(request.url).protocol==='https:' ? '; Secure' : ''}`}});
    }
    if (method !== 'GET' && role === 'viewer') throw new HttpError(403,'forbidden','Acesso de leitura.');
    if (method !== 'GET' && !result(await db.rpc('consume_mutation',{w:workspace})))
      throw new HttpError(429,'rate_limited','Limite de operações por minuto atingido.');
    const filters = {workspace_id:workspace};
    const reply = (data: unknown, status=200) => Response.json({data,traceId},{status});
    if (method === 'GET' && ['channels','topics','audit','competitors','jobs'].includes(resource) && !action) {
      const table = resource === 'audit' ? 'audit_events' : resource;
      if (id) return reply(result(await db.from(table).select('*').match({...filters,id:uuid.parse(id)}).single()));
      const page = pageNumber.parse(query.get('page') ?? 0);
      let rows = db.from(table).select('*').match(filters).order('created_at',{ascending:false}).order('id').range(page*pageSize,page*pageSize+pageSize-1);
      if (resource === 'topics' && query.has('channel')) rows = rows.eq('channel_id',uuid.parse(query.get('channel')));
      if (resource === 'topics' && query.has('state')) rows = rows.eq('state',z.string().regex(/^[a-z_]{1,30}$/).parse(query.get('state')));
      if (resource === 'channels' && query.has('active')) rows = rows.eq('active',query.get('active')==='true');
      return reply(result(await rows));
    }
    if (resource === 'channels' && method === 'POST' && !id)
      return reply(result(await db.from('channels').insert({...channel.parse(await jsonBody(request)),...filters}).select().single()),201);
    if (resource === 'channels' && method === 'PATCH' && id && !action)
      return reply(result(await db.from('channels').update(channel.partial().parse(await jsonBody(request))).match({...filters,id:uuid.parse(id)}).select().single()));
    if (resource === 'topics' && method === 'POST' && !id)
      return reply(result(await db.from('topics').insert({...topic.parse(await jsonBody(request)),...filters}).select().single()),201);
    if (resource === 'topics' && method === 'POST' && id === 'import') {
      const input = z.object({channel_id:uuid,csv:z.string().min(1).max(100000)}).strict().parse(await jsonBody(request));
      let rows;
      try { rows = importedTopics(input.csv,input.channel_id); }
      catch { throw new HttpError(422,'invalid_csv','CSV inválido. Confira colunas, valores e códigos repetidos.'); }
      return reply(result(await db.from('topics').upsert(rows.map(row=>({...row,...filters,origin:'csv'})),{onConflict:'workspace_id,code',ignoreDuplicates:true}).select('id,code')),201);
    }
    if (resource === 'topics' && method === 'PATCH' && id && !action)
      return reply(result(await db.from('topics').update(topic.omit({channel_id:true,code:true}).partial().parse(await jsonBody(request))).match({...filters,id:uuid.parse(id)}).select().single()));
    if (resource === 'topics' && method === 'POST' && action === 'assessments') {
      const input = assessment.parse(await jsonBody(request));
      return reply(result(await db.from('editorial_assessments').insert({...input,...filters,topic_id:uuid.parse(id),rubric_version:1,total:score(input.manual_scores)}).select().single()),201);
    }
    const response=await operations(request,parts,ctx,traceId);
    if (response) return response;
    throw new HttpError(404,'not_found','Rota indisponível.');
  } catch (error) { return failure(error,traceId); }
}
export const GET = dispatch;
export const POST = dispatch;
export const PATCH = dispatch;
