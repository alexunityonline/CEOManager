-- Task board logic that belongs in the database, so it holds however a
-- card arrives (web now, voice and Teams later).

-- ---------------------------------------------------------------------
-- unity_bot handoff: applying the label queues an agent job.
-- The agent does not run. It plans, then waits for approval (step 6).
-- Removing the label leaves any existing job alone for now.
-- ---------------------------------------------------------------------
create or replace function public.queue_unity_bot_job()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if 'unity_bot' = any (new.labels)
     and (tg_op = 'INSERT' or not ('unity_bot' = any (old.labels)))
     and new.archived_at is null
     and new.completed_at is null
  then
    insert into public.agent_jobs (task_id, agent, status)
    values (new.id, 'unity_bot', 'queued')
    on conflict (task_id) where status not in ('done', 'failed') do nothing;
  end if;
  return new;
end;
$$;

create trigger tasks_queue_unity_bot_job
  after insert or update of labels on public.tasks
  for each row execute function public.queue_unity_bot_job();

revoke execute on function public.queue_unity_bot_job() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- reorder_tasks: after a drag, set the destination list's order in one
-- atomic statement. p_ids is the full ordered list of card ids.
-- Only callable with the secret key (service_role).
-- ---------------------------------------------------------------------
create or replace function public.reorder_tasks(p_owner uuid, p_list text, p_ids uuid[])
returns void
language sql
set search_path = ''
as $$
  update public.tasks as t
     set list = p_list,
         position = o.ord * 1000
    from unnest(p_ids) with ordinality as o (id, ord)
   where t.id = o.id
     and t.owner_id = p_owner;
$$;

revoke execute on function public.reorder_tasks(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.reorder_tasks(uuid, text, uuid[]) to service_role;

-- ---------------------------------------------------------------------
-- The owner. Real data, not mock, so it lives in a migration.
-- ---------------------------------------------------------------------
insert into public.users (email, display_name, role)
values ('max.planck@unity.online', 'Max Planck', 'owner')
on conflict (email) do nothing;
