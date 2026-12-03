-- Approve and reject agent plans from the Command view.
--
-- * agent_jobs gains a 'rejected' status. A rejected plan is finished,
--   so it no longer holds the one-unfinished-job-per-card slot, and
--   applying unity_bot again queues a fresh job.
-- * action_feedback takes 'approved' and 'rejected', so every plan
--   decision is logged against the card. A plan Alex keeps rejecting is
--   the evidence for tuning the agent later.

alter table public.agent_jobs drop constraint agent_jobs_status_check;
alter table public.agent_jobs
  add constraint agent_jobs_status_check
  check (status in ('queued', 'planned', 'approved', 'running', 'done', 'failed', 'rejected'));

drop index public.agent_jobs_one_active_per_task;
create unique index agent_jobs_one_active_per_task
  on public.agent_jobs (task_id)
  where status not in ('done', 'failed', 'rejected');

-- The conflict target must match the new index predicate.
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
    on conflict (task_id) where status not in ('done', 'failed', 'rejected') do nothing;
  end if;
  return new;
end;
$$;

revoke execute on function public.queue_unity_bot_job() from public, anon, authenticated;

alter table public.action_feedback drop constraint action_feedback_kind_check;
alter table public.action_feedback
  add constraint action_feedback_kind_check
  check (kind in (
    'snoozed', 'dismissed', 'moved', 'completed', 'delegated', 'sent_to_bot',
    'parked', 'resurfaced', 'kept', 'rescheduled', 'archived',
    'approved', 'rejected'
  ));
