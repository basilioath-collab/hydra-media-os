import pg from 'pg';

export interface Job {
  id:string; workspace_id:string; kind:string; entity_id:string; input_version:string|null;
  input:Record<string,unknown>; trace_id:string; lease_token:string;
}
export class WorkerDb {
  private pool: pg.Pool;
  constructor(connectionString:string) {
    this.pool=new pg.Pool({connectionString,max:3,connectionTimeoutMillis:5000,statement_timeout:10000,application_name:'hydra-worker'});
    this.pool.on('error',()=>console.error(JSON.stringify({event:'db_pool_error'})));
  }
  async claim() {
    // Expanding a volatile composite expression can invoke it once per column.
    const {rows}=await this.pool.query<Job>('select * from hydra_private.claim() where id is not null');
    return rows[0];
  }
  async run<T=void>(name: WorkerFunction, params: unknown[]) {
    const placeholders=params.map((_,i)=>`$${i+1}`).join(',');
    const expression = name === 'reserve_openai' ? `reservation as value from hydra_private.${name}(${placeholders})` : `hydra_private.${name}(${placeholders}) as value`;
    const {rows}=await this.pool.query<{value:T}>(`select ${expression}`,params);
    return rows[0]?.value;
  }
  async close() { await this.pool.end(); }
}
type WorkerFunction='signal'|'housekeep'|'heartbeat'|'finish'|'youtube_call'|'market_context'|'finish_market'|
  'artifact_context'|'reserve_openai'|'settle_openai'|'finish_artifact';
