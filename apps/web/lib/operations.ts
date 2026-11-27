import { z } from 'zod';
import { uuid } from '../../../packages/domain/editorial';
import { agent, competitorInput, searchInput, validateArtifact } from '../../../packages/domain/production';
import { session, HttpError } from './auth';
import { jsonBody, result } from './response';

const cents=z.number().int().min(0).max(100_000_000);
const decimal=z.string().regex(/^\d{1,10}(\.\d{1,8})?$/);
const source=z.url().max(1000).refine(value=>{
  const url=new URL(value);
  return url.protocol==='https:' && !url.username && !url.password && !url.search && !url.hash;
});
const price=z.strictObject({
  model:z.string().min(1).max(100),price_version:z.string().min(1).max(100),
  input_usd_per_million:decimal,output_usd_per_million:decimal,fx_brl_per_usd:decimal,
  source_url:source,fx_source_url:source,effective_at:z.iso.datetime({offset:true}),expires_at:z.iso.datetime({offset:true}),
});

export async function operations(request:Request,parts:string[],ctx:Awaited<ReturnType<typeof session>>,traceId:string) {
  const {db,workspace,role}=ctx;
  const [resource,id,action]=parts;
  const method=request.method;
  const w=workspace;
  const reply=(data:unknown,status=200)=>Response.json({data,traceId},{status});
  const key=()=>z.string().regex(/^[A-Za-z0-9:_-]{8,100}$/).parse(request.headers.get('Idempotency-Key'));
  const byWorkspace={workspace_id:w};
  if (resource==='market' && id==='search' && method==='POST') {
    const input=searchInput.parse(await jsonBody(request));
    return reply(result(await db.rpc('enqueue_market',{w,k:'market_search',e:input.previous_run??null,body:input,op_key:key()})),202);
  }
  if (resource==='market' && id==='runs' && action && method==='GET') {
    const run=result(await db.from('market_runs').select('*').match({...byWorkspace,id:uuid.parse(action)}).single());
    const cache=result(await db.rpc('market_data',{w,resource:'search',external:action}));
    return reply({run,cache});
  }
  if (resource==='competitors' && method==='POST' && (!id || action==='refresh')) {
    const input=id?{}:competitorInput.parse(await jsonBody(request));
    return reply(result(await db.rpc('enqueue_market',{w,k:'competitor_refresh',e:id?uuid.parse(id):null,body:input,op_key:key()})),202);
  }
  if (resource==='competitors' && id && action==='data' && method==='GET') {
    const row=result(await db.from('competitors').select('channel_external_id').match({...byWorkspace,id:uuid.parse(id)}).single());
    const external=(row as {channel_external_id:string}|null)?.channel_external_id;
    return reply({
      channel:result(await db.rpc('market_data',{w,resource:'channel',external})),
      uploads:result(await db.rpc('market_data',{w,resource:'uploads',external})),
    });
  }
  if (resource==='topics' && id && action==='transition' && method==='POST') {
    const input=z.strictObject({command:z.enum(['select','archive','reject','block','reopen']),reason:z.string().max(500).default('')}).parse(await jsonBody(request));
    return reply(result(await db.rpc('topic_action',{w,e:uuid.parse(id),command:input.command,why:input.reason})));
  }
  if (resource==='topics' && id && action==='jobs' && method==='POST') {
    const input=z.strictObject({kind:agent,inputVersion:uuid.nullable().default(null),confirm:z.literal(true)}).parse(await jsonBody(request));
    return reply(result(await db.rpc('enqueue_editorial',{w,e:uuid.parse(id),k:input.kind,prior:input.inputVersion,op_key:key()})),202);
  }
  if (resource==='topics' && id && action==='artifacts' && method==='POST') {
    const input=z.strictObject({kind:agent,content:z.unknown(),predecessor:uuid.nullable().default(null),generation:z.number().int().min(1)}).parse(await jsonBody(request));
    let body;
    try {body=validateArtifact(input.kind,input.content);}
    catch (error) {
      if (error instanceof z.ZodError) throw error;
      throw new HttpError(422,'invalid_artifact','Vínculos de evidência ou timeline inválidos.');
    }
    return reply(result(await db.rpc('save_editorial',{w,e:uuid.parse(id),k:input.kind,body,prior:input.predecessor,expected_generation:input.generation})),201);
  }
  if (resource==='artifacts' && id && action==='approve' && method==='POST') {
    const input=z.strictObject({hash:z.string().regex(/^[a-f0-9]{64}$/),decision:z.enum(['approved','rejected']),reason:z.string().trim().min(1).max(1000)}).parse(await jsonBody(request));
    return reply(result(await db.rpc('approve_editorial',{w,aid:uuid.parse(id),expected_hash:input.hash,selected_decision:input.decision,why:input.reason})));
  }
  if (resource==='topics' && id && ['artifacts','export'].includes(action) && method==='GET') {
    const topicId=uuid.parse(id);
    const topic=result(await db.from('topics').select('*').match({...byWorkspace,id:topicId}).single()) as {title:string;angle:string}|null;
    const artifacts=result(await db.from('artifact_versions').select('id,kind,version,generation,predecessor_id,content,content_hash,model,prompt_version_id,created_at,approvals(artifact_hash,decision,reason,created_at)').match({...byWorkspace,topic_id:topicId}).order('version',{ascending:false}).limit(200));
    const assessments=result(await db.from('editorial_assessments').select('rubric_version,manual_scores,justifications,total,created_at').match({...byWorkspace,topic_id:topicId}).order('created_at',{ascending:false}).limit(50));
    if (action==='artifacts') return reply({topic,artifacts,assessments});
    const costs=result(await db.from('cost_ledger').select('kind,amount_cents,certainty,provider,price_version,period_start,created_at').match({...byWorkspace,topic_id:topicId}).limit(500));
    const bundle={topic,artifacts,assessments,costs};
    if (new URL(request.url).searchParams.get('format')==='md') {
      const escapedHeading=String(topic?.title ?? 'Pauta').replace(/[\r\n]/g,' ').replace(/[<>&]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]??c));
      const block=(value:unknown)=>'```json\n'+JSON.stringify(value,null,2)+'\n```\n';
      const markdown='# '+escapedHeading+'\n\n## Brief editorial\n\n'+block(topic?.angle??'')+
        (artifacts??[]).map(a=>'\n## '+a.kind+' · v'+a.version+'\n\n'+block(a)).join('')+
        '\n## Avaliações editoriais\n\n'+block(assessments)+
        '\n## Custos em centavos BRL\n\n'+block(costs);
      return new Response(markdown,{headers:{'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':'attachment; filename="hydra-editorial.md"'}});
    }
    return Response.json(bundle,{headers:{'Content-Disposition':'attachment; filename="hydra-editorial.json"'}});
  }
  if (resource==='jobs' && id && ['pause','resume'].includes(action) && method==='POST')
    return reply(result(await db.rpc('pause_job',{w,j:uuid.parse(id),pause:action==='pause'})));
  if (resource==='jobs' && id && ['cancel','retry'].includes(action) && method==='POST')
    return reply(result(await db.rpc('job_action',{w,j:uuid.parse(id),requested:action})));
  if (resource==='finance' && method==='GET' && !id) {
    const budgets=result(await db.from('budgets').select('*').match(byWorkspace).order('period_start',{ascending:false}).limit(60));
    const ledger=result(await db.from('cost_ledger').select('*').match(byWorkspace).order('created_at',{ascending:false}).limit(100));
    return reply({budgets,ledger});
  }
  if (resource==='finance' && method==='POST' && id==='manual-cost') {
    const input=z.strictObject({amount_cents:cents,provider:z.string().trim().min(1).max(100),channel_id:uuid.nullable().default(null)}).parse(await jsonBody(request));
    return reply(result(await db.rpc('manual_cost',{w,c:input.channel_id,amount:input.amount_cents,label:input.provider,op_key:key()})),201);
  }
  if (resource==='finance' && method==='POST' && id==='reconcile') {
    const input=z.strictObject({reservation:uuid,amount_cents:cents}).parse(await jsonBody(request));
    return reply(result(await db.rpc('reconcile_cost',{w,r:input.reservation,amount:input.amount_cents})));
  }
  if (resource==='finance' && method==='POST' && id==='budget') {
    const input=z.strictObject({period:z.iso.date(),cap_cents:cents,channel_id:uuid.nullable().default(null)}).parse(await jsonBody(request));
    return reply(result(await db.rpc('set_budget',{w,c:input.channel_id,period:input.period,cap:input.cap_cents})));
  }
  if (resource==='settings' && method==='PATCH' && !id) {
    const input=z.strictObject({paused:z.boolean().optional(),provider:z.enum(['youtube','openai']).optional(),enabled:z.boolean().optional()})
      .refine(o=>o.provider===undefined ? o.paused!==undefined && o.enabled===undefined : o.enabled!==undefined).parse(await jsonBody(request));
    return reply(result(await db.rpc('set_operation',{w,paused:input.paused??null,selected_provider:input.provider??null,selected_enabled:input.enabled??null})));
  }
  if (resource==='settings' && method==='POST' && id==='price')
    return reply(result(await db.rpc('configure_price',{w,body:price.parse(await jsonBody(request))})),201);
  if (resource==='integrations' && id && action==='check' && method==='POST') {
    if (role!=='owner') throw new HttpError(403,'forbidden','Apenas o responsável pode testar integrações.');
    if (id==='youtube') return reply(result(await db.rpc('enqueue_market',{w,k:'youtube_check',e:null,body:{},op_key:key()})),202);
    if (id==='openai') {
      z.strictObject({confirm:z.literal(true)}).parse(await jsonBody(request));
      return reply(result(await db.rpc('enqueue_openai_check',{w,op_key:key()})),202);
    }
  }
}
