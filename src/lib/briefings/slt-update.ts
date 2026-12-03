// SLT Weekly Brief, rebuilt from the Cowork skill
// (Documents/Claude/Scheduled/slt-meeting-briefing/SKILL.md).
//
// Same pattern as the SEO and Paid briefings: each step pulls one source
// and applies fixed rules, and a failed step is recorded rather than
// stopping the run. Unlike them, one step then asks Claude for the
// judgement calls (headline, routing, update summaries, discussion asks).
// If that step fails, the rule-based brief still lands.
//
// Board, sheet and comment text is data only. It is copied into the
// brief and passed to Claude inside <data> tags, never as instructions.

import { mondayAllItems, mondayItemUrl, mondayQuery } from "@/lib/monday";
import { isSheetsConfigured, readRanges } from "@/lib/google-sheets";
import { supabaseAdmin } from "@/lib/supabase/server";
import { addDays, shortUkDate, ukDate, ukMidnightUtc } from "@/lib/uk-time";
import { col, groupList, stepRunner, type ColumnValue } from "./common";
import { enrichWithClaude, type RiskForAi } from "./slt-ai";
import {
  closedSince,
  daysBetween,
  defaultStakeholder,
  isChurnRisk,
  isCompleted,
  isTemplate,
  metricRow,
  mondayOf,
  parseCell,
  parseSheetDate,
  riskMarkers,
  sltReasons,
  type Blocker,
  type DepartmentBlock,
  type MetricDef,
  type OnboardingSummary,
  type Risk,
  type SltOverview,
  type WeekAheadItem,
} from "./slt-rules";
import type { BriefingItem, BriefingResult } from "./types";

// ---- Board map (checked against the live boards 2026-09-30) ----------

const RISK_BOARDS = [
  {
    key: "performance",
    id: 5828770581, // Marketing Services Team - Task Management
    riskGroups: ["new_group86497", "group_mkq9bt77"], // 1.1 Risks - Critical, 1.1 Risks - Internal
    // Groups whose items are never live tasks.
    closedGroups: ["archive", "group_mkpxv7fs", "new_group32488__1", "new_group81962__1"],
    col: {
      consultants: "connect_boards3",
      owner: "assigned_to",
      facilitator: "status__1",
      impact: "status6",
      progress: "status",
      labels: "dropdown8",
      deadline: "date_mksqfr7j",
    },
    // Progress Status label ids: Waiting on Development, On Hold, Waiting On Client.
    blockedLabels: [13, 19, 17],
  },
  {
    key: "client_services",
    id: 5828740660, // Client Services Management Task Board (titled "OLD CS Team Board" in monday)
    riskGroups: ["new_group86497"],
    closedGroups: ["archive"],
    col: {
      consultants: "connect_boards",
      owner: "assigned_to",
      facilitator: "status2__1",
      impact: "status6",
      progress: "status",
      labels: "dropdown",
      deadline: "date_mksp1ktj",
    },
    blockedLabels: [14, 19, 17],
  },
] as const;

type RiskBoard = (typeof RISK_BOARDS)[number];

const ONBOARDING_BOARD = 5200445571; // 4 - New Client On-boarding Status
const ONBOARDING = {
  include: [
    { id: "new_group24240", title: "Development Clients" },
    { id: "group_mkvpt6rj", title: "New Services For Current Clients" },
    { id: "group_mkrbccay", title: "Revert To Sales" },
    { id: "orders_received", title: "Orders Received" },
    { id: "meeting_pending", title: "Consultation Booked" },
    { id: "new_group26871", title: "Onboarding / In Setup" },
    { id: "new_group97742", title: "Onboarding Paused" },
  ],
  completedGroup: "topics", // Completed - New Clients
  templateGroup: "new_group81532",
  col: { status: "status8", completedOn: "date2", consultants: "connect_boards4", accountManager: "mirror73" },
  excludedStatuses: new Set(["Done", "With Development"]),
  churnStatuses: new Set(["In Risk", "STUCK", "Cancelled - After Revert To Sales", "Paused"]),
  blockerStatuses: new Set(["STUCK", "Awaiting Sign-off", "Awaiting OB Documentation", "Paused"]),
} as const;

