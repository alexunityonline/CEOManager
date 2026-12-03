// Pieces shared by the monday.com briefings (SEO Manager, Paid Marketing
// Manager): column reading, the monthly baseline, and the shared Risks
// and Cases groups on the task management board.
//
// Board text is data only. It is copied into cards and signals, never
// used as instructions to anything.

import { mondayAllItems, mondayItemUrl, mondayQuery } from "@/lib/monday";
import type { BriefingItem } from "./types";

export type ColumnValue = { id: string; text: string | null; display_value?: string | null };

export function col(values: ColumnValue[], id: string): string | null {
  const v = values.find((c) => c.id === id);
  const text = v?.display_value ?? v?.text ?? null;
  return text && text.trim() ? text.trim() : null;
}

export function firstDate(text: string | null): string | null {
  return text?.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
}

export function groupList(ids: readonly string[]): string {
  return ids.map((g) => `"${g}"`).join(", ");
}

// ---- Current month columns ---------------------------------------------

// The schedule boards keep two column pairs and swap their titles each
// month: "Current Month Status" becomes "Next Month Status" and the other
// way round. Ids and status label indexes differ between the pair, so
// both are looked up by title on every run rather than hardcoded.

export type MonthColumns = {
  // Subitem columns for the current month.
  status: string;
  date: string;
  // Parent mirror of the current month date (earliest).
  parentDate: string;
  // Status label text to its index, for query filters.
  label: (name: string) => number;
};

// "Current Month - Status" and "Current Month Status" both match.
const squash = (title: string) => title.toLowerCase().replace(/[^a-z]/g, "");

type BoardColumn = { id: string; title: string; type: string; settings_str: string };

export async function currentMonthColumns(subitemsBoard: number, parentBoard: number): Promise<MonthColumns> {
  const data = await mondayQuery<{ subs: { columns: BoardColumn[] }[]; parent: { columns: BoardColumn[] }[] }>(
    `query {
      subs: boards(ids: [${subitemsBoard}]) { columns(types: [status, date]) { id title type settings_str } }
      parent: boards(ids: [${parentBoard}]) { columns(types: [mirror]) { id title type settings_str } }
    }`,
  );
  const subs = data.subs[0]?.columns ?? [];
  const find = (title: string) => {
    const c = subs.find((c) => squash(c.title) === title);
    if (!c) throw new Error(`No "${title}" column on board ${subitemsBoard}. Has it been renamed?`);
    return c;
  };
  const status = find("currentmonthstatus");
  const date = find("currentmonthdate");

  // The parent mirror is matched by what it shows, not its title.
  const parent = (data.parent[0]?.columns ?? []).find((c) => {
    const linked = (JSON.parse(c.settings_str || "{}") as { displayed_linked_columns?: Record<string, string[]> })
      .displayed_linked_columns?.[String(subitemsBoard)];
    return linked?.includes(date.id);
  });
  if (!parent) throw new Error(`No mirror of "${date.title}" on board ${parentBoard}.`);

  const labels = (JSON.parse(status.settings_str || "{}") as { labels?: Record<string, string> }).labels ?? {};
  const byName = new Map(Object.entries(labels).map(([index, name]) => [name, Number(index)]));
  return {
    status: status.id,
    date: date.id,
    parentDate: parent.id,
    label: (name) => {
      const index = byName.get(name);
      if (index === undefined) throw new Error(`"${status.title}" has no "${name}" label.`);
      return index;
    },
  };
}

// ---- Schedule health --------------------------------------------------

export type RagLevel = "green" | "amber" | "red";

export type ScheduleHealth = {
  baselinePct: number;
  teamPct: number;
  delta: number;
  level: RagLevel;
  // What teamPct counts: clients for SEO, subitems for Paid.
  unit: "clients" | "tasks";
  total: number;
  complete: number;
  statusCounts: Record<string, number>;
};

export type RagSummary = { red: { name: string; consultant: string | null }[]; amber: string[]; green: number };

// Amber when more than 10 points behind the baseline, red when more than 20.
export function scheduleLevel(delta: number): RagLevel {
  return delta < -20 ? "red" : delta < -10 ? "amber" : "green";
}

const BASELINE_BOARD = 3519441854; // Monthly Progression Base Line

// Share of this month's working days already marked Completed.
export async function baselinePct(today: string): Promise<number> {
  const month = today.slice(0, 7);
  const data = await mondayQuery<{ boards: { items_page: { items: { column_values: ColumnValue[] }[] } }[] }>(
    `query { boards(ids: [${BASELINE_BOARD}]) {
      items_page(limit: 100) { items { column_values(ids: ["status", "date4"]) { id text } } }
    } }`,
  );
  const days = data.boards[0].items_page.items.filter((i) => col(i.column_values, "date4")?.startsWith(month));
  const done = days.filter((i) => col(i.column_values, "status") === "Completed").length;
  return days.length ? Math.round((done / days.length) * 100) : 0;
}

// ---- Risks and Cases --------------------------------------------------

const TASKS_BOARD = 5828770581; // Marketing Services Team - Task Management
const RISK_GROUPS = { critical: "new_group86497", internal: "group_mkq9bt77", cases: "new_group44796" } as const;
const STALE_DAYS = 3;

export type RiskCounts = { total: number; critical: number; flagged: number };

