-- Future board alongside Day to Day.
--
-- Two boards over the same cards. A list belongs to a board, and a card's
-- board is its list's board, so moving a card between boards is a change
-- of list_id, never a copy. Future holds work that is not for this week:
-- parked cards, ideas and the Trello import still to sort.
--
-- Future cards can carry a resurface date. A daily job moves due cards
-- into Inbox for triage, marked so it is clear they came from Future.

-- ---------------------------------------------------------------------
-- Lists get a board. Existing lists are all Day to Day.
-- ---------------------------------------------------------------------
alter table public.lists
  add column board text not null default 'day_to_day'
    check (board in ('day_to_day', 'future'));

alter table public.lists drop constraint lists_key_check;
alter table public.lists
  add constraint lists_key_check
  check (key in (
    'inbox', 'today', 'tomorrow', 'urgent', 'senior_leadership', 'waiting_on_client',
    'future_client', 'future_internal', 'future_team', 'future_slt', 'future_ideas', 'future_imported'
  ));

-- Built-in Future lists live on Future, the rest on Day to Day.
alter table public.lists
  add constraint lists_key_matches_board
  check (key is null or starts_with(key, 'future_') = (board = 'future'));

-- Built-in, so they can be renamed and reordered but never archived.
insert into public.lists (owner_id, key, name, position, board)
select u.id, v.key, v.name, v.position, 'future'
  from public.users u
 cross join (values
   ('future_client', 'Client', 1000),
   ('future_internal', 'Internal tooling / Jeff', 2000),
   ('future_team', 'Team', 3000),
   ('future_slt', 'SLT', 4000),
   ('future_ideas', 'Ideas', 5000),
   ('future_imported', 'Imported (to sort)', 6000)
 ) as v (key, name, position)
 where not exists (select 1 from public.lists l where l.owner_id = u.id and l.key = v.key);

-- ---------------------------------------------------------------------
-- Card fields.
-- ---------------------------------------------------------------------
alter table public.tasks
  -- Optional day a Future card comes back to Inbox.
  add column resurface_at date,
  add column effort text check (effort in ('quick', 'hour', 'half_day', 'project')),
  add column category text check (category in ('client', 'internal', 'team', 'slt', 'idea')),
  -- Last time Max changed the card. Unlike updated_at, reordering and
  -- briefing repeats do not count. Drives the morning suggestions and
  -- the 90 day prune.
  add column last_touched_at timestamptz,
  -- Set when the resurface job moves a card into Inbox. Cleared when the
  -- card next changes list.
  add column resurfaced_at timestamptz;

-- Backfill without bumping updated_at on every card.
alter table public.tasks disable trigger tasks_set_updated_at;
update public.tasks set last_touched_at = updated_at;
alter table public.tasks enable trigger tasks_set_updated_at;

alter table public.tasks
  alter column last_touched_at set default now(),
  alter column last_touched_at set not null;

create index tasks_resurface_idx on public.tasks (resurface_at)
  where resurface_at is not null and completed_at is null and archived_at is null;
create index tasks_touched_idx on public.tasks (owner_id, last_touched_at)
  where completed_at is null and archived_at is null;

-- ---------------------------------------------------------------------
-- touch_task: keeps last_touched_at honest and applies the list rules,
-- however the card moves (dialog, drag, park, resurface job).
--   * A real change to the card counts as a touch. Position alone does
--     not, and neither do briefing bumps (seen_count, last_seen_at).
--   * Moving into a Future category list sets the card's category.
--   * Moving onto Day to Day clears resurface_at, so no stale date
--     lingers on a card that is already back.
--   * Changing list clears the resurfaced marker, unless this same
--     update is the one setting it.
-- ---------------------------------------------------------------------
create function public.touch_task()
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
          new.effort, new.category, new.completed_at, new.archived_at)
         is distinct from
         (old.title, old.body, old.labels, old.list_id, old.client_id, old.resurface_at,
          old.effort, old.category, old.completed_at, old.archived_at)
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

create trigger tasks_touch
  before insert or update on public.tasks
  for each row execute function public.touch_task();

