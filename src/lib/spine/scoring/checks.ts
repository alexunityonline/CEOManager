// The Phase 1 checks. Each is a small function over the loaded data that
// returns pass, fail or Can't run, with evidence (Build Spec v0.1,
// "Phase 1 checks"). Rules are the rulebook's; a gap is raised as a
// question, never filled in here.
import { createHash } from "node:crypto";
import { addDays, ukDate } from "@/lib/uk-time";
import type { ClientData, CrawlPage, Keyword, MapPage } from "./data";
import {
  containsKeyword,
  headTerm,
  isBrandKeyword,
  isPaginated,
  looseKey,
  stripBrand,
  stripQuery,
  templateOf,
  TITLE_WIDTH_CHARS,
  tokens,
} from "./text";

export type Severity = "critical" | "high" | "medium" | "low";
export type Category = "site_wrong" | "map_out_of_date" | "map_wrong" | "missing_from_map" | "measurement";
export type Reach = "money" | "template" | "supporting" | "other";

export type Failure = {
  entity_key: string;
  entity_url?: string | null;
  category: Category;
  severity: Severity;
  expected: string;
  found: string;
  evidence?: Record<string, unknown>;
  reach: Reach;
  regression?: boolean;
};

export type CheckResult = { ran: true; failures: Failure[] } | { ran: false; reason: string };

type Check = (d: ClientData, ctx: Ctx) => CheckResult;

// Shared lookups built once per client.
type Ctx = {
  today: string;
  liveRows: (MapPage & { url: string })[];
  crawlByKey: Map<string, CrawlPage>;
  trackedByName: Map<string, Keyword>;
  daysSinceGoLive: number | null;
};

const EXCLUDED_FROM_KEYWORD_CHECKS = new Set(["blog", "case_study", "team"]);
const UTILITY_URL = /privacy|cookie|terms|legal|sitemap|login|my-account|basket|cart|checkout|wp-json|feed|\/tag\/|\/author\/|thank/i;
const DEV_HOST = /(^|\.)(staging|stage|dev|test|uat|preview)\.|\.wpengine\.com|\.kinsta\.cloud|\.local$|localhost|\.vercel\.app|\.netlify\.app|\.myshopify\.com/i;
const LEFTOVER_TEXT = /lorem ipsum|sample page|hello world|test page|coming soon|under construction|dolor sit amet/i;

export function buildCtx(d: ClientData): Ctx {
  const liveRows = (d.map?.pages ?? []).filter((r): r is MapPage & { url: string } => r.row_state === "live" && r.url != null);
  const crawlByKey = new Map<string, CrawlPage>();
  for (const p of d.crawl?.pages ?? []) crawlByKey.set(looseKey(p.url), p);
  for (const p of d.crawl?.pages ?? []) if (p.final_url && !crawlByKey.has(looseKey(p.final_url))) crawlByKey.set(looseKey(p.final_url), p);
  const trackedByName = new Map<string, Keyword>();
  for (const k of d.rankings?.keywords ?? []) if (!trackedByName.has(k.keyword)) trackedByName.set(k.keyword, k);
  const today = ukDate();
  const daysSinceGoLive = d.client.go_live_date ? Math.floor((Date.parse(today) - Date.parse(d.client.go_live_date)) / 86_400_000) : null;
  return { today, liveRows, crawlByKey, trackedByName, daysSinceGoLive };
}

function reachOf(row: MapPage | null | undefined): Reach {
  return row?.money_page ? "money" : row ? "supporting" : "other";
}

function ageDays(iso: string, today: string): number {
  return Math.floor((Date.parse(today) - Date.parse(iso)) / 86_400_000);
}

// A crawled page the rules can judge: fetched, not blocked, not errored.
function judgeable(p: CrawlPage | undefined): p is CrawlPage {
  return Boolean(p && !p.blocked && !p.error && !p.robots_blocked && p.status != null);
}

function needs(d: ClientData, ...sources: ("map" | "crawl" | "rankings")[]): string | null {
  for (const s of sources) if (!d[s]) return `No ${s === "rankings" ? "SE Ranking" : s} data.`;
  return null;
}

function crawlComplete(d: ClientData): boolean {
  return Boolean(d.crawl?.pull.stats.complete);
}

// ---- Pre-flight ------------------------------------------------------------

const preflight: Check = (d, ctx) => {
  const failures: Failure[] = [];
  const add = (key: string, expected: string, found: string) =>
    failures.push({ entity_key: key, category: "measurement", severity: "high", expected, found, reach: "template" });

  if (!d.map) add("map", "A keyword sitemap board the map reader can read.", d.failures.map?.error ?? "No map pull has succeeded.");
  else if (ctx.liveRows.length === 0) add("map", "Live map rows with URLs.", "The map has no live rows with a URL.");

  if (!d.crawl) add("crawl", "A crawl in the last 8 days.", d.failures.crawl?.error ?? "No crawl has succeeded.");
  else {
    const age = ageDays(d.crawl.pull.started_at, ctx.today);
    if (age > 8) add("crawl", "A crawl in the last 8 days.", `The last good crawl is ${age} days old.`);
    if (d.failures.crawl && d.failures.crawl.started_at > d.crawl.pull.started_at)
      add("crawl", "The latest crawl succeeded.", d.failures.crawl.error ?? "The latest crawl failed.");
    const sitemap = d.crawl.pull.stats.sitemap as { files?: number; source?: string } | undefined;
    if (!sitemap?.files) add("sitemap", "A sitemap located via robots.txt and fetched.", "No sitemap could be read.");
  }

  if (!d.rankings) add("se_ranking", "Rank data in the last 2 days.", d.failures.se_ranking?.error ?? "No SE Ranking pull has succeeded.");
  else {
    const age = ageDays(d.rankings.pull.started_at, ctx.today);
    if (age > 2) add("se_ranking", "Rank data in the last 2 days.", `The last rankings pull is ${age} days old.`);
  }

  if (!d.gsc) add("gsc", "Search Console linked to the SE Ranking project.", (d.rankings?.pull.stats.gscError as string) ?? "No Search Console data came through SE Ranking.");

  return { ran: true, failures };
};

