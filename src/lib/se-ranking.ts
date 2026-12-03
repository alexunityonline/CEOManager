// Server-only SE Ranking client. One key covers the Project API (tracked
// keywords, positions, the Search Console pass-through) and the Data
// API. It lives in SE_RANKING_API_KEY and is never sent to the browser.
//
// SE Ranking allows 5 requests a second across the whole key, so every
// call goes through one throttle.
import "server-only";

const BASE = "https://api.seranking.com";
const TIMEOUT_MS = 60_000;
const MIN_GAP_MS = 260;

export class SeRankingError extends Error {}

export function isSeRankingConfigured(): boolean {
  return Boolean(process.env.SE_RANKING_API_KEY);
}

let nextSlot = 0;
async function throttle(): Promise<void> {
  const now = Date.now();
  const wait = Math.max(0, nextSlot - now);
  nextSlot = Math.max(now, nextSlot) + MIN_GAP_MS;
  if (wait) await new Promise((r) => setTimeout(r, wait));
}

export async function seRankingGet<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const key = process.env.SE_RANKING_API_KEY?.trim();
  if (!key) throw new SeRankingError("SE_RANKING_API_KEY is not set.");

  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));

  for (let attempt = 0; attempt < 3; attempt++) {
    await throttle();
    const res = await fetch(url, {
      headers: { Authorization: `Token ${key}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (res.status === 429) {
      await res.body?.cancel();
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    // Never echo the body: it can carry the request URL.
    if (res.status === 401 || res.status === 403) throw new SeRankingError("SE Ranking rejected the API key.");
    if (!res.ok) throw new SeRankingError(`SE Ranking returned ${res.status} for ${url.pathname}.`);
    return (await res.json()) as T;
  }
  throw new SeRankingError("SE Ranking rate limit: still refused after three tries.");
}

// ---- Project API shapes used by the Spine ----------------------------

export type SeSearchEngine = {
  site_engine_id: number;
  search_engine_id: number;
  region_name: string | null;
  lang_code: string;
  keyword_count: number;
};

export type SeKeyword = {
  id: string;
  name: string;
  group_id: string;
  link: string | null;
  tags?: string[];
  site_engine_ids?: number[];
};

export type SeKeywordPositions = {
  id: string;
  positions: { date: string; pos: number }[];
  volume?: number | null;
  landing_pages?: { url: string; date: string }[];
  features?: Record<string, boolean>;
};

export type SeGscQuery = { query: string; clicks: number; impressions: number; ctr: number; avg: number };

// Data API: a domain's organic keywords for a past month (UK index).
export type SeDomainKeyword = { keyword: string; url: string; position: number | string; volume: number | string; traffic: number | string };

export const seRanking = {
  domainKeywordsForMonth: (domain: string, year: number, month: number, page: number) =>
    seRankingGet<SeDomainKeyword[]>("/v1/domain/keywords", { domain, source: "uk", limit: 1000, page, year, month }),
  searchEngines: (siteId: number) =>
    seRankingGet<SeSearchEngine[]>("/v1/project-management/sites/search-engines", { site_id: siteId }),
  keywordGroups: (siteId: number) =>
    seRankingGet<{ id: string; name: string }[]>("/v1/project-management/keywords/groups", { site_id: siteId }),
  keywords: (siteId: number) => seRankingGet<SeKeyword[]>("/v1/project-management/keywords", { site_id: siteId }),
  positions: (siteId: number, dateFrom: string, dateTo: string) =>
    seRankingGet<{ site_engine_id: number; keywords: SeKeywordPositions[] }[]>("/v1/project-management/sites/positions", {
      site_id: siteId,
      date_from: dateFrom,
      date_to: dateTo,
      with_landing_pages: 1,
      with_serp_features: 1,
    }),
  gscQueries: (siteId: number) =>
    seRankingGet<SeGscQuery[]>("/v1/project-management/analytics/gsc/queries", { site_id: siteId }),
};
