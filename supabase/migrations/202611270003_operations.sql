create role hydra_worker nologin;
grant usage on schema public,hydra_private to hydra_worker;
create table integration_settings (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 provider text not null check(provider in ('youtube','openai')), enabled boolean not null default false,
 last_check_at timestamptz, status text check(status in ('ok','failed','blocked')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(workspace_id,provider)
);
create type job_state as enum ('queued','running','retry_wait','succeeded','failed','cancelled','blocked_budget','blocked_config','blocked_review');
create table jobs (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 kind text not null check(kind in ('market_search','competitor_refresh','youtube_check','openai_check','strategy','research','script','fact_check','storyboard')),
 entity_id uuid not null, input_version uuid, input_hash text not null, input jsonb not null default '{}',
 idempotency_key varchar(100) not null, status job_state not null default 'queued', result jsonb,
 attempts int not null default 0, max_attempts int not null default 3 check(max_attempts between 1 and 3),
 available_at timestamptz not null default now(), lease_until timestamptz, lease_token uuid,
 cancel_requested boolean not null default false, external_pending boolean not null default false, paid_effect_completed boolean not null default false,
 error_code varchar(100), trace_id uuid not null default gen_random_uuid(),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(workspace_id,id), unique(workspace_id,kind,entity_id,input_hash,idempotency_key)
);
create index jobs_dispatch on jobs(status,available_at,created_at);
create index jobs_leases on jobs(lease_until) where status='running';
create index jobs_workspace_created on jobs(workspace_id,created_at desc);
create table job_attempts (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 job_id uuid not null, attempt_no integer not null, provider_request_id varchar(120),
 started_at timestamptz not null default now(), finished_at timestamptz, outcome job_state, sanitized_error varchar(100),
 created_at timestamptz not null default now(),
 foreign key(workspace_id,job_id) references jobs(workspace_id,id), unique(job_id,attempt_no)
);
create table budgets (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 period_start date not null, channel_id uuid, cap_cents bigint not null check(cap_cents>=0),
 reserved_cents bigint not null default 0 check(reserved_cents>=0), spent_cents bigint not null default 0 check(spent_cents>=0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(workspace_id,channel_id) references channels(workspace_id,id),
 unique nulls not distinct(workspace_id,period_start,channel_id)
);
create table provider_prices (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 model varchar(100) not null, price_version varchar(100) not null,
 input_usd_per_million numeric(20,8) not null check(input_usd_per_million>=0),
 output_usd_per_million numeric(20,8) not null check(output_usd_per_million>=0),
 fx_brl_per_usd numeric(20,8) not null check(fx_brl_per_usd>0),
 source_url varchar(1000) not null check(source_url like 'https://%'),
 fx_source_url varchar(1000) not null check(fx_source_url like 'https://%'),
 effective_at timestamptz not null, expires_at timestamptz not null check(expires_at>effective_at),
 verified_at timestamptz not null default now(), created_at timestamptz not null default now(),
 unique(workspace_id,model,price_version)
);
create table cost_ledger (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 job_id uuid, reservation_id uuid, channel_id uuid, topic_id uuid, period_start date not null,
 kind text not null check(kind in ('reserve','settle','release','manual','reconcile')),
 amount_cents bigint not null check(amount_cents>=0), provider varchar(100) not null,
 usage jsonb not null default '{}', fx_rate numeric(20,8), price_version varchar(100),
 certainty text not null check(certainty in ('estimated','actual','pending')),
 event_key varchar(200) not null, created_at timestamptz not null default now(),
 unique(workspace_id,event_key), foreign key(workspace_id,job_id) references jobs(workspace_id,id),
 foreign key(workspace_id,channel_id) references channels(workspace_id,id),
 foreign key(workspace_id,topic_id) references topics(workspace_id,id)
);
create index cost_by_topic on cost_ledger(workspace_id,topic_id,kind);
create table hydra_private.worker_signals (worker_id uuid primary key, seen_at timestamptz not null);
alter table hydra_private.worker_signals enable row level security;

do $$ declare t text;
begin
 foreach t in array array['integration_settings','jobs','job_attempts','budgets','provider_prices','cost_ledger'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy member_read on public.%I for select to authenticated using(hydra_private.member(workspace_id,array[''owner'',''editor'',''viewer'']))',t);
 end loop;
 foreach t in array array['integration_settings','jobs','provider_prices','cost_ledger'] loop
  execute format('create trigger audit_change after insert or update on public.%I for each row execute function hydra_private.audit()',t);
 end loop;
end $$;
drop trigger audit_change on jobs;
create trigger audit_create after insert on jobs for each row execute function hydra_private.audit();
create trigger audit_status after update of status on jobs for each row when (old.status is distinct from new.status) execute function hydra_private.audit();
create trigger budgets_touch before update on budgets for each row execute function hydra_private.touch();
create trigger jobs_touch before update on jobs for each row execute function hydra_private.touch();

create function public.set_operation(w uuid, paused boolean, selected_provider text, selected_enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not hydra_private.member(w,array['owner']) then raise insufficient_privilege; end if;
 if paused is not null then
  update public.workspaces set automation_paused=paused where id=w;
  insert into public.audit_events(workspace_id,actor_type,actor_id,action,target_type,target_id,redacted_metadata)
  values(w,'user',auth.uid(),'pause_changed','workspace',w,jsonb_build_object('paused',paused));
 end if;
 if selected_provider is not null then
  insert into public.integration_settings(workspace_id,provider,enabled) values(w,selected_provider,selected_enabled)
  on conflict(workspace_id,provider) do update set enabled=excluded.enabled,updated_at=now();
 end if;
end $$;

create function hydra_private.enqueue(w uuid, k text, e uuid, v uuid, body jsonb, op_key text) returns public.jobs
language plpgsql set search_path='' as $$
declare j public.jobs;
 filtered jsonb := coalesce(body,'{}');
begin
 if length(op_key) not between 8 and 100 or length(filtered::text)>32768 then raise invalid_parameter_value; end if;
 insert into public.jobs(workspace_id,kind,entity_id,input_version,input_hash,input,idempotency_key)
 values(w,k,e,v,encode(sha256(convert_to(jsonb_build_array(v,filtered)::text,'UTF8')),'hex'),filtered,op_key)
 on conflict(workspace_id,kind,entity_id,input_hash,idempotency_key) do update set idempotency_key=excluded.idempotency_key
 returning * into j;
 return j;
end $$;
revoke all on function hydra_private.enqueue(uuid,text,uuid,uuid,jsonb,text) from public;

create function public.enqueue_market(w uuid, k text, e uuid, body jsonb, op_key text) returns public.jobs
language plpgsql security definer set search_path='' as $$
declare run_id uuid; existing public.jobs;
begin
 if not hydra_private.member(w,array['owner','editor']) then raise insufficient_privilege; end if;
 if k not in ('market_search','competitor_refresh','youtube_check') then raise invalid_parameter_value; end if;
 if k='youtube_check' and not hydra_private.member(w,array['owner']) then raise insufficient_privilege; end if;
 if jsonb_typeof(body) is distinct from 'object' then raise invalid_parameter_value; end if;
 if k='market_search' and (
   coalesce(length(btrim(body->>'q')),0) not between 3 and 150 or
   (body ? 'regionCode' and coalesce(body->>'regionCode','') !~ '^[A-Z]{2}$') or
   (body ? 'relevanceLanguage' and coalesce(body->>'relevanceLanguage','') !~ '^[a-z]{2,3}(-[A-Z]{2})?$') or
   (body->>'previous_run')::uuid is distinct from e
 ) then raise invalid_parameter_value; end if;
 if k='competitor_refresh' and e is null and (
   coalesce(body->>'identifier','') !~ '^(UC[A-Za-z0-9_-]{22}|@[^[:space:]/]{1,100})$' or
   coalesce(body->>'segment','') not in ('business','infrastructure') or
   length(coalesce(body->>'note',''))>2000 or
   (body->>'channel_id' is not null and not exists(select 1 from public.channels where workspace_id=w and id=(body->>'channel_id')::uuid))
 ) then raise invalid_parameter_value; end if;
 perform 1 from public.workspaces where id=w for update;
 select * into existing from public.jobs where workspace_id=w and kind=k and idempotency_key=op_key order by created_at limit 1;
 if found then
  if existing.input is distinct from body or (e is not null and existing.entity_id<>e) then raise exception 'idempotency_conflict'; end if;
  return existing;
 end if;
 if k='market_search' then
  if e is not null and not exists(select 1 from public.market_runs where workspace_id=w and id=e) then raise invalid_parameter_value; end if;
  insert into public.market_runs(workspace_id,query,region,language)
   values(w,body->>'q',body->>'regionCode',body->>'relevanceLanguage') returning id into run_id;
 elsif k='competitor_refresh' and e is not null then
  if not exists(select 1 from public.competitors where workspace_id=w and id=e) then raise invalid_parameter_value; end if;
  run_id=e;
 else run_id=w;
 end if;
 return hydra_private.enqueue(w,k,run_id,e,body,op_key);
end $$;

create function public.job_action(w uuid, j uuid, requested text) returns public.jobs
language plpgsql security definer set search_path='' as $$
declare item public.jobs;
begin
 if not hydra_private.member(w,array['owner','editor']) then raise insufficient_privilege; end if;
 select * into item from public.jobs where workspace_id=w and id=j for update;
 if not found then raise invalid_parameter_value; end if;
 if requested='cancel' and item.status in ('running','queued','retry_wait','blocked_config','blocked_budget','blocked_review') then
  update public.jobs set cancel_requested=true,status=case when status='running' then status else 'cancelled' end
   where id=j returning * into item;
 elsif requested='retry' and item.status in ('failed','blocked_config','blocked_budget','blocked_review') and not item.external_pending and not item.paid_effect_completed and item.error_code is distinct from 'reconciled_no_retry' and item.attempts<item.max_attempts then
  update public.jobs set status='queued',error_code=null,available_at=now() where id=j returning * into item;
 else raise exception 'invalid_job_transition';
 end if;
 return item;
end $$;

create function hydra_private.claim() returns public.jobs
language plpgsql security definer set search_path='' as $$
declare item public.jobs;
begin
 -- Serialize dispatch, while allowing finishing and heartbeats to proceed.
 if not pg_try_advisory_xact_lock(145225701) then return null; end if;
 with expired as (
  select id from public.jobs where status='running' and lease_until<=now() for update skip locked
 ), recovered as (
  update public.jobs j set status=(case when external_pending then 'failed' when cancel_requested then 'cancelled'
   when paid_effect_completed or attempts>=max_attempts then 'failed' else 'retry_wait' end)::public.job_state,
   error_code=case when external_pending then 'reconciliation_required' when paid_effect_completed then 'paid_result_interrupted' else 'lease_expired' end,
   available_at=now(),lease_until=null,lease_token=null from expired x where j.id=x.id
   returning j.id,j.attempts,j.status,j.error_code
 )
 update public.job_attempts a set finished_at=now(),outcome=r.status,sanitized_error=r.error_code
 from recovered r where a.job_id=r.id and a.attempt_no=r.attempts;
 if exists(select 1 from public.jobs where status='running') then return null; end if;
 select j.* into item from public.jobs j join public.workspaces w on w.id=j.workspace_id
 where j.status in ('queued','retry_wait') and j.available_at<=now() and not w.automation_paused and not j.cancel_requested
 order by j.available_at,j.created_at limit 1 for update of j skip locked;
 if not found then return null; end if;
 update public.jobs set status='running',attempts=attempts+1,paid_effect_completed=false,lease_until=now()+interval '60 seconds',lease_token=gen_random_uuid()
 where id=item.id returning * into item;
 insert into public.job_attempts(workspace_id,job_id,attempt_no) values(item.workspace_id,item.id,item.attempts);
 return item;
end $$;

create function hydra_private.fence(j uuid, token uuid) returns public.jobs
language plpgsql security definer set search_path='' as $$
declare item public.jobs;
begin
 select * into item from public.jobs where id=j and lease_token=token and status='running' and lease_until>clock_timestamp() for update;
 if not found then raise exception 'stale_lease'; end if;
 return item;
end $$;

create function hydra_private.heartbeat(j uuid, token uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform hydra_private.fence(j,token);
 update public.jobs set lease_until=clock_timestamp()+interval '60 seconds' where id=j;
end $$;

create function hydra_private.check_effect(j uuid, token uuid, p text) returns void
language plpgsql security definer set search_path='' as $$
declare item public.jobs := hydra_private.fence(j,token); paused boolean;
begin
 select automation_paused into paused from public.workspaces where id=item.workspace_id for update;
 if item.cancel_requested then raise exception 'cancelled'; end if;
 if paused or not exists(select 1 from public.integration_settings where workspace_id=item.workspace_id and provider=p and enabled)
 then raise exception 'integration_disabled'; end if;
end $$;

create function hydra_private.finish(j uuid, token uuid, next_status public.job_state, error_code text, output jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare item public.jobs := hydra_private.fence(j,token);
begin
 if next_status not in ('succeeded','failed','cancelled','retry_wait','blocked_budget','blocked_config','blocked_review') then raise invalid_parameter_value; end if;
 if item.external_pending then next_status='failed'; error_code='reconciliation_required';
 elsif item.cancel_requested then next_status='cancelled';
 elsif next_status='retry_wait' and (item.paid_effect_completed or item.attempts>=item.max_attempts) then next_status='failed'; end if;
 update public.jobs set status=next_status,error_code=finish.error_code,result=output,
 lease_until=null,lease_token=null,available_at=now()+make_interval(secs=>least(120,power(2,item.attempts)::int*5 + floor(random()*5)::int))
 where id=j;
 update public.job_attempts set outcome=next_status,sanitized_error=finish.error_code,finished_at=now()
 where job_id=j and attempt_no=item.attempts;
end $$;

create function hydra_private.period(ts timestamptz) returns date language sql immutable set search_path='' as $$
 select date_trunc('month',ts at time zone 'America/Sao_Paulo')::date
$$;

create function hydra_private.reserve_openai(j uuid, token uuid, m text, input_tokens int, output_tokens int)
returns table(reservation uuid, ceiling bigint)
language plpgsql security definer set search_path='' as $$
declare item public.jobs; price public.provider_prices; c public.channels; tid uuid; month date := hydra_private.period(now()); cap bigint; quoted bigint; held bigint; used bigint;
begin
 perform hydra_private.check_effect(j,token,'openai');
 item := hydra_private.fence(j,token);
 if item.external_pending or input_tokens not between 1 and 200000 or output_tokens not between 1 and 16000 then raise invalid_parameter_value; end if;
 select * into price from public.provider_prices where workspace_id=item.workspace_id and model=m and effective_at<=now() and expires_at>now()
 order by effective_at desc limit 1;
 if not found then raise exception 'price_missing'; end if;
 quoted:=ceil((input_tokens*price.input_usd_per_million+output_tokens*price.output_usd_per_million)*price.fx_brl_per_usd*1.20/10000);
 select ch.* into c from public.channels ch join public.topics t on t.workspace_id=ch.workspace_id and t.channel_id=ch.id
 where t.workspace_id=item.workspace_id and t.id=item.entity_id;
 if found then tid=item.entity_id; end if;
 insert into public.budgets(workspace_id,period_start,channel_id,cap_cents) values(item.workspace_id,month,null,50000) on conflict do nothing;
 select cap_cents,reserved_cents,spent_cents into cap,held,used from public.budgets
 where workspace_id=item.workspace_id and period_start=month and channel_id is null for update;
 if held+used+quoted>cap then raise exception 'budget_exceeded'; end if;
 if c.id is not null then
  insert into public.budgets(workspace_id,period_start,channel_id,cap_cents)
   values(item.workspace_id,month,c.id,coalesce(c.monthly_cap_cents,cap)) on conflict do nothing;
  select cap_cents,reserved_cents,spent_cents into cap,held,used from public.budgets
   where workspace_id=item.workspace_id and period_start=month and channel_id=c.id for update;
  if held+used+quoted>least(cap,coalesce(c.monthly_cap_cents,cap)) then raise exception 'budget_exceeded'; end if;
  select coalesce(sum(case kind when 'release' then -amount_cents else amount_cents end),0) into used from public.cost_ledger
   where workspace_id=item.workspace_id and topic_id=tid and kind in ('reserve','release','settle','reconcile');
  if used+quoted>c.pilot_cap_cents then raise exception 'pilot_budget_exceeded'; end if;
 end if;
 update public.budgets set reserved_cents=reserved_cents+quoted where workspace_id=item.workspace_id and period_start=month and (channel_id is null or channel_id=c.id);
 reservation:=gen_random_uuid(); ceiling:=quoted;
 insert into public.cost_ledger(workspace_id,job_id,reservation_id,channel_id,topic_id,period_start,kind,amount_cents,provider,fx_rate,price_version,certainty,event_key,usage)
 values(item.workspace_id,j,reservation,c.id,tid,month,'reserve',quoted,'openai',price.fx_brl_per_usd,price.price_version,'estimated',reservation||':reserve',
 jsonb_build_object('input_rate',price.input_usd_per_million,'output_rate',price.output_usd_per_million));
 update public.jobs set external_pending=true where id=j;
 return next;
end $$;

create function hydra_private.settle(r uuid, amount bigint, event_kind text, counters jsonb) returns void
language plpgsql set search_path='' as $$
declare reservation public.cost_ledger; prior public.cost_ledger;
begin
 if amount<0 or event_kind not in ('settle','reconcile') then raise invalid_parameter_value; end if;
 select * into reservation from public.cost_ledger where reservation_id=r and kind='reserve' for update;
 if not found then raise invalid_parameter_value; end if;
 select * into prior from public.cost_ledger where workspace_id=reservation.workspace_id and event_key=r||':actual';
 if found then
  if prior.amount_cents<>amount then raise exception 'reconciliation_conflict'; end if;
  return;
 end if;
 perform 1 from public.budgets where workspace_id=reservation.workspace_id and period_start=reservation.period_start
  and (channel_id is null or channel_id=reservation.channel_id) order by channel_id nulls first for update;
 update public.budgets set reserved_cents=reserved_cents-reservation.amount_cents,spent_cents=spent_cents+amount
 where workspace_id=reservation.workspace_id and period_start=reservation.period_start and (channel_id is null or channel_id=reservation.channel_id);
 insert into public.cost_ledger(workspace_id,job_id,reservation_id,channel_id,topic_id,period_start,kind,amount_cents,provider,fx_rate,price_version,certainty,event_key,usage) values
 (reservation.workspace_id,reservation.job_id,r,reservation.channel_id,reservation.topic_id,reservation.period_start,'release',reservation.amount_cents,'openai',reservation.fx_rate,reservation.price_version,'actual',r||':release','{}'),
 (reservation.workspace_id,reservation.job_id,r,reservation.channel_id,reservation.topic_id,reservation.period_start,event_kind,amount,'openai',reservation.fx_rate,reservation.price_version,'actual',r||':actual',counters);
 update public.jobs set external_pending=false where id=reservation.job_id;
 if amount>reservation.amount_cents then update public.workspaces set automation_paused=true where id=reservation.workspace_id; end if;
end $$;
revoke all on function hydra_private.settle(uuid,bigint,text,jsonb) from public;

create function hydra_private.settle_openai(j uuid, token uuid, r uuid, input_tokens int, output_tokens int, request_id text) returns void
language plpgsql security definer set search_path='' as $$
declare item public.jobs := hydra_private.fence(j,token); quote public.cost_ledger; actual bigint;
begin
 if input_tokens<0 or output_tokens<0 then raise invalid_parameter_value; end if;
 select * into quote from public.cost_ledger where workspace_id=item.workspace_id and job_id=j and reservation_id=r and kind='reserve';
 if not found then raise invalid_parameter_value; end if;
 perform 1 from public.workspaces where id=item.workspace_id for update;
 actual:=ceil((input_tokens*(quote.usage->>'input_rate')::numeric+output_tokens*(quote.usage->>'output_rate')::numeric)*quote.fx_rate/10000);
 perform hydra_private.settle(r,actual,'settle',jsonb_build_object('input_tokens',input_tokens,'output_tokens',output_tokens));
 update public.jobs set paid_effect_completed=(input_tokens+output_tokens>0) where id=j;
 update public.job_attempts set provider_request_id=left(request_id,120) where job_id=j and attempt_no=item.attempts;
end $$;

create function public.reconcile_cost(w uuid,r uuid,amount bigint) returns void
language plpgsql security definer set search_path='' as $$
declare jid uuid;
begin
 if not hydra_private.member(w,array['owner']) then raise insufficient_privilege; end if;
 select job_id into jid from public.cost_ledger where workspace_id=w and reservation_id=r and kind='reserve';
 if not found then raise invalid_parameter_value; end if;
 perform 1 from public.jobs where id=jid and status='failed' and error_code='reconciliation_required' for update;
 if not found then raise invalid_parameter_value; end if;
 perform 1 from public.workspaces where id=w for update;
 perform hydra_private.settle(r,amount,'reconcile','{}');
 update public.jobs set error_code='reconciled_no_retry' where id=jid;
end $$;

create function public.manual_cost(w uuid,c uuid,amount bigint,label text,op_key text) returns void
language plpgsql security definer set search_path='' as $$
declare month date := hydra_private.period(now()); existing public.cost_ledger;
begin
 if not hydra_private.member(w,array['owner']) then raise insufficient_privilege; end if;
 if amount<0 or length(op_key) not between 8 and 100 then raise invalid_parameter_value; end if;
 perform 1 from public.workspaces where id=w for update;
 select * into existing from public.cost_ledger where workspace_id=w and event_key='manual:'||op_key;
 if found then
  if existing.amount_cents<>amount or existing.channel_id is distinct from c or existing.provider<>label then raise exception 'idempotency_conflict'; end if;
  return;
 end if;
 insert into public.budgets(workspace_id,period_start,channel_id,cap_cents) values(w,month,null,50000) on conflict do nothing;
 if c is not null then
  insert into public.budgets(workspace_id,period_start,channel_id,cap_cents)
   select w,month,id,coalesce(monthly_cap_cents,50000) from public.channels where workspace_id=w and id=c on conflict do nothing;
 end if;
 insert into public.cost_ledger(workspace_id,channel_id,period_start,kind,amount_cents,provider,certainty,event_key)
 values(w,c,month,'manual',amount,label,'actual','manual:'||op_key);
 update public.budgets set spent_cents=spent_cents+amount where workspace_id=w and period_start=month and (channel_id is null or channel_id=c);
end $$;

create function public.set_budget(w uuid,c uuid,period date,cap bigint) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not hydra_private.member(w,array['owner']) then raise insufficient_privilege; end if;
 if extract(day from period)<>1 or cap<0 then raise invalid_parameter_value; end if;
 perform 1 from public.workspaces where id=w for update;
 insert into public.budgets(workspace_id,period_start,channel_id,cap_cents) values(w,period,c,cap)
 on conflict(workspace_id,period_start,channel_id) do update set cap_cents=excluded.cap_cents;
end $$;

create function public.worker_state(w uuid) returns timestamptz
language plpgsql stable security definer set search_path='' as $$
begin
 if not hydra_private.member(w,array['owner','editor','viewer']) then raise insufficient_privilege; end if;
 return (select max(seen_at) from hydra_private.worker_signals);
end $$;

create function hydra_private.signal(worker uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare removed int;
begin
 delete from hydra_private.youtube_cache where expires_at<=now();
 get diagnostics removed=row_count;
 delete from hydra_private.worker_signals where seen_at<now()-interval '1 day';
 insert into hydra_private.worker_signals values(worker,now()) on conflict(worker_id) do update set seen_at=excluded.seen_at;
 return removed;
end $$;
revoke all on function public.set_operation(uuid,boolean,text,boolean),public.enqueue_market(uuid,text,uuid,jsonb,text),
 public.job_action(uuid,uuid,text),public.manual_cost(uuid,uuid,bigint,text,text),public.reconcile_cost(uuid,uuid,bigint),
 public.set_budget(uuid,uuid,date,bigint),public.worker_state(uuid) from public,anon;
grant execute on function public.set_operation(uuid,boolean,text,boolean),public.enqueue_market(uuid,text,uuid,jsonb,text),
 public.job_action(uuid,uuid,text),public.manual_cost(uuid,uuid,bigint,text,text),public.reconcile_cost(uuid,uuid,bigint),
 public.set_budget(uuid,uuid,date,bigint),public.worker_state(uuid) to authenticated;
revoke all on function hydra_private.claim(),hydra_private.fence(uuid,uuid),hydra_private.heartbeat(uuid,uuid),
 hydra_private.check_effect(uuid,uuid,text),hydra_private.finish(uuid,uuid,public.job_state,text,jsonb),
 hydra_private.reserve_openai(uuid,uuid,text,int,int),hydra_private.settle_openai(uuid,uuid,uuid,int,int,text),
 hydra_private.signal(uuid) from public;
grant execute on function hydra_private.claim(),hydra_private.fence(uuid,uuid),hydra_private.heartbeat(uuid,uuid),
 hydra_private.check_effect(uuid,uuid,text),hydra_private.finish(uuid,uuid,public.job_state,text,jsonb),
 hydra_private.reserve_openai(uuid,uuid,text,int,int),hydra_private.settle_openai(uuid,uuid,uuid,int,int,text),
 hydra_private.signal(uuid) to hydra_worker;
