import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { z } from 'zod';

const command=process.argv[2];
const raw=process.env.HYDRA_ADMIN_DATABASE_URL;
if (!raw) throw new Error('Defina HYDRA_ADMIN_DATABASE_URL no processo administrativo.');
const parsed=new URL(raw);
const local=['127.0.0.1','localhost','[::1]'].includes(parsed.hostname);
if (!local && process.env.HYDRA_CONFIRM_DEDICATED_DB!=='true')
  throw new Error('Confirme que o destino é dedicado ao HYDRA em HYDRA_CONFIRM_DEDICATED_DB.');
const workspace=z.uuid().parse(process.env.HYDRA_WORKSPACE_ID||'00000000-0000-4000-8000-000000000001');
const db=new pg.Client({connectionString:raw,connectionTimeoutMillis:5000});
try {
  await db.connect();
  if (command==='seed') {
    await db.query(await readFile(new URL('../supabase/seed.sql',import.meta.url),'utf8'));
    console.log('Carga editorial HYDRA aplicada.');
  } else if(command==='owner') {
    const user=z.uuid().parse(process.argv[3]);
    const row=await db.query(`insert into memberships(workspace_id,user_id,role)
      select $1,id,'owner' from auth.users where id=$2
      on conflict(workspace_id,user_id) do nothing returning id`,[workspace,user]);
    if(row.rowCount!==1) throw new Error('Usuário inexistente ou associação já cadastrada.');
    console.log('Responsável associado ao workspace.');
  } else throw new Error('Operação disponível: seed ou owner <UUID verificado>.');
} catch {
  console.error('Operação administrativa não concluída. Confira destino, papel e argumentos.');
  process.exitCode=1;
} finally {await db.end();}
