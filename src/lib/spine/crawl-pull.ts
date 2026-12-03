// Crawl pull: Jeff fetches each client's site itself (CLAUDE.md, decisions
// log 2026-10-13). Mapped URLs go first, then sitemap URLs, then internal
// links, up to a page cap. Raw HTML only.
//
// Vercel stops a function at five minutes, so a crawl that runs out of
// time saves its queue on the pull and the next daily run carries on.
// When the queue is empty (or the cap is hit) the crawl is finished:
// inlinks, depth and problem links are worked out and the pull closes.
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  hasParameters,
  isInternal,
  isNoindex,
  looksBlocked,
  looseKey,
  normaliseUrl,
  parsePage,
  parseRobots,
  parseSitemap,
  robotsAllows,
  type Robots,
} from "./crawl/parse";
import { finishPull, startPull, type SpineClient } from "./pulls";

const USER_AGENT = "Mozilla/5.0 (compatible; JeffSpine/1.0; +https://www.unity.online)";
const FETCH_TIMEOUT_MS = 20_000;
const MAX_BODY = 3_000_000;
const MAX_PAGES = 2500;
const CONCURRENCY = 6;
const MAX_SITEMAP_FILES = 30;
const MAX_SITEMAP_URLS = 50_000;
// A crawl still open after this long is abandoned and started again.
const STALE_DAYS = 7;
// A client is crawled again once its last crawl started this long ago.
const CRAWL_EVERY_DAYS = 6;

type QueueItem = { u: string; src: "home" | "map" | "sitemap" | "link" };

type CrawlState = {
  origin: string;
  siteHost: string;
  queue: QueueItem[];
  seen: string[];
  mapKeys: string[];
  sitemapKeys: string[];
  robotsText: string | null;
  fetched: number;
  runs: number;
  capped: boolean;
  lockedUntil: string;
  hostVariants: { from: string; hops: Hop[]; error?: string }[];
  sitemap: { source: "robots" | "default"; files: number; urls: number; errors: string[] };
  notes: string[];
};

export type Hop = { url: string; status: number };

type PageRow = {
  url: string;
  in_map: boolean;
  in_sitemap: boolean;
  status: number | null;
  redirect_chain: Hop[];
  final_url: string | null;
  final_status: number | null;
  content_type: string | null;
  robots_blocked: boolean;
  meta_robots: string | null;
  x_robots_tag: string | null;
  noindex: boolean;
  canonical: string | null;
  title: string | null;
  meta_description: string | null;
  h1s: string[];
  word_count: number | null;
  text_blocks: [string, number][] | null;
  outlinks: string[] | null;
  links_internal: number | null;
  blocked: boolean;
  error: string | null;
};

// ---- Fetching ----------------------------------------------------------------

async function fetchOnce(url: string, method: "GET" | "HEAD" = "GET"): Promise<Response> {
  return fetch(url, {
    method,
    redirect: "manual",
    headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    cache: "no-store",
  });
}

export async function readText(res: Response): Promise<string> {
  const text = await res.text();
  return text.length > MAX_BODY ? text.slice(0, MAX_BODY) : text;
}

// Follows redirects one hop at a time so every hop is recorded.
export async function fetchChain(url: string): Promise<{ hops: Hop[]; last: Response; finalUrl: string }> {
  const hops: Hop[] = [];
  let current = url;
  for (let i = 0; i < 6; i++) {
    const res = await fetchOnce(current);
    hops.push({ url: current, status: res.status });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      const next = normaliseUrl(location, current);
      if (!next) return { hops, last: res, finalUrl: current };
      current = next;
      continue;
    }
    return { hops, last: res, finalUrl: current };
  }
  throw new Error("More than 5 redirects.");
}

async function fetchText(url: string): Promise<{ status: number; text: string | null }> {
  try {
    const { last } = await fetchChain(url);
    if (last.status !== 200) {
      await last.body?.cancel();
      return { status: last.status, text: null };
    }
    return { status: 200, text: await readText(last) };
  } catch {
    return { status: 0, text: null };
  }
}

function emptyRow(url: string, state: CrawlState, mapKeys: Set<string>, sitemapKeys: Set<string>): PageRow {
  const key = looseKey(url);
  return {
    url,
    in_map: mapKeys.has(key),
    in_sitemap: sitemapKeys.has(key),
    status: null,
    redirect_chain: [],
    final_url: null,
    final_status: null,
    content_type: null,
    robots_blocked: false,
    meta_robots: null,
    x_robots_tag: null,
    noindex: false,
    canonical: null,
    title: null,
    meta_description: null,
    h1s: [],
    word_count: null,
    text_blocks: null,
    outlinks: null,
    links_internal: null,
    blocked: false,
    error: null,
  };
}