const WEEK_AHEAD = [
  {
    team: "paid",
    parentBoard: 5092939725, // Paid Team - 2026 Campaign Schedule
    subitemBoard: 5092940652,
    col: { date: "date8", status: "status4", people: "people" },
    ignoredParentGroups: new Set(["new_group16271", "group_mkvyv3n"]), // Templates, To Archive
  },
  {
    team: "seo",
    parentBoard: 6009401389, // SEO Team - 2026 Schedule
    subitemBoard: 6009402976,
    col: { date: "date_mkmvjs5g", status: "status_mkmv9g7e", people: "people_mkmv9bmg" },
    ignoredParentGroups: new Set(["new_group62325", "new_group53820__1"]), // Templates, Archive
  },
] as const;

// Department performance sheet (UO Performance). One tab per table,
// headers on row 1, one row per week, oldest first.
const SHEET_ID = "1gBFi0-5HwdQDItghXJf_jCiZ-FTOlmoTFrZ7b9FjSFA";

const RAG: MetricDef[] = [
  { label: "RED %", header: /^% campaigns in red/i, unit: "pct", good: "down" },
  { label: "AMBER %", header: /^% campaigns in amber/i, unit: "pct", good: "down" },
  { label: "GREEN %", header: /^% campaigns in green/i, unit: "pct", good: "up" },
  { label: "RED", header: /^campaigns in red/i, unit: "count", good: "down" },
  { label: "AMBER", header: /^campaigns in amber/i, unit: "count", good: "down" },
  { label: "GREEN", header: /^campaigns in green/i, unit: "count", good: "up" },
];