// ---- Regression alarm --------------------------------------------------------

function sevenDayBest(days: string[], byDay: Map<string, number>): number | null {
  const ranked = days.map((day) => byDay.get(day)).filter((p): p is number => p != null && p > 0);
  if (!days.some((day) => byDay.has(day))) return null; // no data in the window
  return ranked.length ? Math.min(...ranked) : 0; // 0: tracked, but not in the top 100
}

const alarm: Check = (d, ctx) => {
  const missing = needs(d, "rankings");
  if (missing) return { ran: false, reason: missing };
  const { keywords, positions } = d.rankings!;

  // Data-gap guard: days where over half the keywords show no position.
  const perDay = new Map<string, { total: number; unranked: number }>();
  for (const p of positions) {
    const t = perDay.get(p.day) ?? { total: 0, unranked: 0 };
    t.total++;
    if (p.position === 0) t.unranked++;
    perDay.set(p.day, t);
  }
  const validDay = (day: string) => {
    const t = perDay.get(day);
    return Boolean(t && t.unranked / t.total <= 0.5);
  };
  const window = (endOffset: number) =>
    Array.from({ length: 7 }, (_, i) => addDays(ctx.today, -(endOffset + i))).filter(validDay);
  const nowDays = window(0);
  const thenDays = window(28);
  if (nowDays.length === 0 || thenDays.length === 0) return { ran: false, reason: "Not enough valid ranking days to compare this week with four weeks ago." };

  const baseline = ctx.daysSinceGoLive != null && ctx.daysSinceGoLive >= 0 && ctx.daysSinceGoLive < 28;
  if (baseline && ctx.daysSinceGoLive! < 14) return { ran: true, failures: [] };

  const byKeyword = new Map<string, Map<string, number>>();
  for (const p of positions) {
    const id = `${p.keyword_id}|${p.site_engine_id}`;
    const m = byKeyword.get(id) ?? new Map<string, number>();
    m.set(p.day, p.position);
    byKeyword.set(id, m);
  }

  const failures: Failure[] = [];
  for (const k of keywords) {
    if ((k.search_volume ?? 0) < 10 || isBrandKeyword(k.keyword, d.client.name)) continue;
    const byDay = byKeyword.get(`${k.keyword_id}|${k.site_engine_id}`);
    if (!byDay) continue;
    const now = sevenDayBest(nowDays, byDay);
    const then = sevenDayBest(thenDays, byDay);
    if (now == null || then == null || then === 0) continue;
    const dropped = now === 0 || now - then >= 10;
    if (!dropped) continue;
    failures.push({
      entity_key: `${k.keyword}|${k.site_engine_id}`,
      entity_url: k.landing_pages[0]?.url ?? null,
      category: "site_wrong",
      severity: "critical",
      expected: `"${k.keyword}" holds its 7-day best of ${then}${k.region ? ` (${k.region})` : ""}.`,
      found: now === 0 ? `Out of the top 100 this week, from ${then} four weeks ago.` : `7-day best ${now}, from ${then} four weeks ago.`,
      evidence: { volume: k.search_volume, now, then, landing: k.landing_pages[0]?.url ?? null, baseline },
      reach: "money",
      regression: true,
    });
  }
  return { ran: true, failures };
};

// ---- Technical ---------------------------------------------------------------

const tech01: Check = (d, ctx) => {
  const missing = needs(d, "map", "crawl");
  if (missing) return { ran: false, reason: missing };
  const failures: Failure[] = [];
  for (const row of ctx.liveRows) {
    const p = ctx.crawlByKey.get(looseKey(row.url));
    if (!p || p.blocked || p.error) continue;
    const landed = p.final_url ?? p.url;
    const problems: string[] = [];
    if (p.robots_blocked) problems.push("blocked in robots.txt");
    if (p.noindex) problems.push("noindex");
    if (p.canonical && looseKey(p.canonical) !== looseKey(landed) && looseKey(p.canonical) !== looseKey(row.url)) problems.push(`canonical points to ${p.canonical}`);
    if (!problems.length) continue;
    failures.push({
      entity_key: looseKey(row.url),
      entity_url: row.url,
      category: "site_wrong",
      severity: "critical",
      expected: "Indexable: no noindex, not blocked in robots.txt, canonical to itself.",
      found: problems.join(", ") + ".",
      evidence: { canonical: p.canonical, noindex: p.noindex, robots: p.robots_blocked },
      reach: reachOf(row),
    });
  }
  return { ran: true, failures };
};

