import {expect,test,type Page} from '@playwright/test';
import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {dossier,narrative,review,storyboard} from '../../fixtures/editorial';

const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
const adminKey=process.env.HYDRA_E2E_ADMIN;
const password=process.env.HYDRA_E2E_PASSWORD;
const database=process.env.HYDRA_E2E_DATABASE;
if(!url||!adminKey||!password||!database||new URL(url).hostname!=='127.0.0.1'||new URL(database).hostname!=='127.0.0.1')
  throw new Error('Use the isolated local E2E harness.');
const db=new pg.Pool({connectionString:database});
const admin=createClient(url,adminKey,{auth:{persistSession:false}});
const workspace=randomUUID();
const fixtureEmail='operator-'+workspace.slice(0,8)+'@example.com';
const outsiderEmail='outsider-'+workspace.slice(0,8)+'@example.com';
let operator:string;

test.beforeAll(async()=>{
  const member=await admin.auth.admin.createUser({email:fixtureEmail,password,email_confirm:true});
  const outsider=await admin.auth.admin.createUser({email:outsiderEmail,password,email_confirm:true});
  if(member.error||outsider.error||!member.data.user) throw new Error('Local Auth fixture creation failed');
  operator=member.data.user.id;
  const client=createClient(url,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,{auth:{persistSession:false}});
  const login=await client.auth.signInWithPassword({email:fixtureEmail,password});
  if(login.error) throw new Error('Local Auth smoke failed: '+login.error.code);
  const membership=await client.from('memberships').select('workspace_id,role').order('created_at').limit(100);
  if(membership.error) throw new Error('Local REST smoke failed: '+membership.error.code+' '+membership.error.message);

  await db.query("insert into workspaces(id,name) values($1,'Workspace sintético de teste')",[workspace]);
  await db.query("insert into memberships(workspace_id,user_id,role) values($1,$2,'owner')",[workspace,operator]);
});
test.afterAll(async()=>{await db.end();});
async function login(page:Page,email=fixtureEmail) {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password!);
  await page.getByRole('button',{name:'Entrar'}).click();
  await expect(page).toHaveURL(/dashboard/);
}
async function mutation(page:Page,path:string,body:unknown,method='POST') {
  return page.evaluate(async({path,body,method})=>{
    const response=await fetch(path,{method,headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:JSON.stringify(body)});
    return {status:response.status,json:await response.json()};
  },{path,body,method});
}
test('private login redirects, nonmember is denied, logout clears access',async({page,request})=>{
  const registered=await request.post(url+'/auth/v1/signup',{headers:{apikey:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!},
    data:{email:'disabled-signup-'+workspace.slice(0,8)+'@example.com',password}});
  expect([400,422]).toContain(registered.status());
  const signupError=await registered.json();
  expect(signupError.error_code??signupError.code).toBe('signup_disabled');
  const cross=await request.post('/api/auth/login',{data:{email:fixtureEmail,password},headers:{Origin:'https://example.com'}});
  expect(cross.status()).toBe(403);
  await page.goto('/topics');
  await expect(page).toHaveURL(/login/);
  await login(page,outsiderEmail);
  await expect(page.getByRole('heading',{name:'Acesso pendente'})).toBeVisible();
  await page.getByRole('button',{name:'Sair'}).click();
  await expect(page).toHaveURL(/login/);
});
test('operator CRUD, durable search fixture, manual approval, pause and responsive layout',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await login(page);
  await expect(page.getByRole('heading',{name:'Painel'})).toBeVisible();
  expect((await page.request.get('/api/channels/00000000-0000-4000-8000-000000000002')).status()).toBe(404);
  expect((await page.request.get('/dashboard')).headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  await page.getByRole('link',{name:'Canais'}).click();
  await page.getByText('Novo canal',{exact:true}).click();
  await page.getByLabel('Nome',{exact:true}).fill('Canal sintético');
  await page.getByLabel('Identificador',{exact:true}).fill('fixture-channel');
  await page.getByLabel('Segmento',{exact:true}).fill('Testes');
  await page.getByRole('button',{name:'Criar canal'}).click();
  await expect(page.getByRole('link',{name:'Canal sintético'})).toBeVisible();
  const [{id:channel}]=(await db.query('select id from channels where workspace_id=$1',[workspace])).rows;
  const topic=await mutation(page,'/api/topics',{channel_id:channel,code:'FIXTURE-PILOT',title:'Synthetic pilot'});
  expect(topic.status).toBe(201);
  const id=topic.json.data.id;
  const base='/api/topics/'+id;
  expect((await mutation(page,base+'/transition',{command:'select'})).status).toBe(200);
  let predecessor=null;
  for(const [kind,content] of [['research',dossier],['script',narrative],['fact_check',review],['storyboard',storyboard]] as const) {
    const artifact=await mutation(page,base+'/artifacts',{kind,content,predecessor,generation:1});
    expect(artifact.status,JSON.stringify(artifact.json)).toBe(201);
    const {id,content_hash:hash}=artifact.json.data;
    const approval=await mutation(page,'/api/artifacts/'+id+'/approve',{hash,decision:'approved',reason:'Fixture only'});
    expect(approval.status,JSON.stringify(approval.json)).toBe(200);
    predecessor=id;
  }
  await page.goto('/production/'+id);
  await expect(page.getByRole('heading',{name:'Synthetic pilot'})).toBeVisible();
  await expect(page.getByText(/Prioridade.*approved_for_pilot|approved_for_pilot.*Prioridade/)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const search=await mutation(page,'/api/market/search',{q:'Synthetic search'});
  expect(search.status).toBe(202);
  const run=search.json.data.entity_id;
  const cache={items:[{id:'UCaaaaaaaaaaaaaaaaaaaaaa',title:'FIXTURE · Canal sintético',url:'https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa'}]};
  await db.query("update market_runs set state='complete' where id=$1",[run]);
  await db.query("insert into hydra_private.youtube_cache(workspace_id,resource_type,external_id,payload,expires_at) values($1,'search',$2,$3,now()+interval '1 hour')",[workspace,run,cache]);
  await page.goto('/market?run='+run);
  await expect(page.getByRole('link',{name:'FIXTURE · Canal sintético'})).toBeVisible();
  expect((await mutation(page,'/api/settings',{paused:false},'PATCH')).status).toBe(200);
  await page.goto('/settings');
  await expect(page.getByRole('heading',{name:'Operações habilitadas'})).toBeVisible();
  page.once('dialog',dialog=>void dialog.accept());
  await page.getByRole('button',{name:'Pausar fila'}).click();
  await expect(page.getByRole('heading',{name:'Operações pausadas'})).toBeVisible();
  const bundle=await page.request.get(base+'/export');
  expect(bundle.status()).toBe(200);
  const data=await bundle.json();
  expect(data.artifacts).toHaveLength(4);
  expect(data.topic.state).toBe('approved_for_pilot');
  expect(JSON.stringify(data)).not.toContain('FIXTURE · Canal sintético');
  const markdown=await page.request.get(base+'/export?format=md');
  expect(markdown.headers()['content-type']).toMatch(/text\/markdown/);
  expect(await markdown.text()).toContain('## storyboard');

});

test('isolated worker claims a persisted request and blocks missing credentials',async({page})=>{
  await login(page);
  const queued=await mutation(page,'/api/market/search',{q:'Fixture for offline worker'});
  expect(queued.status).toBe(202);
  const job=queued.json.data.id;
  expect((await mutation(page,'/api/settings',{paused:false},'PATCH')).status).toBe(200);
  const workerUrl=new URL(database!);
  workerUrl.username='hydra_e2e_worker';
  const child=spawn(process.execPath,['.build/hydra-worker.cjs'],{stdio:'ignore',env:{
    ...process.env,DATABASE_URL:workerUrl.toString(),HYDRA_ENABLE_YOUTUBE:'false',HYDRA_ENABLE_PAID_CALLS:'false',
    HYDRA_WORKER_HEARTBEAT_FILE:'/tmp/hydra-e2e-worker-'+workspace,
  }});
  const stopped=once(child,'exit');
  try {
    await expect.poll(async()=>{
      const {rows}=await db.query('select status,error_code from jobs where id=$1',[job]);
      return rows[0];
    },{timeout:15_000}).toEqual({status:'blocked_config',error_code:'youtube_disabled'});
    const {rows}=await db.query('select count(*)::int as count from cost_ledger where workspace_id=$1',[workspace]);
    expect(rows[0].count).toBe(0);
  } finally {
    child.kill('SIGTERM');
    expect((await stopped)[0]).toBe(0);
  }
});

test('admin-issued invitation associates a member and allows password setup',async({page})=>{
  const email='invited-'+workspace.slice(0,8)+'@example.com';
  const invitation=await admin.auth.admin.generateLink({type:'invite',email});
  if(invitation.error||!invitation.data.user||!invitation.data.properties.hashed_token)
    throw new Error('Local invite generation failed.');
  await db.query("insert into memberships(workspace_id,user_id,role) values($1,$2,'editor')",[workspace,invitation.data.user.id]);
  const parameters=new URLSearchParams({type:'invite',token_hash:invitation.data.properties.hashed_token});
  await page.goto('/set-password?'+parameters);
  await page.getByRole('button',{name:'Confirmar',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Definir senha'})).toBeVisible();
  await page.getByLabel('Nova senha').fill(password!);
  await page.getByRole('button',{name:'Salvar senha'}).click();
  await expect(page.getByRole('heading',{name:'Painel'})).toBeVisible();
  await page.getByRole('button',{name:'Sair'}).click();
  await expect(page).toHaveURL(/login/);
  await login(page,email);
  await expect(page.getByRole('heading',{name:'Painel'})).toBeVisible();
});
