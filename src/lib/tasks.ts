import "server-only";
import { cache } from "react";
import { emptyColumns, type BoardData, type BoardList, type ClientOption, type Task } from "@/lib/board";
import { supabaseAdmin } from "@/lib/supabase/server";

export const TASK_COLUMNS =
  "id, title, body, list_id, labels, client_id, source, briefing, team_member, seen_count, resurface_at, effort, category, last_touched_at, resurfaced_at, tags, similar_task_id, due_date, position, created_at, completed_at";
export const LIST_COLUMNS = "id, key, name, position, board";

// How far back completed cards stay visible behind "Show completed".
const COMPLETED_WINDOW_DAYS = 7;

// No auth yet, so every task belongs to the single owner row seeded in
// the migrations. When auth arrives this becomes the signed-in user.
export const getOwnerId = cache(async (): Promise<string> => {
  const { data, error } = await supabaseAdmin()
    .from("users")
    .select("id")
    .eq("role", "owner")
    .order("created_at")
    .limit(1)
    .single();
  if (error || !data) throw new Error("No owner user found. Have the migrations been applied?");
  return data.id as string;
});

// Bottom of a list, for a card added or moved there.
export async function nextPosition(ownerId: string, listId: string): Promise<number> {
  const { data } = await supabaseAdmin()
    .from("tasks")
    .select("position")
    .eq("owner_id", ownerId)
    .eq("list_id", listId)
    .is("archived_at", null)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.position ?? 0) + 1000;
}

export async function getBoard(): Promise<BoardData> {
  const db = supabaseAdmin();
  const ownerId = await getOwnerId();
  const since = new Date(Date.now() - COMPLETED_WINDOW_DAYS * 86_400_000).toISOString();

  const [listsRes, openRes, doneRes, clientsRes] = await Promise.all([
    db
      .from("lists")
      .select(LIST_COLUMNS)
      .eq("owner_id", ownerId)
      .is("archived_at", null)
      .order("position")
      .order("created_at"),
    db
      .from("tasks")
      .select(TASK_COLUMNS)
      .eq("owner_id", ownerId)
      .is("archived_at", null)
      .is("completed_at", null)
      .order("position")
      .order("created_at"),
    db
      .from("tasks")
      .select(TASK_COLUMNS)
      .eq("owner_id", ownerId)
      .is("archived_at", null)
      .gte("completed_at", since)
      .order("completed_at", { ascending: false }),
    db.from("clients").select("id, name").order("name"),
  ]);

  for (const res of [listsRes, openRes, doneRes, clientsRes]) {
    if (res.error) throw new Error(`Could not load the board: ${res.error.message}`);
  }

  const lists = (listsRes.data ?? []) as BoardList[];

  const open = emptyColumns(lists);
  for (const t of (openRes.data ?? []) as Task[]) open[t.list_id]?.push(t);

  const completed = emptyColumns(lists);
  for (const t of (doneRes.data ?? []) as Task[]) completed[t.list_id]?.push(t);

  return { lists, open, completed, clients: (clientsRes.data ?? []) as ClientOption[] };
}

export type LatestBriefing<Overview> = { createdAt: string; overview: Overview };

// Latest overview a briefing wrote, or null if it has never run.
export async function getLatestBriefing<Overview>(briefing: string): Promise<LatestBriefing<Overview> | null> {
  const { data, error } = await supabaseAdmin()
    .from("signals")
    .select("created_at, payload")
    .eq("type", `${briefing}.overview`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return { createdAt: data.created_at as string, overview: data.payload as Overview };
}

// How many Future cards the morning panel offers each day.
const SUGGESTION_COUNT = 3;

// Future cards worth a look today: no resurface date (those come back on
// their own), oldest touch first. A dismissed card stays out until Max
// next changes it. A snooze touches the card, so it goes to the back.
export async function getFutureSuggestions(): Promise<Task[]> {
  const db = supabaseAdmin();
  const ownerId = await getOwnerId();

  const { data: lists, error: listError } = await db
    .from("lists")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("board", "future")
    .is("archived_at", null);
  if (listError) throw new Error(listError.message);
  if (!lists?.length) return [];

  const { data: cards, error } = await db
    .from("tasks")
    .select(TASK_COLUMNS)
    .eq("owner_id", ownerId)
    .in("list_id", lists.map((l) => l.id as string))
    .is("archived_at", null)
    .is("completed_at", null)
    .is("resurface_at", null)
    .order("last_touched_at")
    .limit(50);
  if (error) throw new Error(error.message);
  const candidates = (cards ?? []) as Task[];
  if (!candidates.length) return [];

  const { data: dismissals, error: feedbackError } = await db
    .from("action_feedback")
    .select("task_id, created_at")
    .eq("kind", "dismissed")
    .in("task_id", candidates.map((t) => t.id));
  if (feedbackError) throw new Error(feedbackError.message);

  const lastDismissed = new Map<string, string>();
  for (const d of dismissals ?? []) {
    const id = d.task_id as string;
    const at = d.created_at as string;
    if (!lastDismissed.has(id) || at > lastDismissed.get(id)!) lastDismissed.set(id, at);
  }

  return candidates
    .filter((t) => {
      const dismissed = lastDismissed.get(t.id);
      return !dismissed || Date.parse(dismissed) < Date.parse(t.last_touched_at);
    })
    .slice(0, SUGGESTION_COUNT);
}

// ---- SLT Weekly Brief ---------------------------------------------------

export type SltRunRef = { id: string; createdAt: string; weekOf: string; trigger: string };

// Every stored run, newest first, for the week picker.
export async function getSltRuns(limit = 60): Promise<SltRunRef[]> {
  const { data, error } = await supabaseAdmin()
    .from("signals")
    .select("id, created_at, weekOf:payload->>weekOf, trigger:payload->>trigger")
    .eq("type", "slt_update.overview")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    createdAt: r.created_at as string,
    weekOf: (r.weekOf as string | null) ?? "",
    trigger: (r.trigger as string | null) ?? "manual",
  }));
}

