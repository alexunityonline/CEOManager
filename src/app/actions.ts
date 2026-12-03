"use server";

// Board mutations. Server Actions are reachable by direct POST, so every
// input is validated here even though only Alex uses the app for now.
// When auth arrives, each action also checks the signed-in user.

import { revalidatePath } from "next/cache";
import {
  isCategoryId,
  isEffortId,
  isLabelId,
  MAX_LIST_NAME,
  MAX_LISTS,
  TODAY_KEY,
  type BoardKind,
  type BoardList,
  type LabelId,
  type Task,
} from "@/lib/board";
import {
  buildRoster,
  findSimilar,
  isPasteSourceId,
  matchClient,
  matchTeamMembers,
  MAX_PASTE_CARDS,
  MAX_PASTE_CHARS,
  MAX_TAG,
  parsePaste,
  type CardRef,
  type ClientRef,
} from "@/lib/paste-import";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getOwnerId, LIST_COLUMNS, nextPosition, TASK_COLUMNS } from "@/lib/tasks";
import { ukDate } from "@/lib/uk-time";

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TITLE = 500;
const MAX_BODY = 10_000;
const MAX_REASON = 500;

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length > 0 && text.length <= max ? text : null;
}

type OpenList = { id: string; key: string | null; board: BoardKind };

// The list, if it exists, belongs to the owner and is not archived.
async function openList(ownerId: string, listId: unknown): Promise<OpenList | null> {
  if (typeof listId !== "string" || !UUID.test(listId)) return null;
  const { data } = await supabaseAdmin()
    .from("lists")
    .select("id, key, board")
    .eq("id", listId)
    .eq("owner_id", ownerId)
    .is("archived_at", null)
    .maybeSingle();
  return data as OpenList | null;
}

async function isOpenList(ownerId: string, listId: unknown): Promise<boolean> {
  return (await openList(ownerId, listId)) !== null;
}

// An open card belonging to the owner.
async function openCard(ownerId: string, id: unknown): Promise<{ id: string; list_id: string } | null> {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { data } = await supabaseAdmin()
    .from("tasks")
    .select("id, list_id")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .is("archived_at", null)
    .is("completed_at", null)
    .maybeSingle();
  return data as { id: string; list_id: string } | null;
}

// A real calendar date, as YYYY-MM-DD.
function isRealDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === value;
}

// A real calendar date from today (UK) onwards, as YYYY-MM-DD.
function isResurfaceDate(value: unknown): value is string {
  return isRealDate(value) && value >= ukDate();
}

function cleanReason(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, MAX_REASON) : null;
}

// Every park, snooze, dismissal and review decision is logged. It is the
// evidence for tuning suggestions later, so a failed log is reported.
async function logFeedback(
  ownerId: string,
  taskId: string,
  kind: string,
  detail: Record<string, unknown> = {},
  reason: string | null = null,
): Promise<boolean> {
  const { error } = await supabaseAdmin()
    .from("action_feedback")
    .insert({ task_id: taskId, kind, reason, detail, created_by: ownerId });
  if (error) console.error(`[feedback:${kind}]`, error.message);
  return !error;
}

// ---- Cards --------------------------------------------------------------

export async function createTask(input: { title: string; listId: string }): Promise<ActionResult<Task>> {
  const title = cleanText(input.title, MAX_TITLE);
  if (!title) return fail("A card needs a title.");
  const ownerId = await getOwnerId();
  if (!(await isOpenList(ownerId, input.listId))) return fail("Unknown list.");

  const { data, error } = await supabaseAdmin()
    .from("tasks")
    .insert({
      owner_id: ownerId,
      title,
      list_id: input.listId,
      source: "web",
      position: await nextPosition(ownerId, input.listId),
    })
    .select(TASK_COLUMNS)
    .single();

  if (error) return fail("Could not add the card.");
  revalidatePath("/");
  return { ok: true, data: data as Task };
}

