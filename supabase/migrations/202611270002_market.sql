create table competitors (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 channel_external_id varchar(24) not null check(channel_external_id ~ '^UC[A-Za-z0-9_-]{22}$'),
 user_note varchar(2000) not null default '', segment varchar(80) not null,
 verification_status text not null check(verification_status in ('identified','verified','pending')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(workspace_id,id), unique(workspace_id,channel_external_id)
);
create table competitor_links (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 competitor_id uuid not null, channel_id uuid not null, created_at timestamptz not null default now(),
 unique(workspace_id,competitor_id,channel_id),
 foreign key(workspace_id,competitor_id) references competitors(workspace_id,id),
 foreign key(workspace_id,channel_id) references channels(workspace_id,id)
);
create table market_runs (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 query varchar(150) not null, region char(2), language varchar(12), state text not null default 'pending'
 check(state in ('pending','complete','failed')), quota_usage integer not null default 0 check(quota_usage>=0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(workspace_id,id)
);
create table hydra_private.youtube_cache (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 resource_type text not null check(resource_type in ('search','channel','uploads')),
 external_id varchar(120) not null, payload jsonb not null, provider text not null default 'youtube',
 fetched_at timestamptz not null default now(), expires_at timestamptz not null,
 check(expires_at > fetched_at and expires_at <= fetched_at + interval '30 days'),
 unique(workspace_id,resource_type,external_id)
);
create index youtube_expiry on hydra_private.youtube_cache(expires_at);
create table hydra_private.youtube_quota (
 provider_day date primary key, searches integer not null default 0, units integer not null default 0
);
create function hydra_private.reserve_quota(searches integer, units integer) returns boolean
language plpgsql set search_path='' as $$
declare day date := (now() at time zone 'America/Los_Angeles')::date;
begin
 if searches not between 0 and 20 or units not between 0 and 1000 then return false; end if;
 insert into hydra_private.youtube_quota(provider_day) values(day) on conflict do nothing;
 update hydra_private.youtube_quota q set searches=q.searches+reserve_quota.searches, units=q.units+reserve_quota.units
 where provider_day=day and q.searches+reserve_quota.searches<=20 and q.units+reserve_quota.units<=1000;
 return found;
end $$;
revoke all on function hydra_private.reserve_quota(integer,integer) from public;
alter table hydra_private.youtube_cache enable row level security;
alter table hydra_private.youtube_quota enable row level security;
do $$ declare t text;
begin
 foreach t in array array['competitors','competitor_links','market_runs'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy member_read on public.%I for select to authenticated using(hydra_private.member(workspace_id,array[''owner'',''editor'',''viewer'']))',t);
  execute format('create trigger audit_change after insert or update on public.%I for each row execute function hydra_private.audit()',t);
 end loop;
end $$;
create function public.market_data(w uuid, resource text, external text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare doc jsonb;
begin
 if not hydra_private.member(w,array['owner','editor','viewer']) then raise insufficient_privilege; end if;
 select jsonb_build_object('data',case when resource='search' then (payload-'nextPageToken'-'cache_source')||jsonb_build_object('hasNextPage',payload->>'nextPageToken' is not null) else payload end,'fetched_at',fetched_at,'expires_at',expires_at) into doc
 from hydra_private.youtube_cache where workspace_id=w and resource_type=resource and external_id=external and expires_at>now();
 return doc;
end $$;
revoke all on function public.market_data(uuid,text,text) from public,anon;
grant execute on function public.market_data(uuid,text,text) to authenticated;
