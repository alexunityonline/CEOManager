-- Briefing Inbox. Scheduled briefings land their actions as cards in a
-- built-in Inbox list, for Alex to triage before 08:00.
--
-- Cards from a briefing record which briefing made them, the signal
-- behind them and the team member involved. A stable source_key lets a
-- briefing recognise an item it has already carded: while that card is
-- still open, a repeat bumps seen_count instead of adding a new card.

-- ---------------------------------------------------------------------
-- Inbox: a built-in list, so it can be renamed and reordered but never
-- archived (the constraint on lists already enforces that for any key).
-- ---------------------------------------------------------------------
alter table public.lists drop constraint lists_key_check;
alter table public.lists
  add constraint lists_key_check
  check (key in ('inbox', 'today', 'tomorrow', 'urgent', 'senior_leadership', 'waiting_on_client'));

-- First on the board, ahead of Today.
insert into public.lists (owner_id, key, name, position)
select u.id, 'inbox', 'Inbox', 500
  from public.users u
 where not exists (select 1 from public.lists l where l.owner_id = u.id and l.key = 'inbox');

-- ---------------------------------------------------------------------
-- Briefing fields on cards.
-- ---------------------------------------------------------------------
alter table public.tasks drop constraint tasks_source_check;
alter table public.tasks
  add constraint tasks_source_check
  check (source in ('web', 'voice', 'teams', 'mobile', 'briefing'));

alter table public.tasks
  add column briefing text
    check (briefing in ('morning', 'seo_manager', 'paid_marketing_manager', 'slt_update')),
  add column signal_id uuid references public.signals (id) on delete set null,
  add column team_member text,
  add column source_key text,
  add column last_seen_at timestamptz,
  add column seen_count integer not null default 1 check (seen_count >= 1),
  add constraint tasks_briefing_has_source check ((briefing is null) = (source <> 'briefing'));

-- One open card per briefing item. Completed or archived cards free the
-- key, so an item that comes back after being dealt with gets a new card.
create unique index tasks_open_source_key_idx
  on public.tasks (owner_id, source_key)
  where source_key is not null and completed_at is null and archived_at is null;

create index tasks_signal_idx on public.tasks (signal_id);

-- Latest briefing signals by type, for the HUD overview panel.
create index signals_type_idx on public.signals (type, created_at desc);