export async function updateTask(input: {
  id: string;
  title: string;
  body: string | null;
  listId: string;
  labels: string[];
  clientId: string | null;
  effort: string | null;
  category: string | null;
  resurfaceAt: string | null;
  dueDate: string | null;
}): Promise<ActionResult<Task>> {
  if (!UUID.test(input.id)) return fail("Unknown card.");
  if (input.dueDate !== null && !isRealDate(input.dueDate)) return fail("Pick a real due date.");
  const title = cleanText(input.title, MAX_TITLE);
  if (!title) return fail("A card needs a title.");
  if (input.body !== null && (typeof input.body !== "string" || input.body.length > MAX_BODY)) {
    return fail("Notes are too long.");
  }
  if (!Array.isArray(input.labels) || !input.labels.every(isLabelId)) return fail("Unknown label.");
  if (input.clientId !== null && !UUID.test(input.clientId)) return fail("Unknown client.");
  if (input.effort !== null && !isEffortId(input.effort)) return fail("Unknown effort.");
  if (input.category !== null && !isCategoryId(input.category)) return fail("Unknown category.");

  const ownerId = await getOwnerId();
  const list = await openList(ownerId, input.listId);
  if (!list) return fail("Unknown list.");

  // Only Future cards resurface. The database also clears it on Day to Day.
  const resurfaceAt = list.board === "future" ? input.resurfaceAt : null;
  if (resurfaceAt !== null && !isResurfaceDate(resurfaceAt)) return fail("Pick a resurface date from today onwards.");

  const labels = [...new Set(input.labels)] as LabelId[];
  const body = input.body?.trim() ? input.body.trim() : null;
  const db = supabaseAdmin();

  const patch: Record<string, unknown> = {
    title,
    body,
    labels,
    client_id: input.clientId,
    list_id: input.listId,
    effort: input.effort,
    category: input.category,
    resurface_at: resurfaceAt,
    due_date: input.dueDate,
  };

  // Moving list from the dialog puts the card at the bottom of the new list.
  const { data: current } = await db.from("tasks").select("list_id").eq("id", input.id).single();
  if (current && current.list_id !== input.listId) patch.position = await nextPosition(ownerId, input.listId);

  const { data, error } = await db
    .from("tasks")
    .update(patch)
    .eq("id", input.id)
    .eq("owner_id", ownerId)
    .select(TASK_COLUMNS)
    .single();

  if (error) return fail("Could not save the card.");
  revalidatePath("/");
  return { ok: true, data: data as Task };
}

export async function setTaskCompleted(input: { id: string; completed: boolean }): Promise<ActionResult<Task>> {
  if (!UUID.test(input.id)) return fail("Unknown card.");
  const ownerId = await getOwnerId();
  const db = supabaseAdmin();

  let patch: { completed_at: string | null; position?: number } = {
    completed_at: input.completed ? new Date().toISOString() : null,
  };

  // A reopened card goes to the bottom of its list.
  if (!input.completed) {
    const { data: current } = await db.from("tasks").select("list_id").eq("id", input.id).single();
    if (current) patch = { ...patch, position: await nextPosition(ownerId, current.list_id as string) };
  }

  const { data, error } = await db
    .from("tasks")
    .update(patch)
    .eq("id", input.id)
    .eq("owner_id", ownerId)
    .select(TASK_COLUMNS)
    .single();

  if (error) return fail("Could not update the card.");
  revalidatePath("/");
  return { ok: true, data: data as Task };
}

export async function archiveTask(input: { id: string }): Promise<ActionResult> {
  if (!UUID.test(input.id)) return fail("Unknown card.");

  const { error } = await supabaseAdmin()
    .from("tasks")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", input.id)
    .eq("owner_id", await getOwnerId());

  if (error) return fail("Could not archive the card.");
  revalidatePath("/");
  return { ok: true, data: undefined };
}

