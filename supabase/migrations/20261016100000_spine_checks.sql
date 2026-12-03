-- Phase 1 check definitions from Spine Pillar Standards v0.3 and the
-- Phase 1 table in Build Spec v0.1. Text is the rulebook's, lightly
-- shortened. Changing a rule is a change here and in the standards doc.

insert into public.spine_checks
  (id, pillar, name, severity, expected, rule, threshold, data_sources, frequency, action_id, action_text, est_hours, needs_client) values

  ('TECH-00', 'preflight', 'Pre-flight measurement', 'high',
   'Every data source is connected and fresh before anything is scored.',
   'Map readable, crawl in the last 8 days, rank data in the last 2 days, Search Console data in the last 7 days, sitemap read from robots.txt, crawler not blocked. A missing source becomes a measurement action and its checks are Can''t run.',
   'Any missing source', '{map,crawl,se_ranking,gsc}', 'Weekly',
   'ACT-TECH-00', 'Connect the missing source so its checks can run.', 0.5, 'Sometimes'),

  ('ALARM', 'technical', 'Regression alarm', 'critical',
   'No money keyword loses 10+ places or drops out of the top 100.',
   '7-day best position now against the 7-day best four weeks ago, for keywords with 10+ searches. Days where over half the keywords show no position are ignored. For 28 days after a go-live date the alarm only fires once a keyword has not recovered by day 14.',
   'Drop of 10+ places or out of the top 100', '{se_ranking}', 'Weekly',
   'ACT-ALARM', 'Investigate the keyword loss: check the ranking URL, recent changes to the page and the SERP.', 1, 'No'),

  ('TECH-01', 'technical', 'Mapped pages indexable', 'critical',
   'Every mapped page can be indexed.',
   'Fail if a live map row or money page is noindex, blocked in robots.txt or canonicalised elsewhere.',
   'Any money page = red', '{crawl,map}', 'Weekly',
   'ACT-TECH-01', 'Remove noindex, robots block or wrong canonical from mapped pages.', 0.5, 'Sometimes'),

  ('TECH-02', 'technical', 'Mapped pages indexed', 'critical',
   'Every mapped page is indexed in Search Console.',
   'Fail if a mapped URL is Not indexed in Search Console for 28+ days.',
   'Red at 10%+ of map', '{gsc}', 'Weekly',
   'ACT-TECH-02', 'Diagnose why mapped pages are not indexed and fix the root cause.', 1.5, 'Rarely'),

  ('TECH-03', 'technical', 'Mapped URLs return 200', 'critical',
   'Every URL in the SEO map resolves directly with a 200.',
   'Fail if a live map row or money page returns 3xx, 4xx or 5xx. A live location is Critical, a closed location High.',
   'Red at 3+ or any money page', '{crawl,map}', 'Weekly',
   'ACT-TECH-03', 'Restore or redirect broken mapped URLs and update the map.', 0.5, 'Sometimes'),

  ('TECH-04', 'technical', 'Sitemap accuracy', 'high',
   'The XML sitemap lists every mapped page and nothing that should not be indexed.',
   'Fail if the sitemap (from robots.txt) holds non-200, noindex or non-canonical URLs, or misses mapped URLs. A missing money page is High, junk utility URLs alone are Medium.',
   'Amber at 1%, red at 5%', '{crawl,map}', 'Weekly',
   'ACT-TECH-04', 'Regenerate or clean the XML sitemap and resubmit it in Search Console.', 0.5, 'Sometimes'),

  ('TECH-07', 'technical', 'Thin and duplicate pages', 'medium',
   'Every indexable page carries enough unique content.',
   'Fail if indexable pages have under 150 unique words (about 80 for products) after stripping text shared by 30%+ of pages. Utility pages are excluded.',
   'Amber at 5 pages, red at 20', '{crawl}', 'Monthly',
   'ACT-TECH-07', 'Consolidate, expand or noindex thin and duplicate pages.', 2, 'No'),

  ('TECH-08', 'technical', 'Canonical consistency', 'high',
   'Every canonical points at a live, indexable, final URL.',
   'Fail if a canonical points to a non-200, noindex or redirecting URL.',
   'Any = amber', '{crawl}', 'Weekly',
   'ACT-TECH-08', 'Correct the canonical tags.', 0.5, 'Sometimes'),

  ('TECH-10', 'technical', 'Internal broken links', 'high',
   'No internal link points at a 4xx page.',
   'Fail on internal links to 4xx, counted by root cause: one template link or URL pattern is one fail.',
   'Amber at 1, red at 10', '{crawl}', 'Weekly',
   'ACT-TECH-10', 'Fix or remove the broken internal links.', 0.75, 'No'),

  ('TECH-14', 'technical', 'HTTPS and host consistency', 'high',
   'http, www and bare-host variants all redirect to the canonical host.',
   'Fail if http or a non-canonical host resolves without a 301 to the canonical host.',
   'Any = high', '{crawl}', 'Monthly',
   'ACT-TECH-14', 'Set server redirects to the canonical host and protocol.', 0.5, 'Yes'),

  ('TECH-18', 'technical', 'Build leftovers', 'high',
   'Nothing from the build is left on the live site.',
   'Fail on lorem ipsum, sample or test pages, dev hosts in links or canonicals, or dev and agency authors in the sitemap.',
   'Any', '{crawl}', 'Weekly',
   'ACT-TECH-18', 'Remove or noindex the leftover pages and fix dev links.', 0.5, 'Sometimes'),

  ('TECH-19', 'technical', 'Internal links to redirects and parameters', 'medium',
   'Internal links point at final, clean URLs.',
   'Fail if over 1% of internal links point to 3xx or parameter URLs.',
   '1% of internal links', '{crawl}', 'Monthly',
   'ACT-TECH-19', 'Update internal links to their final destination URLs.', 0.75, 'No'),

  ('MIG-01', 'technical', 'Migration redirects', 'critical',
   'Every old ranking URL returns 200 or 301s to a relevant page.',
   'Fail if an old ranking URL is 404 or redirects to the home page, an irrelevant page or a noindexed page. Runs for 90 days after a go-live date.',
   '404 or home redirect on a top-traffic URL = critical', '{se_ranking,crawl}', 'Weekly for 90 days',
   'ACT-MIG-01', 'Map each old URL to its closest live page and set the redirect.', 1, 'Sometimes'),

  ('MAP-01', 'mapping', 'One URL per primary keyword', 'high',
   'Every primary keyword has one home URL, and every map row has a URL.',
   'Fail if a primary keyword is mapped to 2+ live URLs, or a live row has no URL. News, team and case-study rows are excluded. A duplicate is a map fix; it is Critical only when the competing pages also swap in rankings.',
   'Any duplicate or blank', '{map}', 'Weekly',
   'ACT-MAP-01', 'Pick one URL per keyword and move secondary pages to supporting keywords.', 0.5, 'No'),

  ('MAP-02', 'mapping', 'Map coverage gaps', 'high',
   'Every tracked keyword and demanded query has a mapped URL.',
   'Fail if a tracked keyword, or a query with 50+ Search Console impressions in 28 days, has no mapped URL. Brand keywords are excluded.',
   'Amber at 5+ unmapped, red at 15+', '{se_ranking,gsc,map}', 'Monthly',
   'ACT-MAP-02', 'Map each gap to an existing URL or add a map row and brief the page.', 0.75, 'Sometimes'),

  ('MAP-03', 'mapping', 'Keyword cannibalisation', 'high',
   'One URL ranks for each mapped keyword.',
   'Fail if the ranking URL for a mapped keyword swaps between pages within 28 days. Query strings are stripped, one host only, and category-to-own-product swaps are ignored. (The Search Console impression split needs page data, which is not available.)',
   'Amber at 1 to 2 keywords, red at 3+ or any money page', '{se_ranking,map}', 'Weekly',
   'ACT-MAP-03', 'Pick the winning URL, then de-optimise, merge or canonicalise the other and update internal links.', 1, 'Sometimes'),

  ('MAP-04', 'mapping', 'Title matches map', 'medium',
   'Every mapped page''s title carries its primary keyword and fits the SERP.',
   'Fail if the title lacks the primary keyword or a close variant, lacks the town on location pages, or is over about 600px wide excluding the brand suffix. Paginated URLs are excluded.',
   'Amber at 10%+ of mapped URLs, red at 25%+ or any money page', '{crawl,map}', 'Weekly',
   'ACT-MAP-04', 'Rewrite the titles to the map and push them live.', 0.2, 'No'),

  ('MAP-05', 'mapping', 'H1 matches map', 'high',
   'Every mapped page has one H1 carrying the primary keyword head term.',
   'Fail if the H1 is missing or lacks the keyword head term (High). Multiple H1s are a separate Low fail.',
   'Amber at 10%+, red at 25%+ or any money page', '{crawl,map}', 'Weekly',
   'ACT-MAP-05', 'Rewrite or fix the H1s to the map and push them live.', 0.2, 'No'),

  ('MAP-06', 'mapping', 'Slug and meta description', 'medium',
   'Every mapped page has its own meta description under 160 characters.',
   'Fail if the meta description is missing, duplicated or over 160 characters on a mapped page.',
   'Amber at 15%+, red at 30%+', '{crawl,map}', 'Monthly',
   'ACT-MAP-06', 'Write meta descriptions. Change slugs only on low-traffic pages, with a 301.', 0.2, 'Sometimes'),

  ('MAP-08', 'mapping', 'Ranking URL is the mapped URL', 'high',
   'The URL Google ranks for each mapped keyword is the mapped URL.',
   'Fail if the current landing URL for a mapped keyword is not the mapped URL. News, team and case-study rows are excluded.',
   'Amber at 10%+ of tracked keywords, red at 20%+ or any money keyword in the top 20 on the wrong URL', '{se_ranking,map}', 'Weekly',
   'ACT-MAP-08', 'Strengthen the mapped URL with links and on-page alignment, and point links on the wrong URL to it.', 0.75, 'No'),

  ('MAP-10', 'mapping', 'Orphan and weakly linked pages', 'high',
   'Every mapped page is linked internally, and money pages from at least 3 pages.',
   'Fail if a mapped URL has 0 internal inlinks, or a money page has under 3.',
   'Red at any orphan money page, amber at 3+ weak pages', '{crawl,map}', 'Monthly',
   'ACT-MAP-10', 'Add contextual links from hubs and related pages, or remove the page from the map.', 0.5, 'No'),

  ('MAP-13', 'mapping', 'Mapped keywords tracked', 'low',
   'Every mapped primary keyword is tracked in SE Ranking.',
   'Fail if a mapped primary keyword is not tracked in SE Ranking.',
   'Amber at 1+, red at 10%+ of map rows', '{se_ranking,map}', 'Monthly',
   'ACT-MAP-13', 'Add the missing keywords to SE Ranking with the right location.', 0.25, 'No')

on conflict (id) do update set
  pillar = excluded.pillar, name = excluded.name, severity = excluded.severity, expected = excluded.expected,
  rule = excluded.rule, threshold = excluded.threshold, data_sources = excluded.data_sources, frequency = excluded.frequency,
  action_id = excluded.action_id, action_text = excluded.action_text, est_hours = excluded.est_hours, needs_client = excluded.needs_client;

-- Scores per pillar per scoring run, so the client list can show the
-- latest and the history is kept.
create table public.spine_scores (
  id               uuid primary key default gen_random_uuid(),
  pull_id          uuid not null references public.spine_pulls (id) on delete cascade,
  spine_client_id  uuid not null references public.spine_clients (id) on delete cascade,
  pillar           text not null check (pillar in ('technical', 'mapping')),
  score            integer not null,
  rag              text not null check (rag in ('green', 'amber', 'red')),
  provisional      boolean not null default false,
  checks_run       integer not null default 0,
  checks_cant_run  integer not null default 0,
  open_issues      jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);

create index spine_scores_client_idx on public.spine_scores (spine_client_id, created_at desc);
alter table public.spine_scores enable row level security;