const tech03: Check = (d, ctx) => {
  const missing = needs(d, "map", "crawl");
  if (missing) return { ran: false, reason: missing };
  const failures: Failure[] = [];
  for (const row of ctx.liveRows) {
    const p = ctx.crawlByKey.get(looseKey(row.url));
    if (!judgeable(p) || p.status === 200) continue;
    const chain = p.redirect_chain.map((h) => `${h.status} ${h.url}`).join(" > ");
    failures.push({
      entity_key: looseKey(row.url),
      entity_url: row.url,
      category: "site_wrong",
      severity: "critical",
      expected: "Returns 200 directly.",
      found: p.status! >= 300 && p.status! < 400 ? `${p.status} to ${p.final_url} (${p.final_status}).` : `Returns ${p.status}.`,
      evidence: { status: p.status, final_status: p.final_status, final_url: p.final_url, chain: chain || null },
      reach: reachOf(row),
    });
  }
  return { ran: true, failures };
};

const tech04: Check = (d, ctx) => {
  const missing = needs(d, "map", "crawl");
  if (missing) return { ran: false, reason: missing };
  const sitemap = d.crawl!.pull.stats.sitemap as { files?: number } | undefined;
  if (!sitemap?.files) return { ran: false, reason: "No sitemap could be read." };
  const failures: Failure[] = [];

  const bad = d.crawl!.pages.filter((p) => p.in_sitemap && judgeable(p) && (p.status !== 200 || p.noindex || (p.canonical && looseKey(p.canonical) !== looseKey(p.final_url ?? p.url))));
  if (bad.length) {
    failures.push({
      entity_key: "sitemap:entries",
      category: "site_wrong",
      severity: "medium",
      expected: "Every sitemap URL returns 200, is indexable and canonical to itself.",
      found: `${bad.length} sitemap URLs are not: ${bad.slice(0, 3).map((p) => `${p.url} (${p.status}${p.noindex ? ", noindex" : ""})`).join(", ")}${bad.length > 3 ? ", ..." : ""}.`,
      evidence: { count: bad.length, sample: bad.slice(0, 20).map((p) => ({ url: p.url, status: p.status, noindex: p.noindex, canonical: p.canonical })) },
      reach: "template",
    });
  }
  const sitemapKeys = new Set(d.crawl!.pages.filter((p) => p.in_sitemap).map((p) => looseKey(p.url)));
  const absent = ctx.liveRows.filter((r) => {
    const p = ctx.crawlByKey.get(looseKey(r.url));
    return judgeable(p) && p.status === 200 && !p.noindex && !sitemapKeys.has(looseKey(r.url));
  });
  if (absent.length) {
    const money = absent.filter((r) => r.money_page);
    failures.push({
      entity_key: "sitemap:missing",
      category: "site_wrong",
      severity: money.length ? "high" : "medium",
      expected: "Every live mapped page is in the sitemap.",
      found: `${absent.length} mapped pages are missing${money.length ? `, ${money.length} of them money pages` : ""}: ${absent.slice(0, 3).map((r) => r.url).join(", ")}${absent.length > 3 ? ", ..." : ""}.`,
      evidence: { count: absent.length, money: money.length, sample: absent.slice(0, 20).map((r) => r.url) },
      reach: money.length ? "money" : "template",
    });
  }
  return { ran: true, failures };
};

const tech07: Check = (d) => {
  const missing = needs(d, "crawl");
  if (missing) return { ran: false, reason: missing };
  const pages = d.crawl!.pages.filter((p) => judgeable(p) && p.status === 200 && !p.noindex && p.text_blocks && !UTILITY_URL.test(p.url));
  if (pages.length < 5) return { ran: false, reason: "Fewer than 5 indexable pages crawled." };
  const freq = new Map<string, number>();
  for (const p of pages) for (const [hash] of new Map(p.text_blocks!)) freq.set(hash, (freq.get(hash) ?? 0) + 1);
  const shared = new Set([...freq].filter(([, n]) => n / pages.length >= 0.3).map(([h]) => h));

  const thinByTemplate = new Map<string, { url: string; unique: number }[]>();
  for (const p of pages) {
    const unique = p.text_blocks!.filter(([h]) => !shared.has(h)).reduce((n, [, w]) => n + w, 0);
    const floor = /\/product\//.test(p.url) ? 80 : 150;
    if (unique >= floor) continue;
    const t = templateOf(p.url);
    thinByTemplate.set(t, [...(thinByTemplate.get(t) ?? []), { url: p.url, unique }]);
  }
  const failures: Failure[] = [...thinByTemplate].map(([template, thin]) => ({
    entity_key: `thin:${template}`,
    entity_url: thin[0].url,
    category: "site_wrong",
    severity: "medium",
    expected: "At least 150 unique words (80 on products) after shared text is removed.",
    found: `${thin.length} thin pages under ${template}: ${thin.slice(0, 3).map((t) => `${t.url} (${t.unique} words)`).join(", ")}${thin.length > 3 ? ", ..." : ""}.`,
    evidence: { count: thin.length, sample: thin.slice(0, 20) },
    reach: thin.length >= 5 ? "template" : "other",
  }));
  return { ran: true, failures };
};