revoke execute on function public.touch_task() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- action_feedback covers cards as well as ranked actions: parking,
-- resurfacing, morning suggestion snoozes and dismissals, the prune
-- review and, next, Inbox triage.
-- ---------------------------------------------------------------------
alter table public.action_feedback alter column action_id drop not null;
alter table public.action_feedback
  add column task_id uuid references public.tasks (id) on delete cascade,
  -- Context for the event, e.g. the lists moved between or the date set.
  add column detail jsonb not null default '{}'::jsonb,
  add constraint action_feedback_has_subject check (action_id is not null or task_id is not null);

alter table public.action_feedback drop constraint action_feedback_kind_check;
alter table public.action_feedback
  add constraint action_feedback_kind_check
  check (kind in (
    'snoozed', 'dismissed', 'moved', 'completed', 'delegated', 'sent_to_bot',
    'parked', 'resurfaced', 'kept', 'rescheduled', 'archived'
  ));

create index action_feedback_task_idx on public.action_feedback (task_id, created_at desc)
  where task_id is not null;

-- ---------------------------------------------------------------------
-- resurface_future_cards: move every Future card due on or before
-- p_today to the bottom of Inbox, in one step, and log each move.
-- Returns how many cards moved.
-- ---------------------------------------------------------------------
create function public.resurface_future_cards(p_owner uuid, p_today date)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_inbox uuid;
  v_base double precision;
  v_count integer;
begin
  select id into v_inbox from public.lists where owner_id = p_owner and key = 'inbox';
  if v_inbox is null then
    raise exception 'Inbox not found';
  end if;

  select coalesce(max(position), 0) into v_base
    from public.tasks
   where list_id = v_inbox and archived_at is null;

  with due as (
    select t.id, t.list_id, t.resurface_at,
           row_number() over (order by t.resurface_at, l.position, t.position) as rn
      from public.tasks t
      join public.lists l on l.id = t.list_id
     where t.owner_id = p_owner
       and l.board = 'future'
       and t.resurface_at <= p_today
       and t.completed_at is null
       and t.archived_at is null
  ), moved as (
    update public.tasks as t
       set list_id = v_inbox,
           position = v_base + due.rn * 1000,
           resurface_at = null,
           resurfaced_at = now()
      from due
     where t.id = due.id
    returning t.id, due.list_id as from_list_id, due.resurface_at as due_on
  ), logged as (
    insert into public.action_feedback (task_id, kind, detail)
    select id, 'resurfaced', jsonb_build_object('from_list_id', from_list_id, 'resurface_at', due_on)
      from moved
    returning 1
  )
  select count(*) into v_count from logged;

  return v_count;
end;
$$;

revoke execute on function public.resurface_future_cards(uuid, date) from public, anon, authenticated;
grant execute on function public.resurface_future_cards(uuid, date) to service_role;

-- ---------------------------------------------------------------------
-- archive_list: a custom Future list's cards stay on Future, in
-- Imported (to sort). Day to Day lists still hand theirs to Today.
-- ---------------------------------------------------------------------
create or replace function public.archive_list(p_owner uuid, p_list_id uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_key text;
  v_board text;
  v_target uuid;
  v_base double precision;
  v_open integer;
begin
  select key, board into v_key, v_board
    from public.lists
   where id = p_list_id and owner_id = p_owner and archived_at is null
     for update;
  if not found then
    raise exception 'List not found';
  end if;
  if v_key is not null then
    raise exception 'Built-in lists cannot be archived';
  end if;

  select id into v_target
    from public.lists
   where owner_id = p_owner
     and key = case v_board when 'future' then 'future_imported' else 'today' end;

  select coalesce(max(position), 0) into v_base
    from public.tasks
   where list_id = v_target and archived_at is null;

  select count(*) into v_open
    from public.tasks
   where list_id = p_list_id and archived_at is null and completed_at is null;

  update public.tasks as t
     set list_id = v_target,
         position = v_base + s.rn * 1000
    from (
      select id, row_number() over (order by position, created_at) as rn
        from public.tasks
       where list_id = p_list_id and archived_at is null
    ) as s
   where t.id = s.id;

  update public.lists set archived_at = now() where id = p_list_id;

  return v_open;
end;
$$;
