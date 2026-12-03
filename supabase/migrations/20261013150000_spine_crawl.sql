-- Spine crawl: Jeff fetches each client's pages itself (CLAUDE.md,
-- decisions log 2026-10-13). Every mapped URL is fetched, then internal
-- links are followed up to a page cap. A crawl too big for one run keeps
-- its pull open and carries on the next day from the saved frontier.

-- Where an unfinished crawl picks up: the queue still to fetch.
alter table public.spine_pulls add column state jsonb;

create table public.spine_crawl_pages (
  id                  uuid primary key default gen_random_uuid(),
  pull_id             uuid not null references public.spine_pulls (id) on delete cascade,
  spine_client_id     uuid not null references public.spine_clients (id) on delete cascade,
  url                 text not null,
  in_map              boolean not null default false,
  in_sitemap          boolean not null default false,
  -- Clicks from the home page, set when the crawl finishes.
  depth               integer,
  status              integer,
  -- Each hop of a redirect: [{ url, status }].
  redirect_chain      jsonb not null default '[]'::jsonb,
  final_url           text,
  final_status        integer,
  content_type        text,
  robots_blocked      boolean not null default false,
  meta_robots         text,
  x_robots_tag        text,
  noindex             boolean not null default false,
  canonical           text,
  title               text,
  meta_description    text,
  h1s                 text[] not null default '{}',
  word_count          integer,
  -- [[hash, words], ...] per text block, for unique-word counts (TECH-07).
  text_blocks         jsonb,
  -- Internal links on the page. Kept only while the crawl is open, then
  -- cleared once inlinks and problem links are worked out.
  outlinks            text[],
  links_internal      integer,
  inlinks             integer not null default 0,
  -- Bot protection or a fetch error. Never scored as a site fail.
  blocked             boolean not null default false,
  error               text,
  fetched_at          timestamptz not null default now(),
  unique (pull_id, url)
);

create index spine_crawl_pages_client_idx on public.spine_crawl_pages (spine_client_id, pull_id);

-- Internal links to broken, redirecting or parameter URLs (TECH-10,
-- TECH-19). Healthy links are only counted, not stored.
create table public.spine_crawl_links (
  id               uuid primary key default gen_random_uuid(),
  pull_id          uuid not null references public.spine_pulls (id) on delete cascade,
  spine_client_id  uuid not null references public.spine_clients (id) on delete cascade,
  source_url       text not null,
  target_url       text not null,
  target_status    integer,
  kind             text not null check (kind in ('broken', 'redirect', 'parameter'))
);

create index spine_crawl_links_pull_idx on public.spine_crawl_links (pull_id, kind);

alter table public.spine_crawl_pages enable row level security;
alter table public.spine_crawl_links enable row level security;
