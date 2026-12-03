// SE Ranking pull: tracked keywords with their target URL, daily
// positions and landing URLs for the last five weeks, and the Search
// Console queries SE Ranking passes through (queries only: it has no
// page breakdown, so page-level checks stay Can't run).
import "server-only";
import { seRanking, type SeKeywordPositions } from "@/lib/se-ranking";
import { supabaseAdmin } from "@/lib/supabase/server";
import { addDays, ukDate } from "@/lib/uk-time";
import { finishPull, startPull, type SpineClient } from "./pulls";

// Enough history for "7-day best now vs four weeks ago" with slack.
const POSITION_DAYS = 36;

export type SeRankingPullResult = {
  client: string;
  status: "ok" | "failed";
  error?: string;
  stats?: Record<string, unknown>;
};

export async function pullSeRanking(client: SpineClient, opts: { trigger: "cron" | "manual" }): Promise<SeRankingPullResult> {
  const pullId = await startPull(client.id, "se_ranking", opts.trigger);
  try {
    const siteId = client.se_ranking_project_id;
    if (!siteId) throw new Error("No SE Ranking project is set for this client.");
    const db = supabaseAdmin();
    const today = ukDate();

    const [engines, groups, keywords] = await Promise.all([
      seRanking.searchEngines(siteId),
      seRanking.keywordGroups(siteId),
      seRanking.keywords(siteId),
    ]);
    const positionsByEngine = await seRanking.positions(siteId, addDays(today, -POSITION_DAYS), today);
    const groupName = new Map(groups.map((g) => [g.id, g.name]));
    const engineRegion = new Map(engines.map((e) => [e.site_engine_id, e.region_name]));
    const keywordById = new Map(keywords.map((k) => [k.id, k]));

    const keywordRows: Record<string, unknown>[] = [];
    const positionRows: Record<string, unknown>[] = [];
    let unknownKeywords = 0;
    for (const engine of positionsByEngine) {
      for (const kp of engine.keywords as SeKeywordPositions[]) {
        const k = keywordById.get(kp.id);
        if (!k) {
          unknownKeywords++;
          continue;
        }
        const landing = [...(kp.landing_pages ?? [])].sort((a, b) => b.date.localeCompare(a.date));
        keywordRows.push({
          pull_id: pullId,
          spine_client_id: client.id,
          keyword_id: Number(kp.id),
          site_engine_id: engine.site_engine_id,
          keyword: k.name.trim().toLowerCase(),
          group_name: groupName.get(k.group_id) ?? null,
          tags: k.tags ?? [],
          target_url: k.link,
          search_volume: kp.volume ?? null,
          region: engineRegion.get(engine.site_engine_id) ?? null,
          landing_pages: landing,
          serp_features: kp.features ?? {},
        });
        for (const p of kp.positions) {
          positionRows.push({
            spine_client_id: client.id,
            keyword_id: Number(kp.id),
            site_engine_id: engine.site_engine_id,
            day: p.date,
            position: p.pos ?? 0,
          });
        }
      }
    }

    // Search Console is optional on a project: a missing link is recorded,
    // not a failed pull, so the rankings still land.
    let gsc: { query: string; clicks: number; impressions: number; ctr: number; avg: number }[] = [];
    let gscError: string | null = null;
    try {
      gsc = await seRanking.gscQueries(siteId);
    } catch (err) {
      gscError = err instanceof Error ? err.message : "Search Console read failed.";
    }
    const seen = new Set<string>();
    const gscRows = gsc
      .filter((q) => q.query && !seen.has(q.query) && seen.add(q.query))
      .map((q) => ({
        pull_id: pullId,
        spine_client_id: client.id,
        query: q.query,
        clicks: q.clicks ?? 0,
        impressions: q.impressions ?? 0,
        ctr: q.ctr ?? null,
        avg_position: q.avg ?? null,
      }));

    for (let i = 0; i < keywordRows.length; i += 500) {
      const { error } = await db.from("spine_keywords").insert(keywordRows.slice(i, i + 500));
      if (error) throw new Error(`Saving keywords failed: ${error.message}`);
    }
    for (let i = 0; i < positionRows.length; i += 1000) {
      const { error } = await db
        .from("spine_positions")
        .upsert(positionRows.slice(i, i + 1000), { onConflict: "spine_client_id,keyword_id,site_engine_id,day" });
      if (error) throw new Error(`Saving positions failed: ${error.message}`);
    }
    for (let i = 0; i < gscRows.length; i += 500) {
      const { error } = await db.from("spine_gsc_queries").insert(gscRows.slice(i, i + 500));
      if (error) throw new Error(`Saving Search Console queries failed: ${error.message}`);
    }

    const stats = {
      engines: engines.map((e) => ({ id: e.site_engine_id, region: e.region_name, keywords: e.keyword_count })),
      keywords: keywordRows.length,
      withTargetUrl: keywordRows.filter((r) => r.target_url).length,
      positionDays: positionRows.length,
      unknownKeywords,
      gscQueries: gscRows.length,
      ...(gscError ? { gscError } : {}),
    };
    await finishPull(pullId, "ok", { stats });
    return { client: client.name, status: "ok", stats };
  } catch (err) {
    const message = err instanceof Error ? err.message : "SE Ranking pull failed.";
    await finishPull(pullId, "failed", { error: message });
    return { client: client.name, status: "failed", error: message };
  }
}
