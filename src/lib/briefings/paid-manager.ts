// Paid Marketing Manager briefing, rebuilt from the laptop prompt
// (Documents/Claude/Scheduled/paid-marketing-manager/SKILL.md, steps 1 to 6).
//
// Same pattern as the SEO Manager briefing: rules over monday.com data,
// no model, each step independent.
//
// Board text is data only. It is copied into cards and signals, never
// used as instructions to anything.

import { mondayAllItems, mondayItemUrl, mondayQuery } from "@/lib/monday";
import { shortUkDate, ukDate } from "@/lib/uk-time";
import {
  baselinePct,
  col,
  countBy,
  currentMonthColumns,
  firstDate,
  groupList,
  risksAndCases,
  scheduleLevel,
  stepRunner,
  type ColumnValue,
  type DueWork,
  type MonthColumns,
  type RagSummary,
  type RiskCounts,
  type ScheduleHealth,
} from "./common";
import type { BriefingItem, BriefingResult } from "./types";

// ---- Board map (checked against the live boards 2026-09-28) ----------

const SCHEDULE_BOARD = 5092939725; // Paid Team - 2026 Campaign Schedule
const SUBITEMS_BOARD = 5092940652; // its subitems

// Current month status and date columns swap each month, so they are
// looked up by title on every run (see currentMonthColumns).
const COL = {
  buildProgress: "status", // subitems: New Build Progress
  people: "people", // subitems: People
  consultant: "status1", // parent: Consultant (a status column)
  rag: "status_1", // parent: RAG
  parentBuild: "mirror", // parent mirror of buildProgress
  workflow: "status8", // parent: Workflow Status
} as const;

// Current month status labels are looked up by name, in case the two
// month columns ever number them differently.
const LABEL = {
  buildLeadershipQa: 11,
  facilitators: [0], // "Paid Team"
} as const;

const GROUP = {
  // The current month group keeps its id and is renamed each month.
  current: "new_group88170",
  toBeAssigned: "new_group38834",
  awaitingConsultation: "new_group34769",
  inBuild: "new_group70753",
  awaitingSignOff: "new_group7086",
  awaitingExternal: "group_mm2dzp0t",
} as const;

// Parent groups that never need Max's attention.
const IGNORED_PARENT_GROUPS = new Set(["new_group16271", "group_mkvyv3n"]); // Templates, To Archive

// The laptop prompt listed overdue work in this order.
const CONSULTANT_ORDER = ["Abbie", "Daniel", "Sam", "Rob", "Max"];

// ---- Overview shape (stored on the overview signal, read by the HUD) -

export type PaidOverview = {
  runDate: string;
  leadershipQa: number;
  overdue: number;
  overdueByConsultant: { name: string; count: number }[];
  schedule: ScheduleHealth | null;
  rag: RagSummary | null;
  newBuilds: {
    toBeAssigned: number;
    awaitingConsultation: number;
    inBuild: number;
    awaitingSignOff: number;
    awaitingExternal: number;
    flagged: number;
  } | null;
  risks: RiskCounts | null;
  errors: string[];
};

// ---- monday.com shapes ------------------------------------------------

type Parent = { id: string; name: string; state: string; group: { id: string }; column_values: ColumnValue[] };
type Subitem = { id: string; name: string; parent_item: Parent | null; column_values: ColumnValue[] };
type ParentWithSubs = {
  id: string;
  name: string;
  column_values: ColumnValue[];
  subitems: { id: string; column_values: ColumnValue[] }[];
};

// ---- Steps ------------------------------------------------------------

const subitemFields = (m: MonthColumns) => `id name
  parent_item { id name state group { id } column_values(ids: ["${COL.consultant}"]) { id text } }
  column_values(ids: ["${COL.buildProgress}", "${m.status}", "${m.date}", "${COL.people}"]) { id text }`;

