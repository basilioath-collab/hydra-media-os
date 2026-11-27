create schema hydra_private;
revoke all on schema hydra_private from public;
grant usage on schema hydra_private to authenticated;
create table workspaces (
 id uuid primary key default gen_random_uuid(), name varchar(120) not null,
 timezone text not null default 'America/Sao_Paulo', currency text not null default 'BRL' check(currency='BRL'),
 automation_paused boolean not null default true, created_at timestamptz not null default now()
);
create table memberships (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 user_id uuid not null references auth.users on delete cascade,
 role text not null check(role in ('owner','editor','viewer')), created_at timestamptz not null default now(),
 unique(workspace_id,user_id)
);
create function hydra_private.member(w uuid, roles text[]) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.memberships where workspace_id=w and user_id=(select auth.uid()) and role=any(roles))
$$;
revoke all on function hydra_private.member(uuid,text[]) from public;
grant execute on function hydra_private.member(uuid,text[]) to authenticated;

create table channels (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 slug varchar(80) not null check(slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'), name varchar(120) not null,
 language varchar(20) not null default 'en-US', niche varchar(200) not null, audience varchar(500) not null default '',
 editorial_profile jsonb not null default '{}' check(jsonb_typeof(editorial_profile)='object'),
 active boolean not null default true, monthly_cap_cents bigint check(monthly_cap_cents>=0),
 pilot_cap_cents bigint not null default 2500 check(pilot_cap_cents>=0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(workspace_id,id), unique(workspace_id,slug)
);
create type topic_state as enum ('draft','selected','research_pending','research_review','script_pending','script_review','fact_check_pending','factual_review','storyboard_pending','approval_pending','approved_for_pilot','blocked','archived','rejected');
create table topics (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 channel_id uuid not null, code varchar(40) not null, title varchar(250) not null, angle varchar(3000) not null default '',
 category varchar(100) not null default '', tags varchar(40)[] not null default '{}' check(cardinality(tags)<=15),
 priority smallint not null default 0 check(priority between 0 and 10), pilot boolean not null default false,
 state topic_state not null default 'draft', reason varchar(500), origin varchar(40) not null default 'manual',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(workspace_id,id), unique(workspace_id,code), foreign key(workspace_id,channel_id) references channels(workspace_id,id)
);
create index topics_channel_state on topics(workspace_id,channel_id,state);
create table editorial_assessments (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 topic_id uuid not null, rubric_version integer not null check(rubric_version=1), manual_scores jsonb not null,
 justifications jsonb not null, total numeric(5,2) not null check(total between 0 and 100),
 author_id uuid not null default auth.uid() references auth.users, provenance text not null default 'manual' check(provenance='manual'),
 created_at timestamptz not null default now(),
 foreign key(workspace_id,topic_id) references topics(workspace_id,id)
);
create table audit_events (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces,
 actor_type text not null check(actor_type in ('user','worker','system')), actor_id uuid,
 action varchar(80) not null, target_type varchar(80) not null, target_id uuid not null,
 trace_id uuid not null default gen_random_uuid(), redacted_metadata jsonb not null default '{}',
 created_at timestamptz not null default now()
);
create index audit_workspace_created on audit_events(workspace_id, created_at desc);
create function hydra_private.audit() returns trigger
language plpgsql security definer set search_path='' as $$
declare old_state jsonb; new_state jsonb;
begin
 if TG_OP='UPDATE' and TG_TABLE_NAME='topics' then old_state=to_jsonb(old)->'state'; new_state=to_jsonb(new)->'state'; end if;
 insert into public.audit_events(workspace_id,actor_type,actor_id,action,target_type,target_id,redacted_metadata)
 values(new.workspace_id, case when auth.uid() is null then 'system' else 'user' end,auth.uid(),lower(TG_OP),TG_TABLE_NAME,new.id,
 jsonb_strip_nulls(jsonb_build_object('previous_state',old_state,'state',new_state)));
 return new;
end $$;
revoke all on function hydra_private.audit() from public;
create function hydra_private.touch() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at=now(); return new; end $$;
create trigger channels_touch before update on channels for each row execute function hydra_private.touch();
create trigger topics_touch before update on topics for each row execute function hydra_private.touch();

revoke all on workspaces,memberships,channels,topics,editorial_assessments,audit_events from anon,authenticated;
alter table workspaces enable row level security;
alter table memberships enable row level security;
grant select on workspaces,memberships to authenticated;
create policy workspace_read on workspaces for select to authenticated using(hydra_private.member(id,array['owner','editor','viewer']));
create policy memberships_read on memberships for select to authenticated using(user_id=(select auth.uid()));
do $$
declare t text;
begin
 foreach t in array array['channels','topics','editorial_assessments','audit_events'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy member_read on public.%I for select to authenticated using (hydra_private.member(workspace_id,array[''owner'',''editor'',''viewer'']))',t);
 end loop;
 foreach t in array array['channels','topics','editorial_assessments'] loop
  execute format('create policy editor_insert on public.%I for insert to authenticated with check (hydra_private.member(workspace_id,array[''owner'',''editor'']))',t);
  execute format('create trigger audit_change after insert or update on public.%I for each row execute function hydra_private.audit()',t);
 end loop;
 foreach t in array array['channels','topics'] loop
  execute format('create policy editor_update on public.%I for update to authenticated using (hydra_private.member(workspace_id,array[''owner'',''editor''])) with check (hydra_private.member(workspace_id,array[''owner'',''editor'']))',t);
 end loop;
end $$;
grant insert(workspace_id,slug,name,language,niche,audience,editorial_profile,active,monthly_cap_cents,pilot_cap_cents),
 update(slug,name,language,niche,audience,editorial_profile,active,monthly_cap_cents,pilot_cap_cents) on channels to authenticated;
grant insert(workspace_id,channel_id,code,title,angle,category,tags,priority,pilot,origin),
 update(title,angle,category,tags,priority,pilot) on topics to authenticated;
grant insert(workspace_id,topic_id,rubric_version,manual_scores,justifications,total) on editorial_assessments to authenticated;
