// The scoring run: every Phase 1 check over the latest pulls, issues
// upserted (never deleted), pillar scores and priority scores as the
// rulebook sets them out.
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { finishPull, startPull, type SpineClient } from "../pulls";
import { buildCtx, CHECKS, type Failure, type Severity } from "./checks";
import { loadClientData } from "./data";

type CheckDef = { id: string; pillar: "preflight" | "technical" | "mapping"; severity: Severity; est_hours: number | null; active: boolean };

const SEVERITY_WEIGHT: Record<Severity, number> = { critical: 10, high: 6, medium: 3, low: 1 };
const DEDUCTION: Record<Severity, number> = { critical: 25, high: 10, medium: 4, low: 1 };
const REACH: Record<Failure["reach"], number> = { money: 3, template: 3, supporting: 1.5, other: 1 };

// Severity weight × reach × time factor × bonus (rulebook, queue rule 7).
function priority(f: Failure, hours: number | null, consecutiveRuns: number): number {
  const time = 1 + 1 / Math.max(0.5, hours ?? 1);
  const bonus = f.regression || consecutiveRuns >= 3 ? 2 : 1;
  return Math.round(SEVERITY_WEIGHT[f.severity] * REACH[f.reach] * time * bonus * 10) / 10;
}

type OpenIssue = { id: string; check_id: string; entity_key: string; consecutive_runs: number; first_seen_at: string };

export type ScoreResult = {
  client: string;
  status: "ok" | "failed";
  error?: string;
  stats?: Record<string, unknown>;
};