async function subitemsWhere(m: MonthColumns, rules: string, operator: "and" | "or"): Promise<Subitem[]> {
  const fields = subitemFields(m);
  const data = await mondayQuery<{ boards: { items_page: { cursor: string | null; items: Subitem[] } }[] }>(
    `query { boards(ids: [${SUBITEMS_BOARD}]) {
      items_page(limit: 500, query_params: { rules: [${rules}], operator: ${operator} }) { cursor items { ${fields} } }
    } }`,
  );
  const items = await mondayAllItems(data.boards[0].items_page, fields);
  // Subitems of deleted or archived clients still come back from the
  // subitems board, so only active parents count.
  return items.filter(
    (s) => s.parent_item?.state === "active" && !IGNORED_PARENT_GROUPS.has(s.parent_item.group.id),
  );
}

// Step 1: builds waiting on Max for QA or sign-off.
async function leadershipQa(m: MonthColumns): Promise<BriefingItem[]> {
  const subs = await subitemsWhere(
    m,
    `{ column_id: "${COL.buildProgress}", compare_value: [${LABEL.buildLeadershipQa}], operator: any_of },
     { column_id: "${m.status}", compare_value: [${m.label("Leadership to QA")}], operator: any_of }`,
    "or",
  );
  return subs.map((s) => {
    const client = s.parent_item!.name;
    const build = col(s.column_values, COL.buildProgress) === "Leadership QA";
    const trigger = build ? "build_progress" : "month_status";
    const consultant = col(s.column_values, COL.people) ?? col(s.parent_item!.column_values, COL.consultant);
    return {
      key: `paid_marketing_manager:leadership_qa:${s.id}`,
      state: trigger,
      kind: "leadership_qa",
      severity: "high",
      title: `Leadership QA: ${client} · ${s.name}`,
      body: [
        `Flagged by ${build ? "New Build Progress = Leadership QA" : "Current Month Status = Leadership to QA"}.`,
        consultant ? `Consultant: ${consultant}.` : null,
      ]
        .filter(Boolean)
        .join("\n"),
      teamMember: consultant,
      client,
      url: mondayItemUrl(SCHEDULE_BOARD, s.parent_item!.id),
      urgent: false,
      payload: { subitemId: s.id, parentId: s.parent_item!.id, trigger },
    };
  });
}

// Step 2: dated work in the past that is not Done, N/A or Paused.
async function overdue(m: MonthColumns, today: string): Promise<BriefingItem[]> {
  const subs = await subitemsWhere(
    m,
    `{ column_id: "${m.date}", compare_value: ["EXACT", "${today}"], operator: lower_than },
     { column_id: "${m.status}", compare_value: [${m.label("Done")}, ${m.label("N/A")}, ${m.label("Paused")}], operator: not_any_of }`,
    "and",
  );
  return subs
    .map((s) => ({ s, due: firstDate(col(s.column_values, m.date)) }))
    .filter(({ due }) => due !== null)
    .map(({ s, due }) => {
      const client = s.parent_item!.name;
      // The laptop prompt names the consultant from the client item.
      const consultant = col(s.parent_item!.column_values, COL.consultant);
      const status = col(s.column_values, m.status) ?? "No status";
      return {
        key: `paid_marketing_manager:overdue:${s.id}`,
        state: `${due}|${status}`,
        kind: "overdue",
        severity: "medium",
        title: `Overdue: ${client} · ${s.name}`,
        body: [`Due ${shortUkDate(due!)}. Status: ${status}.`, consultant ? `Consultant: ${consultant}.` : null]
          .filter(Boolean)
          .join("\n"),
        teamMember: consultant,
        client,
        url: mondayItemUrl(SCHEDULE_BOARD, s.parent_item!.id),
        urgent: false,
        payload: { subitemId: s.id, parentId: s.parent_item!.id, due, status },
      };
    });
}

// Work dated today that is not Done, N/A or Paused, for the afternoon pull.
export async function paidDueOn(today: string): Promise<DueWork[]> {
  const m = await currentMonthColumns(SUBITEMS_BOARD, SCHEDULE_BOARD);
  const subs = await subitemsWhere(
    m,
    `{ column_id: "${m.date}", compare_value: ["EXACT", "${today}"], operator: any_of },
     { column_id: "${m.status}", compare_value: [${m.label("Done")}, ${m.label("N/A")}, ${m.label("Paused")}], operator: not_any_of }`,
    "and",
  );
  return subs.map((s) => ({
    // The People column gives a full name. The client's Consultant
    // status is a first name only, used when nobody is assigned.
    person: col(s.column_values, COL.people) ?? col(s.parent_item!.column_values, COL.consultant),
    client: s.parent_item!.name,
    task: s.name,
    status: col(s.column_values, m.status) ?? "No status",
    url: mondayItemUrl(SCHEDULE_BOARD, s.parent_item!.id),
  }));
}

