import assert from 'node:assert/strict';
import { test } from 'node:test';
import pg from 'pg';
import { dossier,narrative,review,storyboard } from '../fixtures/editorial';
import { validateArtifact } from '../packages/domain/production';

const w='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000009';
const owner='00000000-0000-4000-9000-000000000001';
const editor='00000000-0000-4000-9000-000000000002';
const viewer='00000000-0000-4000-9000-000000000003';
const outsider='00000000-0000-4000-9000-000000000004';
const driver=new pg.Pool({connectionString:process.env.HYDRA_TEST_DATABASE,connectionTimeoutMillis:4000});
const query=async(sql:string,args:unknown[]=[]) => (await driver.query(sql,args)).rows;
const actor=async(user:string|null,sql:string,args:unknown[]=[])=>{
  const conn=await driver.connect();
  try {
    await conn.query('begin');
    await conn.query(user?'set local role authenticated':'set local role anon');
    if(user) await conn.query("select set_config('request.jwt.claim.sub',$1,true)",[user]);
    const response=await conn.query(sql,args);
    await conn.query('commit');
    return response.rows;
  } catch(error) {await conn.query('rollback'); throw error;}
  finally {conn.release();}
};
const worker=async(sql:string,args:unknown[]=[])=>{
  const conn=await driver.connect();
  try {
    await conn.query('begin');
    await conn.query('set local role hydra_worker');
    const response=await conn.query(sql,args);
    await conn.query('commit');
    return response.rows;
  } catch(error) {await conn.query('rollback');throw error;}
  finally {conn.release();}
};
test('PostgreSQL fresh migrations, isolation, review, scheduling and finance',async t=>{
  try {
    await query('insert into auth.users select unnest($1::uuid[])',[[owner,editor,viewer,outsider]]);
    await query("insert into workspaces(id,name) values($1,'Isolated')",[other]);
    await query("insert into memberships(workspace_id,user_id,role) values($1,$3,'owner'),($1,$4,'editor'),($1,$5,'viewer'),($2,$6,'owner')",[w,other,owner,editor,viewer,outsider]);
    const [{id:topic,channel_id:channel}]=await query("select id,channel_id from topics where code='EF-001'");
    await t.test('seed repeatable, roles, anonymous, cross-workspace, audit append only',async()=>{
      assert.deepEqual((await query('select count(*)::int as count from channels'))[0],{count:2});
      assert.deepEqual((await query('select count(*)::int as count from topics'))[0],{count:50});
      assert.equal((await query('select count(*)::int as count from topics where pilot and state=\'draft\''))[0].count,2);
      assert.equal((await actor(viewer,'select id from topics')).length,50);
      assert.equal((await actor(outsider,'select id from topics where id=$1',[topic])).length,0);
      await assert.rejects(actor(null,'select id from topics'),/permission denied/);
      await assert.rejects(actor(viewer,"insert into channels(workspace_id,slug,name,niche) values($1,'viewer','Name','Niche')",[w]),/row-level security/);
      await assert.rejects(actor(editor,'update topics set workspace_id=$1 where id=$2',[other,topic]),/permission denied/);
      await assert.rejects(actor(outsider,"insert into topics(workspace_id,channel_id,code,title) values($1,$2,'CROSS','Cross')",[other,channel]),/foreign key/);
      await assert.rejects(actor(owner,"delete from audit_events"),/permission denied/);
      await assert.rejects(actor(editor,'select set_operation($1,false,null,null)',[w]),/insufficient_privilege/);
      await assert.rejects(worker('select * from topics'),/permission denied/);
    });
    await t.test('editorial artifact immutability and mandatory material verification',async()=>{
      await actor(editor,"select topic_action($1,$2,'select','')",[w,topic]);
      const save=async(kind:string,body:unknown,prior:string|null)=>{
        const [{id,content_hash}]=await actor(editor,'select * from save_editorial($1,$2,$3,$4,$5,1)',[w,topic,kind,body,prior]);
        return {id,content_hash};
      };
      const approve=(artifact:{id:string;content_hash:string})=>actor(editor,"select approve_editorial($1,$2,$3,'approved','Checked fixture evidence')",[w,artifact.id,artifact.content_hash]);
      const research=await save('research',dossier,null);
      await assert.rejects(save('script',validateArtifact('script',narrative),research.id),/missing_approved_predecessor/);
      await approve(research);
      const script=await save('script',validateArtifact('script',narrative),research.id);
      await approve(script);
      const uncertain=await save('fact_check',{...review,overall_verdict:'uncertain'},script.id);
      await assert.rejects(approve(uncertain),/unresolved_facts/);
      const checked=await save('fact_check',review,script.id);
      await assert.rejects(approve(uncertain),/stale_artifact/);
      await approve(checked);
      const board=await save('storyboard',storyboard,checked.id);
      await approve(board);
      assert.equal((await query('select state from topics where id=$1',[topic]))[0].state,'approved_for_pilot');
      await assert.rejects(actor(editor,"update artifact_versions set content='{}' where id=$1",[board.id]),/permission denied/);
      await actor(editor,"update topics set angle='New editorial brief' where id=$1",[topic]);
      assert.deepEqual((await query('select state,generation from topics where id=$1',[topic]))[0],{state:'selected',generation:2});
      await assert.rejects(approve(board),/stale_artifact/);
    });
    await t.test('atomic claim, cancellation and lease fencing',async()=>{
      const [queued]=await actor(editor,"select * from enqueue_editorial($1,$2,'strategy',null,'strategy-run')",[w,topic]);
      const [same]=await actor(editor,"select * from enqueue_editorial($1,$2,'strategy',null,'strategy-run')",[w,topic]);
      assert.equal(same.id,queued.id);
      assert.equal((await worker('select * from hydra_private.claim() where id is not null')).length,0);
      await actor(owner,"select set_operation($1,false,'openai',true)",[w]);
      await actor(editor,'select pause_job($1,$2,true)',[w,queued.id]);
      assert.equal((await worker('select * from hydra_private.claim() where id is not null')).length,0);
      await actor(editor,'select pause_job($1,$2,false)',[w,queued.id]);
      const [privileged]=await query("select count(*)::int as count from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef");
      assert.equal(privileged.count,0);
      const claims=await Promise.all(Array.from({length:4},()=>worker('select * from hydra_private.claim() where id is not null')));
      const [claimed]=claims.flat();
      assert.equal(claims.flat().length,1);
      await query("update jobs set lease_until=now()-interval '1 sec' where id=$1",[claimed.id]);
      const [recovered]=await worker('select * from hydra_private.claim() where id is not null');
      assert.equal(recovered.id,claimed.id);
      assert.equal(recovered.attempts,2);
      await assert.rejects(worker('select hydra_private.heartbeat($1,$2)',[claimed.id,claimed.lease_token]),/stale_lease/);
      await actor(editor,"select job_action($1,$2,'cancel')",[w,claimed.id]);
      await worker("select hydra_private.finish($1,$2,'succeeded',null,null)",[claimed.id,recovered.lease_token]);
      assert.equal((await query('select status from jobs where id=$1',[claimed.id]))[0].status,'cancelled');
    });
    await t.test('atomic reservation, month boundary, paid kill switch, reconciliation and manual idempotency',async()=>{
      await actor(owner,`select configure_price($1,'{
        "model":"fixture","price_version":"fixture-1","input_usd_per_million":"1.00","output_usd_per_million":"1.00",
        "fx_brl_per_usd":"5.00","source_url":"https://example.com/price","fx_source_url":"https://example.com/rate",
        "effective_at":"2000-01-01T00:00:00Z","expires_at":"2099-01-01T00:00:00Z"
      }')`,[w]);
      const [job]=await actor(owner,"select * from enqueue_openai_check($1,'finance-op')",[w]);
      const [claimed]=await worker('select * from hydra_private.claim() where id is not null');
      assert.equal(claimed.id,job.id);
      const [{date}]=await query("select hydra_private.period(now())::text as date");
      await actor(owner,'select set_budget($1,null,$2,1)',[w,date]);
      await assert.rejects(worker("select * from hydra_private.reserve_openai($1,$2,'fixture',10000,1000)",[job.id,claimed.lease_token]),/budget_exceeded/);
      await actor(owner,'select set_budget($1,null,$2,1000)',[w,date]);
      await actor(owner,'select set_operation($1,true,null,null)',[w]);
      await assert.rejects(worker("select * from hydra_private.reserve_openai($1,$2,'fixture',10000,1000)",[job.id,claimed.lease_token]),/integration_disabled/);
      await actor(owner,'select set_operation($1,false,null,null)',[w]);
      const results=await Promise.allSettled(Array.from({length:2},()=>worker("select * from hydra_private.reserve_openai($1,$2,'fixture',10000,1000)",[job.id,claimed.lease_token])));
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      const [quote]=await query("select reservation_id,amount_cents from cost_ledger where job_id=$1 and kind='reserve'",[job.id]);
      assert.equal(quote.amount_cents,'7');
      await worker("select hydra_private.finish($1,$2,'failed','timeout',null)",[job.id,claimed.lease_token]);
      assert.equal((await query('select error_code from jobs where id=$1',[job.id]))[0].error_code,'reconciliation_required');
      await assert.rejects(actor(owner,"select job_action($1,$2,'retry')",[w,job.id]),/invalid_job_transition/);
      await actor(owner,'select reconcile_cost($1,$2,4)',[w,quote.reservation_id]);
      const actual=(await query('select reserved_cents,spent_cents from budgets where workspace_id=$1 and channel_id is null',[w]))[0];
      assert.deepEqual(actual,{reserved_cents:'0',spent_cents:'4'});
      await actor(owner,"select manual_cost($1,null,10,'Fixture','manual-test')",[w]);
      await actor(owner,"select manual_cost($1,null,10,'Fixture','manual-test')",[w]);
      assert.equal((await query("select count(*)::int count from cost_ledger where kind='manual'"))[0].count,1);
      assert.deepEqual((await query("select hydra_private.period('2026-12-01 02:59:59+00')::text previous_month, hydra_private.period('2026-12-01 03:00+00')::text next_month"))[0],
        {previous_month:'2026-11-01',next_month:'2026-12-01'});
    });
    await t.test('YouTube expiration, purge and atomic quota',async()=>{
      const external='UCaaaaaaaaaaaaaaaaaaaaaa';
      await query(`insert into hydra_private.youtube_cache(workspace_id,resource_type,external_id,payload,fetched_at,expires_at)
        values($1,'channel',$2,'{}',now()-interval '8 days',now()-interval '1 day')`,[w,external]);
      assert.equal((await actor(owner,"select market_data($1,'channel',$2) data",[w,external]))[0].data,null);
      assert.equal((await worker("select hydra_private.signal(gen_random_uuid()) purged"))[0].purged,1);
      assert.equal((await query('select count(*)::int count from hydra_private.youtube_cache'))[0].count,0);
      assert.equal((await query('select hydra_private.reserve_quota(19,0) ok'))[0].ok,true);
      const quotas=await Promise.all(Array.from({length:3},()=>query('select hydra_private.reserve_quota(1,0) ok')));
      assert.equal(quotas.flat().filter(r=>r.ok).length,1);
    });
  } finally {await driver.end();}
});