async function crawlPage(url: string, state: CrawlState, mapKeys: Set<string>, sitemapKeys: Set<string>): Promise<PageRow> {
  const row = emptyRow(url, state, mapKeys, sitemapKeys);
  try {
    const { hops, last, finalUrl } = await fetchChain(url);
    row.status = hops[0].status;
    row.redirect_chain = hops.length > 1 ? hops : [];
    row.final_url = finalUrl;
    row.final_status = last.status;
    row.content_type = last.headers.get("content-type");
    row.x_robots_tag = last.headers.get("x-robots-tag");

    const isHtml = /html/i.test(row.content_type ?? "");
    if (last.status === 200 && isHtml && isInternal(finalUrl, state.siteHost)) {
      const parsed = parsePage(await readText(last), finalUrl, state.siteHost);
      row.title = parsed.title;
      row.meta_description = parsed.metaDescription;
      row.meta_robots = parsed.metaRobots;
      row.canonical = parsed.canonical;
      row.h1s = parsed.h1s;
      row.word_count = parsed.wordCount;
      row.text_blocks = parsed.textBlocks;
      row.outlinks = parsed.links;
      row.links_internal = parsed.links.length;
    } else if (last.status === 403 || last.status === 429 || last.status === 503) {
      row.blocked = looksBlocked(last.status, last.headers, await readText(last));
    } else {
      await last.body?.cancel();
    }
    row.noindex = isNoindex(row.meta_robots, row.x_robots_tag);
  } catch (err) {
    row.error = err instanceof Error ? (err.name === "TimeoutError" ? "Timed out." : err.message) : "Fetch failed.";
  }
  return row;
}

// ---- Starting a crawl ------------------------------------------------------------

async function latestMapUrls(clientId: string): Promise<string[]> {
  const db = supabaseAdmin();
  const { data: pull } = await db
    .from("spine_pulls")
    .select("id")
    .eq("spine_client_id", clientId)
    .eq("source", "map")
    .eq("status", "ok")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!pull) return [];
  const urls: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("spine_map_pages")
      .select("url")
      .eq("pull_id", pull.id)
      .eq("row_state", "live")
      .not("url", "is", null)
      .order("monday_item_id")
      .range(from, from + 999);
    if (error) throw new Error(`Reading the map failed: ${error.message}`);
    urls.push(...(data ?? []).map((r) => r.url as string));
    if (!data || data.length < 1000) break;
  }
  return urls;
}

