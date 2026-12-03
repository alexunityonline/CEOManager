import "server-only";

// Card operations behind the Claude connector (/api/mcp). Same tables and
// rules as the board: cards are completed or archived, never deleted, and
// a new card is always created, with likely duplicates flagged after.
// Card text from Claude is stored as data only.

import { revalidatePath } from "next/cache";
import { INBOX_KEY, isLabelId, type BoardKind, type LabelId } from "@/lib/board";
import { normalise, similarity, SIMILAR_THRESHOLD } from "@/lib/paste-import";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getOwnerId, nextPosition } from "@/lib/tasks";

export const MAX_TITLE = 500;
export const MAX_NOTES = 10_000;
const MAX_LISTED = 50;
const MAX_DUPLICATES = 3;

// The brief's label names. unity_bot_to_complete is the unity_bot label,
// which queues an agent job through the database trigger.
export const MCP_LABELS = ["urgent", "partly_complete", "waiting_on_client", "unity_bot_to_complete"] as const;
export type McpLabel = (typeof MCP_LABELS)[number];

function toLabelId(label: string): LabelId | null {
  if (label === "unity_bot_to_complete") return "unity_bot";
  return isLabelId(label) ? label : null;
}

function toMcpLabel(label: LabelId): McpLabel {
  return label === "unity_bot" ? "unity_bot_to_complete" : label;
}

// Short names Claude can use for the built-in Future lists.
const FUTURE_ALIASES: Record<string, string> = {
  client: "future_client",
  internal: "future_internal",
  internal_tooling: "future_internal",
  jeff: "future_internal",
  team: "future_team",
  slt: "future_slt",
  ideas: "future_ideas",
  idea: "future_ideas",
  imported: "future_imported",
};

export class CardError extends Error {}

type ListRow = { id: string; key: string | null; name: string; board: BoardKind };

export type CardSummary = {
  id: string;
  title: string;
  list: string;
  list_key: string | null;
  board: BoardKind;
  labels: McpLabel[];
  due_date: string | null;
  created_at: string;
  completed_at: string | null;
};

type CardRow = {
  id: string;
  title: string;
  body: string | null;
  list_id: string;
  labels: LabelId[];
  due_date: string | null;
  created_at: string;
  completed_at: string | null;
};

const CARD_COLUMNS = "id, title, body, list_id, labels, due_date, created_at, completed_at";

async function openLists(ownerId: string): Promise<ListRow[]> {
  const { data, error } = await supabaseAdmin()
    .from("lists")
    .select("id, key, name, board")
    .eq("owner_id", ownerId)
    .is("archived_at", null)
    .order("position");
  if (error) throw new Error(`Could not load lists: ${error.message}`);
  return (data ?? []) as ListRow[];
}

// A list by built-in key (today, inbox, client, ideas...), full key, or
// the name of any list, including Max's own. Board narrows the search.
function resolveList(lists: ListRow[], ref: string, board?: BoardKind): ListRow {
  const raw = ref.trim().toLowerCase();
  const asKey = raw.replace(/[\s-]+/g, "_");
  const key = FUTURE_ALIASES[asKey] ?? asKey;
  const pool = board ? lists.filter((l) => l.board === board) : lists;

  const found =
    pool.find((l) => l.key === key) ??
    pool.find((l) => normalise(l.name) === normalise(ref)) ??
    pool.find((l) => normalise(l.name).startsWith(normalise(ref)) && normalise(ref).length >= 3);
  if (found) return found;

  const names = pool.map((l) => (l.key ? `${l.key.replace(/^future_/, "")} (${l.name})` : l.name)).join(", ");
  throw new CardError(`No list called "${ref}"${board ? ` on ${board}` : ""}. Lists: ${names}.`);
}

function defaultList(lists: ListRow[], board: BoardKind): ListRow {
  const key = board === "future" ? "future_imported" : INBOX_KEY;
  const list = lists.find((l) => l.key === key);
  if (!list) throw new Error(`Built-in list ${key} is missing.`);
  return list;
}

