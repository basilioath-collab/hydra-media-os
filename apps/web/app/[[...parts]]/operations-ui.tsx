import Link from 'next/link';
import { Form,Refresh,type Field } from '../forms';
import { Panel,Table,time,money } from './shared';
import { session } from '../../lib/auth';
import { result } from '../../lib/response';
import { channelUrl,youtubeQueries } from '../../../../packages/integrations/youtube';
import { type Row } from './production-ui';

const segments:[string,string][]=[['business','Negócios'],['infrastructure','Infraestrutura']];
export async function market(ctx:Awaited<ReturnType<typeof session>>,section:string,runId?:string) {
  const {db,workspace:w,role}=ctx;
  const editor=role!=='viewer';
  const competitorCounts=await Promise.all(segments.map(([segment])=>
    db.from('competitors').select('id',{count:'exact',head:true}).match({workspace_id:w,segment,verification_status:'verified'})));
  const count=competitorCounts.map(value=>{result(value);return value.count??0;});
  const candidates=section==='competitors';
  const items=(result(await db.from(candidates?'competitors':'market_runs').select('*').eq('workspace_id',w).order('created_at',{ascending:false}).limit(30))??[]) as Row[];
  const item=items.find(item=>item.id===runId);
  const cache=item&&!candidates?result(await db.rpc('market_data',{w,resource:'search',external:item.id})):null;
  const rows=(cache?.data?.items??[]) as {id:string;title:string;url:string}[];
  return <><div className="cards">{segments.map((segment,i)=><section className="card" key={segment[0]}>
    <strong className="stat">{count[i]} / 50</strong>{segment[1]} · verificados
  </section>)}</div><p className="muted">A região é um filtro da consulta. As métricas públicas não comprovam receita, retenção ou monetização.</p>
  {candidates ? <>
    {editor&&<Panel name="Adicionar concorrente"><Form endpoint="/api/competitors" label="Resolver e cadastrar" fields={[
      {name:'identifier',label:'ID de canal ou @handle',required:true},{name:'segment',label:'Segmento',type:'select',required:true,options:segments},
      {name:'note',label:'Observação editorial independente',type:'textarea'},
    ]}/></Panel>}
    {!items.length&&<p>Nenhum concorrente verificado ou cadastrado.</p>}
    {await Promise.all(items.map(async item=>{
      const [channel,uploads]=await Promise.all(['channel','uploads'].map(resource=>db.rpc('market_data',{w,resource,external:item.channel_external_id}).then(result)));
      const data=channel?.data;
      const videos=(uploads?.data??[]) as {id:string;title:string;url:string;views:string|null;format:string}[];
      return <Panel key={item.id} name={data?.title ?? item.channel_external_id}>
        <p><a href={channelUrl(item.channel_external_id)} target="_blank" rel="noreferrer">Canal original</a> · {item.verification_status}</p>
        <p>{item.user_note}</p><p className="muted">{channel?'Coletado em '+time(channel.fetched_at):'Cache ausente ou expirado.'}</p>
        {data&&<p>Inscritos: {data.subscribers??'Indisponível'} · Visualizações: {data.views??'Indisponível'}</p>}
        <Table headers={['Vídeo recente','Visualizações públicas','Formato']} rows={videos.map(v=>[
          <a key={v.id} href={`https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`}>{v.title}</a>,v.views??'Indisponível',v.format==='unknown'?'Desconhecido':v.format,
        ])}/>
        {editor&&<Form endpoint={'/api/competitors/'+item.id+'/refresh'} label="Atualizar dados oficiais"/>}
      </Panel>;
    }))}
  </> : <>
    {editor&&<Panel name="Pesquisar canais"><Form endpoint="/api/market/search" label="Enfileirar busca" fields={[
      {name:'q',label:'Consulta',required:true},{name:'regionCode',label:'Região (ex. US)'},{name:'relevanceLanguage',label:'Idioma (ex. en)'},
    ]}/></Panel>}
    <Panel name="Consultas editoriais sugeridas">{Object.entries(youtubeQueries).map(([key,queries])=><p key={key}>{queries.join(' · ')}</p>)}</Panel>
    <Refresh/><Table headers={['Consulta','Status','Cota interna','Data']} rows={items.map(run=>[
      <Link key={run.id} href={'/market?run='+run.id}>{run.query}</Link>,run.state,run.quota_usage,time(run.created_at),
    ])}/>
    {item&&<><h2>{item.query}</h2><p>{cache?'Coletado em '+time(cache.fetched_at):'Resultados pendentes ou cache expirado.'}</p>
    <Table headers={['Canal','Selecionar']} rows={rows.map(row=>[
      <a key={row.id} href={channelUrl(row.id)}>{row.title}</a>,editor&&<Form key={'f-'+row.id} endpoint="/api/competitors" label="Selecionar" data={{identifier:row.id}}
        fields={[{name:'segment',label:'Segmento',type:'select',required:true,options:segments},{name:'note',label:'Evidência editorial'}]}/>,
    ])}/>
    {editor&&cache?.data?.hasNextPage&&<Form endpoint="/api/market/search" label="Enfileirar próxima página" data={{...cache.data.definition,previous_run:item.id}}/>}</>}
  </>}
  <p className="row"><a href="https://www.youtube.com/t/terms">Termos do YouTube</a><a href="https://policies.google.com/privacy">Privacidade do Google</a></p></>;
}

