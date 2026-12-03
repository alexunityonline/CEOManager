// Reads for the Spine screens. Supabase only, never a third-party API.
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Severity } from "./scoring/checks";

export type Rag = "green" | "amber" | "red";
export type Pillar = "technical" | "mapping";

export type PillarScore = { score: number; rag: Rag; provisional: boolean; checksRun: number; checksCantRun: number };

export type SpineClientRow = {
  id: string;
  name: string;
  domain: string;
  clientType: string;
  overall: { score: number; rag: Rag; provisional: boolean } | null;
  pillars: Partial<Record<Pillar, PillarScore>>;
  scoredAt: string | null;
  // Open issues that count (site wrong and measurement), by severity.
  open: Record<Severity, number>;
  mapItems: number;
  pulls: Record<string, { at: string; status: "ok" | "failed" | "running"; error: string | null }>;
  failedPulls: string[];
};

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
const SOURCES = ["map", "crawl", "se_ranking", "scoring"] as const;

const RAG_RANK: Record<Rag, number> = { red: 0, amber: 1, green: 2 };

export async function getSpineClients(): Promise<SpineClientRow[]> {
  const db = supabaseAdmin();
  const { data: clients, error } = await db
    .from("spine_clients")
    .select("id, name, domain, client_type")
    .eq("active", true)
    .order("name");
  if (error) throw new Error(`Reading Spine clients failed: ${error.message}`);

  const ids = (clients ?? []).map((c) => c.id as string);
  const [scores, pulls, issues] = await Promise.all([
    db
      .from("spine_scores")
      .select("spine_client_id, pillar, score, rag, provisional, checks_run, checks_cant_run, created_at")
      .in("spine_client_id", ids)
      .order("created_at", { ascending: false })
      .limit(ids.length * 2 * 8),
    db
      .from("spine_pulls")
      .select("spine_client_id, source, status, error, started_at")
      .in("spine_client_id", ids)
      .order("started_at", { ascending: false })
      .limit(ids.length * 60),
    db
      .from("spine_issues")
      .select("spine_client_id, severity, category")
      .in("spine_client_id", ids)
      .is("resolved_at", null)
      .limit(20_000),
  ]);

  const rows = (clients ?? []).map((c) => {
    const row: SpineClientRow = {
      id: c.id,
      name: c.name,
      domain: c.domain,
      clientType: c.client_type,
      overall: null,
      pillars: {},
      scoredAt: null,
      open: { critical: 0, high: 0, medium: 0, low: 0 },
      mapItems: 0,
      pulls: {},
      failedPulls: [],
    };
    // Latest score per pillar.
    for (const s of scores.data ?? []) {
      if (s.spine_client_id !== c.id || row.pillars[s.pillar as Pillar]) continue;
      row.pillars[s.pillar as Pillar] = { score: s.score, rag: s.rag, provisional: s.provisional, checksRun: s.checks_run, checksCantRun: s.checks_cant_run };
      row.scoredAt = row.scoredAt ?? s.created_at;
    }
    const pillarScores = Object.values(row.pillars);
    if (pillarScores.length) {
      const rag = pillarScores.map((p) => p.rag).sort((a, b) => RAG_RANK[a] - RAG_RANK[b])[0];
      row.overall = {
        score: Math.round(pillarScores.reduce((n, p) => n + p.score, 0) / pillarScores.length),
        rag,
        provisional: pillarScores.some((p) => p.provisional),
      };
    }
    // Latest pull per source, and whether its newest attempt failed.
    for (const p of pulls.data ?? []) {
      if (p.spine_client_id !== c.id || row.pulls[p.source]) continue;
      row.pulls[p.source] = { at: p.started_at, status: p.status, error: p.error };
      if (p.status === "failed") row.failedPulls.push(p.source);
    }
    for (const i of issues.data ?? []) {
      if (i.spine_client_id !== c.id) continue;
      if (i.category === "site_wrong" || i.category === "measurement") row.open[i.severity as Severity]++;
      else row.mapItems++;
    }
    return row;
  });

  // Worst first: no score last, then by RAG, then by score.
  return rows.sort((a, b) => {
    if (!a.overall || !b.overall) return Number(Boolean(b.overall)) - Number(Boolean(a.overall));
    return RAG_RANK[a.overall.rag] - RAG_RANK[b.overall.rag] || a.overall.score - b.overall.score;
  });
}

export { SEVERITIES, SOURCES };

// ---- Client detail ------------------------------------------------------

export type SpineIssue = {
  id: string;
  checkId: string;
  checkName: string;
  pillar: "preflight" | Pillar;
  action: string | null;
  estHours: number | null;
  entityKey: string;
  entityUrl: string | null;
  category: "site_wrong" | "map_out_of_date" | "map_wrong" | "missing_from_map" | "measurement";
  severity: Severity;
  expected: string | null;
  found: string | null;
  priority: number | null;
  evidence: Record<string, unknown>;
  consecutiveRuns: number;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
};

