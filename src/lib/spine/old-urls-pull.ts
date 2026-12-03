// Old URL pull for MIG-01: the URLs a domain ranked with in the month
// before its go-live date, from SE Ranking's monthly snapshot, each
// fetched now so the check can see whether it still resolves and where
// it lands. Runs weekly for 90 days after go-live, then stops.
import "server-only";
import { seRanking } from "@/lib/se-ranking";
import { supabaseAdmin } from "@/lib/supabase/server";
import { ukDate } from "@/lib/uk-time";
import { fetchChain, readText, type Hop } from "./crawl-pull";
import { isNoindex, parsePage } from "./crawl/parse";
import { finishPull, startPull, type SpineClient } from "./pulls";

const MIG_WINDOW_DAYS = 90;
const MAX_OLD_URLS = 1500;
const CONCURRENCY = 6;

export type OldUrlsPullResult = {
  client: string;
  status: "ok" | "failed" | "skipped";
  error?: string;
  detail?: string;
  stats?: Record<string, unknown>;
};

type OldUrl = { url: string; keywords: number; traffic: number; best: number; topKeyword: string; topVolume: number };

function monthBefore(goLive: string): { year: number; month: number; label: string } {
  const [y, m] = goLive.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, label: d.toISOString().slice(0, 7) };
}

async function oldUrlsFor(domain: string, year: number, month: number): Promise<OldUrl[]> {
  const byUrl = new Map<string, OldUrl>();
  for (let page = 1; page <= 20; page++) {
    const rows = await seRanking.domainKeywordsForMonth(domain, year, month, page);
    for (const r of rows) {
      let url: string;
      try {
        const u = new URL(r.url);
        u.hash = "";
        url = u.toString();
      } catch {
        continue;
      }
      const pos = Number(r.position) || 101;
      const volume = Number(r.volume) || 0;
      const e = byUrl.get(url) ?? { url, keywords: 0, traffic: 0, best: 101, topKeyword: r.keyword, topVolume: -1 };
      e.keywords++;
      e.traffic += Number(r.traffic) || 0;
      e.best = Math.min(e.best, pos);
      if (volume > e.topVolume) {
        e.topVolume = volume;
        e.topKeyword = r.keyword;
      }
      byUrl.set(url, e);
    }
    if (rows.length < 1000) break;
  }
  return [...byUrl.values()].sort((a, b) => b.traffic - a.traffic || a.best - b.best).slice(0, MAX_OLD_URLS);
}

async function fetchOld(o: OldUrl, siteHost: string) {
  const row = {
    url: o.url,
    keywords: o.keywords,
    traffic: o.traffic,
    best_position: o.best === 101 ? null : o.best,
    top_keyword: o.topKeyword,
    status: null as number | null,
    redirect_chain: [] as Hop[],
    final_url: null as string | null,
    final_status: null as number | null,
    final_noindex: false,
    final_title: null as string | null,
    final_h1: null as string | null,
    blocked: false,
    error: null as string | null,
  };
  try {
    const { hops, last, finalUrl } = await fetchChain(o.url);
    row.status = hops[0].status;
    row.redirect_chain = hops.length > 1 ? hops : [];
    row.final_url = finalUrl;
    row.final_status = last.status;
    if (last.status === 200 && /html/i.test(last.headers.get("content-type") ?? "")) {
      const parsed = parsePage(await readText(last), finalUrl, siteHost);
      row.final_title = parsed.title;
      row.final_h1 = parsed.h1s[0] ?? null;
      row.final_noindex = isNoindex(parsed.metaRobots, last.headers.get("x-robots-tag"));
    } else {
      row.blocked = last.status === 403 || last.status === 429;
      await last.body?.cancel();
    }
  } catch (err) {
    row.error = err instanceof Error ? (err.name === "TimeoutError" ? "Timed out." : err.message) : "Fetch failed.";
  }
  return row;
}

export async function pullOldUrls(client: SpineClient, opts: { trigger: "cron" | "manual"; force?: boolean }): Promise<OldUrlsPullResult> {
  if (!client.go_live_date) return { client: client.name, status: "skipped", detail: "No go-live date." };
  const days = Math.floor((Date.parse(ukDate()) - Date.parse(client.go_live_date)) / 86_400_000);
  if (days < 0 || days > MIG_WINDOW_DAYS) return { client: client.name, status: "skipped", detail: `Go-live was ${days} days ago, outside the ${MIG_WINDOW_DAYS}-day window.` };

  const db = supabaseAdmin();
  if (!opts.force) {
    const { data: recent } = await db
      .from("spine_pulls")
      .select("started_at")
      .eq("spine_client_id", client.id)
      .eq("source", "old_urls")
      .eq("status", "ok")
      .gte("started_at", new Date(Date.now() - 6 * 86_400_000).toISOString())
      .limit(1);
    if (recent?.length) return { client: client.name, status: "skipped", detail: `Checked ${recent[0].started_at.slice(0, 10)}.` };
  }

  const pullId = await startPull(client.id, "old_urls", opts.trigger);
  try {
    const snap = monthBefore(client.go_live_date);
    const olds = await oldUrlsFor(client.domain, snap.year, snap.month);
    if (!olds.length) throw new Error(`SE Ranking has no ranking URLs for ${client.domain} in ${snap.label}.`);

    const rows: Awaited<ReturnType<typeof fetchOld>>[] = [];
    for (let i = 0; i < olds.length; i += CONCURRENCY) {
      rows.push(...(await Promise.all(olds.slice(i, i + CONCURRENCY).map((o) => fetchOld(o, client.domain)))));
    }
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await db
        .from("spine_old_urls")
        .insert(rows.slice(i, i + 200).map((r) => ({ ...r, pull_id: pullId, spine_client_id: client.id, snapshot_month: snap.label })));
      if (error) throw new Error(`Saving old URLs failed: ${error.message}`);
    }
    const stats = {
      snapshotMonth: snap.label,
      urls: rows.length,
      ok: rows.filter((r) => r.status === 200).length,
      redirected: rows.filter((r) => r.status != null && r.status >= 300 && r.status < 400).length,
      gone: rows.filter((r) => r.status != null && r.status >= 400).length,
      blocked: rows.filter((r) => r.blocked).length,
      errors: rows.filter((r) => r.error).length,
    };
    await finishPull(pullId, "ok", { stats });
    return { client: client.name, status: "ok", stats };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Old URL pull failed.";
    await finishPull(pullId, "failed", { error: message });
    return { client: client.name, status: "failed", error: message };
  }
}