// Saves the full order of one list after a drag. Cards dragged in from
// another list change list as part of the same update.
export async function reorderList(input: { listId: string; ids: string[] }): Promise<ActionResult> {
  if (typeof input.listId !== "string" || !UUID.test(input.listId)) return fail("Unknown list.");
  if (!Array.isArray(input.ids) || input.ids.length > 1000 || !input.ids.every((id) => UUID.test(id))) {
    return fail("Unknown card.");
  }

  const { error } = await supabaseAdmin().rpc("reorder_tasks", {
    p_owner: await getOwnerId(),
    p_list_id: input.listId,
    p_ids: input.ids,
  });

  if (error) return fail("Could not save the new order.");
  revalidatePath("/");
  return { ok: true, data: undefined };
}

// ---- Lists --------------------------------------------------------------

export async function createList(input: { name: string; board: BoardKind }): Promise<ActionResult<BoardList>> {
  const name = cleanText(input.name, MAX_LIST_NAME);
  if (!name) return fail(`A list needs a name of up to ${MAX_LIST_NAME} characters.`);
  if (input.board !== "day_to_day" && input.board !== "future") return fail("Unknown board.");

  const ownerId = await getOwnerId();
  const db = supabaseAdmin();
  const { data: existing } = await db
    .from("lists")
    .select("position, board")
    .eq("owner_id", ownerId)
    .is("archived_at", null)
    .order("position", { ascending: false });
  if ((existing?.length ?? 0) >= MAX_LISTS) return fail(`You can have up to ${MAX_LISTS} lists.`);
  const last = existing?.find((l) => l.board === input.board);

  const { data, error } = await db
    .from("lists")
    .insert({ owner_id: ownerId, name, board: input.board, position: (last?.position ?? 0) + 1000 })
    .select(LIST_COLUMNS)
    .single();

  if (error) return fail("Could not add the list.");
  revalidatePath("/");
  return { ok: true, data: data as BoardList };
}

export async function renameList(input: { id: string; name: string }): Promise<ActionResult> {
  if (!UUID.test(input.id)) return fail("Unknown list.");
  const name = cleanText(input.name, MAX_LIST_NAME);
  if (!name) return fail(`A list needs a name of up to ${MAX_LIST_NAME} characters.`);

  const { error } = await supabaseAdmin()
    .from("lists")
    .update({ name })
    .eq("id", input.id)
    .eq("owner_id", await getOwnerId())
    .is("archived_at", null);

  if (error) return fail("Could not rename the list.");
  revalidatePath("/");
  return { ok: true, data: undefined };
}

export async function reorderLists(input: { ids: string[] }): Promise<ActionResult> {
  if (!Array.isArray(input.ids) || input.ids.length > MAX_LISTS || !input.ids.every((id) => UUID.test(id))) {
    return fail("Unknown list.");
  }

  const { error } = await supabaseAdmin().rpc("reorder_lists", {
    p_owner: await getOwnerId(),
    p_ids: input.ids,
  });

  if (error) return fail("Could not save the list order.");
  revalidatePath("/");
  return { ok: true, data: undefined };
}

// Moves the list's cards to Today, then archives it. Built-in lists are
// refused by the database as well as here.
export async function archiveList(input: { id: string }): Promise<ActionResult<{ moved: number }>> {
  if (!UUID.test(input.id)) return fail("Unknown list.");

  const { data, error } = await supabaseAdmin().rpc("archive_list", {
    p_owner: await getOwnerId(),
    p_list_id: input.id,
  });

  if (error) {
    return fail(error.message.includes("Built-in") ? "Built-in lists cannot be archived." : "Could not archive the list.");
  }
  revalidatePath("/");
  return { ok: true, data: { moved: Number(data) || 0 } };
}

// ---- Future board -------------------------------------------------------