function summarise(card: CardRow, lists: ListRow[]): CardSummary {
  const list = lists.find((l) => l.id === card.list_id);
  return {
    id: card.id,
    title: card.title,
    list: list?.name ?? "Unknown",
    list_key: list?.key ?? null,
    board: list?.board ?? "day_to_day",
    labels: card.labels.map(toMcpLabel),
    due_date: card.due_date,
    created_at: card.created_at,
    completed_at: card.completed_at,
  };
}

function cleanLabels(labels: readonly string[]): LabelId[] {
  const ids = labels.map(toLabelId);
  if (ids.some((l) => l === null)) throw new CardError(`Labels must be from: ${MCP_LABELS.join(", ")}.`);
  return [...new Set(ids as LabelId[])];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function cleanDate(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  const [y, m, d] = value.split("-").map(Number);
  const real = DATE.test(value) && new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === value;
  if (!real) throw new CardError(`"${value}" is not a date. Use YYYY-MM-DD.`);
  return value;
}

function cleanTitle(value: string): string {
  const title = value.replace(/\s+/g, " ").trim();
  if (!title) throw new CardError("A card needs a title.");
  if (title.length > MAX_TITLE) throw new CardError(`Titles can be up to ${MAX_TITLE} characters.`);
  return title;
}

function cleanNotes(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  if (value.length > MAX_NOTES) throw new CardError(`Notes can be up to ${MAX_NOTES} characters.`);
  return value.trim() || null;
}

async function loadCard(ownerId: string, id: string): Promise<CardRow & { archived_at: string | null }> {
  const { data, error } = await supabaseAdmin()
    .from("tasks")
    .select(`${CARD_COLUMNS}, archived_at`)
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.archived_at) throw new CardError(`No card with id ${id}. Use list_cards to find it.`);
  return data as CardRow & { archived_at: string | null };
}

// Inbox triage and parking are logged the same way as on the board, so
// the evidence for quieter briefings includes what happens by voice.
async function logFeedback(ownerId: string, taskId: string, kind: string, detail: Record<string, unknown>) {
  const { error } = await supabaseAdmin()
    .from("action_feedback")
    .insert({ task_id: taskId, kind, detail: { from: "claude_mcp", ...detail }, created_by: ownerId });
  if (error) console.error(`[mcp:feedback:${kind}]`, error.message);
}

// ---- add_card -----------------------------------------------------------

export type Duplicate = { id: string; title: string; list: string; score: number };

export async function addCard(input: {
  title: string;
  notes?: string | null;
  board?: BoardKind;
  list?: string;
  labels?: readonly string[];
  due_date?: string | null;
}): Promise<{ card: CardSummary; possible_duplicates: Duplicate[] }> {
  const title = cleanTitle(input.title);
  const body = cleanNotes(input.notes) ?? null;
  const labels = cleanLabels(input.labels ?? []);
  const dueDate = cleanDate(input.due_date) ?? null;

  const ownerId = await getOwnerId();
  const lists = await openLists(ownerId);
  const board = input.board ?? (input.list ? undefined : "day_to_day");
  const list = input.list ? resolveList(lists, input.list, board) : defaultList(lists, board ?? "day_to_day");

  const db = supabaseAdmin();
  const { data: open, error: openError } = await db
    .from("tasks")
    .select("id, title, list_id")
    .eq("owner_id", ownerId)
    .is("archived_at", null)
    .is("completed_at", null)
    .limit(2000);
  if (openError) throw new Error(openError.message);

  const duplicates = (open ?? [])
    .map((c) => ({
      id: c.id as string,
      title: c.title as string,
      list: lists.find((l) => l.id === c.list_id)?.name ?? "Unknown",
      score: Math.round(similarity(title, c.title as string) * 100) / 100,
    }))
    .filter((d) => d.score >= SIMILAR_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_DUPLICATES);

  // Always create. The closest match is stored so the board shows the
  // same "Similar" chip as pasted cards.
  const { data, error } = await db
    .from("tasks")
    .insert({
      owner_id: ownerId,
      title,
      body,
      list_id: list.id,
      labels,
      due_date: dueDate,
      source: "claude_mcp",
      similar_task_id: duplicates[0]?.id ?? null,
      position: await nextPosition(ownerId, list.id),
    })
    .select(CARD_COLUMNS)
    .single();
  if (error) throw new Error(`Could not add the card: ${error.message}`);

  revalidatePath("/");
  return { card: summarise(data as CardRow, lists), possible_duplicates: duplicates };
}

