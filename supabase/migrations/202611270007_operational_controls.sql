alter table jobs add column paused boolean not null default false;
create function public.pause_job(w uuid,j uuid,pause boolean) returns public.jobs
language plpgsql security definer set search_path='' as $$
declare item public.jobs;
begin
 if not hydra_private.member(w,array['owner','editor']) then raise insufficient_privilege; end if;
 select * into item from public.jobs where workspace_id=w and id=j for update;
 if not found then raise invalid_parameter_value; end if;
 if item.status not in ('queued','retry_wait') or item.cancel_requested then raise exception 'invalid_job_transition'; end if;
 if item.paused=pause then return item; end if;
 update public.jobs set paused=pause,available_at=case when pause then 'infinity'::timestamptz else now() end
 where id=j returning * into item;
 insert into public.audit_events(workspace_id,actor_type,actor_id,action,target_type,target_id,trace_id)
 values(w,'user',auth.uid(),case when pause then 'job_paused' else 'job_resumed' end,'jobs',j,item.trace_id);
 return item;
end $$;
revoke all on function public.pause_job(uuid,uuid,boolean) from public,anon;
grant execute on function public.pause_job(uuid,uuid,boolean) to authenticated;

create table hydra_private.youtube_policy (
 singleton boolean primary key default true check(singleton),
 max_searches int not null default 20 check(max_searches between 0 and 100),
 max_other_units int not null default 1000 check(max_other_units between 0 and 10000)
);
alter table hydra_private.youtube_policy enable row level security;
insert into hydra_private.youtube_policy default values;
create or replace function hydra_private.reserve_quota(searches integer, units integer) returns boolean
language plpgsql set search_path='' as $$
declare day date := (now() at time zone 'America/Los_Angeles')::date; limits hydra_private.youtube_policy;
begin
 select * into limits from hydra_private.youtube_policy where singleton;
 if not found or searches not between 0 and limits.max_searches or units not between 0 and limits.max_other_units then return false; end if;
 insert into hydra_private.youtube_quota(provider_day) values(day) on conflict do nothing;
 update hydra_private.youtube_quota q set searches=q.searches+reserve_quota.searches, units=q.units+reserve_quota.units
 where provider_day=day and q.searches+reserve_quota.searches<=limits.max_searches and q.units+reserve_quota.units<=limits.max_other_units;
 return found;
end $$;

-- PostgREST exposes invoker wrappers only. Every privileged implementation remains in the private schema.
do $$
declare obj record; call_args text;
begin
 for obj in
  select p.proname,p.pronargs,pg_get_function_identity_arguments(p.oid) identity_args,
   pg_get_function_arguments(p.oid) args,pg_get_function_result(p.oid) return_type
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prosecdef and p.proname=any(array[
   'market_data','set_operation','enqueue_market','job_action','pause_job','manual_cost','reconcile_cost','set_budget',
   'worker_state','topic_action','save_editorial','approve_editorial','enqueue_editorial','configure_price',
   'enqueue_openai_check','consume_mutation'
  ])
 loop
  select string_agg('$'||i,', ' order by i) into call_args from generate_series(1,obj.pronargs) i;
  execute format('alter function public.%I(%s) set schema hydra_private',obj.proname,obj.identity_args);
  execute format('create function public.%I(%s) returns %s language sql security invoker set search_path='''' as %L',
   obj.proname,obj.args,obj.return_type,format('select hydra_private.%I(%s)',obj.proname,call_args));
  execute format('revoke all on function public.%I(%s) from public,anon',obj.proname,obj.identity_args);
  execute format('grant execute on function public.%I(%s) to authenticated',obj.proname,obj.identity_args);
 end loop;
end $$;