// Sends a card to a Future list, optionally with a day to bring it back
// to Inbox. Used from any Day to Day card, including in Inbox triage.
export async function parkTask(input: {
  id: string;
  listId: string;
  resurfaceAt: string | null;
}): Promise<ActionResult<Task>> {
  const ownerId = await getOwnerId();
  const card = await openCard(ownerId, input.id);
  if (!card) return fail("Unknown card.");
  const list = await openList(ownerId, input.listId);
  if (!list || list.board !== "future") return fail("Pick a Future list.");
  if (input.resurfaceAt !== null && !isResurfaceDate(input.resurfaceAt)) {
    return fail("Pick a resurface date from today onwards.");
  }

  const { data, error } = await supabaseAdmin()
    .from("tasks")
    .update({ list_id: list.id, resurface_at: input.resurfaceAt, position: await nextPosition(ownerId, list.id) })
    .eq("id", card.id)
    .eq("owner_id", ownerId)
    .select(TASK_COLUMNS)
    .single();
  if (error) return fail("Could not park the card.");

  await logFeedback(ownerId, card.id, "parked", {
    from_list_id: card.list_id,
    to_list_id: list.id,
    resurface_at: input.resurfaceAt,
  });
  revalidatePath("/");
  return { ok: true, data: data as Task };
}

// Morning panel: not today. Touching the card sends it to the back of
// the queue, so the next oldest card gets its turn.
export async function snoozeSuggestion(input: { id: string }): Promise<ActionResult> {
  const ownerId = await getOwnerId();
  const card = await openCard(ownerId, input.id);
  if (!card) return fail("Unknown card.");

  const { error } = await supabaseAdmin()
    .from("tasks")
    .update({ last_touched_at: new Date().toISOString() })
    .eq("id", card.id)
    .eq("owner_id", ownerId);
  if (error) return fail("Could not snooze the card.");

  await logFeedback(ownerId, card.id, "snoozed", { from: "future_suggestions" });
  revalidatePath("/");
  return { ok: true, data: undefined };
}

// Morning panel: stop suggesting this card until Alex next changes it.
// The card is left alone, so it still ages into the prune review.
export async function dismissSuggestion(input: { id: string; reason: string | null }): Promise<ActionResult> {
  const ownerId = await getOwnerId();
  const card = await openCard(ownerId, input.id);
  if (!card) return fail("Unknown card.");

  const logged = await logFeedback(ownerId, card.id, "dismissed", { from: "future_suggestions" }, cleanReason(input.reason));
  if (!logged) return fail("Could not dismiss the card.");
  revalidatePath("/");
  return { ok: true, data: undefined };
}

// Morning panel: do it today. Moves the card to the bottom of Today.
export async function takeSuggestion(input: { id: string }): Promise<ActionResult> {
  const ownerId = await getOwnerId();
  const card = await openCard(ownerId, input.id);
  if (!card) return fail("Unknown card.");

  const db = supabaseAdmin();
  const { data: today } = await db.from("lists").select("id").eq("owner_id", ownerId).eq("key", TODAY_KEY).single();
  if (!today) return fail("Today list not found.");
  const todayId = today.id as string;

  const { error } = await db
    .from("tasks")
    .update({ list_id: todayId, position: await nextPosition(ownerId, todayId) })
    .eq("id", card.id)
    .eq("owner_id", ownerId);
  if (error) return fail("Could not move the card.");

  await logFeedback(ownerId, card.id, "moved", { from: "future_suggestions", from_list_id: card.list_id, to_list_id: todayId });
  revalidatePath("/");
  return { ok: true, data: undefined };
}

// ---- Agent queue --------------------------------------------------------

// Alex approves the plan, not the trigger, so only a planned job can be
// approved or rejected. Both decisions are logged against the card.
export async function reviewAgentJob(input: { id: string; decision: "approved" | "rejected" }): Promise<ActionResult> {
  if (typeof input.id !== "string" || !UUID.test(input.id)) return fail("Unknown agent job.");
  if (input.decision !== "approved" && input.decision !== "rejected") return fail("Unknown decision.");
  const ownerId = await getOwnerId();
  const now = new Date().toISOString();

  const patch =
    input.decision === "approved"
      ? { status: "approved", approved_by: ownerId, approved_at: now }
      : { status: "rejected", finished_at: now };

  // The status filter makes this a no-op if the job moved on meanwhile.
  const { data, error } = await supabaseAdmin()
    .from("agent_jobs")
    .update(patch)
    .eq("id", input.id)
    .eq("status", "planned")
    .select("task_id")
    .maybeSingle();
  if (error) return fail("Could not update the agent job.");
  if (!data) return fail("That plan is no longer waiting for approval.");

  await logFeedback(ownerId, data.task_id as string, input.decision, { from: "agent_queue", agent_job_id: input.id });
  revalidatePath("/");
  return { ok: true, data: undefined };
}

