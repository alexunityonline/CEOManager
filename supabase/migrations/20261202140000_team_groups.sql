-- Which monday.com teams each person is on, so a group message can go to
-- "SEO Team" or "Paid Team" without a hand-kept list. Synced from
-- monday.com with the rest of team_members.

alter table public.team_members add column teams text[] not null default '{}';

create index team_members_teams_idx on public.team_members using gin (teams);
