// Loads everything the checks need for one client: the latest good pull
// of each source, with its age, so pre-flight can say what is missing.
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { ClientType, PageType } from "../map-reader";
import type { SpineClient } from "../pulls";

export type MapPage = {
  monday_item_id: number;
  group_title: string | null;
  url: string | null;
  primary_keyword: string | null;
  secondary_keywords: string[];
  search_volume: number | null;
  planned_title: string | null;
  planned_h1: string | null;
  planned_meta: string | null;
  page_type: PageType;
  location: string | null;
  money_page: boolean;
  row_state: "live" | "retired";
};

export type CrawlPage = {
  url: string;
  in_map: boolean;
  in_sitemap: boolean;
  depth: number | null;
  status: number | null;
  redirect_chain: { url: string; status: number }[];
  final_url: string | null;
  final_status: number | null;
  content_type: string | null;
  robots_blocked: boolean;
  noindex: boolean;
  canonical: string | null;
  title: string | null;
  meta_description: string | null;
  h1s: string[];
  word_count: number | null;
  text_blocks: [string, number][] | null;
  links_internal: number | null;
  inlinks: number;
  blocked: boolean;
  error: string | null;
};

export type CrawlLink = { source_url: string; target_url: string; target_status: number | null; kind: "broken" | "redirect" | "parameter" };

export type Keyword = {
  keyword_id: number;
  site_engine_id: number;
  keyword: string;
  group_name: string | null;
  tags: string[];
  target_url: string | null;
  search_volume: number | null;
  region: string | null;
  landing_pages: { url: string; date: string }[];
};

export type Position = { keyword_id: number; site_engine_id: number; day: string; position: number };
export type GscQuery = { query: string; clicks: number; impressions: number; avg_position: number | null };

export type OldUrl = {
  url: string;
  snapshot_month: string;
  keywords: number;
  traffic: number;
  best_position: number | null;
  top_keyword: string | null;
  status: number | null;
  redirect_chain: { url: string; status: number }[];
  final_url: string | null;
  final_status: number | null;
  final_noindex: boolean;
  final_title: string | null;
  final_h1: string | null;
  blocked: boolean;
  error: string | null;
};

export type Pull = { id: string; started_at: string; stats: Record<string, unknown> };

export type ClientData = {
  client: SpineClient & { client_type: ClientType };
  map: { pull: Pull; pages: MapPage[] } | null;
  crawl: { pull: Pull; pages: CrawlPage[]; links: CrawlLink[] } | null;
  rankings: { pull: Pull; keywords: Keyword[]; positions: Position[] } | null;
  gsc: { pull: Pull; queries: GscQuery[] } | null;
  oldUrls: { pull: Pull; urls: OldUrl[] } | null;
  // Latest failed pull per source, for pre-flight messages.
  failures: Partial<Record<"map" | "crawl" | "se_ranking", { started_at: string; error: string | null }>>;
};

async function latestPull(clientId: string, source: string, status: "ok" | "failed"): Promise<(Pull & { error: string | null }) | null> {
  const { data } = await supabaseAdmin()
    .from("spine_pulls")
    .select("id, started_at, stats, error")
    .eq("spine_client_id", clientId)
    .eq("source", source)
    .eq("status", status)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as (Pull & { error: string | null }) | null) ?? null;
}

// Reads a table 1,000 rows at a time. `order` must name columns that are
// unique within the filter. Without a fixed order Postgres may return rows
// in a different order on each request, so pages overlap or skip rows and
// checks see pages as missing.
async function allRows<T>(table: string, select: string, filters: Record<string, string | number>, order: string[]): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    let q = supabaseAdmin().from(table).select(select).range(from, from + 999);
    for (const [k, v] of Object.entries(filters)) q = q.eq(k, v);
    for (const column of order) q = q.order(column);
    const { data, error } = await q;
    if (error) throw new Error(`Reading ${table} failed: ${error.message}`);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

export async function loadClientData(client: SpineClient): Promise<ClientData> {
  const [mapPull, crawlPull, rankPull, oldPull, mapFail, crawlFail, rankFail] = await Promise.all([
    latestPull(client.id, "map", "ok"),
    latestPull(client.id, "crawl", "ok"),
    latestPull(client.id, "se_ranking", "ok"),
    latestPull(client.id, "old_urls", "ok"),
    latestPull(client.id, "map", "failed"),
    latestPull(client.id, "crawl", "failed"),
    latestPull(client.id, "se_ranking", "failed"),
  ]);

  const data: ClientData = { client, map: null, crawl: null, rankings: null, gsc: null, oldUrls: null, failures: {} };
  for (const [source, fail, ok] of [
    ["map", mapFail, mapPull],
    ["crawl", crawlFail, crawlPull],
    ["se_ranking", rankFail, rankPull],
  ] as const) {
    if (fail && (!ok || fail.started_at > ok.started_at)) data.failures[source] = { started_at: fail.started_at, error: fail.error };
  }

  if (mapPull) {
    const pages = await allRows<MapPage>(
      "spine_map_pages",
      "monday_item_id, group_title, url, primary_keyword, secondary_keywords, search_volume, planned_title, planned_h1, planned_meta, page_type, location, money_page, row_state",
      { pull_id: mapPull.id },
      ["monday_item_id"],
    );
    data.map = { pull: mapPull, pages };
  }
  if (crawlPull) {
    const [pages, links] = await Promise.all([
      allRows<CrawlPage>(
        "spine_crawl_pages",
        "url, in_map, in_sitemap, depth, status, redirect_chain, final_url, final_status, content_type, robots_blocked, noindex, canonical, title, meta_description, h1s, word_count, text_blocks, links_internal, inlinks, blocked, error",
        { pull_id: crawlPull.id },
        ["url"],
      ),
      allRows<CrawlLink>("spine_crawl_links", "source_url, target_url, target_status, kind", { pull_id: crawlPull.id }, ["id"]),
    ]);
    data.crawl = { pull: crawlPull, pages, links };
  }
  if (oldPull) {
    const urls = await allRows<OldUrl>(
      "spine_old_urls",
      "url, snapshot_month, keywords, traffic, best_position, top_keyword, status, redirect_chain, final_url, final_status, final_noindex, final_title, final_h1, blocked, error",
      { pull_id: oldPull.id },
      ["url"],
    );
    data.oldUrls = { pull: oldPull, urls };
  }
  if (rankPull) {
    const [keywords, positions, queries] = await Promise.all([
      allRows<Keyword>(
        "spine_keywords",
        "keyword_id, site_engine_id, keyword, group_name, tags, target_url, search_volume, region, landing_pages",
        { pull_id: rankPull.id },
        ["keyword_id", "site_engine_id"],
      ),
      allRows<Position>("spine_positions", "keyword_id, site_engine_id, day, position", { spine_client_id: client.id }, ["keyword_id", "site_engine_id", "day"]),
      allRows<GscQuery>("spine_gsc_queries", "query, clicks, impressions, avg_position", { pull_id: rankPull.id }, ["query"]),
    ]);
    data.rankings = { pull: rankPull, keywords, positions };
    if (queries.length && !rankPull.stats.gscError) data.gsc = { pull: rankPull, queries };
  }
  return data;
}