export type PruneDecision = "kept" | "rescheduled" | "archived";

// Prune review for Future cards untouched for 90 days or more. Delete
// archives the card, since cards are never hard deleted.
export async function reviewStaleTask(input: {
  id: string;
  decision: PruneDecision;
  resurfaceAt: string | null;
}): Promise<ActionResult> {
  const ownerId = await getOwnerId();
  const card = await openCard(ownerId, input.id);
  if (!card) return fail("Unknown card.");

  const now = new Date().toISOString();
  const detail: Record<string, unknown> = { from: "prune_review" };
  let patch: Record<string, unknown>;
  if (input.decision === "kept") {
    patch = { last_touched_at: now };
  } else if (input.decision === "rescheduled") {
    if (!isResurfaceDate(input.resurfaceAt)) return fail("Pick a resurface date from today onwards.");
    if ((await openList(ownerId, card.list_id))?.board !== "future") return fail("Only Future cards resurface.");
    patch = { resurface_at: input.resurfaceAt };
    detail.resurface_at = input.resurfaceAt;
  } else if (input.decision === "archived") {
    patch = { archived_at: now };
  } else {
    return fail("Unknown decision.");
  }

  const { error } = await supabaseAdmin().from("tasks").update(patch).eq("id", card.id).eq("owner_id", ownerId);
  if (error) return fail("Could not update the card.");

  await logFeedback(ownerId, card.id, input.decision, detail);
  revalidatePath("/");
  return { ok: true, data: undefined };
}

// ---- Paste import -------------------------------------------------------

// Pasted briefing text becomes Inbox cards. The text is data only: it is
// split by fixed rules in src/lib/paste-import.ts and stored as card text.

export type PasteDraft = {
  title: string;
  body: string | null;
  tag: string | null;
  clientId: string | null;
  clientName: string | null;
  teamMember: string | null;
  // An open card, or an earlier line in the same paste, that looks alike.
  similar: { title: string; inPaste: boolean } | null;
};

export type PasteCard = Pick<PasteDraft, "title" | "body" | "tag" | "clientId" | "teamMember">;

type PasteContext = {
  clients: ClientRef[];
  roster: string[];
  openCards: CardRef[];
};

// Clients, team members and open cards to match pasted lines against.
// Team members come from names briefings have recorded on cards, since
// there is no team table yet. Alex and Unity Bot are left out.
async function pasteContext(ownerId: string): Promise<PasteContext> {
  const db = supabaseAdmin();
  const [clientsRes, membersRes, ownerRes, openRes] = await Promise.all([
    db.from("clients").select("id, name, domain"),
    db.from("tasks").select("team_member").eq("owner_id", ownerId).not("team_member", "is", null).limit(5000),
    db.from("users").select("display_name").eq("id", ownerId).single(),
    db
      .from("tasks")
      .select("id, title")
      .eq("owner_id", ownerId)
      .is("completed_at", null)
      .is("archived_at", null),
  ]);
  for (const res of [clientsRes, membersRes, openRes]) {
    if (res.error) throw new Error(res.error.message);
  }
  const recorded = [...new Set((membersRes.data ?? []).map((r) => r.team_member as string))];
  const exclude = ["Unity Bot", ownerRes.data?.display_name].filter((n): n is string => Boolean(n));
  return {
    clients: (clientsRes.data ?? []) as ClientRef[],
    roster: buildRoster(recorded, exclude),
    openCards: (openRes.data ?? []) as CardRef[],
  };
}

