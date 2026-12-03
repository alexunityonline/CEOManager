// Board vocabulary shared by server and client. Labels must match the
// check constraint in supabase/migrations/*_core_tables.sql. Lists live
// in the lists table, so Max can add his own.

export const MAX_LIST_NAME = 60;
export const MAX_LISTS = 30;

// Built-in lists carry a stable key. Today is where quick-add and
// future capture land cards, so it can never be archived.
export const TODAY_KEY = "today";
// Built-in list where scheduled briefings land their cards.
export const INBOX_KEY = "inbox";

// Two boards over the same cards. A card's board is its list's board.
export type BoardKind = "day_to_day" | "future";
export const BOARD_NAMES: Record<BoardKind, string> = { day_to_day: "Day to Day", future: "Future" };

// Built-in Future list where imported cards wait to be sorted.
export const FUTURE_IMPORTED_KEY = "future_imported";

// Future cards untouched this long go to the prune review.
export const STALE_DAYS = 90;

export const EFFORTS = [
  { id: "quick", name: "Quick" },
  { id: "hour", name: "An hour" },
  { id: "half_day", name: "Half a day" },
  { id: "project", name: "Project" },
] as const;
export type EffortId = (typeof EFFORTS)[number]["id"];

// Moving a card into the matching Future list sets its category (done by
// the touch_task trigger). Category stays on the card if it comes back.
export const CATEGORIES = [
  { id: "client", name: "Client", listKey: "future_client" },
  { id: "internal", name: "Internal tooling", listKey: "future_internal" },
  { id: "team", name: "Team", listKey: "future_team" },
  { id: "slt", name: "SLT", listKey: "future_slt" },
  { id: "idea", name: "Idea", listKey: "future_ideas" },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]["id"];

export function isEffortId(value: unknown): value is EffortId {
  return EFFORTS.some((e) => e.id === value);
}

export function isCategoryId(value: unknown): value is CategoryId {
  return CATEGORIES.some((c) => c.id === value);
}

export const LABELS = [
  {
    id: "urgent",
    name: "Urgent",
    className: "hud-chip chip-urgent",
  },
  {
    id: "partly_complete",
    name: "Partly complete",
    className: "hud-chip chip-partly",
  },
  {
    id: "waiting_on_client",
    name: "Waiting on client",
    className: "hud-chip chip-waiting",
  },
  {
    id: "unity_bot",
    name: "Unity bot to complete",
    className: "hud-chip chip-bot",
  },
] as const;

export type LabelId = (typeof LABELS)[number]["id"];

export const LABEL_IDS: readonly string[] = LABELS.map((l) => l.id);

export function isLabelId(value: unknown): value is LabelId {
  return typeof value === "string" && LABEL_IDS.includes(value);
}

export type BoardList = {
  id: string;
  key: string | null;
  name: string;
  position: number;
  board: BoardKind;
};

export type Task = {
  id: string;
  title: string;
  body: string | null;
  list_id: string;
  labels: LabelId[];
  client_id: string | null;
  source: "web" | "voice" | "teams" | "mobile" | "briefing" | "paste" | "claude_mcp";
  // Set on cards made by a scheduled briefing, or pasted from one.
  briefing: string | null;
  team_member: string | null;
  // How many briefing runs have raised this item while the card was open.
  seen_count: number;
  // Future board fields. resurface_at is a YYYY-MM-DD date.
  resurface_at: string | null;
  effort: EffortId | null;
  category: CategoryId | null;
  last_touched_at: string;
  // Set when the resurface job brought the card back into Inbox.
  resurfaced_at: string | null;
  // Headings the card sat under when it was pasted in.
  tags: string[];
  // An open card this one looked like when it was made. Flag only.
  similar_task_id: string | null;
  // When the work is due, as YYYY-MM-DD. Separate from resurface_at.
  due_date: string | null;
  position: number;
  created_at: string;
  completed_at: string | null;
};

export type ClientOption = {
  id: string;
  name: string;
};

// Cards grouped by list id.
export type Columns = Record<string, Task[]>;

export type BoardData = {
  lists: BoardList[];
  open: Columns;
  completed: Columns;
  clients: ClientOption[];
};

export function emptyColumns(lists: BoardList[]): Columns {
  return Object.fromEntries(lists.map((l) => [l.id, []]));
}