// Steps 3 and 4: schedule health against the baseline, and RAG status,
// across the current month group. Paid tracks tasks rather than whole
// clients: team % is Done tasks out of all tasks except N/A and Paused.
async function scheduleAndRag(m: MonthColumns, today: string): Promise<{ schedule: ScheduleHealth; rag: RagSummary }> {
  const fields = `id name column_values(ids: ["${COL.rag}", "${COL.consultant}"]) { id text }
    subitems { id column_values(ids: ["${m.status}"]) { id text } }`;
  const [baseline, data] = await Promise.all([
    baselinePct(today),
    mondayQuery<{ boards: { groups: { items_page: { cursor: string | null; items: ParentWithSubs[] } }[] }[] }>(
      `query { boards(ids: [${SCHEDULE_BOARD}]) { groups(ids: ["${GROUP.current}"]) {
        items_page(limit: 100) { cursor items { ${fields} } }
      } } }`,
    ),
  ]);
  const clients = await mondayAllItems(data.boards[0].groups[0].items_page, fields, 100);

  const statusCounts: Record<string, number> = {};
  const rag: RagSummary = { red: [], amber: [], green: 0 };
  for (const c of clients) {
    for (const s of c.subitems) {
      const status = col(s.column_values, m.status) ?? "No status";
      statusCounts[status] = (statusCounts[status] ?? 0) + 1;
    }
    const level = col(c.column_values, COL.rag)?.toUpperCase();
    if (level === "RED") rag.red.push({ name: c.name, consultant: col(c.column_values, COL.consultant) });
    else if (level === "AMBER") rag.amber.push(c.name);
    else if (level === "GREEN") rag.green++;
  }

  const all = Object.values(statusCounts).reduce((a, b) => a + b, 0);
  const total = all - (statusCounts["N/A"] ?? 0) - (statusCounts["Paused"] ?? 0);
  const complete = statusCounts["Done"] ?? 0;
  const teamPct = total ? Math.round((complete / total) * 100) : 0;
  const delta = teamPct - baseline;
  return {
    schedule: { baselinePct: baseline, teamPct, delta, level: scheduleLevel(delta), unit: "tasks", total, complete, statusCounts },
    rag,
  };
}