// Reads the paste and returns the cards it would make. Writes nothing.
export async function previewPaste(input: {
  text: string;
}): Promise<ActionResult<{ cards: PasteDraft[]; headings: number; truncated: boolean }>> {
  if (typeof input.text !== "string" || !input.text.trim()) return fail("Paste some text first.");
  if (input.text.length > MAX_PASTE_CHARS) return fail("That paste is too long. Split it into smaller pastes.");

  const ownerId = await getOwnerId();
  const { clients, roster, openCards } = await pasteContext(ownerId);
  const { lines, headings } = parsePaste(input.text);

  const earlier: CardRef[] = [];
  const cards = lines.map((line, i): PasteDraft => {
    const client = matchClient(line.title, clients);
    const open = findSimilar(line.title, openCards);
    const inPaste = open ? null : findSimilar(line.title, earlier);
    earlier.push({ id: String(i), title: line.title });
    return {
      ...line,
      clientId: client?.id ?? null,
      clientName: client?.name ?? null,
      teamMember: matchTeamMembers(line.title, roster),
      similar: open ? { title: open.title, inPaste: false } : inPaste ? { title: inPaste.title, inPaste: true } : null,
    };
  });

  return { ok: true, data: { cards, headings, truncated: lines.length >= MAX_PASTE_CARDS } };
}

// Creates the ticked cards at the bottom of Inbox and logs the import as
// a signal. Always creates. A card like an open one is flagged, never
// blocked. Similarity is worked out again here, against the board as it
// is now and the other cards being added.
export async function importPaste(input: {
  source: string;
  cards: PasteCard[];
}): Promise<ActionResult<{ created: number; flagged: number }>> {
  if (!isPasteSourceId(input.source)) return fail("Unknown source.");
  if (!Array.isArray(input.cards) || input.cards.length === 0) return fail("Tick at least one card.");
  if (input.cards.length > MAX_PASTE_CARDS) return fail(`Up to ${MAX_PASTE_CARDS} cards at a time.`);

  const ownerId = await getOwnerId();
  const { clients, roster, openCards } = await pasteContext(ownerId);
  const clientIds = new Set(clients.map((c) => c.id));
  const people = new Set(roster);

  const rows: Record<string, unknown>[] = [];
  const earlier: CardRef[] = [];
  let flagged = 0;
  for (const card of input.cards) {
    const title = cleanText(card?.title, MAX_TITLE);
    if (!title) return fail("Every card needs a title of up to 500 characters.");
    if (card.body !== null && (typeof card.body !== "string" || card.body.length > MAX_BODY)) {
      return fail("A card's notes are too long.");
    }
    if (card.tag !== null && !cleanText(card.tag, MAX_TAG)) return fail("A heading tag is too long.");
    if (card.clientId !== null && !clientIds.has(card.clientId)) return fail("Unknown client.");
    if (
      card.teamMember !== null &&
      (typeof card.teamMember !== "string" || !card.teamMember.split(", ").every((n) => people.has(n)))
    ) {
      return fail("Unknown team member.");
    }

    const id = crypto.randomUUID();
    const similar = findSimilar(title, openCards) ?? findSimilar(title, earlier);
    if (similar) flagged++;
    earlier.push({ id, title });
    rows.push({
      id,
      title,
      body: card.body?.trim() || null,
      tag: card.tag ? cleanText(card.tag, MAX_TAG) : null,
      client_id: card.clientId,
      team_member: card.teamMember,
      similar_task_id: similar?.id ?? null,
    });
  }

  const { error } = await supabaseAdmin().rpc("import_paste", {
    p_owner: ownerId,
    p_briefing: input.source === "manual" ? null : input.source,
    p_cards: rows,
  });
  if (error) {
    console.error("[paste-import]", error.message);
    return fail("Could not add the cards.");
  }

  revalidatePath("/");
  return { ok: true, data: { created: rows.length, flagged } };
}
