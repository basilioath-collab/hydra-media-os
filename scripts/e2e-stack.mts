import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {createServer,request as upstream} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';

const suffix=randomUUID().slice(0,8);
const network='hydra-e2e-'+suffix;
const db=network+'-db';
const auth=network+'-auth';
const rest=network+'-rest';
const jwtSecret=randomBytes(36).toString('hex');
const e2ePassword=randomBytes(25).toString('hex');
const encode=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(role:string) {
  const sign=encode({alg:'HS256',typ:'JWT'})+'.'+encode({role,iss:'supabase',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600});
  return sign+'.'+createHmac('sha256',jwtSecret).update(sign).digest('base64url');
}
function docker(args:string[],environment:Record<string,string>={},input?:string) {
  return execFileSync('docker',args,{encoding:'utf8',input,env:{...process.env,...environment},stdio:['pipe','pipe','pipe']}).trim();
}
async function ready(probe:()=>Promise<boolean>,label:string) {
  for(let attempt=0;attempt<60;attempt++) {
    if (await probe().catch(()=>false)) return;
    await delay(1000);
  }
  throw new Error(label+' did not become ready');
}
const port=(container:string,p:number)=>Number(docker(['port',container,p+'/tcp']).match(/:(\d+)$/)?.[1]);
const psql=(sql:string)=>docker(['exec','-i',db,'psql','-U','postgres','-v','ON_ERROR_STOP=1'],{},sql);
const base=['run','--rm','-d','--network',network];
const gateway=createServer((req,res)=>{
  const path=req.url??'/';
  const isAuth=path.startsWith('/auth/v1/');
  const isRest=path.startsWith('/rest/v1/');
  if (!isAuth&&!isRest) {res.writeHead(404).end();return;}
  const headers={...req.headers};
  // Kong supplies the anon role for callers with the local publishable/anon key.
  if (!headers.authorization && typeof headers.apikey==='string') headers.authorization='Bearer '+headers.apikey;
  const proxy=upstream(`http://127.0.0.1:${isAuth?authPort:restPort}/${path.split('/').slice(3).join('/')}`,
    {method:req.method,headers},response=>{res.writeHead(response.statusCode??500,response.headers);response.pipe(res);});
  proxy.on('error',()=>res.writeHead(502).end());
  req.pipe(proxy);
});
let authPort=0; let restPort=0;
try {
  docker(['network','create',network]);
  docker([...base,'--name',db,'-e','POSTGRES_HOST_AUTH_METHOD=trust','-p','127.0.0.1::5432','postgres:17']);
  await ready(async()=>!!docker(['exec',db,'pg_isready','-h','127.0.0.1','-U','postgres']),'Postgres');
  psql(`create role anon; create role authenticated; create role service_role bypassrls;
    create role authenticator login noinherit; grant anon,authenticated,service_role to authenticator;
    create schema auth;
    grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),
        nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $$;`);
  docker([...base,'--name',auth,'-p','127.0.0.1::9999',
    ...['GOTRUE_DB_DATABASE_URL','GOTRUE_JWT_SECRET','GOTRUE_SITE_URL','API_EXTERNAL_URL'].flatMap(k=>['-e',k]),
    '-e','GOTRUE_DB_DRIVER=postgres','-e','GOTRUE_DB_NAMESPACE=auth','-e','GOTRUE_API_HOST=0.0.0.0',
    '-e','GOTRUE_API_PORT=9999','-e','GOTRUE_DISABLE_SIGNUP=true','-e','GOTRUE_JWT_ADMIN_ROLES=service_role','-e','GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated',
    'supabase/gotrue:v2.177.0'],{GOTRUE_DB_DATABASE_URL:`postgres://postgres@${db}/postgres?sslmode=disable&search_path=auth`,
      GOTRUE_JWT_SECRET:jwtSecret,GOTRUE_SITE_URL:'http://localhost:3100',API_EXTERNAL_URL:'http://localhost:3100'});
  authPort=port(auth,9999);
  await ready(async()=>(await fetch(`http://127.0.0.1:${authPort}/health`)).ok,'Supabase Auth');
  for (const file of readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort()) psql(readFileSync('supabase/migrations/'+file,'utf8'));
  psql(readFileSync('supabase/seed.sql','utf8'));
  psql('create role hydra_e2e_worker login in role hydra_worker;');
  docker([...base,'--name',rest,'-p','127.0.0.1::3000','-e','PGRST_DB_URI','-e','PGRST_JWT_SECRET',
    '-e','PGRST_DB_ANON_ROLE=anon','-e','PGRST_DB_SCHEMAS=public','postgrest/postgrest:v13.0.7'],
    {PGRST_DB_URI:`postgres://authenticator@${db}/postgres`,PGRST_JWT_SECRET:jwtSecret});
  restPort=port(rest,3000);
  await ready(async()=>(await fetch(`http://127.0.0.1:${restPort}/`)).ok,'PostgREST');
  await new Promise<void>(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  const address=gateway.address();
  if(!address||typeof address==='string') throw new Error('Local gateway failed');
  const child=spawn('pnpm',['exec','playwright','test',...process.argv.slice(2)],{stdio:'inherit',env:{
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL:`http://127.0.0.1:${address.port}`,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:jwt('anon'),
    HYDRA_E2E_ADMIN:jwt('service_role'),
    HYDRA_E2E_PASSWORD:e2ePassword,
    HYDRA_E2E_DATABASE:`postgres://postgres@127.0.0.1:${port(db,5432)}/postgres`,
    HYDRA_WEB_ORIGIN:'http://localhost:3100',
  }});
  process.exitCode=await new Promise<number>(resolve=>{
    child.once('error',()=>resolve(1));
    child.once('exit',code=>resolve(code??1));
  });
} catch(error) {
  // Container arguments, environment and raw logs are deliberately kept out of output.
  console.error(error instanceof Error && !('status' in error) ? error.message : 'Local stack command failed.');
  process.exitCode=1;
} finally {
  gateway.close();
  for(const name of [rest,auth,db]) {
    try {docker(['rm','-f',name]);} catch {/* A failed startup may never have created the container. */}
  }
  try {docker(['network','rm',network]);} catch {/* The network may never have been created. */}
}