// One run in full. The payload is the brief itself.
export async function getSltRun<Overview>(id: string): Promise<{ id: string; createdAt: string; overview: Overview } | null> {
  const { data, error } = await supabaseAdmin()
    .from("signals")
    .select("id, created_at, payload")
    .eq("id", id)
    .eq("type", "slt_update.overview")
    .maybeSingle();
  if (error || !data) return null;
  return { id: data.id as string, createdAt: data.created_at as string, overview: data.payload as Overview };
}

export type SltSummary = { createdAt: string; weekOf: string; headline: string[] | null; risks: number | null; errors: number };

// Just enough of the latest run for the Command view card.
export async function getLatestSltSummary(): Promise<SltSummary | null> {
  const { data, error } = await supabaseAdmin()
    .from("signals")
    .select("created_at, weekOf:payload->>weekOf, headline:payload->ai->headline, risks:payload->risks, errors:payload->errors")
    .eq("type", "slt_update.overview")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { created_at: string; weekOf: string; headline: string[] | null; risks: unknown[] | null; errors: unknown[] | null };
  return {
    createdAt: row.created_at,
    weekOf: row.weekOf,
    headline: row.headline,
    risks: row.risks?.length ?? null,
    errors: row.errors?.length ?? 0,
  };
}

export type AgentQueueJob = {
  id: string;
  status: "queued" | "planned";
  agent: string;
  taskId: string;
  taskTitle: string;
  // One line from the plan, if the agent has written one.
  planSummary: string | null;
  createdAt: string;
};

// How many jobs the Command view lists. The count covers all of them.
const AGENT_QUEUE_SHOWN = 5;

// Plans have no fixed shape yet (build step 9). Read a summary if there
// is one, otherwise the first string field, otherwise nothing.
function planSummary(plan: unknown): string | null {
  if (typeof plan === "string") return plan.trim() || null;
  if (!plan || typeof plan !== "object") return null;
  const p = plan as Record<string, unknown>;
  const text = typeof p.summary === "string" ? p.summary : Object.values(p).find((v) => typeof v === "string");
  return typeof text === "string" && text.trim() ? text.trim() : null;
}

// Jobs waiting on Max, planned first since those can be approved now.
export async function getAgentQueue(): Promise<{ jobs: AgentQueueJob[]; total: number }> {
  const { data, count, error } = await supabaseAdmin()
    .from("agent_jobs")
    .select("id, status, agent, plan, created_at, task:tasks!inner(id, title)", { count: "exact" })
    .in("status", ["planned", "queued"])
    .order("status")
    .order("created_at")
    .limit(AGENT_QUEUE_SHOWN);
  if (error) throw new Error(error.message);
  const jobs = (data ?? []).map((r) => {
    const task = (Array.isArray(r.task) ? r.task[0] : r.task) as { id: string; title: string };
    return {
      id: r.id as string,
      status: r.status as AgentQueueJob["status"],
      agent: r.agent as string,
      taskId: task.id,
      taskTitle: task.title,
      planSummary: planSummary(r.plan),
      createdAt: r.created_at as string,
    };
  });
  return { jobs, total: count ?? jobs.length };
}

// Agent jobs in the approval queue that still need Max: queued (no plan yet)
// or planned (waiting for approval). Drives the favicon's "needs you" state.
export async function getAwaitingAgentJobCount(): Promise<number | null> {
  const { count, error } = await supabaseAdmin()
    .from("agent_jobs")
    .select("id", { count: "exact", head: true })
    .in("status", ["queued", "planned"]);
  return error ? null : (count ?? 0);
}