const tech08: Check = (d, ctx) => {
  const missing = needs(d, "crawl");
  if (missing) return { ran: false, reason: missing };
  const byTemplate = new Map<string, { url: string; canonical: string; problem: string }[]>();
  for (const p of d.crawl!.pages) {
    if (!judgeable(p) || p.status !== 200 || !p.canonical) continue;
    const target = ctx.crawlByKey.get(looseKey(p.canonical));
    if (!judgeable(target)) continue;
    let problem: string | null = null;
    if (target.status != null && target.status >= 300 && target.status < 400 && looseKey(target.url) === looseKey(p.canonical)) problem = `redirects (${target.status})`;
    else if (target.final_status != null && target.final_status !== 200) problem = `returns ${target.final_status}`;
    else if (target.noindex) problem = "is noindex";
    if (!problem) continue;
    const t = templateOf(p.url);
    byTemplate.set(t, [...(byTemplate.get(t) ?? []), { url: p.url, canonical: p.canonical, problem }]);
  }
  const failures: Failure[] = [...byTemplate].map(([template, items]) => ({
    entity_key: `canonical:${template}`,
    entity_url: items[0].url,
    category: "site_wrong",
    severity: "high",
    expected: "Canonicals point at live, indexable, final URLs.",
    found: `${items.length} pages under ${template} have a canonical that ${items[0].problem}: ${items.slice(0, 2).map((i) => `${i.url} > ${i.canonical}`).join("; ")}${items.length > 2 ? "; ..." : ""}.`,
    evidence: { count: items.length, sample: items.slice(0, 20) },
    reach: items.length >= 5 ? "template" : "other",
  }));
  return { ran: true, failures };
};