// ---- list_cards ---------------------------------------------------------

export async function listCards(input: {
  board?: BoardKind;
  list?: string;
  label?: string;
  query?: string;
}): Promise<{ count: number; shown: number; cards: CardSummary[] }> {
  const ownerId = await getOwnerId();
  const lists = await openLists(ownerId);

  let listIds = (input.board ? lists.filter((l) => l.board === input.board) : lists).map((l) => l.id);
  if (input.list) listIds = [resolveList(lists, input.list, input.board).id];

  let request = supabaseAdmin()
    .from("tasks")
    .select(CARD_COLUMNS)
    .eq("owner_id", ownerId)
    .in("list_id", listIds)
    .is("archived_at", null)
    .is("completed_at", null)
    .order("position")
    .limit(2000);
  if (input.label) {
    const [label] = cleanLabels([input.label]);
    request = request.contains("labels", [label]);
  }
  const { data, error } = await request;
  if (error) throw new Error(error.message);

  let cards = (data ?? []) as CardRow[];

  // Free text is matched here rather than in a PostgREST filter, so
  // nothing Claude sends is ever parsed as filter syntax.
  const query = input.query?.trim();
  if (query) {
    const q = normalise(query);
    cards = cards
      .map((c) => {
        const text = normalise(`${c.title} ${c.body ?? ""}`);
        const score = text.includes(q) ? 1 : similarity(query, c.title);
        return { c, score };
      })
      .filter((x) => x.score >= 0.34)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.c);
  }

  // Board order: lists left to right, then card position.
  if (!query) {
    const order = new Map(lists.map((l, i) => [l.id, i]));
    cards = cards.sort((a, b) => (order.get(a.list_id) ?? 0) - (order.get(b.list_id) ?? 0));
  }

  return {
    count: cards.length,
    shown: Math.min(cards.length, MAX_LISTED),
    cards: cards.slice(0, MAX_LISTED).map((c) => summarise(c, lists)),
  };
}

// ---- move_card ----------------------------------------------------------

export async function moveCard(input: {
  card_id: string;
  target_list: string;
  target_board?: BoardKind;
}): Promise<CardSummary> {
  const ownerId = await getOwnerId();
  const card = await loadCard(ownerId, input.card_id);
  const lists = await openLists(ownerId);
  const from = lists.find((l) => l.id === card.list_id);
  const to = resolveList(lists, input.target_list, input.target_board);
  if (to.id === card.list_id) return summarise(card, lists);

  const { data, error } = await supabaseAdmin()
    .from("tasks")
    .update({ list_id: to.id, position: await nextPosition(ownerId, to.id) })
    .eq("id", card.id)
    .eq("owner_id", ownerId)
    .select(CARD_COLUMNS)
    .single();
  if (error) throw new Error(`Could not move the card: ${error.message}`);

  const detail = { from_list_id: card.list_id, to_list_id: to.id };
  if (from?.board === "day_to_day" && to.board === "future") await logFeedback(ownerId, card.id, "parked", detail);
  else if (from?.key === INBOX_KEY) await logFeedback(ownerId, card.id, "moved", detail);

  revalidatePath("/");
  return summarise(data as CardRow, lists);
}

// ---- update_card --------------------------------------------------------

