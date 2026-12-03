-- Core tables for the AI OS. One database, many feeds.
--
-- Security model (see CLAUDE.md, "Security rules for Supabase"):
--   * Row level security is on for every table, with no policies. The
--     anon and authenticated roles therefore see nothing.
--   * As a second layer, anon and authenticated have no table grants at
--     all. When auth arrives, a later migration grants what is needed
--     and adds policies. That is an additive change, not a rewrite.
--   * The app reads and writes through server-side code only, using the
--     secret (service role) key, which bypasses RLS.
--
-- Allowed values use text columns with check constraints rather than
-- Postgres enum types, so adding a list or label is a one-line change.

-- Stop Supabase's default grants handing new tables, functions and
-- sequences to the public API roles. Every future table starts locked.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, public;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;

-- ---------------------------------------------------------------------
-- users: who can use the app. Roles exist from day one.
-- ---------------------------------------------------------------------
create table public.users (
  id            uuid primary key default gen_random_uuid(),
  -- Linked to Supabase Auth once sign-in exists. Null until then.
  auth_user_id  uuid unique references auth.users (id) on delete set null,
  email         text not null unique,
  display_name  text,
  role          text not null default 'member'
                check (role in ('owner', 'manager', 'member')),
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- clients: one row per client, keyed to monday.com Master Client
-- Overview (board 705871761).
-- ---------------------------------------------------------------------
create table public.clients (
  id              uuid primary key default gen_random_uuid(),
  monday_item_id  bigint unique,
  name            text not null,
  domain          text,
  services        text[] not null default '{}',
  account_owner   text,
  status          text not null default 'active',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create trigger clients_set_updated_at
  before update on public.clients
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- tasks: Alex's board. Lists are the "when", labels are the "state".
-- ---------------------------------------------------------------------
create table public.tasks (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.users (id),
  title         text not null check (length(btrim(title)) > 0),
  body          text,
  list          text not null default 'today'
                check (list in ('today', 'tomorrow', 'urgent', 'senior_leadership', 'waiting_on_client')),
  labels        text[] not null default '{}'
                check (labels <@ array['urgent', 'partly_complete', 'waiting_on_client', 'unity_bot']::text[]),
  client_id     uuid references public.clients (id) on delete set null,
  source        text not null default 'web'
                check (source in ('web', 'voice', 'teams', 'mobile')),
  -- Order within a list. Rewritten in steps of 1000 on each move.
  position      double precision not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  completed_at  timestamptz,
  -- Archive instead of delete, so history stays in the second brain.
  archived_at   timestamptz
);

create index tasks_board_idx on public.tasks (owner_id, list, position)
  where archived_at is null;
create index tasks_client_idx on public.tasks (client_id);

create trigger tasks_set_updated_at
  before update on public.tasks
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- signals: anything worth knowing, from any source. Keep generic.
-- New sources should never need a new table.
-- ---------------------------------------------------------------------
create table public.signals (
  id           uuid primary key default gen_random_uuid(),
  source       text not null
               check (source in ('monday', 'trueclicks', 'outlook', 'teams', 'se_ranking', 'briefing', 'manual')),
  client_id    uuid references public.clients (id) on delete set null,
  type         text not null,
  severity     text not null default 'info'
               check (severity in ('urgent', 'high', 'medium', 'low', 'info')),
  title        text not null,
  body         text,
  payload      jsonb not null default '{}'::jsonb,
  url          text,
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz
);

create index signals_open_idx on public.signals (created_at desc) where resolved_at is null;
create index signals_client_idx on public.signals (client_id);

-- ---------------------------------------------------------------------
-- ideas: parked half-formed thoughts, surfaced when the moment fits.
-- ---------------------------------------------------------------------
create table public.ideas (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null references public.users (id),
  body              text not null,
  client_id         uuid references public.clients (id) on delete set null,
  status            text not null default 'parked'
                    check (status in ('parked', 'surfaced', 'acted_on', 'dropped')),
  created_at        timestamptz not null default now(),
  last_surfaced_at  timestamptz
);

-- ---------------------------------------------------------------------
-- actions: ranked next actions produced by Claude.
-- ---------------------------------------------------------------------
create table public.actions (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references public.users (id),
  title          text not null,
  reason         text,
  score          numeric,
  status         text not null default 'open'
                 check (status in ('open', 'done', 'snoozed', 'dismissed')),
  client_id      uuid references public.clients (id) on delete set null,
  task_id        uuid references public.tasks (id) on delete set null,
  snoozed_until  timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create trigger actions_set_updated_at
  before update on public.actions
  for each row execute function public.set_updated_at();

-- Which signals justify each action. A join table keeps the links
-- real foreign keys rather than a loose array of ids.
create table public.action_signals (
  action_id  uuid not null references public.actions (id) on delete cascade,
  signal_id  uuid not null references public.signals (id) on delete cascade,
  primary key (action_id, signal_id)
);

-- ---------------------------------------------------------------------
-- action_feedback: every snooze and dismissal, with its reason.
-- Training data for ranking. Do not skip it.
-- ---------------------------------------------------------------------
create table public.action_feedback (
  id          uuid primary key default gen_random_uuid(),
  action_id   uuid not null references public.actions (id) on delete cascade,
  kind        text not null check (kind in ('snoozed', 'dismissed')),
  reason      text,
  created_by  uuid references public.users (id),
  created_at  timestamptz not null default now()
);

create index action_feedback_action_idx on public.action_feedback (action_id);

-- ---------------------------------------------------------------------
-- agent_jobs: the approval queue. Plan, then wait for approval.
-- ---------------------------------------------------------------------
create table public.agent_jobs (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null references public.tasks (id) on delete cascade,
  agent        text not null default 'unity_bot',
  status       text not null default 'queued'
               check (status in ('queued', 'planned', 'approved', 'running', 'done', 'failed')),
  plan         jsonb,
  result       jsonb,
  error        text,
  approved_by  uuid references public.users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  planned_at   timestamptz,
  approved_at  timestamptz,
  started_at   timestamptz,
  finished_at  timestamptz
);

-- At most one unfinished job per task, so toggling the label on and
-- off never stacks up duplicate jobs.
create unique index agent_jobs_one_active_per_task
  on public.agent_jobs (task_id)
  where status not in ('done', 'failed');

create trigger agent_jobs_set_updated_at
  before update on public.agent_jobs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- nudges: drafted messages. Alex reads every draft before it sends.
-- ---------------------------------------------------------------------
create table public.nudges (
  id           uuid primary key default gen_random_uuid(),
  recipient    text not null,
  channel      text not null check (channel in ('teams', 'email')),
  draft_body   text not null,
  context      jsonb not null default '{}'::jsonb,
  status       text not null default 'draft'
               check (status in ('draft', 'sent', 'discarded')),
  client_id    uuid references public.clients (id) on delete set null,
  created_by   uuid references public.users (id),
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);

-- ---------------------------------------------------------------------
-- Lock every table: RLS on, no policies, no grants to API roles.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'users', 'clients', 'tasks', 'signals', 'ideas', 'actions',
    'action_signals', 'action_feedback', 'agent_jobs', 'nudges'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end;
$$;
