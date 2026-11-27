-- Keep rubric totals and provenance correct for clients using PostgREST directly.
create function hydra_private.validate_assessment() returns trigger
language plpgsql set search_path='' as $$
declare criterion text; weight int; raw numeric; total_score numeric:=0;
begin
 if jsonb_typeof(new.manual_scores) is distinct from 'object' or jsonb_typeof(new.justifications) is distinct from 'object' then
  raise invalid_parameter_value;
 end if;
 if (select count(*) from jsonb_object_keys(new.manual_scores))<>7 or
    (select count(*) from jsonb_object_keys(new.justifications))<>7 then raise invalid_parameter_value; end if;
 for criterion,weight in select * from (values ('demand',25),('opportunity',20),('longevity',15),('sources',15),
    ('visual',10),('commercial',10),('originality',5)) rubric(criterion,weight) loop
  if jsonb_typeof(new.manual_scores->criterion) is distinct from 'number' or
     jsonb_typeof(new.justifications->criterion) is distinct from 'string' or
     length(btrim(new.justifications->>criterion)) not between 1 and 1000 then raise invalid_parameter_value; end if;
  raw:=(new.manual_scores->>criterion)::numeric;
  if raw not between 0 and 10 or raw<>round(raw,1) then raise invalid_parameter_value; end if;
  total_score:=total_score+raw*weight/10;
 end loop;
 new.total:=total_score;
 return new;
end $$;
create trigger assessment_integrity before insert on editorial_assessments
 for each row execute function hydra_private.validate_assessment();
revoke all on function hydra_private.validate_assessment(),hydra_private.touch() from public;

create or replace function hydra_private.audit() returns trigger
language plpgsql security definer set search_path='' as $$
declare old_state jsonb; new_state jsonb; trace uuid; supplied text;
begin
 if TG_TABLE_NAME in ('topics','jobs') then
  if TG_OP='UPDATE' then old_state=to_jsonb(old)->case TG_TABLE_NAME when 'jobs' then 'status' else 'state' end; end if;
  new_state=to_jsonb(new)->case TG_TABLE_NAME when 'jobs' then 'status' else 'state' end;
 end if;
 supplied:= coalesce(to_jsonb(new)->>'trace_id',nullif(current_setting('request.headers',true),'')::jsonb->>'x-hydra-trace');
 if supplied ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then trace:=supplied::uuid; end if;
 insert into public.audit_events(workspace_id,actor_type,actor_id,action,target_type,target_id,trace_id,redacted_metadata)
 values(new.workspace_id, case when auth.uid() is not null then 'user'
   when current_setting('role',true)='hydra_worker' or pg_has_role(session_user,'hydra_worker','MEMBER') and session_user<>'postgres' then 'worker'
   else 'system' end,
 auth.uid(),lower(TG_OP),TG_TABLE_NAME,new.id,coalesce(trace,gen_random_uuid()),
 jsonb_strip_nulls(jsonb_build_object('previous_state',old_state,'state',new_state)));
 return new;
end $$;
