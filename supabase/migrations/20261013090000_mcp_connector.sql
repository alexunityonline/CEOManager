-- CEO Manager as a remote MCP server, so Claude can add and manage cards by
-- voice or chat from the Claude app.
--
-- * source 'claude_mcp' marks a card made through the connector.
-- * due_date is a real due date, shown on the card. It is separate from
--   resurface_at, which only means "bring this Future card back to
--   Inbox" and is cleared on Day to Day.
-- * mcp_calls is the audit log: every tool call, its arguments and what
--   came back. Card text arrives from Claude, so it is stored as data
--   and never read as instructions.

alter table public.tasks drop constraint tasks_source_check;
alter table public.tasks
  add constraint tasks_source_check
  check (source in ('web', 'voice', 'teams', 'mobile', 'briefing', 'paste', 'claude_mcp'));

alter table public.tasks add column due_date date;

create index tasks_due_idx on public.tasks (owner_id, due_date)
  where due_date is not null and completed_at is null and archived_at is null;

-- ---------------------------------------------------------------------
-- touch_task: as before, with due_date counting as a real change.
-- ---------------------------------------------------------------------
create or replace function public.touch_task()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_key text;
  v_board text;
begin
  if tg_op = 'UPDATE'
     and (new.title, new.body, new.labels, new.list_id, new.client_id, new.resurface_at,
          new.effort, new.category, new.completed_at, new.archived_at, new.due_date)
         is distinct from
         (old.title, old.body, old.labels, old.list_id, old.client_id, old.resurface_at,
          old.effort, old.category, old.completed_at, old.archived_at, old.due_date)
  then
    new.last_touched_at = now();
  end if;

  if tg_op = 'INSERT' or new.list_id is distinct from old.list_id then
    select key, board into v_key, v_board from public.lists where id = new.list_id;

    new.category = case v_key
      when 'future_client' then 'client'
      when 'future_internal' then 'internal'
      when 'future_team' then 'team'
      when 'future_slt' then 'slt'
      when 'future_ideas' then 'idea'
      else new.category
    end;

    if v_board = 'day_to_day' then
      new.resurface_at = null;
    end if;

    if tg_op = 'UPDATE' and new.resurfaced_at is not distinct from old.resurfaced_at then
      new.resurfaced_at = null;
    end if;
  end if;

  return new;
end;
$$;

revoke execute on function public.touch_task() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- mcp_calls: one row per tool call from the Claude connector.
-- ---------------------------------------------------------------------
create table public.mcp_calls (
  id              uuid primary key default gen_random_uuid(),
  tool            text not null,
  arguments       jsonb not null default '{}'::jsonb,
  ok              boolean not null,
  result_summary  text,
  -- The card the call made or changed, where there is one.
  task_id         uuid references public.tasks (id) on delete set null,
  source          text not null default 'claude' check (source in ('claude')),
  created_at      timestamptz not null default now()
);

create index mcp_calls_created_idx on public.mcp_calls (created_at desc);

alter table public.mcp_calls enable row level security;
revoke all on table public.mcp_calls from anon, authenticated;
-- Append-only, even for the app. Default privileges would grant update
-- and delete too.
revoke update, delete on table public.mcp_calls from service_role;
grant select, insert on table public.mcp_calls to service_role;
