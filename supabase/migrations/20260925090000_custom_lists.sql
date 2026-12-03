-- Custom lists. Lists move from a fixed check constraint into their own
-- table, so Alex can add, rename, reorder and archive them.
--
-- The five original lists become built-in rows with a stable key.
-- Built-in lists can be renamed and reordered but never archived,
-- because Today is where quick-add and future capture land cards.

create table public.lists (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.users (id),
  key          text check (key in ('today', 'tomorrow', 'urgent', 'senior_leadership', 'waiting_on_client')),
  name         text not null check (length(btrim(name)) between 1 and 60),
  position     double precision not null default 0,
  created_at   timestamptz not null default now(),
  archived_at  timestamptz,
  unique (owner_id, key),
  -- Lets tasks reference (list, owner) so a card can never sit in
  -- another user's list.
  unique (id, owner_id),
  constraint built_in_lists_cannot_be_archived check (key is null or archived_at is null)
);

create index lists_board_idx on public.lists (owner_id, position) where archived_at is null;

alter table public.lists enable row level security;
revoke all on table public.lists from anon, authenticated;
grant select, insert, update, delete on table public.lists to service_role;

-- Built-in lists for every existing user (today that is just Alex).
insert into public.lists (owner_id, key, name, position)
select u.id, v.key, v.name, v.position
  from public.users u
 cross join (values
   ('today', 'Today', 1000),
   ('tomorrow', 'Tomorrow', 2000),
   ('urgent', 'Urgent', 3000),
   ('senior_leadership', 'Senior leadership', 4000),
   ('waiting_on_client', 'Waiting on client info', 5000)
 ) as v (key, name, position);

-- Point every card at its list row, then retire the old text column.
alter table public.tasks add column list_id uuid;

update public.tasks t
   set list_id = l.id
  from public.lists l
 where l.owner_id = t.owner_id
   and l.key = t.list;

alter table public.tasks alter column list_id set not null;
alter table public.tasks
  add constraint tasks_list_same_owner
  foreign key (list_id, owner_id) references public.lists (id, owner_id);

drop function public.reorder_tasks(uuid, text, uuid[]);
drop index public.tasks_board_idx;
alter table public.tasks drop column list;

create index tasks_board_idx on public.tasks (owner_id, list_id, position) where archived_at is null;

-- ---------------------------------------------------------------------
-- reorder_tasks: after a drag, set a list's full card order in one step.
-- ---------------------------------------------------------------------
create function public.reorder_tasks(p_owner uuid, p_list_id uuid, p_ids uuid[])
returns void
language sql
set search_path = ''
as $$
  update public.tasks as t
     set list_id = p_list_id,
         position = o.ord * 1000
    from unnest(p_ids) with ordinality as o (id, ord)
   where t.id = o.id
     and t.owner_id = p_owner
     and exists (
       select 1 from public.lists l
        where l.id = p_list_id and l.owner_id = p_owner and l.archived_at is null
     );
$$;

-- ---------------------------------------------------------------------
-- reorder_lists: set the order of Alex's lists in one step.
-- ---------------------------------------------------------------------
create function public.reorder_lists(p_owner uuid, p_ids uuid[])
returns void
language sql
set search_path = ''
as $$
  update public.lists as l
     set position = o.ord * 1000
    from unnest(p_ids) with ordinality as o (id, ord)
   where l.id = o.id
     and l.owner_id = p_owner;
$$;

-- ---------------------------------------------------------------------
-- archive_list: move a custom list's cards to the bottom of Today, then
-- archive the list. Returns how many open cards moved.
-- ---------------------------------------------------------------------
create function public.archive_list(p_owner uuid, p_list_id uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_key text;
  v_today uuid;
  v_base double precision;
  v_open integer;
begin
  select key into v_key
    from public.lists
   where id = p_list_id and owner_id = p_owner and archived_at is null
     for update;
  if not found then
    raise exception 'List not found';
  end if;
  if v_key is not null then
    raise exception 'Built-in lists cannot be archived';
  end if;

  select id into v_today from public.lists where owner_id = p_owner and key = 'today';

  select coalesce(max(position), 0) into v_base
    from public.tasks
   where list_id = v_today and archived_at is null;

  select count(*) into v_open
    from public.tasks
   where list_id = p_list_id and archived_at is null and completed_at is null;

  update public.tasks as t
     set list_id = v_today,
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

revoke execute on function public.reorder_tasks(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke execute on function public.reorder_lists(uuid, uuid[]) from public, anon, authenticated;
revoke execute on function public.archive_list(uuid, uuid) from public, anon, authenticated;
grant execute on function public.reorder_tasks(uuid, uuid, uuid[]) to service_role;
grant execute on function public.reorder_lists(uuid, uuid[]) to service_role;
grant execute on function public.archive_list(uuid, uuid) to service_role;
