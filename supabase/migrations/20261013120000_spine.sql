-- Spine v1: the SEO standards engine, as a read-only issues view.
--
-- Scheduled pulls write each source's data here, then a scoring job runs
-- the Phase 1 checks from Spine Pillar Standards v0.3 and upserts
-- spine_issues. Nothing is overwritten: each pull is a snapshot, so
-- changes and regressions can be traced. See CLAUDE.md, decisions log
-- 2026-10-13.
--
-- Same security model as every other table: RLS on with no policies,
-- no grants to anon or authenticated, server-side access only.

-- ---------------------------------------------------------------------
-- spine_clients: the clients the Spine scores, and where their data is.
-- ---------------------------------------------------------------------
create table public.spine_clients (
  id                     uuid primary key default gen_random_uuid(),
  -- Link to the core clients table once that is synced from monday.com.
  client_id              uuid references public.clients (id) on delete set null,
  name                   text not null unique,
  -- Bare host with no scheme, e.g. "volt-elec.co.uk".
  domain                 text not null,
  -- Decides which page types are money pages (rulebook, "Money pages by
  -- client type").
  client_type            text not null
                         check (client_type in ('local_lead_gen', 'multi_location', 'ecommerce', 'service_shop', 'professional_ymyl')),
  map_board_id           bigint,
  gsc_property           text,
  ga4_property_id        text,
  se_ranking_project_id  bigint,
  -- Starts baseline mode and MIG-01 for 90 days.
  go_live_date           date,
  active                 boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create trigger spine_clients_set_updated_at
  before update on public.spine_clients
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- spine_pulls: one row per source per client per run. A failed pull is
-- recorded here and never wipes earlier data or issues.
-- ---------------------------------------------------------------------
create table public.spine_pulls (
  id               uuid primary key default gen_random_uuid(),
  spine_client_id  uuid not null references public.spine_clients (id) on delete cascade,
  source           text not null
                   check (source in ('map', 'crawl', 'gsc', 'se_ranking', 'ga4', 'scoring')),
  status           text not null default 'running'
                   check (status in ('running', 'ok', 'failed')),
  trigger          text not null default 'cron' check (trigger in ('cron', 'manual')),
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  error            text,
  -- Counts and notes for the run, e.g. rows read, layout re-read.
  stats            jsonb not null default '{}'::jsonb
);

create index spine_pulls_latest_idx on public.spine_pulls (spine_client_id, source, started_at desc);

-- ---------------------------------------------------------------------
-- spine_map_layouts: how the map reader understood each board. Re-read
-- only when the board's columns change (column_signature).
-- ---------------------------------------------------------------------
create table public.spine_map_layouts (
  board_id            bigint primary key,
  spine_client_id     uuid not null references public.spine_clients (id) on delete cascade,
  board_name          text not null,
  column_signature    text not null,
  -- { columnId: { title, role, confidence } }
  roles               jsonb not null,
  -- { label: "live" | "planned" | "retired" | "unknown" }
  status_meanings     jsonb not null default '{}'::jsonb,
  -- { groupTitle: "live" | "retired" }
  group_meanings      jsonb not null default '{}'::jsonb,
  read_by             text not null check (read_by in ('claude', 'rules')),
  -- Any key role under 80% confidence. Shown on screen in v1.
  needs_confirmation  boolean not null default false,
  notes               text[] not null default '{}',
  read_at             timestamptz not null default now(),
  confirmed_at        timestamptz
);

-- ---------------------------------------------------------------------
-- spine_map_pages: the normalised SEO map, one row per board item per
-- map pull.
-- ---------------------------------------------------------------------
create table public.spine_map_pages (
  id                  uuid primary key default gen_random_uuid(),
  pull_id             uuid not null references public.spine_pulls (id) on delete cascade,
  spine_client_id     uuid not null references public.spine_clients (id) on delete cascade,
  monday_item_id      bigint not null,
  group_title         text,
  -- Absolute URL as planned in the map. Null when the row has none.
  url                 text,
  primary_keyword     text,
  secondary_keywords  text[] not null default '{}',
  search_volume       integer,
  planned_title       text,
  planned_h1          text,
  planned_meta        text,
  page_type           text not null default 'other',
  location            text,
  money_page          boolean not null default false,
  row_state           text not null check (row_state in ('live', 'retired')),
  status_label        text,
  created_at          timestamptz not null default now(),
  unique (pull_id, monday_item_id)
);

create index spine_map_pages_client_idx on public.spine_map_pages (spine_client_id, pull_id);

-- ---------------------------------------------------------------------
-- spine_checks: Phase 1 check definitions from Pillar Standards v0.3.
-- ---------------------------------------------------------------------
create table public.spine_checks (
  id            text primary key,             -- e.g. 'TECH-03'
  pillar        text not null
                check (pillar in ('preflight', 'technical', 'mapping')),
  name          text not null,
  severity      text not null check (severity in ('critical', 'high', 'medium', 'low')),
  expected      text not null,                -- what good looks like
  rule          text not null,                -- the pass/fail rule
  threshold     text,
  data_sources  text[] not null default '{}',
  frequency     text,
  action_id     text,
  action_text   text,
  est_hours     numeric,
  needs_client  text,
  version       text not null default 'v0.3',
  active        boolean not null default true
);

-- ---------------------------------------------------------------------
-- spine_issues: one row per failing check per root cause. Resolved, not
-- deleted, when the check passes on a later pull.
-- ---------------------------------------------------------------------
create table public.spine_issues (
  id               uuid primary key default gen_random_uuid(),
  spine_client_id  uuid not null references public.spine_clients (id) on delete cascade,
  check_id         text not null references public.spine_checks (id),
  -- Root-cause key: template, URL pattern, map row, keyword or source.
  entity_key       text not null,
  entity_url       text,
  -- Only site_wrong counts against a score. The rest are map maintenance.
  category         text not null default 'site_wrong'
                   check (category in ('site_wrong', 'map_out_of_date', 'map_wrong', 'missing_from_map', 'measurement')),
  severity         text not null check (severity in ('critical', 'high', 'medium', 'low')),
  expected         text,
  found            text,
  priority_score   numeric,
  evidence         jsonb not null default '{}'::jsonb,
  consecutive_runs integer not null default 1,
  first_seen_at    timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  last_pull_id     uuid references public.spine_pulls (id) on delete set null,
  resolved_at      timestamptz
);

create unique index spine_issues_open_key_idx
  on public.spine_issues (spine_client_id, check_id, entity_key)
  where resolved_at is null;

create index spine_issues_client_idx on public.spine_issues (spine_client_id, resolved_at);

alter table public.spine_clients enable row level security;
alter table public.spine_pulls enable row level security;
alter table public.spine_map_layouts enable row level security;
alter table public.spine_map_pages enable row level security;
alter table public.spine_checks enable row level security;
alter table public.spine_issues enable row level security;

-- ---------------------------------------------------------------------
-- The five v1 test clients (Spine Reactivation Brief, access confirmed
-- 13 Oct 2026). Search Console and GA4 properties are filled in once the
-- service account has access to each.
--
-- Scrutton Bland uses the "New 2026 Keyword Sitemap" board (18401880350),
-- not 4679749622 as listed in the brief: that is the 2025 board, and the
-- spec says to take the newest map. To be confirmed by Max.
-- ---------------------------------------------------------------------
insert into public.spine_clients (name, domain, client_type, map_board_id, se_ranking_project_id) values
  ('Volt Electrical Co', 'volt-elec.co.uk',     'local_lead_gen',    18398012998, 11673974),
  ('Desjoyaux Pools UK', 'desjoyaux.co.uk',     'multi_location',    5565572395,  11588003),
  ('Speedy Fixings',     'speedyfixings.com',   'ecommerce',         18416769202, 12345959),
  ('The Ideal Garden',   'theidealgarden.com',  'ecommerce',         3974194744,  11674151),
  ('Scrutton Bland',     'scruttonbland.co.uk', 'professional_ymyl', 18401880350, 11674082)
on conflict (name) do nothing;
