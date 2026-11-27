import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { WorkerDb,type Job } from '../../packages/db/worker';
import { agent, searchInput } from '../../packages/domain/production';
import { OpenAIText,textRequest } from '../../packages/integrations/openai';
import { YouTube,ProviderError } from '../../packages/integrations/youtube';

const workerId=randomUUID();
let stopping=false;
const connection=process.env.DATABASE_URL;
if (!connection) {
  console.error('DATABASE_URL do worker ausente');
  process.exit(1);
}
const db=new WorkerDb(connection);
const youtubeKey=process.env.HYDRA_ENABLE_YOUTUBE==='true' ? process.env.YOUTUBE_API_KEY : undefined;
const openaiKey=process.env.HYDRA_ENABLE_PAID_CALLS==='true' ? process.env.OPENAI_API_KEY : undefined;
const model=process.env.OPENAI_MODEL;

function log(event:string,job?:Job,code?:string) {
  console.log(JSON.stringify({event,traceId:job?.trace_id,kind:job?.kind,code}));
}
function classify(error:unknown) {
  if (error instanceof ProviderError) {
    if (error.uncertain) return ['failed','reconciliation_required'];
    if (error.code.endsWith('_disabled')) return ['blocked_config',error.code];
    return [error.retryable?'retry_wait':'failed',error.code];
  }
  if (error instanceof z.ZodError) return ['failed','invalid_job_input'];
  const code=error instanceof Error ? error.message : '';
  if (['budget_exceeded','pilot_budget_exceeded'].includes(code)) return ['blocked_budget',code];
  if (['integration_disabled','price_missing','prompt_missing'].includes(code)) return ['blocked_config',code];
  if (['stale_input','missing_approved_predecessor','unknown_claim','invalid_topic_transition'].includes(code)) return ['blocked_review',code];
  if (['cancelled','page_expired','youtube_quota_local'].includes(code)) return [code==='cancelled'?'cancelled':'failed',code];
  return ['failed','processing_error'];
}
async function market(job:Job) {
  if (!youtubeKey) throw new ProviderError('youtube_disabled');
  const client=new YouTube(youtubeKey);
  const token=[job.id,job.lease_token];
  const context=await db.run<{identifier?:string;token?:string;cached?:Record<string,unknown>}>('market_context',token);
  const quota=async(searches:number,units:number)=>{
    if (stopping) throw new ProviderError('worker_shutdown',true);
    await db.run('youtube_call',[...token,searches,units]);
  };
  if (job.kind==='market_search') {
    const {previous_run,q,regionCode,relevanceLanguage}=searchInput.parse(job.input);
    if (!context.cached) await quota(1,0);
    const data=context.cached ?? await client.search({q,regionCode,relevanceLanguage,pageToken:context.token ?? undefined});
    await db.run('finish_market',[...token,{...data,definition:{q,regionCode,relevanceLanguage},isContinuation:!!previous_run}]);
  } else if (job.kind==='youtube_check') {
    await quota(0,1);
    await client.resolve('UCBR8-60-B28hp2BmDPdntcQ');
    await db.run('finish_market',[...token,{}]);
  } else {
    if (!context.identifier) throw new ProviderError('competitor_missing');
    await quota(0,1);
    const channel=await client.resolve(context.identifier);
    if (channel.playlist) await quota(0,1);
    const uploads=channel.playlist ? await client.uploads(channel.playlist,()=>quota(0,1)) : [];
    await db.run('finish_market',[...token,{channel,uploads}]);
  }
}
async function editorial(job:Job) {
  if (!openaiKey || !model) throw new ProviderError('openai_disabled');
  const token=[job.id,job.lease_token];
  const kind=job.kind==='openai_check'?'openai_check':agent.parse(job.kind);
  const context=kind==='openai_check' ? {prompt:'Return ok=true.',input:{check:true},promptId:null}
    : await db.run<{prompt:string;input:unknown;promptId:string}>('artifact_context',token);
  const request=textRequest(kind,context.prompt,context.input);
  if (request.inputCeiling>200000) throw new ProviderError('input_budget_too_large');
  if (stopping) throw new ProviderError('worker_shutdown',true);
  const provider=new OpenAIText(openaiKey);
  const reservation=await db.run<string>('reserve_openai',[...token,model,request.inputCeiling,request.maxOutput]);
  if (!reservation) throw new ProviderError('invalid_reservation',false,true);
  const output=await provider.execute(kind,model,request,async(input,output,requestId)=>{
    await db.run('settle_openai',[...token,reservation,input,output,requestId]);
  });
  if (kind==='openai_check') {
    if (!('ok' in output) || !output.ok) throw new ProviderError('openai_check_failed');
    await db.run('finish_market',[...token,{}]);
    return;
  }
  await db.run('finish_artifact',[...token,output,context.promptId,model]);
}
async function processJob(job:Job) {
  const heartbeat=setInterval(()=>{
    void db.run('heartbeat',[job.id,job.lease_token]).catch(()=>log('heartbeat_failed',job));
  },15_000);
  try {
    if (['market_search','competitor_refresh','youtube_check'].includes(job.kind)) await market(job);
    else await editorial(job);
    log('job_processed',job);
  } catch(error) {
    const [status,code]=classify(error);
    try {await db.run('finish',[job.id,job.lease_token,status,code,null]);}
    catch {log('finish_rejected',job);}
    log('job_outcome',job,code);
  } finally {clearInterval(heartbeat);}
}
process.on('SIGTERM',()=>{stopping=true;});
process.on('SIGINT',()=>{stopping=true;});

async function main() {
  let nextSignal=0;
  let backoff=500;
  try {
    while (!stopping) {
      try {
        if (Date.now()>=nextSignal) {
          const purged=await db.run<number>('signal',[workerId]);
          await db.run('housekeep',[]);
          await writeFile(process.env.HYDRA_WORKER_HEARTBEAT_FILE||'/tmp/hydra-worker-heartbeat','ok',{mode:0o600});
          nextSignal=Date.now()+30_000;
          if (purged) log('youtube_cache_purged',undefined,String(purged));
        }
        const job=await db.claim();
        if (job) {backoff=500; await processJob(job); continue;}
      } catch {log('worker_poll_failed');}
      await delay(backoff);
      backoff=Math.min(5000,backoff*2);
    }
  } finally {await db.close();}
}
void main();