const tech10: Check = (d) => {
  const missing = needs(d, "crawl");
  if (missing) return { ran: false, reason: missing };
  const broken = d.crawl!.links.filter((l) => l.kind === "broken");
  // Root cause: the same last path segment across 3+ targets is one
  // template link (Volt's "menuCollapse"); otherwise the target URL.
  const lastSeg = (u: string) => {
    try {
      return new URL(u).pathname.split("/").filter(Boolean).at(-1) ?? "/";
    } catch {
      return u;
    }
  };
  const targetsBySeg = new Map<string, Set<string>>();
  for (const l of broken) targetsBySeg.set(lastSeg(l.target_url), (targetsBySeg.get(lastSeg(l.target_url)) ?? new Set()).add(l.target_url));
  const groups = new Map<string, typeof broken>();
  for (const l of broken) {
    const seg = lastSeg(l.target_url);
    const key = (targetsBySeg.get(seg)?.size ?? 0) >= 3 ? `pattern:/${seg}` : `target:${looseKey(l.target_url)}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const failures: Failure[] = [...groups].map(([key, links]) => {
    const targets = [...new Set(links.map((l) => l.target_url))];
    const sources = [...new Set(links.map((l) => l.source_url))];
    const pattern = key.startsWith("pattern:");
    return {
      entity_key: key,
      entity_url: targets[0],
      category: "site_wrong",
      severity: "high",
      expected: "No internal link points at a 4xx page.",
      found: pattern
        ? `${links.length} links from ${sources.length} pages end in "${key.slice(9)}" and return ${links[0].target_status}: one template link.`
        : `${links.length} link${links.length === 1 ? "" : "s"} from ${sources.length} page${sources.length === 1 ? "" : "s"} to ${targets[0]} (${links[0].target_status}).`,
      evidence: { links: links.length, targets: targets.slice(0, 20), sources: sources.slice(0, 20) },
      reach: pattern || sources.length >= 5 ? "template" : "other",
    };
  });
  return { ran: true, failures };
};

const tech14: Check = (d) => {
  const missing = needs(d, "crawl");
  if (missing) return { ran: false, reason: missing };
  const origin = d.crawl!.pull.stats.origin as string | undefined;
  const variants = d.crawl!.pull.stats.hostVariants as { from: string; hops: { url: string; status: number }[]; error?: string }[] | undefined;
  if (!origin || !variants?.length) return { ran: false, reason: "Host variants were not checked in this crawl." };
  const failures: Failure[] = [];
  for (const v of variants) {
    if (looseKey(v.from) === looseKey(`${origin}/`) && v.from.startsWith(origin)) continue;
    if (v.error || !v.hops.length) continue; // unreachable variants are fine
    const last = v.hops.at(-1)!;
    const landsOnCanonical = last.url.startsWith(origin);
    const redirected = v.hops.length > 1 && [301, 308].includes(v.hops[0].status);
    if (landsOnCanonical && redirected) continue;
    failures.push({
      entity_key: `host:${v.from}`,
      entity_url: v.from,
      category: "site_wrong",
      severity: "high",
      expected: `301 to ${origin}/.`,
      found: !landsOnCanonical
        ? `Ends at ${last.url} (${last.status}).`
        : v.hops.length === 1
          ? `Serves the site directly with a ${last.status}, no redirect.`
          : `Redirects with a ${v.hops[0].status}, not a 301.`,
      evidence: { hops: v.hops },
      reach: "template",
    });
  }
  return { ran: true, failures };
};

const tech18: Check = (d) => {
  const missing = needs(d, "crawl");
  if (missing) return { ran: false, reason: missing };
  const failures: Failure[] = [];
  const leftovers = d.crawl!.pages.filter((p) => judgeable(p) && p.status === 200 && !p.noindex && (LEFTOVER_TEXT.test(p.title ?? "") || p.h1s.some((h) => LEFTOVER_TEXT.test(h))));
  if (leftovers.length) {
    failures.push({
      entity_key: "leftover:pages",
      entity_url: leftovers[0].url,
      category: "site_wrong",
      severity: "high",
      expected: "No sample, test or placeholder pages are live and indexable.",
      found: `${leftovers.length} page${leftovers.length === 1 ? "" : "s"}: ${leftovers.slice(0, 3).map((p) => `${p.url} ("${p.title ?? p.h1s[0]}")`).join(", ")}${leftovers.length > 3 ? ", ..." : ""}.`,
      evidence: { sample: leftovers.slice(0, 20).map((p) => ({ url: p.url, title: p.title })) },
      reach: "other",
    });
  }
  const devHosts = d.crawl!.pages.filter((p) => judgeable(p) && [p.canonical, p.final_url, ...p.redirect_chain.map((h) => h.url)].some((u) => u && DEV_HOST.test(safeHost(u))));
  if (devHosts.length) {
    failures.push({
      entity_key: "leftover:dev-hosts",
      entity_url: devHosts[0].url,
      category: "site_wrong",
      severity: "high",
      expected: "No canonical or redirect points at a development host.",
      found: `${devHosts.length} page${devHosts.length === 1 ? "" : "s"} point at a dev host: ${devHosts.slice(0, 3).map((p) => `${p.url} > ${p.canonical ?? p.final_url}`).join(", ")}.`,
      evidence: { sample: devHosts.slice(0, 20).map((p) => ({ url: p.url, canonical: p.canonical, final_url: p.final_url })) },
      reach: "template",
    });
  }
  return { ran: true, failures };
};

function safeHost(u: string): string {
  try {
    return new URL(u).hostname;
  } catch {
    return "";
  }
}

const tech19: Check = (d) => {
  const missing = needs(d, "crawl");
  if (missing) return { ran: false, reason: missing };
  const total = d.crawl!.pull.stats.linksInternal as number | undefined;
  if (!total) return { ran: false, reason: "No internal link count in this crawl." };
  const redirect = d.crawl!.links.filter((l) => l.kind === "redirect").length;
  const parameter = d.crawl!.links.filter((l) => l.kind === "parameter").length;
  const share = (redirect + parameter) / total;
  if (share <= 0.01) return { ran: true, failures: [] };
  const sample = d.crawl!.links.filter((l) => l.kind !== "broken").slice(0, 20);
  return {
    ran: true,
    failures: [
      {
        entity_key: "links:redirects-and-parameters",
        category: "site_wrong",
        severity: "medium",
        expected: "Under 1% of internal links point at redirects or parameter URLs.",
        found: `${(share * 100).toFixed(1)}% of ${total} internal links: ${redirect} to redirects, ${parameter} to parameter URLs.`,
        evidence: { total, redirect, parameter, sample },
        reach: "template",
      },
    ],
  };
};

// MIG-01: every URL that ranked in the month before launch still returns
// 200 or 301s to a relevant page. Relevance is a rule for now (the
// destination's title or H1 carries the old URL's top keyword), where
// the spec had Claude judge it with a person reviewing a sample.
const mig01: Check = (d, ctx) => {
  if (ctx.daysSinceGoLive == null || ctx.daysSinceGoLive > 90 || ctx.daysSinceGoLive < 0) return { ran: true, failures: [] };
  if (!d.oldUrls) return { ran: false, reason: "No old URL pull has run for this launch yet." };
  const failures: Failure[] = [];
  const origin = d.crawl?.pull.stats.origin as string | undefined;
  const homeKey = origin ? looseKey(`${origin}/`) : null;
  for (const o of d.oldUrls.urls) {
    if (o.blocked || o.error || o.status == null) continue;
    const important = o.traffic > 0 || (o.best_position != null && o.best_position <= 20);
    const reach: Reach = important ? "money" : "supporting";
    const base = { entity_key: `old:${looseKey(o.url)}`, entity_url: o.url, category: "site_wrong" as const, reach };
    const ranked = `It ranked for ${o.keywords} keyword${o.keywords === 1 ? "" : "s"} in ${o.snapshot_month}${o.top_keyword ? ` ("${o.top_keyword}")` : ""}.`;
    const ev = { traffic: o.traffic, keywords: o.keywords, best: o.best_position, topKeyword: o.top_keyword, status: o.status, final_url: o.final_url, final_status: o.final_status, chain: o.redirect_chain };
    const landedHome = o.final_url != null && homeKey != null && looseKey(o.final_url) === homeKey && looseKey(o.url) !== homeKey;
    if (o.status >= 400 || (o.final_status != null && o.final_status >= 400)) {
      failures.push({ ...base, severity: important ? "critical" : "high", expected: "Returns 200 or 301s to the matching new page.", found: `Returns ${o.final_status ?? o.status}. ${ranked}`, evidence: ev });
    } else if (landedHome) {
      failures.push({ ...base, severity: important ? "critical" : "high", expected: "301s to the matching new page, not the home page.", found: `Redirects to the home page. ${ranked}`, evidence: ev });
    } else if (o.final_noindex) {
      failures.push({ ...base, severity: "high", expected: "Lands on an indexable page.", found: `Lands on ${o.final_url}, which is noindex. ${ranked}`, evidence: ev });
    } else if (o.status >= 300 && o.top_keyword && !containsKeyword(`${o.final_title ?? ""} ${o.final_h1 ?? ""}`, headTerm(o.top_keyword))) {
      failures.push({ ...base, severity: "high", expected: `Lands on a page about "${o.top_keyword}".`, found: `Redirects to ${o.final_url} ("${o.final_title ?? o.final_h1 ?? "no title"}"), which may not be the matching page. ${ranked}`, evidence: ev });
    }
  }
  return { ran: true, failures };
};

// ---- Mapping -------------------------------------------------------------------

// Keywords whose home is a live map row, excluding news, team and case
// studies. Returns the rows per keyword.
function mappedKeywords(ctx: Ctx): Map<string, (MapPage & { url: string })[]> {
  const m = new Map<string, (MapPage & { url: string })[]>();
  for (const r of ctx.liveRows) {
    if (!r.primary_keyword || EXCLUDED_FROM_KEYWORD_CHECKS.has(r.page_type)) continue;
    m.set(r.primary_keyword, [...(m.get(r.primary_keyword) ?? []), r]);
  }
  return m;
}

// Distinct landing URLs in the last 28 days, one host, query stripped,
// ignoring a category swapping with one of its own products.
function landingSwaps(k: Keyword, today: string): string[] {
  const since = addDays(today, -28);
  const urls = [...new Set(k.landing_pages.filter((l) => l.date >= since).map((l) => stripQuery(l.url)))];
  if (urls.length < 2) return [];
  const hosts = new Set(urls.map(safeHost));
  if (hosts.size > 1) return [];
  const category = urls.filter((u) => /categor|collection/i.test(u));
  const product = urls.filter((u) => /\/product\//i.test(u));
  if (category.length && product.length && category.length + product.length === urls.length) return [];
  return urls;
}

const map01: Check = (d, ctx) => {
  const missing = needs(d, "map");
  if (missing) return { ran: false, reason: missing };
  const failures: Failure[] = [];
  for (const [keyword, rows] of mappedKeywords(ctx)) {
    if (rows.length < 2) continue;
    const tracked = ctx.trackedByName.get(keyword);
    const swaps = tracked ? landingSwaps(tracked, ctx.today) : [];
    failures.push({
      entity_key: `keyword:${keyword}`,
      entity_url: rows[0].url,
      category: "map_wrong",
      severity: swaps.length ? "critical" : "high",
      expected: `"${keyword}" is the primary keyword of one live row.`,
      found: `${rows.length} rows share it: ${rows.map((r) => r.url).join(", ")}${swaps.length ? ". The ranking URL is swapping between pages too" : ""}.`,
      evidence: { rows: rows.map((r) => r.url), swaps },
      reach: rows.some((r) => r.money_page) ? "money" : "supporting",
    });
  }
  const blank = (d.map?.pages ?? []).filter((r) => r.row_state === "live" && !r.url && !EXCLUDED_FROM_KEYWORD_CHECKS.has(r.page_type));
  for (const r of blank) {
    failures.push({
      entity_key: `row:${r.monday_item_id}`,
      category: "map_wrong",
      severity: "high",
      expected: "Every live map row has a URL.",
      found: `Row ${r.monday_item_id}${r.group_title ? ` (${r.group_title})` : ""}${r.primary_keyword ? ` for "${r.primary_keyword}"` : ""} has no URL.`,
      evidence: { monday_item_id: r.monday_item_id, group: r.group_title, primary_keyword: r.primary_keyword },
      reach: "supporting",
    });
  }
  return { ran: true, failures };
};

const map02: Check = (d, ctx) => {
  const missing = needs(d, "map", "rankings");
  if (missing) return { ran: false, reason: missing };
  const inMap = new Set<string>();
  for (const r of ctx.liveRows) {
    if (r.primary_keyword) inMap.add(r.primary_keyword);
    for (const s of r.secondary_keywords) inMap.add(s);
  }
  const failures: Failure[] = [];
  for (const k of ctx.trackedByName.values()) {
    if (inMap.has(k.keyword) || isBrandKeyword(k.keyword, d.client.name)) continue;
    failures.push({
      entity_key: `keyword:${k.keyword}`,
      entity_url: k.landing_pages[0]?.url ?? null,
      category: "missing_from_map",
      severity: "high",
      expected: "Every tracked keyword has a map row.",
      found: `"${k.keyword}"${k.search_volume ? ` (${k.search_volume} searches)` : ""} is tracked but in no map row${k.landing_pages[0] ? `. It currently ranks with ${k.landing_pages[0].url}` : ""}.`,
      evidence: { volume: k.search_volume, landing: k.landing_pages[0]?.url ?? null, suggestedRow: k.landing_pages[0]?.url ?? null },
      reach: (k.search_volume ?? 0) >= 10 ? "money" : "other",
    });
  }
  return { ran: true, failures };
};

const map03: Check = (d, ctx) => {
  const missing = needs(d, "map", "rankings");
  if (missing) return { ran: false, reason: missing };
  const failures: Failure[] = [];
  for (const [keyword, rows] of mappedKeywords(ctx)) {
    const k = ctx.trackedByName.get(keyword);
    if (!k) continue;
    const swaps = landingSwaps(k, ctx.today);
    if (!swaps.length) continue;
    failures.push({
      entity_key: `keyword:${keyword}`,
      entity_url: rows[0].url,
      category: "site_wrong",
      severity: "high",
      expected: `One URL ranks for "${keyword}": ${rows[0].url}.`,
      found: `The ranking URL swapped between ${swaps.length} pages in 28 days: ${swaps.join(", ")}.`,
      evidence: { swaps, history: k.landing_pages.slice(0, 10) },
      reach: reachOf(rows[0]),
    });
  }
  return { ran: true, failures };
};

const map04: Check = (d, ctx) => {
  const missing = needs(d, "map", "crawl");
  if (missing) return { ran: false, reason: missing };
  const failures: Failure[] = [];
  for (const row of ctx.liveRows) {
    if (!row.primary_keyword || isPaginated(row.url)) continue;
    const p = ctx.crawlByKey.get(looseKey(row.url));
    if (!judgeable(p) || p.status !== 200) continue;
    const title = p.title;
    const problems: string[] = [];
    if (!title) problems.push("no title");
    else {
      if (!containsKeyword(title, row.primary_keyword)) problems.push(`lacks "${row.primary_keyword}"`);
      if (row.page_type === "location" && row.location && !containsKeyword(title, row.location)) problems.push(`lacks the town "${row.location}"`);
      const core = stripBrand(title, d.client.name);
      if (core.length > TITLE_WIDTH_CHARS) problems.push(`about ${core.length} characters before the brand, over the 600px width`);
    }
    if (problems.length) {
      failures.push({
        entity_key: looseKey(row.url),
        entity_url: row.url,
        category: "site_wrong",
        severity: "medium",
        expected: row.planned_title ? `Title: "${row.planned_title}".` : `Title carries "${row.primary_keyword}" and fits 600px.`,
        found: title ? `"${title}": ${problems.join(", ")}.` : "No title tag.",
        evidence: { title, planned: row.planned_title, keyword: row.primary_keyword },
        reach: reachOf(row),
      });
    } else if (row.planned_title && title && norm(title) !== norm(row.planned_title)) {
      failures.push({
        entity_key: looseKey(row.url),
        entity_url: row.url,
        category: "map_out_of_date",
        severity: "low",
        expected: `Planned title: "${row.planned_title}".`,
        found: `Live title "${title}" differs but carries the keyword. Update the plan to match.`,
        evidence: { title, planned: row.planned_title },
        reach: "other",
      });
    }
  }
  return { ran: true, failures };
};

function norm(s: string): string {
  return tokens(s).join(" ");
}

const map05: Check = (d, ctx) => {
  const missing = needs(d, "map", "crawl");
  if (missing) return { ran: false, reason: missing };
  const failures: Failure[] = [];
  for (const row of ctx.liveRows) {
    if (!row.primary_keyword) continue;
    const p = ctx.crawlByKey.get(looseKey(row.url));
    if (!judgeable(p) || p.status !== 200) continue;
    const head = headTerm(row.primary_keyword);
    const h1s = p.h1s.filter((h) => h.trim());
    if (h1s.length === 0 || !h1s.some((h) => containsKeyword(h, head))) {
      failures.push({
        entity_key: looseKey(row.url),
        entity_url: row.url,
        category: "site_wrong",
        severity: "high",
        expected: row.planned_h1 ? `H1: "${row.planned_h1}".` : `An H1 carrying "${head}".`,
        found: h1s.length ? `H1 "${h1s[0]}" lacks "${head}".` : "No H1.",
        evidence: { h1s, planned: row.planned_h1, keyword: row.primary_keyword },
        reach: reachOf(row),
      });
    }
    if (h1s.length > 1) {
      failures.push({
        entity_key: `${looseKey(row.url)}#multiple`,
        entity_url: row.url,
        category: "site_wrong",
        severity: "low",
        expected: "One H1.",
        found: `${h1s.length} H1s: ${h1s.slice(0, 3).map((h) => `"${h}"`).join(", ")}.`,
        evidence: { h1s },
        reach: "other",
      });
    }
  }
  return { ran: true, failures };
};

