-- Team members, so a nudge can open a Teams chat with the right person.
--
-- * Briefings only carry names. A Teams deep link needs an email, so the
--   names and emails of monday.com users are copied here and matched by
--   name when a nudge is drafted.
-- * Synced from monday.com by the app, never edited by hand. A user who
--   leaves is marked inactive, not deleted.
-- * The nudges table needs no change: the briefing, the overdue items
--   and Claude's original wording live in nudges.context.

create table public.team_members (
  id              uuid primary key default gen_random_uuid(),
  monday_user_id  text not null unique,
  name            text not null,
  email           text not null,
  active          boolean not null default true,
  synced_at       timestamptz not null default now()
);

create index team_members_name_idx on public.team_members (lower(name));

alter table public.team_members enable row level security;
revoke all on table public.team_members from anon, authenticated;

-- Latest nudges first, for "already nudged today" on the pulse panels.
create index nudges_sent_idx on public.nudges (sent_at desc) where status = 'sent';