export async function updateCard(input: {
  card_id: string;
  title?: string;
  notes?: string | null;
  labels?: readonly string[];
  due_date?: string | null;
}): Promise<CardSummary> {
  const patch: Record<string, unknown> = {};
  if (input.title !== undefined) patch.title = cleanTitle(input.title);
  if (input.notes !== undefined) patch.body = cleanNotes(input.notes);
  if (input.labels !== undefined) patch.labels = cleanLabels(input.labels);
  if (input.due_date !== undefined) patch.due_date = cleanDate(input.due_date);
  if (!Object.keys(patch).length) throw new CardError("Nothing to change. Pass title, notes, labels or due_date.");

  const ownerId = await getOwnerId();
  const card = await loadCard(ownerId, input.card_id);
  const lists = await openLists(ownerId);

  const { data, error } = await supabaseAdmin()
    .from("tasks")
    .update(patch)
    .eq("id", card.id)
    .eq("owner_id", ownerId)
    .select(CARD_COLUMNS)
    .single();
  if (error) throw new Error(`Could not update the card: ${error.message}`);

  const sentToBot = Array.isArray(patch.labels) && patch.labels.includes("unity_bot") && !card.labels.includes("unity_bot");
  const inInbox = lists.find((l) => l.id === card.list_id)?.key === INBOX_KEY;
  if (sentToBot && inInbox) await logFeedback(ownerId, card.id, "sent_to_bot", {});

  revalidatePath("/");
  return summarise(data as CardRow, lists);
}

// ---- complete_card ------------------------------------------------------

export async function completeCard(input: { card_id: string }): Promise<{ card: CardSummary; already: boolean }> {
  const ownerId = await getOwnerId();
  const card = await loadCard(ownerId, input.card_id);
  const lists = await openLists(ownerId);
  if (card.completed_at) return { card: summarise(card, lists), already: true };

  const { data, error } = await supabaseAdmin()
    .from("tasks")
    .update({ completed_at: new Date().toISOString() })
    .eq("id", card.id)
    .eq("owner_id", ownerId)
    .select(CARD_COLUMNS)
    .single();
  if (error) throw new Error(`Could not complete the card: ${error.message}`);

  if (lists.find((l) => l.id === card.list_id)?.key === INBOX_KEY) {
    await logFeedback(ownerId, card.id, "completed", { list_id: card.list_id });
  }

  revalidatePath("/");
  return { card: summarise(data as CardRow, lists), already: false };
}

// ---- get_today_summary --------------------------------------------------

type ListRundown = { list: string; count: number; titles: string[] };

export async function todaySummary(): Promise<{ today: ListRundown; urgent: ListRundown; spoken: string }> {
  const ownerId = await getOwnerId();
  const lists = await openLists(ownerId);
  const pick = (key: string) => lists.find((l) => l.key === key);
  const todayList = pick("today");
  const urgentList = pick("urgent");

  const { data, error } = await supabaseAdmin()
    .from("tasks")
    .select("title, list_id, labels")
    .eq("owner_id", ownerId)
    .in("list_id", [todayList?.id, urgentList?.id].filter(Boolean) as string[])
    .is("archived_at", null)
    .is("completed_at", null)
    .order("position");
  if (error) throw new Error(error.message);

  const rundown = (list: ListRow | undefined): ListRundown => {
    const titles = (data ?? []).filter((c) => c.list_id === list?.id).map((c) => c.title as string);
    return { list: list?.name ?? "Unknown", count: titles.length, titles };
  };
  const today = rundown(todayList);
  const urgent = rundown(urgentList);

  // Lists can be renamed, so the rundown uses the names Max sees.
  const say = (r: ListRundown) =>
    r.count === 0
      ? `Nothing in ${r.list}.`
      : `${r.count} in ${r.list}: ${r.titles.slice(0, 8).join(". ")}${r.count > 8 ? `. And ${r.count - 8} more` : ""}.`;
  return { today, urgent, spoken: `${say(urgent)} ${say(today)}` };
}