const map06: Check = (d, ctx) => {
  const missing = needs(d, "map", "crawl");
  if (missing) return { ran: false, reason: missing };
  const failures: Failure[] = [];
  const byMeta = new Map<string, (MapPage & { url: string })[]>();
  for (const row of ctx.liveRows) {
    const p = ctx.crawlByKey.get(looseKey(row.url));
    if (!judgeable(p) || p.status !== 200) continue;
    const meta = p.meta_description?.trim();
    if (!meta) {
      failures.push({ entity_key: looseKey(row.url), entity_url: row.url, category: "site_wrong", severity: "medium", expected: row.planned_meta ? `Meta: "${row.planned_meta}".` : "A meta description.", found: "No meta description.", evidence: { planned: row.planned_meta }, reach: reachOf(row) });
      continue;
    }
    if (meta.length > 160) {
      failures.push({ entity_key: looseKey(row.url), entity_url: row.url, category: "site_wrong", severity: "medium", expected: "Meta description under 160 characters.", found: `${meta.length} characters.`, evidence: { meta }, reach: reachOf(row) });
    }
    const h = createHash("sha1").update(norm(meta)).digest("hex").slice(0, 10);
    byMeta.set(h, [...(byMeta.get(h) ?? []), row]);
  }
  for (const [h, rows] of byMeta) {
    if (rows.length < 2) continue;
    failures.push({
      entity_key: `meta:${h}`,
      entity_url: rows[0].url,
      category: "site_wrong",
      severity: "medium",
      expected: "Each mapped page has its own meta description.",
      found: `${rows.length} pages share one: ${rows.slice(0, 3).map((r) => r.url).join(", ")}${rows.length > 3 ? ", ..." : ""}.`,
      evidence: { urls: rows.map((r) => r.url).slice(0, 20) },
      reach: rows.some((r) => r.money_page) ? "money" : "supporting",
    });
  }
  return { ran: true, failures };
};