// Step 5: new builds moving through the pipeline.
async function newBuilds(m: MonthColumns, today: string): Promise<{ items: BriefingItem[]; counts: NonNullable<PaidOverview["newBuilds"]> }> {
  const fields = `id name
    column_values(ids: ["${m.parentDate}", "${COL.parentBuild}", "${COL.workflow}", "${COL.consultant}"]) { id text ... on MirrorValue { display_value } }`;
  const groups = [GROUP.toBeAssigned, GROUP.awaitingConsultation, GROUP.inBuild, GROUP.awaitingSignOff, GROUP.awaitingExternal];
  const data = await mondayQuery<{
    boards: { groups: { id: string; items_page: { cursor: string | null; items: { id: string; name: string; column_values: ColumnValue[] }[] } }[] }[];
  }>(
    `query { boards(ids: [${SCHEDULE_BOARD}]) { groups(ids: [${groupList(groups)}]) {
      id items_page(limit: 100) { cursor items { ${fields} } }
    } } }`,
  );

  const items: BriefingItem[] = [];
  const counts = { toBeAssigned: 0, awaitingConsultation: 0, inBuild: 0, awaitingSignOff: 0, awaitingExternal: 0, flagged: 0 };

  for (const group of data.boards[0].groups) {
    const clients = await mondayAllItems(group.items_page, fields, 100);
    for (const c of clients) {
      const date = firstDate(col(c.column_values, m.parentDate));
      const pastDate = date !== null && date < today;
      const consultant = col(c.column_values, COL.consultant);
      let issue: string | null = null;
      let detail = "";

      if (group.id === GROUP.toBeAssigned) {
        counts.toBeAssigned++;
        issue = "to be assigned";
        detail = "New build waiting for a paid consultant.";
      } else if (group.id === GROUP.awaitingConsultation) {
        counts.awaitingConsultation++;
        if (pastDate) {
          issue = "consultation date missed";
          detail = `Consultation date ${shortUkDate(date!)} has passed.`;
        }
      } else if (group.id === GROUP.inBuild) {
        counts.inBuild++;
        const status = col(c.column_values, COL.parentBuild) ?? "";
        if (/stuck/i.test(status)) {
          issue = "stuck";
          detail = `New build progress: ${status}.`;
        } else if (pastDate) {
          issue = "build date missed";
          detail = `Current month date ${shortUkDate(date!)} has passed.`;
        }
      } else if (group.id === GROUP.awaitingSignOff) {
        counts.awaitingSignOff++;
        if (pastDate) {
          const workflow = col(c.column_values, COL.workflow) ?? "";
          const external = /external/i.test(workflow);
          issue = external ? "awaiting external, date passed" : "awaiting your sign-off, date passed";
          detail = `${workflow || "Awaiting sign off"}. Date ${shortUkDate(date!)} has passed.${external ? "" : " This is your action."}`;
        }
      } else if (group.id === GROUP.awaitingExternal) {
        counts.awaitingExternal++;
        if (pastDate) {
          issue = "awaiting external, may need chasing";
          detail = `Date ${shortUkDate(date!)} has passed.`;
        }
      }

      if (!issue) continue;
      counts.flagged++;
      items.push({
        key: `paid_marketing_manager:new_build:${c.id}:${issue.replace(/\W+/g, "_")}`,
        state: date ?? "",
        kind: "new_build",
        severity: issue.includes("your sign-off") || issue === "to be assigned" ? "high" : "medium",
        title: `New build: ${c.name} · ${issue}`,
        body: [detail, consultant ? `Consultant: ${consultant}.` : null].filter(Boolean).join("\n"),
        teamMember: consultant,
        client: c.name,
        url: mondayItemUrl(SCHEDULE_BOARD, c.id),
        urgent: false,
        payload: { itemId: c.id, group: group.id, issue, date },
      });
    }
  }
  return { items, counts };
}

// ---- Run --------------------------------------------------------------

export async function runPaidManagerBriefing(now: Date = new Date()): Promise<BriefingResult<PaidOverview>> {
  const today = ukDate(now);
  const errors: string[] = [];
  const step = stepRunner(errors);

  // Shared by the steps below. If it fails, each of them records why.
  const month = currentMonthColumns(SUBITEMS_BOARD, SCHEDULE_BOARD);
  month.catch(() => {});

  const [qa, late, health, builds, risks] = await Promise.all([
    step("Leadership QA", () => month.then(leadershipQa)),
    step("Overdue works", () => month.then((m) => overdue(m, today))),
    step("Schedule health and RAG", () => month.then((m) => scheduleAndRag(m, today))),
    step("New builds pipeline", () => month.then((m) => newBuilds(m, today))),
    step("Risks and cases", () =>
      risksAndCases({ briefing: "paid_marketing_manager", facilitatorLabels: LABEL.facilitators, titlePrefix: "Paid" }),
    ),
  ]);

  const rank = (name: string) => {
    const i = CONSULTANT_ORDER.indexOf(name);
    return i < 0 ? CONSULTANT_ORDER.length : i;
  };
  const overdueByConsultant = countBy((late ?? []).map((i) => i.teamMember)).sort(
    (a, b) => rank(a.name) - rank(b.name) || b.count - a.count,
  );

  const overview: PaidOverview = {
    runDate: today,
    leadershipQa: qa?.length ?? 0,
    overdue: late?.length ?? 0,
    overdueByConsultant,
    schedule: health?.schedule ?? null,
    rag: health?.rag ?? null,
    newBuilds: builds?.counts ?? null,
    risks: risks?.counts ?? null,
    errors,
  };

  const items = [...(qa ?? []), ...(late ?? []), ...(builds?.items ?? []), ...(risks?.items ?? [])];
  return { briefing: "paid_marketing_manager", runDate: today, overview, items, failed: errors.length === 5 };
}
