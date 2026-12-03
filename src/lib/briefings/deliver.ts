// Writes a briefing into Supabase: one overview signal, one signal per
// item, and an Inbox card per item.
//
// Repeat rules for briefings (see decisions log 2026-09-28):
// - Open card for the item: no new card. The card is bumped instead
//   (seen_count, last_seen_at, latest signal), so a stuck item shows as
//   "seen 3 days running" rather than filling the Inbox.
// - Completed or archived card for the item: stay quiet while the item
//   is unchanged (same source_state) and has been reported on every run
//   since. A new card only if the item changed, or dropped out of a run
//   and came back.
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getOwnerId } from "@/lib/tasks";
import { BRIEFING_NAMES, type BriefingItem, type BriefingResult, type Severity } from "./types";

export type DeliveryReport = {
  briefing: string;
  runDate: string;
  signals: number;
  created: number;
  repeated: number;
  // Items whose card Max already closed and which have not changed.
  suppressed: number;
  errors: string[];
};

const CHUNK = 200;

function chunks<T>(list: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function deliverBriefing<O extends { errors: string[] }>(
  result: BriefingResult<O>,
  overviewSeverity: Severity,
  headline: string,
): Promise<DeliveryReport> {
  const db = supabaseAdmin();
  const ownerId = await getOwnerId();
  const name = BRIEFING_NAMES[result.briefing];

  // When this briefing last ran, to tell an item that stayed on the
  // board from one that dropped off and came back.
  const { data: previous } = await db
    .from("signals")
    .select("created_at")
    .eq("type", `${result.briefing}.overview`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const previousRunAt = (previous?.created_at as string | undefined) ?? null;

  // The overview doubles as the run record the HUD reads.
  const overview = await db.from("signals").insert({
    source: "briefing",
    type: `${result.briefing}.overview`,
    severity: result.failed ? "high" : overviewSeverity,
    title: `${name} briefing · ${result.runDate}`,
    body: result.failed ? "Every step failed. See payload.errors." : headline,
    payload: result.overview,
  }).select("created_at").single();
  if (overview.error) throw new Error(`Could not save the overview: ${overview.error.message}`);
  // Cards are stamped with the overview's own time, so the next run's
  // "seen on the previous run" check compares like with like.
  const now = overview.data.created_at as string;

  const report: DeliveryReport = {
    briefing: result.briefing,
    runDate: result.runDate,
    signals: 1,
    created: 0,
    repeated: 0,
    suppressed: 0,
    errors: [...result.overview.errors],
  };
  if (result.items.length === 0) return report;

  // Signals first, so each card can link to the signal behind it.
  const signalIds = new Map<string, string>();
  for (const batch of chunks(result.items)) {
    const { data, error } = await db
      .from("signals")
      .insert(
        batch.map((item) => ({
          source: "briefing",
          type: `${result.briefing}.${item.kind}`,
          severity: item.severity,
          title: item.title,
          body: item.body,
          url: item.url,
          payload: { ...item.payload, key: item.key, client: item.client, teamMember: item.teamMember },
        })),
      )
      .select("id, payload->>key");
    if (error) throw new Error(`Could not save signals: ${error.message}`);
    for (const row of data as { id: string; key: string }[]) signalIds.set(row.key, row.id);
    report.signals += batch.length;
  }

  // The latest card for each item, open or closed.
  type Card = {
    id: string;
    source_key: string;
    source_state: string | null;
    seen_count: number;
    last_seen_at: string | null;
    completed_at: string | null;
    archived_at: string | null;
  };
  const latest = new Map<string, Card>();
  // Small batches keep the query string short.
  for (const batch of chunks(result.items.map((i) => i.key), 50)) {
    const { data, error } = await db
      .from("tasks")
      .select("id, source_key, source_state, seen_count, last_seen_at, completed_at, archived_at")
      .eq("owner_id", ownerId)
      .in("source_key", batch)
      .order("created_at", { ascending: false });
    if (error) throw new Error(`Could not check for existing cards: ${error.message}`);
    for (const row of (data ?? []) as Card[]) if (!latest.has(row.source_key)) latest.set(row.source_key, row);
  }

  const fresh: BriefingItem[] = [];
  const updates: { id: string; values: Record<string, unknown>; repeat: boolean }[] = [];

  for (const item of result.items) {
    const card = latest.get(item.key);
    const decision = decideRepeat(card, item.state, previousRunAt);
    if (decision === "create") {
      fresh.push(item);
      continue;
    }
    if (decision === "bump") {
      updates.push({
        id: card!.id,
        repeat: true,
        values: {
          seen_count: card!.seen_count + 1,
          last_seen_at: now,
          signal_id: signalIds.get(item.key) ?? null,
          source_state: item.state,
        },
      });
      continue;
    }
    // Quiet: keep the closed card's last_seen_at current, so tomorrow can
    // still tell that the item never went away.
    updates.push({ id: card!.id, repeat: false, values: { last_seen_at: now } });
    report.suppressed++;
  }

  for (const batch of chunks(updates, 20)) {
    const results = await Promise.all(batch.map((u) => db.from("tasks").update(u.values).eq("id", u.id)));
    results.forEach((r, i) => {
      if (r.error) report.errors.push(`Could not update a card: ${r.error.message}`);
      else if (batch[i].repeat) report.repeated++;
    });
  }

  // New cards go to the bottom of Inbox, in briefing order.
  if (fresh.length === 0) return report;

  const { data: inbox, error: inboxError } = await db
    .from("lists")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("key", "inbox")
    .single();
  if (inboxError || !inbox) throw new Error("No Inbox list found. Have the migrations been applied?");

  const { data: last } = await db
    .from("tasks")
    .select("position")
    .eq("list_id", inbox.id)
    .is("archived_at", null)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const base = (last?.position ?? 0) + 1000;

  for (const [n, batch] of chunks(fresh).entries()) {
    const { error } = await db.from("tasks").insert(
      batch.map((item, i) => ({
        owner_id: ownerId,
        list_id: inbox.id,
        title: item.title.slice(0, 500),
        body: item.url ? `${item.body}\n\n${item.url}` : item.body,
        labels: item.urgent ? ["urgent"] : [],
        source: "briefing",
        briefing: result.briefing,
        signal_id: signalIds.get(item.key) ?? null,
        team_member: item.teamMember,
        source_key: item.key,
        source_state: item.state,
        last_seen_at: now,
        position: base + (n * CHUNK + i) * 1000,
      })),
    );
    if (error) report.errors.push(`Could not add cards: ${error.message}`);
    else report.created += batch.length;
  }

  return report;
}

const SEEN_SLACK_MS = 5 * 60_000;

export type RepeatCard = {
  source_state: string | null;
  last_seen_at: string | null;
  completed_at: string | null;
  archived_at: string | null;
};

// What to do with an item a briefing reports, given the latest card made
// for it. Pure, so the rules can be checked on their own.
export function decideRepeat(
  card: RepeatCard | undefined,
  state: string,
  previousRunAt: string | null,
): "create" | "bump" | "quiet" {
  if (!card) return "create";
  if (!card.completed_at && !card.archived_at) return "bump";
  // Cards made before states were recorded count as unchanged.
  const unchanged = card.source_state === null || card.source_state === state;
  // Timestamps are ISO strings from Postgres, compared as instants. Cards
  // stamped before 2026-10-05 took their time a moment before the overview
  // was saved, so a little slack keeps them counting as seen.
  const continuous =
    previousRunAt !== null &&
    card.last_seen_at !== null &&
    Date.parse(card.last_seen_at) >= Date.parse(previousRunAt) - SEEN_SLACK_MS;
  return unchanged && continuous ? "quiet" : "create";
}