const map08: Check = (d, ctx) => {
  const missing = needs(d, "map", "rankings");
  if (missing) return { ran: false, reason: missing };
  const failures: Failure[] = [];
  for (const [keyword, rows] of mappedKeywords(ctx)) {
    if (rows.length !== 1) continue; // MAP-01 owns duplicates
    const k = ctx.trackedByName.get(keyword);
    const landing = k?.landing_pages[0];
    if (!landing) continue;
    if (looseKey(stripQuery(landing.url)) === looseKey(rows[0].url)) continue;
    const latest = d.rankings!.positions.filter((p) => p.keyword_id === k!.keyword_id && p.site_engine_id === k!.site_engine_id && p.position > 0).sort((a, b) => b.day.localeCompare(a.day))[0];
    failures.push({
      entity_key: `keyword:${keyword}`,
      entity_url: rows[0].url,
      category: "site_wrong",
      severity: "high",
      expected: `"${keyword}" ranks with ${rows[0].url}.`,
      found: `It ranks with ${landing.url}${latest ? ` at ${latest.position}` : ""}.`,
      evidence: { mapped: rows[0].url, ranking: landing.url, since: landing.date, position: latest?.position ?? null, volume: k!.search_volume },
      reach: reachOf(rows[0]),
    });
  }
  return { ran: true, failures };
};

