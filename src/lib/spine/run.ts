// Runs Spine pulls for every active client. Shared by the cron routes and
// the CLI script.
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth/gate";
import { isMondayConfigured } from "@/lib/monday";
import { isSeRankingConfigured } from "@/lib/se-ranking";
import { crawlPlan, pullCrawl, type CrawlPullResult } from "./crawl-pull";
import { pullMap, type MapPullResult } from "./map-pull";
import { pullOldUrls, type OldUrlsPullResult } from "./old-urls-pull";
import { scoreClient, type ScoreResult } from "./scoring/score";
import { pullSeRanking, type SeRankingPullResult } from "./se-ranking-pull";
import { activeSpineClients } from "./pulls";

export async function runMapPull(
  opts: { trigger?: "cron" | "manual"; client?: string; dryRun?: boolean; rereadLayout?: boolean } = {},
): Promise<MapPullResult[]> {
  if (!isMondayConfigured()) throw new Error("MONDAY_API_TOKEN is not set.");
  const clients = await activeSpineClients(opts.client);
  const results: MapPullResult[] = [];
  // One at a time: monday.com rate limits are per token.
  for (const client of clients) {
    results.push(await pullMap(client, { trigger: opts.trigger ?? "manual", dryRun: opts.dryRun, rereadLayout: opts.rereadLayout }));
  }
  return results;
}

// Crawls run daily. Each client is crawled about once a week, and a crawl
// too big for one run carries on the next day. Open crawls go first, then
// clients due a fresh crawl, until the time budget is spent.
export async function runCrawlPull(
  opts: { trigger?: "cron" | "manual"; client?: string; force?: boolean; budgetMs?: number } = {},
): Promise<CrawlPullResult[]> {
  const deadline = Date.now() + (opts.budgetMs ?? 240_000);
  const clients = await activeSpineClients(opts.client);
  const plans = await Promise.all(clients.map(async (client) => ({ client, plan: await crawlPlan(client, Boolean(opts.force)) })));
  plans.sort((a, b) => Number(Boolean(b.plan.resume)) - Number(Boolean(a.plan.resume)));

  const results: CrawlPullResult[] = [];
  for (const { client, plan } of plans) {
    if (plan.skip) {
      results.push({ client: client.name, status: "skipped", detail: plan.skip });
      continue;
    }
    // Starting a crawl needs time for robots.txt, sitemaps and host checks.
    if (deadline - Date.now() < 45_000) {
      results.push({ client: client.name, status: "skipped", detail: "Out of time this run. Next run picks it up." });
      continue;
    }
    results.push(await pullCrawl(client, { trigger: opts.trigger ?? "manual", deadline, resume: plan.resume }));
  }
  return results;
}

// Rankings run daily. SE Ranking allows five calls a second on the key,
// so clients run one at a time.
export async function runSeRankingPull(opts: { trigger?: "cron" | "manual"; client?: string } = {}): Promise<SeRankingPullResult[]> {
  if (!isSeRankingConfigured()) throw new Error("SE_RANKING_API_KEY is not set.");
  const clients = await activeSpineClients(opts.client);
  const results: SeRankingPullResult[] = [];
  for (const client of clients) results.push(await pullSeRanking(client, { trigger: opts.trigger ?? "manual" }));
  return results;
}

// Old URLs for MIG-01: clients within 90 days of go-live, about weekly.
export async function runOldUrlsPull(opts: { trigger?: "cron" | "manual"; client?: string; force?: boolean } = {}): Promise<OldUrlsPullResult[]> {
  if (!isSeRankingConfigured()) throw new Error("SE_RANKING_API_KEY is not set.");
  const clients = await activeSpineClients(opts.client);
  const results: OldUrlsPullResult[] = [];
  for (const client of clients) results.push(await pullOldUrls(client, { trigger: opts.trigger ?? "manual", force: opts.force }));
  return results;
}

// Scoring runs daily after the pulls, one client at a time.
export async function runScoring(opts: { trigger?: "cron" | "manual"; client?: string } = {}): Promise<ScoreResult[]> {
  const clients = await activeSpineClients(opts.client);
  const results: ScoreResult[] = [];
  for (const client of clients) results.push(await scoreClient(client, { trigger: opts.trigger ?? "manual" }));
  return results;
}

// Cron handler. The proxy already checks CRON_SECRET for /api/cron, and
// this checks again in case the proxy matcher ever changes.
export function spineCron(name: string, run: () => Promise<{ status: string }[]>) {
  return async function GET(request: NextRequest) {
    const secret = process.env.CRON_SECRET;
    const header = request.headers.get("authorization") ?? "";
    if (!secret || !safeEqual(header, `Bearer ${secret}`)) {
      return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
    }
    try {
      const results = await run();
      const failed = results.filter((r) => r.status === "failed").length;
      return NextResponse.json({ results }, { status: failed ? 207 : 200 });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Spine pull failed.";
      console.error(`[cron:${name}]`, message);
      return NextResponse.json({ error: message }, { status: 500 });
    }
  };
}
