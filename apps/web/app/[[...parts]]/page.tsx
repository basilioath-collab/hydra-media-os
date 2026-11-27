import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { HttpError,session } from '../../lib/auth';
import { result } from '../../lib/response';
import { Form, Refresh, type Field } from '../forms';
import { rubricLabels, productionControls, type Row } from './production-ui';
import { Table,Panel,time,money } from './shared';
import { financial, market, settings } from './operations-ui';

const nav={
  dashboard:'Painel',channels:'Canais',market:'Mercado',competitors:'Concorrentes',topics:'Pautas',production:'Produção',
  approvals:'Aprovações',jobs:'Fila',finance:'Finanças',settings:'Configurações',audit:'Auditoria',
};
const sub:Record<keyof typeof nav,string>={
  dashboard:'Acompanhe as pautas, a fila e os custos do workspace.',
  channels:'Identidade editorial, limites e status dos canais.',
  market:'Pesquisa oficial de canais por idioma e região da consulta.',
  competitors:'Canais selecionados e evidência da coleta oficial.',
  topics:'Backlog editorial por canal e etapa.',
  production:'Acompanhe etapas e versões da produção textual.',
  approvals:'Histórico de decisões humanas por versão.',
  jobs:'Acompanhe a execução e intervenha em tarefas da fila.',
  finance:'Orçamento, reservas e gastos registrados em BRL.',
  settings:'Controle a pausa e a habilitação das integrações.',
  audit:'Histórico de ações do workspace.',
};
const field=(name:string,label:string,value?:string|number|boolean,type:Field['type']='text'):Field=>({name,label,value,type});
const topicFields=(row?:Row):Field[]=>[
  {...field('title','Título',row?.title),required:true},field('angle','Brief editorial',row?.angle,'textarea'),
  field('category','Categoria',row?.category),field('priority','Prioridade (0 a 10)',row?.priority??0,'number'),
  field('tags','Etiquetas (lista JSON)',JSON.stringify(row?.tags??[]),'json'),
];
const channelFields=(row?:Row):Field[]=>[
  {...field('name','Nome',row?.name),required:true},{...field('slug','Identificador',row?.slug),required:true},
  {...field('niche','Segmento',row?.niche),required:true},field('language','Idioma',row?.language??'en-US'),
  field('audience','Público',row?.audience),field('editorial_profile','Identidade (objeto JSON)',JSON.stringify(row?.editorial_profile??{}),'json'),
  field('monthly_cap_cents','Limite mensal em centavos',row?.monthly_cap_cents??undefined,'number'),
  field('pilot_cap_cents','Limite por piloto em centavos',row?.pilot_cap_cents??2500,'number'),
];