export type SpineClientDetail = {
  client: { id: string; name: string; domain: string; clientType: string; goLiveDate: string | null; mapBoardId: number | null };
  pillars: Partial<Record<Pillar, PillarScore>>;
  scoredAt: string | null;
  cantRun: Record<string, string>;
  pulls: Record<string, { at: string; status: "ok" | "failed" | "running"; error: string | null }>;
  layout: { readBy: "claude" | "rules"; needsConfirmation: boolean; notes: string[] } | null;
  open: SpineIssue[];
  resolved: SpineIssue[];
};

type IssueRow = {
  id: string;
  check_id: string;
  entity_key: string;
  entity_url: string | null;
  category: SpineIssue["category"];
  severity: Severity;
  expected: string | null;
  found: string | null;
  priority_score: number | null;
  evidence: Record<string, unknown>;
  consecutive_runs: number;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  spine_checks: { name: string; pillar: SpineIssue["pillar"]; action_text: string | null; est_hours: number | null } | null;
};

function toIssue(r: IssueRow): SpineIssue {
  return {
    id: r.id,
    checkId: r.check_id,
    checkName: r.spine_checks?.name ?? r.check_id,
    pillar: r.spine_checks?.pillar ?? "technical",
    action: r.spine_checks?.action_text ?? null,
    estHours: r.spine_checks?.est_hours ?? null,
    entityKey: r.entity_key,
    entityUrl: r.entity_url,
    category: r.category,
    severity: r.severity,
    expected: r.expected,
    found: r.found,
    priority: r.priority_score,
    evidence: r.evidence ?? {},
    consecutiveRuns: r.consecutive_runs,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    resolvedAt: r.resolved_at,
  };
}

const ISSUE_SELECT =
  "id, check_id, entity_key, entity_url, category, severity, expected, found, priority_score, evidence, consecutive_runs, first_seen_at, last_seen_at, resolved_at, spine_checks (name, pillar, action_text, est_hours)";

export async function getSpineClientDetail(id: string): Promise<SpineClientDetail | null> {
  const db = supabaseAdmin();
  const { data: c } = await db
    .from("spine_clients")
    .select("id, name, domain, client_type, go_live_date, map_board_id")
    .eq("id", id)
    .maybeSingle();
  if (!c) return null;

  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [scores, pulls, layout, open, resolved] = await Promise.all([
    db.from("spine_scores").select("pillar, score, rag, provisional, checks_run, checks_cant_run, created_at").eq("spine_client_id", id).order("created_at", { ascending: false }).limit(2),
    db.from("spine_pulls").select("source, status, error, started_at, stats").eq("spine_client_id", id).order("started_at", { ascending: false }).limit(40),
    c.map_board_id ? db.from("spine_map_layouts").select("read_by, needs_confirmation, notes").eq("board_id", c.map_board_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from("spine_issues").select(ISSUE_SELECT).eq("spine_client_id", id).is("resolved_at", null).order("priority_score", { ascending: false, nullsFirst: false }).limit(5000),
    db.from("spine_issues").select(ISSUE_SELECT).eq("spine_client_id", id).gte("resolved_at", weekAgo).order("resolved_at", { ascending: false }).limit(500),
  ]);

  const detail: SpineClientDetail = {
    client: { id: c.id, name: c.name, domain: c.domain, clientType: c.client_type, goLiveDate: c.go_live_date, mapBoardId: c.map_board_id },
    pillars: {},
    scoredAt: null,
    cantRun: {},
    pulls: {},
    layout: layout.data ? { readBy: layout.data.read_by, needsConfirmation: layout.data.needs_confirmation, notes: layout.data.notes ?? [] } : null,
    open: ((open.data ?? []) as unknown as IssueRow[]).map(toIssue),
    resolved: ((resolved.data ?? []) as unknown as IssueRow[]).map(toIssue),
  };
  for (const s of scores.data ?? []) {
    if (detail.pillars[s.pillar as Pillar]) continue;
    detail.pillars[s.pillar as Pillar] = { score: s.score, rag: s.rag, provisional: s.provisional, checksRun: s.checks_run, checksCantRun: s.checks_cant_run };
    detail.scoredAt = detail.scoredAt ?? s.created_at;
  }
  for (const p of pulls.data ?? []) {
    if (detail.pulls[p.source]) continue;
    detail.pulls[p.source] = { at: p.started_at, status: p.status, error: p.error };
    if (p.source === "scoring" && p.status === "ok") detail.cantRun = ((p.stats as { cantRun?: Record<string, string> })?.cantRun) ?? {};
  }
  return detail;
}
