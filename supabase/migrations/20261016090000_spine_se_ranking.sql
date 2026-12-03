-- Spine SE Ranking pull: tracked keywords, daily positions and landing
-- URLs, and the Search Console queries SE Ranking passes through.
--
-- Positions are daily facts, one row per keyword per day, so the Spine
-- can use a 7-day best and compare it with four weeks ago (regression
-- alarm). Keywords and queries are snapshots per pull, like the map.

create table public.spine_keywords (
  id               uuid primary key default gen_random_uuid(),
  pull_id          uuid not null references public.spine_pulls (id) on delete cascade,
  spine_client_id  uuid not null references public.spine_clients (id) on delete cascade,
  keyword_id       bigint not null,
  site_engine_id   bigint not null,
  keyword          text not null,
  group_name       text,
  -- SE Ranking keyword tag ids. Tag names are not available through the
  -- API, so brand and benchmark tags are matched by rule for now.
  tags             text[] not null default '{}',
  target_url       text,
  search_volume    integer,
  region           text,
  -- Which URL ranked on which date: [{ url, date }], newest first.
  landing_pages    jsonb not null default '[]'::jsonb,
  serp_features    jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now(),
  unique (pull_id, keyword_id, site_engine_id)
);

create index spine_keywords_client_idx on public.spine_keywords (spine_client_id, pull_id);

create table public.spine_positions (
  spine_client_id  uuid not null references public.spine_clients (id) on delete cascade,
  keyword_id       bigint not null,
  site_engine_id   bigint not null,
  day              date not null,
  -- 0 means not in the top 100 that day.
  position         integer not null,
  primary key (spine_client_id, keyword_id, site_engine_id, day)
);

create table public.spine_gsc_queries (
  id               uuid primary key default gen_random_uuid(),
  pull_id          uuid not null references public.spine_pulls (id) on delete cascade,
  spine_client_id  uuid not null references public.spine_clients (id) on delete cascade,
  query            text not null,
  clicks           integer not null default 0,
  impressions      integer not null default 0,
  ctr              numeric,
  avg_position     numeric,
  unique (pull_id, query)
);

create index spine_gsc_queries_client_idx on public.spine_gsc_queries (spine_client_id, pull_id);

alter table public.spine_keywords enable row level security;
alter table public.spine_positions enable row level security;
alter table public.spine_gsc_queries enable row level security;