function mostCommonOrigin(urls: string[], domain: string): string {
  const counts = new Map<string, number>();
  for (const u of urls) {
    try {
      const { origin, hostname } = new URL(u);
      if (hostname.replace(/^www\./, "") === domain.replace(/^www\./, "")) counts.set(origin, (counts.get(origin) ?? 0) + 1);
    } catch {
      // skip
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? `https://${domain}`;
}

async function readSitemaps(origin: string, robots: Robots | null): Promise<{ urls: string[]; info: CrawlState["sitemap"] }> {
  const fromRobots = robots?.sitemaps.length ? robots.sitemaps : null;
  const pending = [...(fromRobots ?? [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`])];
  const info: CrawlState["sitemap"] = { source: fromRobots ? "robots" : "default", files: 0, urls: 0, errors: [] };
  const urls = new Set<string>();
  const done = new Set<string>();
  while (pending.length && done.size < MAX_SITEMAP_FILES && urls.size < MAX_SITEMAP_URLS) {
    const file = pending.shift()!;
    if (done.has(file)) continue;
    done.add(file);
    if (/\.gz$/i.test(file)) {
      info.errors.push(`${file}: compressed sitemaps are not read.`);
      continue;
    }
    const { status, text } = await fetchText(file);
    if (!text) {
      // The default guesses are allowed to be missing.
      if (fromRobots) info.errors.push(`${file}: ${status || "fetch failed"}.`);
      continue;
    }
    info.files++;
    const parsed = parseSitemap(text);
    pending.push(...parsed.sitemaps);
    for (const u of parsed.urls) {
      const n = normaliseUrl(u);
      if (n) urls.add(n);
    }
  }
  info.urls = urls.size;
  return { urls: [...urls], info };
}

async function newCrawlState(client: SpineClient): Promise<CrawlState> {
  const mapUrls = await latestMapUrls(client.id);
  const origin = mostCommonOrigin(mapUrls, client.domain);
  const siteHost = new URL(origin).hostname;
  const notes: string[] = [];
  if (!mapUrls.length) notes.push("No map pull yet, so the crawl started from the home page only.");

  const robotsRes = await fetchText(`${origin}/robots.txt`);
  const robotsText = robotsRes.text;
  const robots = robotsText ? parseRobots(robotsText) : null;
  if (!robotsText) notes.push(`robots.txt could not be read (${robotsRes.status || "fetch failed"}).`);

  // TECH-14: http, https, www and bare host should all land on one host.
  const bare = client.domain.replace(/^www\./, "");
  const hostVariants: CrawlState["hostVariants"] = [];
  for (const from of [`http://${bare}/`, `http://www.${bare}/`, `https://${bare}/`, `https://www.${bare}/`]) {
    try {
      const { hops, last } = await fetchChain(from);
      await last.body?.cancel();
      hostVariants.push({ from, hops });
    } catch (err) {
      hostVariants.push({ from, hops: [], error: err instanceof Error ? err.message : "Fetch failed." });
    }
  }

  const sitemap = await readSitemaps(origin, robots);
  const seen = new Set<string>();
  const queue: QueueItem[] = [];
  const add = (u: string, src: QueueItem["src"]) => {
    const key = looseKey(u);
    if (seen.has(key)) return;
    seen.add(key);
    queue.push({ u, src });
  };
  add(`${origin}/`, "home");
  for (const u of mapUrls) add(u, "map");
  for (const u of sitemap.urls) if (isInternal(u, siteHost)) add(u, "sitemap");

  return {
    origin,
    siteHost,
    queue,
    seen: [...seen],
    mapKeys: [...new Set(mapUrls.map(looseKey))],
    sitemapKeys: [...new Set(sitemap.urls.map(looseKey))],
    robotsText,
    fetched: 0,
    runs: 0,
    capped: false,
    lockedUntil: new Date(0).toISOString(),
    hostVariants,
    sitemap: sitemap.info,
    notes,
  };
}

// ---- Running ---------------------------------------------------------------------

async function saveRows(pullId: string, clientId: string, rows: PageRow[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200).map((r) => ({ ...r, pull_id: pullId, spine_client_id: clientId }));
    const { error } = await supabaseAdmin()
      .from("spine_crawl_pages")
      .upsert(chunk, { onConflict: "pull_id,url", ignoreDuplicates: true });
    if (error) throw new Error(`Saving crawled pages failed: ${error.message}`);
  }
}

async function saveState(pullId: string, state: CrawlState): Promise<void> {
  const { error } = await supabaseAdmin().from("spine_pulls").update({ state }).eq("id", pullId);
  if (error) throw new Error(`Saving the crawl queue failed: ${error.message}`);
}

// Fetches from the queue until it is empty, the cap is hit or time runs
// out. Returns true when the crawl is finished.
async function crawlUntil(pullId: string, client: SpineClient, state: CrawlState, deadline: number): Promise<boolean> {
  const robots = state.robotsText ? parseRobots(state.robotsText) : null;
  const mapKeys = new Set(state.mapKeys);
  const sitemapKeys = new Set(state.sitemapKeys);
  const seen = new Set(state.seen);
  let buffer: PageRow[] = [];

  while (state.queue.length && Date.now() < deadline) {
    if (state.fetched >= MAX_PAGES) {
      state.capped = true;
      break;
    }
    const batch = state.queue.splice(0, Math.min(CONCURRENCY, MAX_PAGES - state.fetched));
    const rows = await Promise.all(
      batch.map(async (item) => {
        if (robots && !robotsAllows(robots, item.u)) {
          return { ...emptyRow(item.u, state, mapKeys, sitemapKeys), robots_blocked: true };
        }
        return crawlPage(item.u, state, mapKeys, sitemapKeys);
      }),
    );
    state.fetched += batch.length;

    for (const row of rows) {
      // The page a redirect lands on is recorded on this row, so it is
      // not fetched again on its own.
      if (row.final_url) seen.add(looseKey(row.final_url));
      for (const link of row.outlinks ?? []) {
        const key = looseKey(link);
        if (seen.has(key) || hasParameters(link)) continue;
        if (robots && !robotsAllows(robots, link)) continue;
        seen.add(key);
        state.queue.push({ u: link, src: "link" });
      }
    }
    buffer.push(...rows);
    if (buffer.length >= 60) {
      await saveRows(pullId, client.id, buffer);
      buffer = [];
    }
  }
  await saveRows(pullId, client.id, buffer);
  state.seen = [...seen];
  if (state.fetched >= MAX_PAGES && state.queue.length) state.capped = true;
  return state.queue.length === 0 || state.capped;
}

type StoredPage = {
  id: string;
  url: string;
  status: number | null;
  final_url: string | null;
  final_status: number | null;
  outlinks: string[] | null;
  in_map: boolean;
  blocked: boolean;
  error: string | null;
  robots_blocked: boolean;
};

async function loadPages(pullId: string): Promise<StoredPage[]> {
  const pages: StoredPage[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin()
      .from("spine_crawl_pages")
      .select("id, url, status, final_url, final_status, outlinks, in_map, blocked, error, robots_blocked")
      .eq("pull_id", pullId)
      .order("fetched_at")
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(`Reading crawled pages failed: ${error.message}`);
    pages.push(...((data ?? []) as StoredPage[]));
    if (!data || data.length < 1000) break;
  }
  return pages;
}

// Works out inlinks, depth from the home page and problem links, clears
// the stored outlinks and closes the pull.
async function finishCrawl(pullId: string, client: SpineClient, state: CrawlState): Promise<Record<string, unknown>> {
  const db = supabaseAdmin();
  const pages = await loadPages(pullId);
  const byKey = new Map<string, StoredPage>();
  for (const p of pages) byKey.set(looseKey(p.url), p);
  for (const p of pages) if (p.final_url && !byKey.has(looseKey(p.final_url))) byKey.set(looseKey(p.final_url), p);
  // The page a link really reaches, after any redirect.
  const landing = (url: string) => byKey.get(looseKey(url));

  const inlinkSources = new Map<string, Set<string>>();
  const problems: { source_url: string; target_url: string; target_status: number | null; kind: string }[] = [];
  let linksTotal = 0;
  for (const p of pages) {
    for (const link of new Set(p.outlinks ?? [])) {
      linksTotal++;
      const target = landing(link);
      if (target && target.id !== p.id) {
        const set = inlinkSources.get(target.id) ?? new Set<string>();
        set.add(p.id);
        inlinkSources.set(target.id, set);
      }
      if (hasParameters(link)) {
        problems.push({ source_url: p.url, target_url: link, target_status: null, kind: "parameter" });
        continue;
      }
      if (!target || target.blocked || target.error) continue;
      // Status of the URL as linked, before any redirect.
      const linkedStatus = looseKey(target.url) === looseKey(link) ? target.status : target.final_status;
      if (linkedStatus == null) continue;
      if (linkedStatus >= 400) problems.push({ source_url: p.url, target_url: link, target_status: linkedStatus, kind: "broken" });
      else if (linkedStatus >= 300) problems.push({ source_url: p.url, target_url: link, target_status: linkedStatus, kind: "redirect" });
    }
  }

  // Clicks from the home page, following links as they land.
  const depth = new Map<string, number>();
  const home = landing(`${state.origin}/`);
  if (home) {
    depth.set(home.id, 0);
    const queue = [home];
    while (queue.length) {
      const p = queue.shift()!;
      const d = depth.get(p.id)!;
      for (const link of p.outlinks ?? []) {
        const t = landing(link);
        if (t && !depth.has(t.id)) {
          depth.set(t.id, d + 1);
          queue.push(t);
        }
      }
    }
  }

  for (let i = 0; i < pages.length; i += 500) {
    const chunk = pages.slice(i, i + 500).map((p) => ({
      id: p.id,
      pull_id: pullId,
      spine_client_id: client.id,
      url: p.url,
      inlinks: inlinkSources.get(p.id)?.size ?? 0,
      depth: depth.get(p.id) ?? null,
      outlinks: null,
    }));
    const { error } = await db.from("spine_crawl_pages").upsert(chunk, { onConflict: "id" });
    if (error) throw new Error(`Saving inlinks failed: ${error.message}`);
  }
  for (let i = 0; i < problems.length; i += 1000) {
    const chunk = problems.slice(i, i + 1000).map((l) => ({ ...l, pull_id: pullId, spine_client_id: client.id }));
    const { error } = await db.from("spine_crawl_links").insert(chunk);
    if (error) throw new Error(`Saving problem links failed: ${error.message}`);
  }

  const mapped = pages.filter((p) => p.in_map && !p.robots_blocked);
  const blockedMapped = mapped.filter((p) => p.blocked).length;
  return {
    pages: pages.length,
    complete: !state.capped,
    capped: state.capped,
    runs: state.runs,
    origin: state.origin,
    mapped: mapped.length,
    blocked: pages.filter((p) => p.blocked).length,
    errors: pages.filter((p) => p.error).length,
    robotsBlocked: pages.filter((p) => p.robots_blocked).length,
    linksInternal: linksTotal,
    brokenLinks: problems.filter((l) => l.kind === "broken").length,
    redirectLinks: problems.filter((l) => l.kind === "redirect").length,
    parameterLinks: problems.filter((l) => l.kind === "parameter").length,
    sitemap: state.sitemap,
    hostVariants: state.hostVariants,
    notes: state.notes,
    // Over half the mapped pages behind bot protection: the crawl cannot
    // be trusted, and its checks will not run.
    crawlerBlocked: mapped.length > 0 && blockedMapped / mapped.length > 0.5,
  };
}

// ---- Entry point -------------------------------------------------------------------

export type CrawlPullResult = {
  client: string;
  status: "ok" | "failed" | "running" | "skipped";
  error?: string;
  detail?: string;
  stats?: Record<string, unknown>;
};

type OpenPull = { id: string; started_at: string; status: string; state: CrawlState | null };

async function latestCrawl(clientId: string): Promise<OpenPull | null> {
  const { data } = await supabaseAdmin()
    .from("spine_pulls")
    .select("id, started_at, status, state")
    .eq("spine_client_id", clientId)
    .eq("source", "crawl")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle<OpenPull>();
  return data;
}

const DAY = 86_400_000;

// Whether this client needs crawl time now, and from which pull.
export async function crawlPlan(client: SpineClient, force: boolean): Promise<{ resume?: OpenPull; start?: boolean; skip?: string }> {
  const latest = await latestCrawl(client.id);
  if (latest?.status === "running") {
    if (Date.now() - Date.parse(latest.started_at) > STALE_DAYS * DAY) {
      await finishPull(latest.id, "failed", { error: `The crawl did not finish within ${STALE_DAYS} days.` });
      await supabaseAdmin().from("spine_pulls").update({ state: null }).eq("id", latest.id);
      return { start: true };
    }
    if (latest.state && Date.parse(latest.state.lockedUntil) > Date.now()) return { skip: "Another run is crawling this site." };
    return { resume: latest };
  }
  if (!force && latest && Date.now() - Date.parse(latest.started_at) < CRAWL_EVERY_DAYS * DAY) {
    return { skip: `Crawled ${latest.started_at.slice(0, 10)}.` };
  }
  return { start: true };
}

export async function pullCrawl(
  client: SpineClient,
  opts: { trigger: "cron" | "manual"; deadline: number; resume?: OpenPull },
): Promise<CrawlPullResult> {
  let pullId = opts.resume?.id ?? null;
  try {
    let state: CrawlState;
    if (opts.resume?.state) {
      state = opts.resume.state;
    } else {
      pullId = await startPull(client.id, "crawl", opts.trigger);
      state = await newCrawlState(client);
    }
    state.runs++;
    state.lockedUntil = new Date(opts.deadline + 30_000).toISOString();
    await saveState(pullId!, state);

    const finished = await crawlUntil(pullId!, client, state, opts.deadline);
    state.lockedUntil = new Date(0).toISOString();
    if (!finished) {
      await saveState(pullId!, state);
      return { client: client.name, status: "running", detail: `${state.fetched} pages so far, ${state.queue.length} queued.` };
    }

    const stats = await finishCrawl(pullId!, client, state);
    await supabaseAdmin().from("spine_pulls").update({ state: null }).eq("id", pullId!);
    if (stats.crawlerBlocked) {
      const error = "Bot protection blocked most mapped pages. Allowlist the crawler with the client's host.";
      await finishPull(pullId!, "failed", { error, stats });
      return { client: client.name, status: "failed", error, stats };
    }
    await finishPull(pullId!, "ok", { stats });
    return { client: client.name, status: "ok", stats };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Crawl failed.";
    if (pullId) {
      await finishPull(pullId, "failed", { error: message });
      await supabaseAdmin().from("spine_pulls").update({ state: null }).eq("id", pullId);
    }
    return { client: client.name, status: "failed", error: message };
  }
}