function Login({note}:{note?:string}) {
  return <main className="login"><section className="card"><p className="brand">HYDRA</p><h1>Entrar</h1>
    <p className="muted">Acesso reservado a membros convidados.</p>{note ? <p role="status">{note}</p> :
    <Form endpoint="/api/auth/login" next="/dashboard" label="Entrar" fields={[
      {name:'email',label:'E-mail',type:'email',required:true},{name:'password',label:'Senha',type:'password',required:true},
    ]}/>}</section></main>;
}
type Props={params:Promise<{parts?:string[]}>;searchParams:Promise<Record<string,string|string[]|undefined>>};
export default async function Page({params,searchParams}:Props) {
  const {parts=[]}=await params;
  const query=await searchParams;
  if(!parts.length) redirect('/dashboard');
  if(parts[0]==='login' && parts.length===1) return <Login note={process.env.NEXT_PUBLIC_SUPABASE_URL&&process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?undefined:'Supabase ainda não configurado.'}/>;
  if(parts[0]==='set-password' && parts.length===1) {
    const token=query.token_hash;
    const kind=query.type;
    if(typeof token==='string'&&/^[A-Za-z0-9_-]{8,150}$/.test(token)&&(kind==='invite'||kind==='recovery')) {
      return <main className="login"><section className="card"><h1>Confirmar acesso</h1>
        <Form endpoint="/api/auth/confirm" label="Confirmar" next="/set-password" data={{token_hash:token,type:kind}}/>
      </section></main>;
    }
    try {await session();} catch {redirect('/login');}
    return <main className="login"><section className="card"><h1>Definir senha</h1><p>Use pelo menos 12 caracteres.</p>
      <Form endpoint="/api/auth/password" label="Salvar senha" next="/dashboard" fields={[{name:'password',label:'Nova senha',type:'password',required:true}]}/>
    </section></main>;
  }
  const [section,id]=parts as [keyof typeof nav,string?];
  if(!Object.hasOwn(nav,section)||parts.length>2||(id&&!['topics','production','channels'].includes(section))) notFound();
  if(id && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) notFound();
  let ctx;
  try {ctx=await session();}
  catch(error) {
    if(error instanceof HttpError && error.status===401) redirect('/login');
    if(error instanceof HttpError && error.status===503 && error.code==='not_configured') redirect('/login');
    if(error instanceof HttpError && error.status===403) return <main className="login"><section className="card"><h1>Acesso pendente</h1>
      <p>Solicite ao responsável a associação ao workspace.</p><Form endpoint="/api/auth/logout" label="Sair" next="/login"/></section></main>;
    return <main className="login"><p role="status">A sessão está temporariamente indisponível.</p></main>;
  }
  const {db,workspace,role,memberships}=ctx;
  const scope={workspace_id:workspace};
  const editor=role!=='viewer';
  const owner=role==='owner';
  const page=Math.min(200,Math.max(0,Number(typeof query.page==='string'?query.page:0)||0))|0;
  const load=async(table:string,limit=30,offset=0,extra:Record<string,string|boolean>={})=>
    (result(await db.from(table).select('*').match({...scope,...extra}).order('created_at',{ascending:false}).order('id').range(offset,offset+limit-1))??[]) as Row[];
  const one=async(table:string,id:string)=>
    result(await db.from(table).select('*').match({...scope,id}).single()) as Row|null;
  const activeChannels=async()=>await load('channels',100);
  const channelOptions=(channels:Row[])=>channels.map(c=>[c.id,c.name] as [string,string]);
  const pages=(count:number)=> {
    const link=(p:number)=>'/'+section+'?'+new URLSearchParams({...Object.fromEntries(Object.entries(query).filter((item):item is [string,string]=>typeof item[1]==='string')),page:String(p)});
    return <nav aria-label="Paginação" className="row">{page>0&&<Link href={link(page-1)}>Anterior</Link>}{count===30&&page<200&&<Link href={link(page+1)}>Próxima</Link>}</nav>;
  };
  let content:React.ReactNode;
  let heading=nav[section];
  try {
    if(section==='dashboard') {
      const [channels,topics,jobs,budgets,audit,signal]=await Promise.all([
        db.from('channels').select('id',{count:'exact',head:true}).match({...scope,active:true}),
        load('topics',1000),load('jobs',1000),load('budgets',30),load('audit_events',8),db.rpc('worker_state',{w:workspace}),
      ]);
      result(channels);
      const signalAt=result(signal);
      const month=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',timeZone:'America/Sao_Paulo'}).format(new Date())+'-01';
      const budget=budgets.find(item=>item.channel_id===null&&item.period_start===month);
      const groups=Object.entries(topics.reduce<Record<string,number>>((all,row)=>({...all,[row.state]:(all[row.state]??0)+1}),{}));
      content=<><div className="cards">{[
        ['Canais ativos',channels.count],['Pautas listadas',topics.length],['Jobs pendentes',jobs.filter(j=>['queued','running','retry_wait'].includes(j.status)).length],
        ['Jobs com falha',jobs.filter(j=>j.status==='failed').length],['Reservado no mês',money(budget?.reserved_cents)],['Realizado no mês',money(budget?.spent_cents)],
      ].map(([label,value])=><section className="card" key={label}><span>{label}</span><strong className="stat">{value}</strong></section>)}</div>
      <p className="muted">Último sinal do worker · {time(signalAt)}</p><h2>Pautas por etapa</h2><Table headers={['Etapa','Quantidade']} rows={groups}/>
      <h2>Últimas atividades</h2><Table headers={['Ação','Alvo','Data']} rows={audit.map(a=>[a.action,a.target_type,time(a.created_at)])}/></>;
    } else if(section==='channels') {
      if(id) {
        const ch=await one('channels',id); if(!ch) notFound();
        heading=ch.name;
        content=<><p>{ch.niche} · {ch.language} · {ch.active?'Ativo':'Arquivado'}</p><p>{ch.audience}</p>
          {editor&&<><Panel name="Editar canal"><Form endpoint={'/api/channels/'+id} method="PATCH" label="Salvar canal" fields={channelFields(ch)}/></Panel>
          <Form endpoint={'/api/channels/'+id} method="PATCH" label={ch.active?'Arquivar canal':'Reativar canal'} data={{active:!ch.active}} confirmation="Confirma a mudança de status?"/></>}
          <Link href={'/topics?channel='+id}>Ver pautas do canal</Link></>;
      } else {
        const filter:Record<string,boolean>=query.active==='true'||query.active==='false'?{active:query.active==='true'}:{};
        const rows=await load('channels',30,page*30,filter);
        content=<><nav className="row"><Link href="/channels">Todos</Link><Link href="/channels?active=true">Ativos</Link><Link href="/channels?active=false">Arquivados</Link></nav>
        {editor&&<Panel name="Novo canal"><Form endpoint="/api/channels" label="Criar canal" fields={channelFields()}/></Panel>}
        <Table headers={['Canal','Segmento','Status','Limite por pauta']} rows={rows.map(ch=>[<Link href={'/channels/'+ch.id} key={ch.id}>{ch.name}</Link>,ch.niche,ch.active?'Ativo':'Arquivado',money(ch.pilot_cap_cents)])}/>{pages(rows.length)}</>;
      }
    } else if(section==='topics'||section==='production') {
      if(id) {
        const topic=await one('topics',id); if(!topic) notFound();
        heading=topic.title;
        const [artifacts,assessments,history]=await Promise.all([
          load('artifact_versions',100,0,{topic_id:id}),load('editorial_assessments',30,0,{topic_id:id}),
          load('audit_events',30,0,{target_id:id}),
        ]);
        const approvals=(result(await db.from('approvals').select('*').match(scope).in('artifact_id',artifacts.length?artifacts.map(a=>a.id):['00000000-0000-4000-8000-000000000000']))??[]) as Row[];
        content=<><p>{topic.code} · {topic.state} · Prioridade {topic.priority}{topic.pilot?' · Piloto':''}</p><p>{topic.angle}</p>
        <p className="muted">{topic.reason}</p>
        <div className="row"><a href={'/api/topics/'+id+'/export'}>Exportar JSON</a><a href={'/api/topics/'+id+'/export?format=md'}>Exportar Markdown</a></div>
        {editor&&<Panel name="Editar pauta"><Form endpoint={'/api/topics/'+id} method="PATCH" fields={topicFields(topic)} label="Salvar pauta"
          confirmation="Mudanças no brief invalidam a revisão e exigem uma nova geração. Continuar?"/></Panel>}
        {editor&&<Panel name="Avaliar pauta"><Form endpoint={'/api/topics/'+id+'/assessments'} label="Registrar avaliação" fields={rubricLabels}/></Panel>}
        <Table headers={['Avaliação','Rubrica','Orientação','Data']} rows={assessments.map(a=>[a.total,a.rubric_version,
          a.total>=80?'Priorizar':a.total>=65?'Reavaliar':'Considerar arquivamento',time(a.created_at)])}/>
        {productionControls(topic,artifacts,approvals,editor)}
        <h2>Histórico da pauta</h2><Table headers={['Ação','Data','Alteração']} rows={history.map(h=>[h.action,time(h.created_at),JSON.stringify(h.redacted_metadata)])}/></>;
      } else {
        const channels=await activeChannels();
        const filters:Record<string,string>={};
        if(typeof query.channel==='string'&&channels.some(c=>c.id===query.channel)) filters.channel_id=query.channel;
        if(typeof query.state==='string'&&/^[a-z_]{1,30}$/.test(query.state)) filters.state=query.state;
        const tag=typeof query.tag==='string'&&query.tag.length<=40 ? query.tag : '';
        const priority=typeof query.priority==='string'&&/^(?:[0-9]|10)$/.test(query.priority)?query.priority:'';
        let backlog=db.from('topics').select('*').match({...scope,...filters}).order('priority',{ascending:false}).order('created_at',{ascending:false}).order('id').range(page*30,page*30+29);
        if(tag) backlog=backlog.contains('tags',[tag]);
        if(priority) backlog=backlog.eq('priority',Number(priority));
        const rows=(result(await backlog)??[]) as Row[];
        const kanban=section==='production' && query.view==='board';
        const options=channelOptions(channels);
        content=<>
        {section==='production'&&<nav aria-label="Visualização da produção" className="row">
          <Link href="/production">Lista</Link><Link href="/production?view=board">Quadro por etapa</Link>
        </nav>}
        <form className="row" method="get">{kanban&&<input type="hidden" name="view" value="board"/>}<label>Canal<select name="channel" defaultValue={filters.channel_id??''}><option value="">Todos</option>{options.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
          <label>Etapa<select name="state" defaultValue={filters.state??''}><option value="">Todas</option>{['draft','selected','research_pending','research_review','script_pending','script_review','fact_check_pending','factual_review','storyboard_pending','approval_pending','approved_for_pilot','blocked','archived','rejected'].map(s=><option key={s}>{s}</option>)}</select></label>
          <label>Etiqueta<input name="tag" maxLength={40} defaultValue={tag}/></label>
          <label>Prioridade<input name="priority" type="number" min={0} max={10} defaultValue={priority}/></label>
          <button className="btn" type="submit">Filtrar</button></form>
        {editor&&section==='topics'&&<>
          <Panel name="Nova pauta"><Form endpoint="/api/topics" label="Criar pauta" fields={[
            {name:'channel_id',label:'Canal',type:'select',options,required:true},{name:'code',label:'Código',required:true},...topicFields(),
          ]}/></Panel><Panel name="Importar CSV"><p>Colunas obrigatórias: code, title. Opcionais: angle, category, priority.</p>
          <Form endpoint="/api/topics/import" label="Importar" fields={[{name:'channel_id',label:'Canal',type:'select',options,required:true},{name:'csv',label:'Conteúdo CSV',type:'textarea',required:true}]}/></Panel></>}
        {kanban ? <div className="cards">{[...new Set(rows.map(t=>t.state))].map(state=><section className="card" key={state}>
          <h2>{state}</h2><ul>{rows.filter(t=>t.state===state).map(t=><li key={t.id}><Link href={'/production/'+t.id}>{t.title}</Link></li>)}</ul>
        </section>)}{rows.length===0&&<p>Nenhuma pauta nesta página.</p>}</div> :
        <Table headers={['Código','Pauta','Canal','Etapa','Prioridade']} rows={rows.map(t=>[t.code,
          <Link key={t.id} href={'/'+section+'/'+t.id}>{t.title}</Link>,channels.find(c=>c.id===t.channel_id)?.name??'—',t.state,t.priority])}/>}
        {pages(rows.length)}</>;
      }
    } else if(section==='approvals') {
      const rows=await load('approvals',30,page*30);
      const pending=(result(await db.from('topics').select('id,title,state').match(scope).in('state',['research_review','script_review','factual_review','approval_pending']).limit(60))??[]) as Row[];
      content=<><h2>Aguardando revisão</h2><Table headers={['Pauta','Etapa']} rows={pending.map(t=>[<Link key={t.id} href={'/production/'+t.id}>{t.title}</Link>,t.state])}/>
        <h2>Decisões</h2><Table headers={['Versão','Decisão','Motivo','Data']} rows={rows.map(a=>[a.artifact_id,a.decision,a.reason,time(a.created_at)])}/>{pages(rows.length)}</>;
    } else if(section==='jobs') {
      const rows=await load('jobs',30,page*30);
      content=<><Refresh/><Table headers={['Tipo','Status','Tentativas','Erro','Ações']} rows={rows.map(j=>[j.kind,(j.paused&&['queued','retry_wait'].includes(j.status))?'Pausado':j.status,j.attempts,j.error_code??'—',editor&&<div key={j.id}>
        {['queued','retry_wait'].includes(j.status)&&<Form endpoint={'/api/jobs/'+j.id+(j.paused?'/resume':'/pause')} label={j.paused?'Retomar job':'Pausar job'}/>}
        {['running','queued','retry_wait','blocked_config','blocked_budget','blocked_review'].includes(j.status)&&<Form endpoint={'/api/jobs/'+j.id+'/cancel'} label="Cancelar" confirmation="Uma cobrança iniciada pode ser concluída. Confirmar cancelamento?"/>}
        {['failed','blocked_config','blocked_budget','blocked_review'].includes(j.status)&&!j.external_pending&&!j.paid_effect_completed&&j.error_code!=='reconciled_no_retry'&&j.attempts<j.max_attempts&&<Form endpoint={'/api/jobs/'+j.id+'/retry'} label="Retentar" confirmation="Confirma nova tentativa, sujeita ao orçamento?"/>}</div>])}/>{pages(rows.length)}</>;
    } else if(section==='audit') {
      const rows=await load('audit_events',30,page*30);
      content=<><Table headers={['Data','Ator','Ação','Alvo','Referência']} rows={rows.map(a=>[time(a.created_at),a.actor_id??a.actor_type,a.action,a.target_type+' · '+a.target_id,a.trace_id])}/>{pages(rows.length)}</>;
    } else if(section==='finance') {
      content=financial(await load('budgets',60),await load('cost_ledger',100),channelOptions(await activeChannels()),owner);
    } else if(section==='settings') {
      const w=result(await db.from('workspaces').select('automation_paused').eq('id',workspace).single()) as {automation_paused:boolean}|null;
      content=settings(w?.automation_paused??true,await load('integration_settings'),await load('provider_prices',20),owner);
    } else {
      content=await market(ctx,section,typeof query.run==='string'?query.run:undefined);
    }
  } catch(error) {
    if(error instanceof HttpError && error.status===404) notFound();
    if(!(error instanceof HttpError)) throw error;
    content=<p role="alert">{error.message}</p>;
  }
  return <><a className="skip" href="#main">Ir para conteúdo</a><div className="shell"><aside className="sidebar">
    <Link className="brand" href="/dashboard">HYDRA</Link>
    <details open><summary>Menu</summary><nav className="nav" aria-label="Principal">
      {Object.entries(nav).map(([path,name])=><Link href={'/'+path} key={path} aria-current={section===path?'page':undefined}>{name}</Link>)}
    </nav></details>
    {memberships.length>1&&<Form endpoint="/api/workspace" label="Trocar workspace" next="/dashboard" fields={[{name:'workspace_id',label:'Workspace',type:'select',required:true,value:workspace,
      options:memberships.map(row=>[String(row.workspace_id),String(row.workspace_id)])}]}/>}
    <Form endpoint="/api/auth/logout" label="Sair" next="/login"/>
  </aside><main id="main" tabIndex={-1} className="content"><header className="page"><h1>{heading}</h1><p>{sub[section]}</p></header>{content}</main></div></>;
}