const DEPARTMENTS: { key: DepartmentBlock["key"]; title: string; tab: string; metrics: MetricDef[] }[] = [
  {
    key: "ppc",
    title: "PPC",
    tab: "PPC Performance",
    metrics: [
      { label: "Campaigns live", header: /^campaigns live/i, unit: "count", good: "up" },
      ...RAG,
      { label: "Build time", header: /^build time/i, unit: "hours", good: "neutral" },
      { label: "Current clients", header: /^current clients/i, unit: "hours", good: "neutral" },
      { label: "Total hours", header: /^total hours/i, unit: "hours", good: "neutral" },
      { label: "Awaiting sign off", header: /awai.*sign.?off/i, unit: "count", good: "down" },
      { label: "Avg spend PSM", header: /^avg spend psm/i, unit: "gbp", good: "up" },
      { label: "Avg spend PPC", header: /^avg spend ppc/i, unit: "gbp", good: "up" },
      { label: "Total spend per month", header: /^total spend per month/i, unit: "gbp", good: "up" },
      { label: "PPC hours", header: /^ppc hours/i, unit: "hours", good: "neutral" },
      { label: "PSM hours", header: /^psm hours/i, unit: "hours", good: "neutral" },
    ],
  },
  {
    key: "seo",
    title: "SEO",
    tab: "SEO Performance",
    metrics: [
      { label: "Performance campaigns", header: /^total performance campaigns/i, unit: "count", good: "up" },
      { label: "Campaigns live", header: /^campaigns live/i, unit: "count", good: "up" },
      ...RAG,
      { label: "Onboarding time", header: /^onboarding time/i, unit: "hours", good: "neutral" },
      { label: "Current clients", header: /^current clients/i, unit: "hours", good: "neutral" },
      { label: "Total hours", header: /^total hours/i, unit: "hours", good: "neutral" },
    ],
  },
  {
    key: "tasks",
    title: "Tasks",
    tab: "Task Performance",
    metrics: [
      { label: "Created last week", header: /tasks created/i, unit: "count", good: "neutral" },
      { label: "Completed last week", header: /tasks completed/i, unit: "count", good: "up" },
      { label: "Open risks", header: /^open risks/i, unit: "count", good: "down" },
      { label: "Open cases", header: /^open cases/i, unit: "count", good: "down" },
      { label: "Open tasks", header: /^open tasks \(/i, unit: "count", good: "down" },
      { label: "Awaiting customer", header: /^open tasks - awaiting customer/i, unit: "count", good: "down" },
      { label: "Performance", header: /^open tasks - performance/i, unit: "count", good: "down" },
      { label: "Client Services", header: /^open tasks - cs/i, unit: "count", good: "down" },
      { label: "Dev", header: /^open tasks - dev/i, unit: "count", good: "down" },
      { label: "QA", header: /^open tasks - qa/i, unit: "count", good: "down" },
      { label: "Date past", header: /^date past tasks/i, unit: "count", good: "down" },
    ],
  },
];

// Task blockers become Inbox cards only while the deadline is recent.
// Long-overdue ones (the median was 103 days on 30 Sept) stay in the
// brief, so the Inbox is not flooded with a backlog nobody is chasing.
const TASK_CARD_MAX_DAYS_OVERDUE = 14;

// Comment text sent to Claude per risk: last 7 days, capped.
const COMMENTS_PER_RISK = 3;
const COMMENT_CHARS = 500;

// ---- Context --------------------------------------------------------

type Ctx = {
  now: Date;
  today: string;
  weekOf: string;
  // Last week: last Monday 00:00 UK to now.
  windowFrom: Date;
  weekAheadTo: string;
  hygiene: string[];
};

function firstName(list: string | null): string | null {
  return list?.split(",")[0]?.trim() || null;
}

// Client for a board item: the linked Consultants board item if there is
// one, else the part of the name before the first " - ".
function clientOf(linkText: string | null, name: string): string {
  return firstName(linkText) ?? name.split(" - ")[0].trim();
}

function norm(name: string): string {
  return name
    .split(" - ")[0]
    .toLowerCase()
    .replace(/\b(ltd|limited|llp|plc|uk)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

type ActivityLog = { event: string; data: string; created_at: string };

// Every activity log entry on a board in the window, page by page.
async function activityLogs(boardId: number, from: Date, to: Date, columnIds?: string[]): Promise<ActivityLog[]> {
  const out: ActivityLog[] = [];
  const cols = columnIds ? `, column_ids: [${columnIds.map((c) => `"${c}"`).join(", ")}]` : "";
  for (let page = 1; page <= 20; page++) {
    const data = await mondayQuery<{ boards: { activity_logs: ActivityLog[] }[] }>(
      `query { boards(ids: [${boardId}]) {
        activity_logs(from: "${from.toISOString()}", to: "${to.toISOString()}"${cols}, limit: 500, page: ${page}) { event data created_at }
      } }`,
    );
    const logs = data.boards[0]?.activity_logs ?? [];
    out.push(...logs);
    if (logs.length < 500) break;
  }
  return out;
}

function logData<T>(log: ActivityLog): T | null {
  try {
    return JSON.parse(log.data) as T;
  } catch {
    return null;
  }
}

// ---- Step: department performance (Google Sheet) ----------------------

async function departments(ctx: Ctx): Promise<DepartmentBlock[]> {
  if (!isSheetsConfigured()) throw new Error("GOOGLE_SERVICE_ACCOUNT_EMAIL or GOOGLE_SERVICE_ACCOUNT_KEY is not set.");
  const tables = await readRanges(
    SHEET_ID,
    DEPARTMENTS.map((d) => `'${d.tab}'!A1:Z400`),
  );

  return DEPARTMENTS.map((dept, i) => {
    const [header = [], ...body] = tables[i] ?? [];
    const weekCol = header.findIndex((h) => /^week ending/i.test(h ?? ""));
    const eventCol = header.findIndex((h) => /^event marker/i.test(h ?? ""));
    if (weekCol < 0) throw new Error(`${dept.tab}: no "Week Ending" column.`);

    // Rows with a week, in sheet order.
    const rows: { week: string; cells: string[] }[] = [];
    let previous: string | null = null;
    for (const cells of body) {
      const rawWeek = (cells[weekCol] ?? "").trim();
      if (!rawWeek) continue;
      const week = parseSheetDate(rawWeek);
      if (!week) {
        ctx.hygiene.push(`${dept.tab}: week "${rawWeek}" is not a date and was skipped.`);
        continue;
      }
      if (previous && week <= previous) {
        ctx.hygiene.push(`${dept.tab}: week ending ${rawWeek} is out of order (after ${shortUkDate(previous)}). Possible typo.`);
      }
      previous = week;
      rows.push({ week, cells });
    }

    const recent = rows.slice(-13);
    const latestWeek = rows.at(-1)?.week ?? null;
    if (latestWeek && daysBetween(latestWeek, ctx.today) > 10) {
      ctx.hygiene.push(`${dept.tab}: latest week is ${shortUkDate(latestWeek)}. The sheet may not be up to date.`);
    }

    const missing: string[] = [];
    const metricRows = dept.metrics.flatMap((def) => {
      const idx = header.findIndex((h) => def.header.test((h ?? "").trim()));
      if (idx < 0) {
        ctx.hygiene.push(`${dept.tab}: no column for ${def.label}.`);
        return [];
      }
      const values = rows.map((r) => parseCell(r.cells[idx]));
      for (const r of recent) {
        const raw = (r.cells[idx] ?? "").trim();
        if (raw && parseCell(raw) === null) {
          ctx.hygiene.push(`${dept.tab}: "${raw}" in ${def.label} (week ending ${shortUkDate(r.week)}) is not a number.`);
        }
      }
      if (values.at(-1) === null) missing.push(def.label);
      return [metricRow(def, values)];
    });

    const events =
      eventCol < 0
        ? []
        : rows
            .slice(-4)
            .map((r) => ({ week: r.week, marker: (r.cells[eventCol] ?? "").trim() }))
            .filter((e) => e.marker);

    return { key: dept.key, title: dept.title, latestWeek, rows: metricRows, events, missing };
  });
}

// ---- Step: risks --------------------------------------------------------

type RiskRow = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  column_values: (ColumnValue & { linked_item_ids?: string[] })[];
  updates: { text_body: string | null; created_at: string; creator: { name: string } | null }[];
};

type RiskPull = { risks: Risk[]; comments: Map<string, { at: string; author: string | null; text: string }[]> };

async function risksFor(board: RiskBoard, ctx: Ctx): Promise<RiskPull> {
  const c = board.col;
  const fields = `id name created_at updated_at
    column_values(ids: ["${Object.values(c).join('", "')}"]) {
      id text
      ... on BoardRelationValue { linked_item_ids display_value }
    }
    updates(limit: 5) { text_body created_at creator { name } }`;
  const data = await mondayQuery<{
    boards: { groups: { id: string; items_page: { cursor: string | null; items: RiskRow[] } }[] }[];
  }>(
    `query { boards(ids: [${board.id}]) { groups(ids: [${groupList(board.riskGroups)}]) {
      id items_page(limit: 100) { cursor items { ${fields} } }
    } } }`,
  );

  // Status changes last week, for the UPDATED marker.
  const statusChanged = new Set<string>();
  for (const log of await activityLogs(board.id, ctx.windowFrom, ctx.now, [c.progress])) {
    // Single changes carry pulse_id, bulk edits carry pulse_ids.
    const d = logData<{ pulse_id?: number; pulse_ids?: number[] }>(log);
    for (const id of [d?.pulse_id, ...(d?.pulse_ids ?? [])]) if (id) statusChanged.add(String(id));
  }

  const risks: Risk[] = [];
  const comments: RiskPull["comments"] = new Map();
  let templates = 0;
  let unlinked = 0;
  let noImpact = 0;

  for (const group of data.boards[0].groups) {
    for (const r of await mondayAllItems(group.items_page, fields, 100)) {
      if (isTemplate(r.name)) {
        templates++;
        continue;
      }
      const progress = col(r.column_values, c.progress) ?? "No status";
      if (isCompleted(progress)) continue;

      const link = r.column_values.find((v) => v.id === c.consultants);
      const consultantId = link?.linked_item_ids?.[0] ?? null;
      if (!consultantId) unlinked++;
      const impact = col(r.column_values, c.impact);
      if (!impact) noImpact++;

      const labels = (col(r.column_values, c.labels) ?? "")
        .split(",")
        .map((l) => l.trim())
        .filter(Boolean);
      const createdOn = ukDate(new Date(r.created_at));
      const ageDays = daysBetween(createdOn, ctx.today);
      const recent = r.updates.filter((u) => new Date(u.created_at) >= ctx.windowFrom && u.text_body?.trim());
      const facilitator = col(r.column_values, c.facilitator);

      const base = { name: r.name, labels, progress, ageDays, facilitator };
      risks.push({
        id: r.id,
        board: board.key,
        url: mondayItemUrl(board.id, r.id),
        name: r.name,
        client: clientOf(col(r.column_values, c.consultants), r.name),
        consultantId,
        createdOn,
        updatedAt: r.updated_at,
        ageDays,
        impact,
        progress,
        facilitator,
        owner: firstName(col(r.column_values, c.owner)),
        labels,
        deadline: col(r.column_values, c.deadline)?.slice(0, 10) ?? null,
        markers: riskMarkers({
          createdOn,
          updatedAt: r.updated_at,
          today: ctx.today,
          windowFrom: ukDate(ctx.windowFrom),
          statusChangedInWindow: statusChanged.has(r.id),
          commentedInWindow: recent.length > 0,
        }),
        sltReasons: sltReasons(base),
        churn: isChurnRisk(labels, r.name),
        lastCommentAt: r.updates[0]?.created_at ?? null,
        latestUpdate: null,
        multiDepartment: null,
        stakeholder: defaultStakeholder(base),
      });
      comments.set(
        r.id,
        recent.slice(0, COMMENTS_PER_RISK).map((u) => ({
          at: ukDate(new Date(u.created_at)),
          author: u.creator?.name ?? null,
          text: (u.text_body ?? "").trim().slice(0, COMMENT_CHARS),
        })),
      );
    }
  }

  const where = board.key === "performance" ? "Performance risk groups" : "Client Services risk group";
  if (templates) ctx.hygiene.push(`${where}: ${templates} template item${templates === 1 ? "" : "s"} left in the group.`);
  if (unlinked) ctx.hygiene.push(`${where}: ${unlinked} risk${unlinked === 1 ? "" : "s"} not linked to the Consultants board, so duplicates cannot be bundled.`);
  if (noImpact) ctx.hygiene.push(`${where}: ${noImpact} risk${noImpact === 1 ? "" : "s"} with no impact assessment.`);
  return { risks, comments };
}

// ---- Step: onboarding ---------------------------------------------------

type OnboardingRow = {
  id: string;
  name: string;
  updated_at: string;
  group: { id: string };
  column_values: ColumnValue[];
};

async function onboarding(ctx: Ctx): Promise<{ summary: OnboardingSummary; blockers: Blocker[] }> {
  const c = ONBOARDING.col;
  const fields = `id name updated_at group { id }
    column_values(ids: ["${Object.values(c).join('", "')}"]) {
      id text
      ... on BoardRelationValue { display_value }
      ... on MirrorValue { display_value }
    }`;
  const data = await mondayQuery<{
    boards: { groups: { id: string; items_page: { cursor: string | null; items: OnboardingRow[] } }[] }[];
  }>(
    `query { boards(ids: [${ONBOARDING_BOARD}]) { groups(ids: [${groupList(ONBOARDING.include.map((g) => g.id))}]) {
      id items_page(limit: 200) { cursor items { ${fields} } }
    } } }`,
  );

  const summary: OnboardingSummary = { groups: [], total: 0, completedLastWeek: [], churn: [] };
  const blockers: Blocker[] = [];
  let stalePaused = 0;

  for (const def of ONBOARDING.include) {
    const group = data.boards[0].groups.find((g) => g.id === def.id);
    const rows = group ? await mondayAllItems(group.items_page, fields, 200) : [];
    const live = rows.filter(
      (r) => !isTemplate(r.name) && !ONBOARDING.excludedStatuses.has(col(r.column_values, c.status) ?? ""),
    );
    const flagged: string[] = [];
    for (const r of live) {
      const status = col(r.column_values, c.status) ?? "No status";
      const url = mondayItemUrl(ONBOARDING_BOARD, r.id);
      if (ONBOARDING.churnStatuses.has(status)) {
        summary.churn.push({ id: r.id, name: r.name, status, source: "onboarding", url });
        flagged.push(`${r.name} (${status})`);
      }
      if (ONBOARDING.blockerStatuses.has(status)) {
        blockers.push({
          id: r.id,
          kind: "onboarding",
          client: clientOf(col(r.column_values, c.consultants), r.name),
          title: r.name,
          status,
          deadline: null,
          owner: firstName(col(r.column_values, c.accountManager)),
          reason: `Onboarding is ${status}.`,
          url,
        });
      }
      if (status === "Paused" && daysBetween(r.updated_at.slice(0, 10), ctx.today) > 180) stalePaused++;
    }
    summary.groups.push({ id: def.id, title: def.title, count: live.length, flagged });
    summary.total += live.length;
  }
  if (stalePaused) {
    ctx.hygiene.push(`Onboarding: ${stalePaused} paused client${stalePaused === 1 ? "" : "s"} not updated for over six months.`);
  }

  // Completed last week: Onboarding Complete date in the window, or moved
  // into Completed - New Clients in the window. Deduped by item.
  const from = ukDate(ctx.windowFrom);
  const done = new Map<string, string>();
  const dated = await mondayQuery<{ boards: { items_page: { cursor: string | null; items: OnboardingRow[] } }[] }>(
    `query { boards(ids: [${ONBOARDING_BOARD}]) {
      items_page(limit: 200, query_params: { rules: [{ column_id: "${c.completedOn}", compare_value: ["EXACT", "${from}"], operator: greater_than_or_equals }] }) {
        cursor items { ${fields} }
      }
    } }`,
  );
  for (const r of await mondayAllItems(dated.boards[0].items_page, fields, 200)) {
    const on = col(r.column_values, c.completedOn)?.slice(0, 10);
    if (on && on >= from && on <= ctx.today && !isTemplate(r.name) && r.group.id !== ONBOARDING.templateGroup) {
      done.set(r.id, r.name);
    }
  }
  for (const log of await activityLogs(ONBOARDING_BOARD, ctx.windowFrom, ctx.now)) {
    if (log.event !== "move_pulse_from_group") continue;
    const d = logData<{ dest_group?: { id?: string }; pulse?: { id?: number; name?: string } }>(log);
    if (d?.dest_group?.id !== ONBOARDING.completedGroup || !d.pulse?.id) continue;
    const name = d.pulse.name ?? "Unnamed";
    if (!isTemplate(name)) done.set(String(d.pulse.id), name);
  }
  summary.completedLastWeek = [...done].map(([id, name]) => ({ id, name }));

  return { summary, blockers };
}

// ---- Step: task blockers ------------------------------------------------

type TaskRow = { id: string; name: string; group: { id: string }; column_values: ColumnValue[] };

// Waiting on Development, On Hold or Waiting On Client, past deadline.
async function taskBlockers(board: RiskBoard, ctx: Ctx): Promise<Blocker[]> {
  const c = board.col;
  const fields = `id name group { id }
    column_values(ids: ["${c.progress}", "${c.deadline}", "${c.owner}", "${c.consultants}"]) {
      id text
      ... on BoardRelationValue { display_value }
    }`;
  const data = await mondayQuery<{ boards: { items_page: { cursor: string | null; items: TaskRow[] } }[] }>(
    `query { boards(ids: [${board.id}]) {
      items_page(limit: 500, query_params: { rules: [{ column_id: "${c.progress}", compare_value: [${board.blockedLabels.join(", ")}], operator: any_of }] }) {
        cursor items { ${fields} }
      }
    } }`,
  );
  const skip = new Set<string>([...board.closedGroups, ...board.riskGroups]);
  return (await mondayAllItems(data.boards[0].items_page, fields))
    .filter((r) => !skip.has(r.group.id) && !isTemplate(r.name))
    .flatMap((r): Blocker[] => {
      const deadline = col(r.column_values, c.deadline)?.slice(0, 10) ?? null;
      if (!deadline || deadline >= ctx.today) return [];
      const status = col(r.column_values, c.progress) ?? "No status";
      return [
        {
          id: r.id,
          kind: "task",
          client: clientOf(col(r.column_values, c.consultants), r.name),
          title: r.name,
          status,
          deadline,
          owner: firstName(col(r.column_values, c.owner)),
          reason: `${status}, deadline ${shortUkDate(deadline)} has passed.`,
          url: mondayItemUrl(board.id, r.id),
        },
      ];
    });
}

// ---- Step: week ahead ---------------------------------------------------

type Subitem = {
  id: string;
  name: string;
  parent_item: { id: string; name: string; group: { id: string } } | null;
  column_values: ColumnValue[];
};

async function weekAhead(ctx: Ctx, riskClients: Set<string>): Promise<WeekAheadItem[]> {
  const out: WeekAheadItem[] = [];
  for (const def of WEEK_AHEAD) {
    const fields = `id name parent_item { id name group { id } }
      column_values(ids: ["${def.col.date}", "${def.col.status}", "${def.col.people}"]) { id text }`;
    const data = await mondayQuery<{ boards: { items_page: { cursor: string | null; items: Subitem[] } }[] }>(
      `query { boards(ids: [${def.subitemBoard}]) {
        items_page(limit: 500, query_params: { rules: [{ column_id: "${def.col.date}", compare_value: ["${ctx.weekOf}", "${ctx.weekAheadTo}"], operator: between }] }) {
          cursor items { ${fields} }
        }
      } }`,
    );
    for (const s of await mondayAllItems(data.boards[0].items_page, fields)) {
      if (!s.parent_item || def.ignoredParentGroups.has(s.parent_item.group.id) || isTemplate(s.parent_item.name)) continue;
      const date = col(s.column_values, def.col.date)?.slice(0, 10);
      if (!date || date < ctx.weekOf || date > ctx.weekAheadTo) continue;
      const status = col(s.column_values, def.col.status);
      if (status && /^(n\/?a|paused)$/i.test(status)) continue;
      const client = s.parent_item.name.split(" - ")[0].trim();
      const key = norm(client);
      out.push({
        team: def.team,
        id: s.id,
        client,
        task: s.name,
        date,
        owner: firstName(col(s.column_values, def.col.people)),
        status,
        riskClient: key.length >= 4 && [...riskClients].some((r) => r.includes(key) || key.includes(r)),
        url: mondayItemUrl(def.parentBoard, s.parent_item.id),
      });
    }
  }
  return out.sort((a, z) => a.date.localeCompare(z.date) || a.client.localeCompare(z.client));
}

// ---- Previous week ------------------------------------------------------

async function previousWeek(weekOf: string): Promise<{ snapshot: string[]; risks: Risk[] } | null> {
  const { data, error } = await supabaseAdmin()
    .from("signals")
    .select("snapshot:payload->riskSnapshot, risks:payload->risks")
    .eq("type", "slt_update.overview")
    .lt("payload->>weekOf", weekOf)
    .not("payload->riskSnapshot", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as { snapshot: string[] | null; risks: Risk[] | null };
  return row.snapshot ? { snapshot: row.snapshot, risks: row.risks ?? [] } : null;
}

// ---- Run ----------------------------------------------------------------

export async function runSltUpdateBriefing(
  opts: { now?: Date; trigger?: SltOverview["trigger"]; appUrl?: string | null } = {},
): Promise<BriefingResult<SltOverview>> {
  const now = opts.now ?? new Date();
  const today = ukDate(now);
  const weekOf = mondayOf(today);
  const ctx: Ctx = {
    now,
    today,
    weekOf,
    windowFrom: ukMidnightUtc(addDays(weekOf, -7)),
    weekAheadTo: addDays(weekOf, 6),
    hygiene: [],
  };
  const errors: string[] = [];
  const step = stepRunner(errors);

  const [depts, riskPulls, onboard, taskBlocks] = await Promise.all([
    step("Department performance", () => departments(ctx)),
    Promise.all(RISK_BOARDS.map((b) => step(`Risks (${b.key === "performance" ? "Performance" : "Client Services"})`, () => risksFor(b, ctx)))),
    step("Onboarding", () => onboarding(ctx)),
    Promise.all(RISK_BOARDS.map((b) => step(`Task blockers (${b.key === "performance" ? "Performance" : "Client Services"})`, () => taskBlockers(b, ctx)))),
  ]);

  // Risks are unavailable only if both boards failed.
  const pulls = riskPulls.filter((p): p is RiskPull => p !== null);
  const risks = pulls.length ? pulls.flatMap((p) => p.risks) : null;
  const comments = new Map(pulls.flatMap((p) => [...p.comments]));
  if (risks) {
    for (const r of risks) {
      if (r.churn && onboard) {
        onboard.summary.churn.push({ id: r.id, name: r.name, status: r.labels.join(", ") || r.progress, source: "risk", url: r.url });
      }
    }
  }

  const riskClients = new Set((risks ?? []).map((r) => norm(r.client)).filter((k) => k.length >= 4));
  const ahead = await step("Week ahead", () => weekAhead(ctx, riskClients));

  // Closed wins need every risk board, or a missing board reads as closures.
  const allRiskBoards = pulls.length === RISK_BOARDS.length;
  const previous = allRiskBoards ? await step("Previous week", () => previousWeek(weekOf)) : null;
  const snapshot = allRiskBoards && risks ? risks.map((r) => r.id) : null;
  const closedIds = snapshot ? closedSince(previous?.snapshot ?? null, snapshot) : null;
  const previousById = new Map((previous?.risks ?? []).map((r) => [r.id, r]));
  const closedRisks =
    closedIds?.map((id) => ({ id, name: previousById.get(id)?.name ?? "Unnamed risk", client: previousById.get(id)?.client ?? "" })) ??
    null;

  // Blockers: onboardings, tasks past deadline, risks due by Sunday.
  const riskBlockers: Blocker[] = (risks ?? [])
    .filter((r) => r.deadline && r.deadline <= ctx.weekAheadTo)
    .map((r) => ({
      id: r.id,
      kind: "risk",
      client: r.client,
      title: r.name,
      status: r.progress,
      deadline: r.deadline,
      owner: r.owner,
      reason: r.deadline! < today ? `Deadline ${shortUkDate(r.deadline!)} has passed.` : `Deadline ${shortUkDate(r.deadline!)} is this week.`,
      url: r.url,
    }));
  const blockerParts = [onboard?.blockers ?? null, ...taskBlocks, riskBlockers];
  const blockers = blockerParts.every((b) => b === null) ? null : blockerParts.flatMap((b) => b ?? []);

  const overview: SltOverview = {
    version: 1,
    weekOf,
    runAt: now.toISOString(),
    trigger: opts.trigger ?? "manual",
    window: { from: ctx.windowFrom.toISOString(), to: now.toISOString(), weekAheadFrom: weekOf, weekAheadTo: ctx.weekAheadTo },
    departments: depts,
    risks: risks?.sort((a, z) => z.ageDays - a.ageDays) ?? null,
    riskSnapshot: snapshot,
    closedRisks,
    onboarding: onboard?.summary ?? null,
    blockers,
    weekAhead: ahead,
    ai: null,
    aiError: null,
    hygiene: ctx.hygiene,
    errors,
  };

  // Judgement calls. Failure leaves the rule-based brief intact.
  try {
    const riskInput: RiskForAi[] = (risks ?? []).map((r) => ({ ...r, comments: comments.get(r.id) ?? [] }));
    overview.ai = await enrichWithClaude(overview, riskInput);
  } catch (err) {
    overview.aiError = err instanceof Error ? err.message : "The AI step failed.";
  }

  const failed = [depts, risks, onboard, blockers, ahead].every((s) => s === null);
  return { briefing: "slt_update", runDate: today, overview, items: failed ? [] : inboxItems(overview, opts.appUrl ?? null), failed };
}

// ---- Inbox cards --------------------------------------------------------

// Each blocker and each discussion ask becomes an Inbox card. Blockers
// are keyed on the monday item, so a repeat bumps the open card. Asks are
// keyed on the week and the item they relate to, so a same-week re-run
// bumps the card rather than adding another.
function inboxItems(o: SltOverview, appUrl: string | null): BriefingItem[] {
  const briefLink = appUrl ? `${appUrl}/slt?week=${o.weekOf}` : `/slt?week=${o.weekOf}`;
  const items: BriefingItem[] = [];

  for (const b of o.blockers ?? []) {
    if (b.kind === "task" && b.deadline && daysBetween(b.deadline, o.weekOf) > TASK_CARD_MAX_DAYS_OVERDUE) continue;
    items.push({
      key: `slt_update:blocker:${b.id}`,
      state: `${b.status}|${b.deadline ?? ""}`,
      kind: "blocker",
      severity: "high",
      title: `SLT blocker: ${b.client} · ${b.title}`,
      body: [b.reason, b.owner ? `Owner: ${b.owner}.` : null, `SLT brief: ${briefLink}`].filter(Boolean).join("\n"),
      teamMember: b.owner,
      client: b.client,
      url: b.url,
      urgent: false,
      payload: { itemId: b.id, blockerKind: b.kind, status: b.status, deadline: b.deadline, weekOf: o.weekOf },
    });
  }

  const urlById = new Map<string, string>();
  for (const r of o.risks ?? []) urlById.set(r.id, r.url);
  for (const b of o.blockers ?? []) urlById.set(b.id, b.url);
  for (const c of o.onboarding?.churn ?? []) urlById.set(c.id, c.url);

  (o.ai?.discussionAsks ?? []).forEach((a, i) => {
    const related = a.relatedItemIds[0] ?? null;
    items.push({
      key: `slt_update:ask:${o.weekOf}:${related ?? `n${i + 1}`}`,
      state: o.weekOf,
      kind: "ask",
      severity: "medium",
      title: `SLT ask: ${a.ask}`,
      body: `Discussion ask for the SLT meeting, week of ${shortUkDate(o.weekOf)}.\nSLT brief: ${briefLink}`,
      teamMember: null,
      client: null,
      url: related ? (urlById.get(related) ?? null) : null,
      urgent: false,
      payload: { weekOf: o.weekOf, relatedItemIds: a.relatedItemIds },
    });
  });
  return items;
}
