alter table topics add column generation int not null default 1;
create type artifact_kind as enum ('strategy','research','script','fact_check','storyboard');
create table prompt_versions (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 kind artifact_kind not null, version int not null, template varchar(8000) not null, schema_version int not null default 1,
 active boolean not null default true, checksum text not null, created_at timestamptz not null default now(),
 unique(workspace_id,id),unique(workspace_id,kind,version)
);
create table artifact_versions (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 topic_id uuid not null, kind artifact_kind not null, version int not null, generation int not null, predecessor_id uuid,
 content jsonb not null check(jsonb_typeof(content)='object' and length(content::text)<=124000),
 content_hash text not null, model varchar(100), prompt_version_id uuid, author_id uuid references auth.users,
 created_at timestamptz not null default now(),
 unique(workspace_id,id),unique(workspace_id,topic_id,kind,version),
 foreign key(workspace_id,topic_id) references topics(workspace_id,id),
 foreign key(workspace_id,predecessor_id) references artifact_versions(workspace_id,id),
 foreign key(workspace_id,prompt_version_id) references prompt_versions(workspace_id,id)
);
create index artifacts_latest on artifact_versions(workspace_id,topic_id,generation,kind,version desc);
create table approvals (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 artifact_id uuid not null, artifact_hash text not null, reviewer_id uuid not null references auth.users,
 decision text not null check(decision in ('approved','rejected')), reason varchar(1000) not null,
 created_at timestamptz not null default now(),
 foreign key(workspace_id,artifact_id) references artifact_versions(workspace_id,id),
 unique(workspace_id,artifact_id)
);
do $$ declare t text;
begin
 foreach t in array array['prompt_versions','artifact_versions','approvals'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy member_read on public.%I for select to authenticated using(hydra_private.member(workspace_id,array[''owner'',''editor'',''viewer'']))',t);
  execute format('create trigger audit_change after insert on public.%I for each row execute function hydra_private.audit()',t);
 end loop;
end $$;
create function hydra_private.brief_change() returns trigger language plpgsql set search_path='' as $$
begin
 if row(new.title,new.angle,new.category) is distinct from row(old.title,old.angle,old.category) then
  new.generation=old.generation+1;
  if old.state not in ('draft','archived','rejected','blocked') then new.state='selected'; end if;
 end if;
 return new;
end $$;
create trigger brief_change before update on topics for each row execute function hydra_private.brief_change();
revoke all on function hydra_private.brief_change() from public;

create function hydra_private.approved(w uuid, aid uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select 1 from public.approvals p join public.artifact_versions a on a.workspace_id=p.workspace_id and a.id=p.artifact_id
 where p.workspace_id=w and p.artifact_id=aid and p.artifact_hash=a.content_hash and p.decision='approved')
$$;

create function hydra_private.predecessor(k public.artifact_kind) returns public.artifact_kind
language sql immutable set search_path='' as $$
 select (case k when 'script' then 'research' when 'fact_check' then 'script' when 'storyboard' then 'fact_check' end)::public.artifact_kind
$$;
create function public.topic_action(w uuid,e uuid,command text,why text) returns public.topics
language plpgsql security definer set search_path='' as $$
declare t public.topics; destination public.topic_state; reset_generation boolean := false;
begin
 if not hydra_private.member(w,array['owner','editor']) then raise insufficient_privilege; end if;
 select * into t from public.topics where workspace_id=w and id=e for update;
 if not found then raise invalid_parameter_value; end if;
 if command='select' and t.state='draft' then destination='selected';
 elsif command in ('archive','reject','block') and length(btrim(why)) between 1 and 500 then
  destination=(case command when 'archive' then 'archived' when 'reject' then 'rejected' else 'blocked' end)::public.topic_state;
 elsif command='reopen' and t.state<>'draft' and length(btrim(why)) between 1 and 500 then
  destination='selected'; reset_generation=true;
 else raise exception 'invalid_topic_transition';
 end if;
 update public.topics set state=destination,reason=nullif(why,''),generation=generation+reset_generation::int
 where id=t.id returning * into t;
 return t;
end $$;

create function hydra_private.save_artifact(w uuid,e uuid,k public.artifact_kind, body jsonb, prior uuid, expected_generation int, p uuid, m text)
returns public.artifact_versions
language plpgsql set search_path='' as $$
declare t public.topics; parent public.artifact_versions; a public.artifact_versions;
 destination public.topic_state; latest int; dossier jsonb; current_script jsonb;
begin
 select * into t from public.topics where workspace_id=w and id=e for update;
 if not found or t.generation<>expected_generation or jsonb_typeof(body) is distinct from 'object' then raise exception 'stale_input'; end if;
 if k='strategy' then
  if t.state<>'selected' then raise exception 'invalid_topic_transition'; end if;
 elsif k='research' then
  if t.state not in ('selected','research_pending','research_review') then raise exception 'invalid_topic_transition'; end if;
  if jsonb_typeof(body->'sources') is distinct from 'array' or jsonb_typeof(body->'claims') is distinct from 'array'
   or jsonb_typeof(body->'gaps') is distinct from 'array' or nullif(body->>'summary','') is null then raise invalid_parameter_value; end if;
  if exists(select 1 from jsonb_array_elements(body->'sources') s where coalesce(s->>'url','') !~ '^https://[^/?#@]+(/[^?#]*)?$'
     or coalesce(s->>'publisher','')='' or coalesce(s->>'evidence_summary','')='' or coalesce(s->>'locator','')='')
    or exists(select 1 from jsonb_array_elements(body->'claims') c where coalesce(c->>'key','')='' or
        coalesce(c->>'text','')='' or coalesce(c->>'materiality','') not in ('material','context') or jsonb_typeof(c->'source_keys') is distinct from 'array')
    or exists(select 1 from jsonb_array_elements(body->'claims') c cross join lateral jsonb_array_elements_text(c->'source_keys') sk(key)
       where not exists(select 1 from jsonb_array_elements(body->'sources') s where s->>'key'=sk.key))
    or exists(select 1 from jsonb_array_elements(body->'claims') c group by c->>'key' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(body->'sources') s group by s->>'key' having count(*)>1) then raise invalid_parameter_value; end if;
  destination='research_review';
 else
  select * into parent from public.artifact_versions where workspace_id=w and topic_id=e and generation=t.generation
   and kind=hydra_private.predecessor(k) order by version desc limit 1;
  if not found or parent.id is distinct from prior or not hydra_private.approved(w,parent.id) then raise exception 'missing_approved_predecessor'; end if;
  case k
   when 'script' then
    if t.state not in ('script_pending','script_review') then raise exception 'invalid_topic_transition'; end if;
    if jsonb_typeof(body->'sections') is distinct from 'array' or jsonb_array_length(body->'sections')<1 or
      jsonb_typeof(body->'unresolved_claims') is distinct from 'array' or nullif(body->>'hook','') is null or nullif(body->>'ending','') is null
      then raise invalid_parameter_value; end if;
    if exists(select 1 from jsonb_array_elements(body->'sections') sec cross join lateral jsonb_array_elements_text(sec->'claim_keys') keys(key)
      where not exists(select 1 from jsonb_array_elements(parent.content->'claims') claim where claim->>'key'=keys.key))
       then raise exception 'unknown_claim'; end if;
    destination='script_review';
   when 'fact_check' then
    if t.state not in ('fact_check_pending','factual_review') then raise exception 'invalid_topic_transition'; end if;
    select content into dossier from public.artifact_versions where id=parent.predecessor_id;
    if jsonb_typeof(body->'findings') is distinct from 'array' or coalesce(body->>'overall_verdict','') not in ('supported','contradicted','uncertain') then raise invalid_parameter_value; end if;
    if exists(select 1 from jsonb_array_elements(body->'findings') f where coalesce(f->>'verdict','') not in ('supported','contradicted','uncertain')
     or not exists(select 1 from jsonb_array_elements(dossier->'claims') c where c->>'key'=f->>'claim_key'))
     or exists(select 1 from jsonb_array_elements(body->'findings') f group by f->>'claim_key' having count(*)>1) then raise invalid_parameter_value; end if;
    destination='factual_review';
   when 'storyboard' then
    if t.state not in ('storyboard_pending','approval_pending') then raise exception 'invalid_topic_transition'; end if;
    select content into current_script from public.artifact_versions where id=parent.predecessor_id;
    if jsonb_typeof(body->'scenes') is distinct from 'array' or jsonb_array_length(body->'scenes')<1 then raise invalid_parameter_value; end if;
    if exists(select 1 from (
      select scene,coalesce(sum((scene->>'duration_sec')::int) over (order by ord rows between unbounded preceding and 1 preceding),0) elapsed
      from jsonb_array_elements(body->'scenes') with ordinality s(scene,ord)
     ) timeline where coalesce(scene->>'license_status','') not in ('original_planned','permission_required','public_domain_to_confirm','licensed_to_confirm')
     or coalesce((scene->>'duration_sec')::int,0) not between 1 and 180 or coalesce((scene->>'start_sec')::int,-1)<>elapsed
     or nullif(scene->>'asset_requirements','') is null)
     or (select sum((scene->>'duration_sec')::int) from jsonb_array_elements(body->'scenes') scene) is distinct from (body->>'estimated_duration')::bigint
     or exists(select 1 from jsonb_array_elements(body->'scenes') s cross join lateral jsonb_array_elements_text(s->'claim_keys') keys(key)
      where not exists(select 1 from jsonb_array_elements(current_script->'sections') sec cross join lateral jsonb_array_elements_text(sec->'claim_keys') sk(key)
       where sk.key=keys.key)) then raise invalid_parameter_value; end if;
    destination='approval_pending';
   else raise invalid_parameter_value;
  end case;
 end if;
 select coalesce(max(version),0)+1 into latest from public.artifact_versions where workspace_id=w and topic_id=e and kind=k;
 insert into public.artifact_versions(workspace_id,topic_id,kind,version,generation,predecessor_id,content,content_hash,model,prompt_version_id,author_id)
 values(w,e,k,latest,t.generation,prior,body,encode(sha256(convert_to(body::text,'UTF8')),'hex'),m,p,auth.uid()) returning * into a;
 if destination is not null then update public.topics set state=destination where id=e; end if;
 return a;
end $$;

create function public.save_editorial(w uuid,e uuid,k public.artifact_kind, body jsonb, prior uuid, expected_generation int)
returns public.artifact_versions language plpgsql security definer set search_path='' as $$
begin
 if not hydra_private.member(w,array['owner','editor']) then raise insufficient_privilege; end if;
 return hydra_private.save_artifact(w,e,k,body,prior,expected_generation,null,null);
end $$;

create function public.approve_editorial(w uuid,aid uuid,expected_hash text, selected_decision text, why text)
returns public.approvals language plpgsql security definer set search_path='' as $$
declare a public.artifact_versions; t public.topics; script public.artifact_versions; dossier public.artifact_versions;
 output public.approvals; destination public.topic_state;
begin
 if not hydra_private.member(w,array['owner','editor']) then raise insufficient_privilege; end if;
 select * into a from public.artifact_versions where workspace_id=w and id=aid;
 if not found then raise invalid_parameter_value; end if;
 select * into t from public.topics where workspace_id=w and id=a.topic_id for update;
 if a.generation<>t.generation or a.content_hash<>expected_hash or exists(
  select 1 from public.artifact_versions where workspace_id=w and topic_id=t.id and generation=t.generation and kind=a.kind and version>a.version
 ) then raise exception 'stale_artifact'; end if;
 if length(btrim(why)) not between 1 and 1000 or selected_decision not in ('approved','rejected') then raise invalid_parameter_value; end if;
 select * into output from public.approvals where workspace_id=w and artifact_id=aid;
 if found then
  if output.decision=selected_decision and output.reason=why then return output; end if;
  raise exception 'already_decided';
 end if;
 if selected_decision='rejected' then destination='blocked';
 else
  case a.kind
   when 'research' then
    if t.state<>'research_review' or not exists(select 1 from jsonb_array_elements(a.content->'sources') s where s->'primary'='true'::jsonb)
      or not exists(select 1 from jsonb_array_elements(a.content->'claims') c where c->>'materiality'='material')
      or exists(select 1 from jsonb_array_elements(a.content->'claims') c where c->>'materiality'='material' and jsonb_array_length(c->'source_keys')=0)
    then raise exception 'research_incomplete'; end if;
    destination='script_pending';
   when 'script' then
    if t.state<>'script_review' then raise exception 'invalid_topic_transition'; end if;
    destination='fact_check_pending';
   when 'fact_check' then
    if t.state<>'factual_review' or a.content->>'overall_verdict' is distinct from 'supported' then raise exception 'unresolved_facts'; end if;
    select * into script from public.artifact_versions where id=a.predecessor_id;
    select * into dossier from public.artifact_versions where id=script.predecessor_id;
    if jsonb_array_length(script.content->'unresolved_claims')>0 or exists(
     select 1 from jsonb_array_elements(dossier.content->'claims') c where c->>'materiality'='material'
     and (not exists(select 1 from jsonb_array_elements(a.content->'findings') f where f->>'claim_key'=c->>'key'
        and f->>'verdict'='supported' and nullif(f->>'evidence_locator','') is not null)
       or not exists(select 1 from jsonb_array_elements(script.content->'sections') s cross join lateral jsonb_array_elements_text(s->'claim_keys') sk(key) where sk.key=c->>'key'))
    ) or exists(select 1 from jsonb_array_elements(a.content->'findings') f where f->>'severity'='material' and f->>'verdict'<>'supported')
    then raise exception 'unresolved_facts'; end if;
    destination='storyboard_pending';
   when 'storyboard' then
    if t.state<>'approval_pending' then raise exception 'invalid_topic_transition'; end if;
    destination='approved_for_pilot';
   else raise invalid_parameter_value;
  end case;
 end if;
 insert into public.approvals(workspace_id,artifact_id,artifact_hash,reviewer_id,decision,reason)
 values(w,aid,expected_hash,auth.uid(),selected_decision,why) returning * into output;
 update public.topics set state=destination,reason=case when selected_decision='rejected' then left(why,500) end where id=t.id;
 return output;
end $$;

create function public.enqueue_editorial(w uuid,e uuid,k public.artifact_kind,prior uuid,op_key text) returns public.jobs
language plpgsql security definer set search_path='' as $$
declare t public.topics; parent public.artifact_versions; destination public.topic_state; existing public.jobs; input_body jsonb;
begin
 if not hydra_private.member(w,array['owner','editor']) then raise insufficient_privilege; end if;
 select * into t from public.topics where workspace_id=w and id=e for update;
 if not found then raise invalid_parameter_value; end if;
 input_body:=jsonb_build_object('generation',t.generation);
 select * into existing from public.jobs where workspace_id=w and entity_id=e and kind=k::text and idempotency_key=op_key limit 1;
 if found then
  if existing.input_version is distinct from prior or existing.input is distinct from input_body then raise exception 'idempotency_conflict'; end if;
  return existing;
 end if;
 if k in ('strategy','research') then
  if t.state not in ('selected','research_pending') or prior is not null or (k='strategy' and t.state<>'selected') then raise exception 'invalid_topic_transition'; end if;
  if k='research' then destination='research_pending'; end if;
 else
  select * into parent from public.artifact_versions where workspace_id=w and topic_id=e and generation=t.generation
   and kind=hydra_private.predecessor(k) order by version desc limit 1;
  if not found or parent.id is distinct from prior or not hydra_private.approved(w,parent.id) then raise exception 'missing_approved_predecessor'; end if;
  destination=(case k when 'script' then 'script_pending' when 'fact_check' then 'fact_check_pending' else 'storyboard_pending' end)::public.topic_state;
  if t.state<>destination then raise exception 'invalid_topic_transition'; end if;
 end if;
 if destination is not null then update public.topics set state=destination where id=t.id; end if;
 return hydra_private.enqueue(w,k::text,e,prior,input_body,op_key);
end $$;

create function hydra_private.artifact_context(j uuid,token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare item public.jobs := hydra_private.fence(j,token); t public.topics; c public.channels; p public.prompt_versions; parent public.artifact_versions; context_json jsonb; template text;
begin
 select * into t from public.topics where workspace_id=item.workspace_id and id=item.entity_id;
 if not found or t.generation<>(item.input->>'generation')::int or not (
  (item.kind='strategy' and t.state='selected') or (item.kind='research' and t.state='research_pending') or
  (item.kind='script' and t.state='script_pending') or (item.kind='fact_check' and t.state='fact_check_pending')
  or (item.kind='storyboard' and t.state='storyboard_pending')
 ) then raise exception 'stale_input'; end if;
 select * into c from public.channels where workspace_id=t.workspace_id and id=t.channel_id;
 if not c.active then raise exception 'stale_input'; end if;
 select * into parent from public.artifact_versions where workspace_id=t.workspace_id and id=item.input_version
  and topic_id=t.id and generation=t.generation;
 if item.input_version is not null and (not found or not hydra_private.approved(t.workspace_id,parent.id)) then raise exception 'stale_input'; end if;
 select * into p from public.prompt_versions where workspace_id=t.workspace_id and kind=item.kind::public.artifact_kind and active order by version desc limit 1;
 if not found then
  template:=case item.kind
   when 'strategy' then 'Propose an editorial angle, audience question, outline and risks. Distinguish hypotheses from verified facts.'
   when 'research' then 'There is no external search tool. Produce a research plan in summary and gaps. Leave sources and claims empty. Never invent evidence.'
   when 'script' then 'Draft original en-US narration targeting 1200 to 1500 words. Use only the approved dossier. Map factual statements to claim keys in each section and surface unresolved claims.'
   when 'fact_check' then 'Check each material claim against source excerpts. Mark gaps as uncertain and never treat this review as human approval.'
   when 'storyboard' then 'Build a contiguous textual timeline from the script. Choose visual briefs and planned license categories. Do not claim licensing or generate media.'
  end;
  insert into public.prompt_versions(workspace_id,kind,version,template,checksum)
   values(t.workspace_id,item.kind::public.artifact_kind,1,template,encode(sha256(convert_to(template,'UTF8')),'hex'))
   on conflict(workspace_id,kind,version) do nothing;
  select * into p from public.prompt_versions where workspace_id=t.workspace_id and kind=item.kind::public.artifact_kind and version=1 and active;
 end if;
 if p.id is null then raise exception 'prompt_missing'; end if;
 context_json:=jsonb_build_object('title',t.title,'angle',t.angle,'audience',c.audience,'profile',c.editorial_profile);
 if item.kind in ('script','fact_check') then
  context_json:=context_json||jsonb_build_object('predecessor',parent.content);
 end if;
 if item.kind='fact_check' then
  context_json:=context_json||jsonb_build_object('evidence',(select content from public.artifact_versions where workspace_id=t.workspace_id and id=parent.predecessor_id));
 elsif item.kind='storyboard' then
  context_json:=context_json||jsonb_build_object('script',(select content from public.artifact_versions where workspace_id=t.workspace_id and id=parent.predecessor_id));
 end if;
 return jsonb_build_object('input',context_json,'prompt',p.template,'promptId',p.id);
end $$;

create function hydra_private.finish_artifact(j uuid,token uuid,body jsonb,p uuid,m text) returns uuid
language plpgsql security definer set search_path='' as $$
declare item public.jobs := hydra_private.fence(j,token); a public.artifact_versions;
begin
 if item.cancel_requested then perform hydra_private.finish(j,token,'cancelled','cancel_requested',null); return null; end if;
 if item.external_pending then raise exception 'reconciliation_required'; end if;
 a := hydra_private.save_artifact(item.workspace_id,item.entity_id,item.kind::public.artifact_kind,body,item.input_version,(item.input->>'generation')::int,p,m);
 perform hydra_private.finish(j,token,'succeeded',null,jsonb_build_object('artifact_id',a.id));
 return a.id;
end $$;

revoke all on function hydra_private.approved(uuid,uuid),hydra_private.predecessor(public.artifact_kind),
 hydra_private.save_artifact(uuid,uuid,public.artifact_kind,jsonb,uuid,int,uuid,text),
 hydra_private.artifact_context(uuid,uuid),hydra_private.finish_artifact(uuid,uuid,jsonb,uuid,text) from public;
grant execute on function hydra_private.artifact_context(uuid,uuid),hydra_private.finish_artifact(uuid,uuid,jsonb,uuid,text) to hydra_worker;
revoke all on function public.topic_action(uuid,uuid,text,text),public.save_editorial(uuid,uuid,public.artifact_kind,jsonb,uuid,int),
 public.approve_editorial(uuid,uuid,text,text,text),public.enqueue_editorial(uuid,uuid,public.artifact_kind,uuid,text) from public,anon;
grant execute on function public.topic_action(uuid,uuid,text,text),public.save_editorial(uuid,uuid,public.artifact_kind,jsonb,uuid,int),
 public.approve_editorial(uuid,uuid,text,text,text),public.enqueue_editorial(uuid,uuid,public.artifact_kind,uuid,text) to authenticated;