export async function scoreClient(client: SpineClient, opts: { trigger: "cron" | "manual" }): Promise<ScoreResult> {
  const db = supabaseAdmin();
  const pullId = await startPull(client.id, "scoring", opts.trigger);
  try {
    const { data: defs, error: defsError } = await db.from("spine_checks").select("id, pillar, severity, est_hours, active").eq("active", true);
    if (defsError) throw new Error(`Reading check definitions failed: ${defsError.message}`);
    const checkDefs = (defs ?? []) as CheckDef[];

    const data = await loadClientData(client);
    const ctx = buildCtx(data);
    const now = new Date().toISOString();

    const { data: openRows, error: openError } = await db
      .from("spine_issues")
      .select("id, check_id, entity_key, consecutive_runs, first_seen_at")
      .eq("spine_client_id", client.id)
      .is("resolved_at", null);
    if (openError) throw new Error(`Reading open issues failed: ${openError.message}`);
    const open = new Map((openRows as OpenIssue[]).map((i) => [`${i.check_id}|${i.entity_key}`, i]));

    const ran: string[] = [];
    const cantRun: Record<string, string> = {};
    const seenKeys = new Set<string>();
    const upserts: Record<string, unknown>[] = [];
    const failuresByCheck: Record<string, number> = {};

    for (const def of checkDefs) {
      const check = CHECKS[def.id];
      if (!check) {
        cantRun[def.id] = "No check function is built for this rule yet.";
        continue;
      }
      const result = check(data, ctx);
      if (!result.ran) {
        cantRun[def.id] = result.reason;
        continue;
      }
      ran.push(def.id);
      failuresByCheck[def.id] = result.failures.length;
      for (const f of result.failures) {
        const key = `${def.id}|${f.entity_key}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const existing = open.get(key);
        const runs = existing ? existing.consecutive_runs + 1 : 1;
        upserts.push({
          ...(existing ? { id: existing.id, first_seen_at: existing.first_seen_at } : {}),
          spine_client_id: client.id,
          check_id: def.id,
          entity_key: f.entity_key,
          entity_url: f.entity_url ?? null,
          category: f.category,
          severity: f.severity,
          expected: f.expected,
          found: f.found,
          priority_score: priority(f, def.est_hours, runs),
          evidence: { ...(f.evidence ?? {}), reach: f.reach, ...(f.regression ? { regression: true } : {}) },
          consecutive_runs: runs,
          last_seen_at: now,
          last_pull_id: pullId,
          resolved_at: null,
        });
      }
    }

    // New and existing rows go separately: a bulk request fills missing
    // keys with null, so a new row in a batch with ids would get id null.
    const fresh = upserts.filter((u) => !("id" in u));
    const existing = upserts.filter((u) => "id" in u);
    for (let i = 0; i < fresh.length; i += 500) {
      const { error } = await db.from("spine_issues").insert(fresh.slice(i, i + 500));
      if (error) throw new Error(`Saving new issues failed: ${error.message}`);
    }
    for (let i = 0; i < existing.length; i += 500) {
      const { error } = await db.from("spine_issues").upsert(existing.slice(i, i + 500), { onConflict: "id" });
      if (error) throw new Error(`Updating issues failed: ${error.message}`);
    }

    // An open issue whose check ran and did not report it is resolved.
    // Issues of checks that could not run are left alone.
    const ranSet = new Set(ran);
    const resolveIds = [...open.values()].filter((i) => ranSet.has(i.check_id) && !seenKeys.has(`${i.check_id}|${i.entity_key}`)).map((i) => i.id);
    for (let i = 0; i < resolveIds.length; i += 500) {
      const { error } = await db.from("spine_issues").update({ resolved_at: now, last_pull_id: pullId }).in("id", resolveIds.slice(i, i + 500));
      if (error) throw new Error(`Resolving issues failed: ${error.message}`);
    }

    // Pillar scores: 100 less 25, 10, 4 or 1 per open site-wrong issue.
    // Measurement and map-maintenance items never deduct. Provisional
    // when over a third of the pillar's checks could not run.
    const scores: Record<string, unknown>[] = [];
    const summary: Record<string, unknown> = {};
    for (const pillar of ["technical", "mapping"] as const) {
      const pillarChecks = checkDefs.filter((c) => c.pillar === pillar);
      const pillarRan = pillarChecks.filter((c) => ranSet.has(c.id));
      const issues = upserts.filter((u) => pillarRan.some((c) => c.id === u.check_id) && u.category === "site_wrong");
      const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
      let score = 100;
      for (const i of issues) {
        counts[i.severity as Severity]++;
        score -= DEDUCTION[i.severity as Severity];
      }
      score = Math.max(0, score);
      const rag = counts.critical > 0 || score < 60 ? "red" : score >= 85 ? "green" : "amber";
      const provisional = pillarChecks.length > 0 && pillarChecks.length - pillarRan.length > pillarChecks.length / 3;
      scores.push({
        pull_id: pullId,
        spine_client_id: client.id,
        pillar,
        score,
        rag,
        provisional,
        checks_run: pillarRan.length,
        checks_cant_run: pillarChecks.length - pillarRan.length,
        open_issues: counts,
      });
      summary[pillar] = { score, rag, provisional, ...counts };
    }
    const { error: scoreError } = await db.from("spine_scores").insert(scores);
    if (scoreError) throw new Error(`Saving scores failed: ${scoreError.message}`);

    const byCategory: Record<string, number> = {};
    for (const u of upserts) byCategory[u.category as string] = (byCategory[u.category as string] ?? 0) + 1;
    const stats = {
      checksRun: ran,
      cantRun,
      openIssues: upserts.length,
      newIssues: upserts.filter((u) => !("id" in u)).length,
      resolved: resolveIds.length,
      byCategory,
      failuresByCheck,
      scores: summary,
      sources: {
        map: data.map?.pull.started_at ?? null,
        crawl: data.crawl?.pull.started_at ?? null,
        rankings: data.rankings?.pull.started_at ?? null,
        gsc: Boolean(data.gsc),
      },
    };
    await finishPull(pullId, "ok", { stats });
    return { client: client.name, status: "ok", stats };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Scoring failed.";
    await finishPull(pullId, "failed", { error: message });
    return { client: client.name, status: "failed", error: message };
  }
}