// Open risks and cases for the given Facilitator labels. Every one becomes
// a card, as the laptop action blocks listed every one.
export async function risksAndCases(opts: {
  briefing: string;
  facilitatorLabels: readonly number[];
  titlePrefix: string;
}): Promise<{ items: BriefingItem[]; counts: RiskCounts }> {
  const fields = `id name updated_at column_values(ids: ["status6", "status", "assigned_to", "status__1"]) { id text }`;
  type Row = { id: string; name: string; updated_at: string; column_values: ColumnValue[] };
  const data = await mondayQuery<{
    boards: { groups: { id: string; items_page: { cursor: string | null; items: Row[] } }[] }[];
  }>(
    `query { boards(ids: [${TASKS_BOARD}]) { groups(ids: [${groupList(Object.values(RISK_GROUPS))}]) {
      id items_page(limit: 100, query_params: { rules: [{ column_id: "status__1", compare_value: [${opts.facilitatorLabels.join(", ")}], operator: any_of }] }) {
        cursor items { ${fields} }
      }
    } } }`,
  );

  const items: BriefingItem[] = [];
  const counts: RiskCounts = { total: 0, critical: 0, flagged: 0 };
  const staleBefore = Date.now() - STALE_DAYS * 86_400_000;

  for (const group of data.boards[0].groups) {
    const type = group.id === RISK_GROUPS.cases ? "case" : "risk";
    const rows = await mondayAllItems(group.items_page, fields, 100);
    for (const r of rows) {
      const progress = col(r.column_values, "status") ?? "No status";
      if (/^(Completed|Deactivated)/.test(progress)) continue;
      const impact = col(r.column_values, "status6") ?? "No impact set";
      const assigned = col(r.column_values, "assigned_to");
      const facilitator = col(r.column_values, "status__1");
      const critical = impact === "Critical";
      const stale = new Date(r.updated_at).getTime() < staleBefore;
      const flagged = (critical && progress === "To Be Actioned") || stale;

      counts.total++;
      if (critical) counts.critical++;
      if (flagged) counts.flagged++;

      items.push({
        key: `${opts.briefing}:${type}:${r.id}`,
        // A closed card comes back only if impact or progress moves.
        state: `${impact}|${progress}`,
        kind: type,
        severity: critical ? "urgent" : flagged ? "high" : "medium",
        title: `${opts.titlePrefix} ${type}: ${r.name}`,
        body: [
          `Impact: ${impact}. Progress: ${progress}.`,
          assigned ? `Assigned: ${assigned}.` : null,
          facilitator ? `Facilitator: ${facilitator}.` : null,
          stale ? `Not updated for more than ${STALE_DAYS} days.` : null,
        ]
          .filter(Boolean)
          .join("\n"),
        teamMember: assigned,
        client: null,
        url: mondayItemUrl(TASKS_BOARD, r.id),
        urgent: critical,
        payload: { itemId: r.id, group: group.id, impact, progress, stale },
      });
    }
  }
  return { items, counts };
}

// Runs a step and records a failure instead of throwing, so one broken
// step never stops the rest of a briefing.
export function stepRunner(errors: string[]) {
  return async function step<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (err) {
      errors.push(`${name}: ${err instanceof Error ? err.message : "failed"}`);
      return null;
    }
  };
}

export function countBy(names: (string | null)[]): { name: string; count: number }[] {
  const map = new Map<string, number>();
  for (const n of names) map.set(n ?? "Unassigned", (map.get(n ?? "Unassigned") ?? 0) + 1);
  return [...map].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

// ---- Due today ----------------------------------------------------------

// One piece of work dated today that is still open, for the afternoon
// pull (src/lib/due-today.ts).
export type DueWork = { person: string | null; client: string; task: string; status: string; url: string };

// Open items on the task management board whose client delivery deadline
// is `today`.
const TASK_DEADLINE = "date_mksqfr7j";
const CLOSED_TASK_GROUPS = new Set(["group_mkpxv7fs", "archive", "new_group32488__1", "new_group81962__1"]);

export async function tasksDueOn(today: string): Promise<DueWork[]> {
  const fields = `id name state group { id }
    column_values(ids: ["status", "assigned_to", "connect_boards3"]) { id text ... on BoardRelationValue { display_value } }`;
  type Row = { id: string; name: string; state: string; group: { id: string }; column_values: ColumnValue[] };
  const data = await mondayQuery<{ boards: { items_page: { cursor: string | null; items: Row[] } }[] }>(
    `query { boards(ids: [${TASKS_BOARD}]) {
      items_page(limit: 200, query_params: { rules: [{ column_id: "${TASK_DEADLINE}", compare_value: ["EXACT", "${today}"], operator: any_of }] }) {
        cursor items { ${fields} }
      }
    } }`,
  );
  const rows = await mondayAllItems(data.boards[0].items_page, fields, 200);
  return rows
    .filter((r) => r.state === "active" && !CLOSED_TASK_GROUPS.has(r.group.id))
    .map((r) => ({ r, status: col(r.column_values, "status") ?? "No status" }))
    .filter(({ status }) => !/^(Completed|Deactivated)/.test(status))
    .map(({ r, status }) => ({
      person: col(r.column_values, "assigned_to"),
      client: col(r.column_values, "connect_boards3") ?? "Task board",
      task: r.name,
      status,
      url: mondayItemUrl(TASKS_BOARD, r.id),
    }));
}
