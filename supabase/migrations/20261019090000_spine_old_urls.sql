-- Old ranking URLs for MIG-01: every URL the domain ranked with in the
-- month before its go-live date (SE Ranking Data API monthly snapshot),
-- fetched live so the check can see whether each still resolves.
-- One row per URL per pull.

alter table public.spine_pulls drop constraint spine_pulls_source_check;
alter table public.spine_pulls
  add constraint spine_pulls_source_check
  check (source in ('map', 'crawl', 'gsc', 'se_ranking', 'ga4', 'scoring', 'old_urls'));

create table public.spine_old_urls (
  id               uuid primary key default gen_random_uuid(),
  pull_id          uuid not null references public.spine_pulls (id) on delete cascade,
  spine_client_id  uuid not null references public.spine_clients (id) on delete cascade,
  url              text not null,
  -- Snapshot month the URL ranked in, YYYY-MM.
  snapshot_month   text not null,
  keywords         integer not null default 0,
  traffic          integer not null default 0,
  best_position    integer,
  top_keyword      text,
  status           integer,
  redirect_chain   jsonb not null default '[]'::jsonb,
  final_url        text,
  final_status     integer,
  final_noindex    boolean not null default false,
  final_title      text,
  final_h1         text,
  blocked          boolean not null default false,
  error            text,
  fetched_at       timestamptz not null default now(),
  unique (pull_id, url)
);

create index spine_old_urls_client_idx on public.spine_old_urls (spine_client_id, pull_id);
alter table public.spine_old_urls enable row level security;