export function financial(budgets:Row[],ledger:Row[],channels:[string,string][],owner:boolean) {
  const options:Field={name:'channel_id',label:'Canal (opcional)',type:'select',options:channels};
  const localDate=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/Sao_Paulo'}).format(new Date());
  const [year,month,day]=localDate.split('-').map(Number);
  const current=budgets.find(b=>!b.channel_id&&b.period_start===localDate.slice(0,7)+'-01');
  const elapsed=BigInt(day);
  const monthDays=BigInt(new Date(Date.UTC(year,month,0)).getUTCDate());
  const pace=current ? (BigInt(current.spent_cents)*monthDays+elapsed-1n)/elapsed : null;
  return <><p className="muted">Orçamento global padrão de R$500,00 por mês. Reservas estimadas e valores realizados aparecem separadamente.</p>
    {pace!==null&&<p>Projeção estimada de fechamento: <strong>{money(pace)}</strong>. Extrapolação linear dos gastos já registrados no mês local, sujeita a variação de ritmo.</p>}
    {owner&&<>
      <Panel name="Definir orçamento"><Form endpoint="/api/finance/budget" label="Salvar orçamento" fields={[
        {name:'period',label:'Primeiro dia do mês (AAAA-MM-01)',required:true},{name:'cap_cents',label:'Teto em centavos BRL',type:'number',required:true},options,
      ]}/></Panel>
      <Panel name="Registrar gasto externo"><Form endpoint="/api/finance/manual-cost" label="Registrar gasto" fields={[
        {name:'provider',label:'Fornecedor ou categoria',required:true},{name:'amount_cents',label:'Valor em centavos BRL',type:'number',required:true},options,
      ]}/></Panel>
      <Panel name="Conciliar cobrança incerta"><Form endpoint="/api/finance/reconcile" label="Conciliar" confirmation="Confirma o valor verificado no provedor?" fields={[
        {name:'reservation',label:'ID da reserva',required:true},{name:'amount_cents',label:'Valor confirmado em centavos BRL',type:'number',required:true},
      ]}/></Panel>
    </>}
    <Table headers={['Mês','Escopo','Limite','Reservado','Realizado','Ocupação']} rows={budgets.map(b=>{
      const pct=Number(b.cap_cents)>0?Math.floor((Number(b.reserved_cents)+Number(b.spent_cents))*100/Number(b.cap_cents)):100;
      return [b.period_start,channels.find(([id])=>id===b.channel_id)?.[1]??'Global',money(b.cap_cents),money(b.reserved_cents),money(b.spent_cents),pct+'%'+(pct>=100?' · limite':pct>=90?' · crítico':pct>=70?' · atenção':'')];
    })}/>
    <h2>Registro financeiro</h2><Table headers={['Evento','Origem','Valor','Natureza','Reserva','Data']} rows={ledger.map(c=>[
      c.kind,c.provider,money(c.amount_cents),c.certainty,c.reservation_id??'—',time(c.created_at),
    ])}/></>;
}
export function settings(paused:boolean,integrations:Row[],prices:Row[],owner:boolean) {
  return <><section className="card"><h2>{paused?'Operações pausadas':'Operações habilitadas'}</h2>
    <p>A pausa impede novas chamadas. Cobranças iniciadas podem terminar.</p>
    {owner&&<Form endpoint="/api/settings" method="PATCH" label={paused?'Retomar fila':'Pausar fila'} data={{paused:!paused}} confirmation="Confirma a alteração da pausa?"/>}
  </section><div className="cards">{['youtube','openai'].map(provider=>{
    const integration=integrations.find(row=>row.provider===provider);
    return <section className="card" key={provider}><h2>{provider==='youtube'?'YouTube Data API':'OpenAI Responses API'}</h2>
      <p>{integration?.enabled?'Habilitada no workspace':'Desabilitada no workspace'}</p>
      <p>{integration?.status??'Conexão ainda não testada'} · {time(integration?.last_check_at)}</p>
      <p className="muted">A chave é configurada no worker.</p>
      {owner&&<><Form endpoint="/api/settings" method="PATCH" label={integration?.enabled?'Desabilitar':'Habilitar'} data={{provider,enabled:!integration?.enabled}} confirmation="Confirma a alteração da integração?"/>
      {integration?.enabled&&<Form endpoint={'/api/integrations/'+provider+'/check'} label="Enfileirar teste de conexão"
        data={{confirm:true}} confirmation={provider==='openai'?'O teste pode gerar custo. Confirma?':'O teste utiliza cota do projeto. Confirma?'}/>}</>}
    </section>;
  })}</div>
  {owner&&<Panel name="Registrar versão de preço e câmbio"><Form endpoint="/api/settings/price" label="Registrar versão" fields={[
    ['model','Modelo'],['price_version','Versão do preço'],['input_usd_per_million','USD por milhão de tokens de entrada'],
    ['output_usd_per_million','USD por milhão de tokens de saída'],['fx_brl_per_usd','BRL por USD'],['source_url','Fonte HTTPS do preço'],
    ['fx_source_url','Fonte HTTPS do câmbio'],['effective_at','Vigente desde (ISO UTC)'],['expires_at','Válido até (ISO UTC)'],
  ].map(([name,label])=>({name,label,required:true}))}/></Panel>}
  <Table headers={['Modelo','Versão','Entrada USD','Saída USD','BRL/USD','Validade']} rows={prices.map(p=>[
    p.model,p.price_version,p.input_usd_per_million,p.output_usd_per_million,p.fx_brl_per_usd,time(p.expires_at),
  ])}/></>;
}