const map10: Check = (d, ctx) => {
  const missing = needs(d, "map", "crawl");
  if (missing) return { ran: false, reason: missing };
  if (!crawlComplete(d)) return { ran: false, reason: "The crawl hit its page cap, so inlink counts are partial." };
  const failures: Failure[] = [];
  for (const row of ctx.liveRows) {
    const p = ctx.crawlByKey.get(looseKey(row.url));
    if (!judgeable(p) || p.status !== 200 || p.noindex) continue;
    if (p.inlinks === 0) {
      failures.push({ entity_key: looseKey(row.url), entity_url: row.url, category: "site_wrong", severity: "high", expected: "Linked from at least one page.", found: "No internal links point at it.", evidence: { inlinks: 0, depth: p.depth }, reach: reachOf(row) });
    } else if (row.money_page && p.inlinks < 3) {
      failures.push({ entity_key: looseKey(row.url), entity_url: row.url, category: "site_wrong", severity: "high", expected: "A money page is linked from at least 3 pages.", found: `Linked from ${p.inlinks}.`, evidence: { inlinks: p.inlinks, depth: p.depth }, reach: "money" });
    }
  }
  return { ran: true, failures };
};

const map13: Check = (d, ctx) => {
  const missing = needs(d, "map", "rankings");
  if (missing) return { ran: false, reason: missing };
  const untracked = [...mappedKeywords(ctx)].filter(([k]) => !ctx.trackedByName.has(k));
  if (!untracked.length) return { ran: true, failures: [] };
  const money = untracked.filter(([, rows]) => rows.some((r) => r.money_page));
  return {
    ran: true,
    failures: [
      {
        entity_key: "client",
        category: "site_wrong",
        severity: "low",
        expected: "Every mapped primary keyword is tracked in SE Ranking.",
        found: `${untracked.length} of ${mappedKeywords(ctx).size} mapped keywords are not tracked${money.length ? `, ${money.length} on money pages` : ""}: ${untracked.slice(0, 5).map(([k]) => `"${k}"`).join(", ")}${untracked.length > 5 ? ", ..." : ""}.`,
        evidence: { count: untracked.length, keywords: untracked.slice(0, 50).map(([k, rows]) => ({ keyword: k, url: rows[0].url, money: rows[0].money_page })) },
        reach: "other",
      },
    ],
  };
};

// TECH-02 needs Search Console page data, which SE Ranking does not pass
// through (CLAUDE.md, decisions log 2026-10-16).
const tech02: Check = () => ({ ran: false, reason: "Search Console page data is not available through SE Ranking." });

export const CHECKS: Record<string, Check> = {
  "TECH-00": preflight,
  ALARM: alarm,
  "TECH-01": tech01,
  "TECH-02": tech02,
  "TECH-03": tech03,
  "TECH-04": tech04,
  "TECH-07": tech07,
  "TECH-08": tech08,
  "TECH-10": tech10,
  "TECH-14": tech14,
  "TECH-18": tech18,
  "TECH-19": tech19,
  "MIG-01": mig01,
  "MAP-01": map01,
  "MAP-02": map02,
  "MAP-03": map03,
  "MAP-04": map04,
  "MAP-05": map05,
  "MAP-06": map06,
  "MAP-08": map08,
  "MAP-10": map10,
  "MAP-13": map13,
};
