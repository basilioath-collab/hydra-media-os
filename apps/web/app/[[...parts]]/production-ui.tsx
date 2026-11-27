import { Form,type Field } from '../forms';
import { Panel,Table,time } from './shared';
import { type Agent } from '../../../../packages/domain/production';

export interface Row {
  id:string; title:string; name:string; slug:string; code:string; niche:string; language:string; query:string;
  audience:string; editorial_profile:Record<string,string>; kind:string; state:string; status:string;
  active:boolean; pilot:boolean; paused:boolean; external_pending:boolean; paid_effect_completed:boolean; enabled:boolean; priority:number;
  pilot_cap_cents:number; monthly_cap_cents:number|null; cap_cents:number; reserved_cents:number; spent_cents:number;
  amount_cents:number; quota_usage:number; attempts:number; max_attempts:number; generation:number; version:number; rubric_version:number; total:number;
  angle:string; category:string; tags:string[]; reason:string; content:unknown; content_hash:string; predecessor_id:string|null;
  created_at:string; last_check_at:string; expires_at:string; period_start:string; provider:string; model:string;
  channel_id:string|null; topic_id:string; job_id:string; event_key:string; reservation_id:string; certainty:string;
  artifact_id:string; decision:string; actor_id:string|null; actor_type:string; action:string; target_type:string; target_id:string;
  trace_id:string; error_code:string|null; redacted_metadata:unknown; channel_external_id:string; segment:string; verification_status:string;
  user_note:string; price_version:string; input_usd_per_million:string; output_usd_per_million:string; fx_brl_per_usd:string;
}
const rubric={
  demand:'Demanda percebida',opportunity:'Oportunidade editorial',longevity:'Longevidade',sources:'Fontes',
  visual:'Viabilidade visual',commercial:'Potencial comercial',originality:'Originalidade',
};
export const rubricLabels:Field[]=Object.entries(rubric).flatMap(([key,label])=>[
  {name:'manual_scores.'+key,label:label+' (0 a 10)',type:'number',required:true},
  {name:'justifications.'+key,label:'Justificativa · '+label,type:'textarea',required:true},
]);
const kinds:Record<Agent,string>={strategy:'Estratégia',research:'Pesquisa',script:'Roteiro',fact_check:'Revisão factual',storyboard:'Storyboard'};
const starter:Record<Agent,unknown>={
  strategy:{angle:'',audience_question:'',novelty:'',outline:[],risks:[],missing_inputs:[]},
  research:{summary:'',gaps:[],sources:[{key:'S1',url:'',title:'',publisher:'',accessed_at:'',locator:'',evidence_summary:'',rights_notes:'',primary:true}],
    claims:[{key:'C1',text:'',materiality:'material',source_keys:['S1']}]},
  script:{hook:'',sections:[{heading:'',narration:'',claim_keys:['C1']}],ending:'',unresolved_claims:[]},
  fact_check:{findings:[{claim_key:'C1',verdict:'uncertain',evidence_locator:'',reason:'',severity:'material',fix:''}],overall_verdict:'uncertain',gaps:[]},
  storyboard:{scenes:[{id:'S1',start_sec:0,duration_sec:30,narration:'',visual_type:'',visual_brief:'',claim_keys:['C1'],asset_requirements:'',license_status:'original_planned'}],estimated_duration:30},
};
const statusKinds:Record<string,Agent[]>={
  selected:['strategy','research'],research_pending:['research'],research_review:['research'],
  script_pending:['script'],script_review:['script'],fact_check_pending:['fact_check'],factual_review:['fact_check'],
  storyboard_pending:['storyboard'],approval_pending:['storyboard'],
};
const reviewStates:Partial<Record<Agent,string>>={research:'research_review',script:'script_review',fact_check:'factual_review',storyboard:'approval_pending'};
const predecessor:Partial<Record<Agent,Agent>>={script:'research',fact_check:'script',storyboard:'fact_check'};

export function productionControls(topic:Row,artifacts:Row[],approvals:Row[],editor:boolean) {
  const base='/api/topics/'+topic.id;
  const current=artifacts.filter(a=>a.generation===topic.generation);
  return <><h2>Produção textual</h2><p>Geração {topic.generation} · {topic.state}</p>
    {editor&&<Panel name="Mudar etapa">
      {topic.state==='draft'&&<Form endpoint={base+'/transition'} label="Selecionar pauta" data={{command:'select'}}/>}
      <Form endpoint={base+'/transition'} label="Atualizar etapa" confirmation="Confirma a mudança de etapa?" fields={[
        {name:'command',label:'Ação',type:'select',required:true,options:[...(topic.state==='draft'?[]:[['reopen','Reabrir em nova geração'] as [string,string]]),['block','Bloquear'],['reject','Rejeitar'],['archive','Arquivar']]},
        {name:'reason',label:'Motivo',required:true},
      ]}/>
    </Panel>}
    {editor&&statusKinds[topic.state]?.map(kind=>{
      const previous=current.find(a=>a.kind===predecessor[kind]);
      const latest=current.find(a=>a.kind===kind);
      let input=latest?.content ?? starter[kind];
      if (kind==='script'&&input&&typeof input==='object') {
        input=Object.fromEntries(Object.entries(input).filter(([name])=>name!=='word_count'));
      }
      return <Panel key={kind} name={'Editar versão · '+kinds[kind]}>
        {topic.state!==reviewStates[kind]&&<Form endpoint={base+'/jobs'} label="Enfileirar geração assistida"
          data={{kind,inputVersion:previous?.id??null,confirm:true}} confirmation="A geração pode consumir o orçamento configurado. Confirma?"/>}
        <Form endpoint={base+'/artifacts'} data={{kind,predecessor:previous?.id??null,generation:topic.generation}} label="Salvar nova versão"
          fields={[{name:'content',label:'Conteúdo editorial (JSON)',type:'json',value:JSON.stringify(input,null,2),required:true}]}/>
      </Panel>;
    })}
    <h2>Versões e decisões</h2>
    {artifacts.length===0&&<p className="muted">Nenhum artefato nesta pauta.</p>}
    {artifacts.map(a=>{
      const verdict=approvals.find(p=>p.artifact_id===a.id);
      const latest=current.find(row=>row.kind===a.kind)?.id===a.id;
      return <Panel key={a.id} name={kinds[a.kind as Agent]+' · v'+a.version+' · geração '+a.generation}>
        <Table headers={['Data','Origem','Decisão','Motivo']} rows={[[time(a.created_at),a.model||'Manual',verdict?.decision??'Pendente',verdict?.reason??'—']]}/>
        <pre>{JSON.stringify(a.content,null,2)}</pre>
        {editor&&latest&&!verdict&&reviewStates[a.kind as Agent]===topic.state&&<Form endpoint={'/api/artifacts/'+a.id+'/approve'} data={{hash:a.content_hash}}
          label="Registrar decisão" confirmation="Confirma a decisão sobre esta versão?" fields={[
          {name:'decision',label:'Decisão',type:'select',required:true,options:[['approved','Aprovar'],['rejected','Rejeitar']]},
          {name:'reason',label:'Justificativa da revisão humana',type:'textarea',required:true},
        ]}/>}
      </Panel>;
    })}
  </>;
}
