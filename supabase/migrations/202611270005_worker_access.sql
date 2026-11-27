create function hydra_private.youtube_call(j uuid,token uuid,searches int,units int) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform hydra_private.check_effect(j,token,'youtube');
 if not hydra_private.reserve_quota(searches,units) then raise exception 'youtube_quota_local'; end if;
 update public.market_runs m set quota_usage=quota_usage+searches+units,updated_at=now()
 from public.jobs r where r.id=j and r.entity_id=m.id and r.workspace_id=m.workspace_id and r.kind='market_search';
end $$;
create function hydra_private.market_context(j uuid,token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare item public.jobs := hydra_private.fence(j,token); source jsonb; cache jsonb; entry text;
begin
 if item.kind='market_search' then
  if item.input ? 'previous_run' then
   select payload into source from hydra_private.youtube_cache where workspace_id=item.workspace_id
   and resource_type='search' and external_id=item.input->>'previous_run' and expires_at>now();
   if source is null or source->>'nextPageToken' is null or source->'definition' is distinct from item.input-'previous_run'
   then raise exception 'page_expired'; end if;
  end if;
  if source is null then
   select payload into cache from hydra_private.youtube_cache where workspace_id=item.workspace_id and resource_type='search' and expires_at>now()
    and payload->'definition'=item.input and not coalesce((payload->>'isContinuation')::boolean,false)
    order by fetched_at desc limit 1;
  end if;
  return jsonb_build_object('token',source->>'nextPageToken','cached',cache);
 elsif item.kind='competitor_refresh' then
  entry:=item.input->>'identifier';
  if item.input_version is not null then
   select channel_external_id into entry from public.competitors where workspace_id=item.workspace_id and id=item.input_version;
  end if;
  return jsonb_build_object('identifier',entry);
 end if;
 return '{}';
end $$;

create function hydra_private.finish_market(j uuid,token uuid,body jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare item public.jobs := hydra_private.fence(j,token); competitor_id uuid; existing_time timestamptz;
begin
 if item.cancel_requested then perform hydra_private.finish(j,token,'cancelled','cancel_requested',null); return; end if;
 if item.kind='market_search' then
  if body ? 'cache_source' then
   select fetched_at into existing_time from hydra_private.youtube_cache where workspace_id=item.workspace_id and resource_type='search'
     and external_id=body->>'cache_source' and expires_at>now();
   if not found then raise exception 'page_expired'; end if;
  else existing_time:=now(); end if;
  insert into hydra_private.youtube_cache(workspace_id,resource_type,external_id,payload,fetched_at,expires_at)
   values(item.workspace_id,'search',item.entity_id::text,(body-'cache_source')||jsonb_build_object('cache_source',item.entity_id),
    existing_time,existing_time+interval '7 days')
   on conflict(workspace_id,resource_type,external_id) do update set payload=excluded.payload,fetched_at=excluded.fetched_at,expires_at=excluded.expires_at;
  update public.market_runs set state='complete',updated_at=now() where workspace_id=item.workspace_id and id=item.entity_id;
 elsif item.kind='competitor_refresh' then
  if item.input_version is not null then
   update public.competitors set updated_at=now(),verification_status='verified'
    where workspace_id=item.workspace_id and id=item.input_version and channel_external_id=body#>>'{channel,id}'
    returning id into competitor_id;
   if not found then raise exception 'competitor_identity_changed'; end if;
  else
   insert into public.competitors(workspace_id,channel_external_id,user_note,segment,verification_status)
    values(item.workspace_id,body#>>'{channel,id}',coalesce(item.input->>'note',''),item.input->>'segment','verified')
    on conflict(workspace_id,channel_external_id) do update set updated_at=now(),verification_status='verified'
    returning id into competitor_id;
   if item.input->>'channel_id' is not null then
    insert into public.competitor_links(workspace_id,competitor_id,channel_id)
     values(item.workspace_id,competitor_id,(item.input->>'channel_id')::uuid) on conflict do nothing;
   end if;
  end if;
  insert into hydra_private.youtube_cache(workspace_id,resource_type,external_id,payload,expires_at)
  values(item.workspace_id,'channel',body#>>'{channel,id}',body->'channel'-'playlist',now()+interval '7 days'),
        (item.workspace_id,'uploads',body#>>'{channel,id}',body->'uploads',now()+interval '7 days')
  on conflict(workspace_id,resource_type,external_id) do update set payload=excluded.payload,expires_at=excluded.expires_at,fetched_at=now();
 elsif item.kind in ('youtube_check','openai_check') then
  insert into public.integration_settings(workspace_id,provider,status,last_check_at)
   values(item.workspace_id,split_part(item.kind,'_',1),'ok',now())
   on conflict(workspace_id,provider) do update set status='ok',last_check_at=now(),updated_at=now();
 else raise invalid_parameter_value; end if;
 perform hydra_private.finish(j,token,'succeeded',null,case when competitor_id is not null then jsonb_build_object('competitor_id',competitor_id) end);
end $$;
create function hydra_private.job_status_projection() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.kind='market_search' and new.status in ('failed','cancelled','blocked_config','blocked_budget','blocked_review') then
  update public.market_runs set state='failed',updated_at=now() where workspace_id=new.workspace_id and id=new.entity_id;
 elsif new.kind='market_search' and new.status='queued' then
  update public.market_runs set state='pending',updated_at=now() where workspace_id=new.workspace_id and id=new.entity_id;
 elsif new.kind in ('youtube_check','openai_check') and new.status in ('failed','blocked_config','blocked_budget') then
  insert into public.integration_settings(workspace_id,provider,status,last_check_at)
   values(new.workspace_id,split_part(new.kind,'_',1),case when new.status='failed' then 'failed' else 'blocked' end,now())
   on conflict(workspace_id,provider) do update set status=excluded.status,last_check_at=now(),updated_at=now();
 end if;
 return new;
end $$;
create trigger job_projection after update of status on jobs for each row
 when(old.status is distinct from new.status) execute function hydra_private.job_status_projection();
revoke all on function hydra_private.job_status_projection() from public;

create function public.configure_price(w uuid,body jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not hydra_private.member(w,array['owner']) then raise insufficient_privilege; end if;
 insert into public.provider_prices(workspace_id,model,price_version,input_usd_per_million,output_usd_per_million,
 fx_brl_per_usd,source_url,fx_source_url,effective_at,expires_at)
 values(w,body->>'model',body->>'price_version',(body->>'input_usd_per_million')::numeric,(body->>'output_usd_per_million')::numeric,
 (body->>'fx_brl_per_usd')::numeric,body->>'source_url',body->>'fx_source_url',(body->>'effective_at')::timestamptz,(body->>'expires_at')::timestamptz);
end $$;
create function public.enqueue_openai_check(w uuid,op_key text) returns public.jobs
language plpgsql security definer set search_path='' as $$
begin
 if not hydra_private.member(w,array['owner']) then raise insufficient_privilege; end if;
 return hydra_private.enqueue(w,'openai_check',w,null,'{}',op_key);
end $$;

create table hydra_private.request_limits (
 actor uuid not null, bucket timestamptz not null, tally int not null, primary key(actor,bucket)
);
alter table hydra_private.request_limits enable row level security;
create function public.consume_mutation(w uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare allowed boolean;
begin
 if not hydra_private.member(w,array['owner','editor']) then raise insufficient_privilege; end if;
 insert into hydra_private.request_limits(actor,bucket,tally) values(auth.uid(),date_trunc('minute',now()),1)
 on conflict(actor,bucket) do update set tally=request_limits.tally+1 where request_limits.tally<60 returning true into allowed;
 return coalesce(allowed,false);
end $$;
create function hydra_private.housekeep() returns void
language plpgsql security definer set search_path='' as $$
begin
 delete from hydra_private.request_limits where bucket<now()-interval '1 hour';
 delete from hydra_private.youtube_quota where provider_day<current_date-2;
end $$;
revoke all on function hydra_private.youtube_call(uuid,uuid,int,int),hydra_private.market_context(uuid,uuid),
 hydra_private.finish_market(uuid,uuid,jsonb),hydra_private.housekeep() from public;
grant execute on function hydra_private.youtube_call(uuid,uuid,int,int),hydra_private.market_context(uuid,uuid),
 hydra_private.finish_market(uuid,uuid,jsonb),hydra_private.housekeep() to hydra_worker;
revoke all on function public.configure_price(uuid,jsonb),public.enqueue_openai_check(uuid,text),public.consume_mutation(uuid) from public,anon;
grant execute on function public.configure_price(uuid,jsonb),public.enqueue_openai_check(uuid,text),public.consume_mutation(uuid) to authenticated;
