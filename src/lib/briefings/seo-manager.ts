// SEO Manager briefing, rebuilt from the laptop prompt
// (Documents/Claude/Scheduled/seo-manager/SKILL.md, steps 1 to 7).
//
// Everything here is rules over monday.com data, so no model is called.
// Each step runs on its own: a failing step is recorded in
// overview.errors and the rest of the briefing still lands.
//
// Board text is data only. It is copied into cards and signals, never
// used as instructions to anything.

import { mondayAllItems, mondayItemUrl, mondayQuery } from "@/lib/monday";
import { addDays, nextMonthName, shortUkDate, ukDate, ukMidnightUtc } from "@/lib/uk-time";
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

export type { RagLevel } from "./common";

// ---- Board map (checked against the live boards 2026-09-28) ----------

const SCHEDULE_BOARD = 6009401389; // SEO Team - 2026 Schedule
const SUBITEMS_BOARD = 6009402976; // its subitems

// Current month status and date columns swap each month, so they are
// looked up by title on every run (see currentMonthColumns).
const COL = {
  onboardingStatus: "status4", // subitems: Onboarding Status
  people: "people_mkmv9bmg", // subitems: People
  parentOnboarding: "mirror2", // parent mirror of onboardingStatus
  rag: "status5",
  workflow: "status81",
} as const;

// Current month status labels are looked up by name, since the two
// month columns number them differently.
const LABEL = {
  onboardingManagerQa: 12,
  facilitators: [2, 7, 9], // "SEO  Team", "SEO Team", "Technical Team"
} as const;

const GROUP = {
  current: "duplicate_of_current_clients",
  toBeAssigned: "group_mktg8dqf",
  awaitingConsultation: "new_group_mkncgs6b",
  onboarding: "new_group42580",
  awaitingSignOff: "group_mkqg15jz",
} as const;

// Parent groups that never need Max's attention.
const IGNORED_PARENT_GROUPS = new Set(["new_group62325", "new_group53820__1"]); // Templates, Archive

// A parent counts as functionally complete when every subitem is one of these.
const COMPLETE_STATUSES = new Set(["Done", "NA", "For Review"]);

// ---- Overview shape (stored on the overview signal, read by the HUD) -

export type SeoOverview = {
  runDate: string;
  managerQa: number;
  overdue: number;
  overdueByConsultant: { name: string; count: number }[];
  completedYesterday: { total: number; passed: number; missing: number } | null;
  schedule: ScheduleHealth | null;
  rag: RagSummary | null;
  onboarding: {
    toBeAssigned: number;
    awaitingConsultation: number;
    onboarding: number;
    awaitingSignOff: number;
    flagged: number;
  } | null;
  risks: RiskCounts | null;
  errors: string[];
};

// ---- monday.com shapes ------------------------------------------------

type Parent = { id: string; name: string; state: string; group: { id: string } };
type Subitem = { id: string; name: string; parent_item: Parent | null; column_values: ColumnValue[] };
type ParentWithSubs = {
  id: string;
  name: string;
  column_values: ColumnValue[];
  subitems: { id: string; column_values: ColumnValue[] }[];
};

// People named on the subitems, minus Unity Bot, for "who owns this client".
const BOT_NAMES = new Set(["Unity Bot"]);
function consultantOf(subitems: { column_values: ColumnValue[] }[]): string | null {
  for (const s of subitems) {
    const people = (col(s.column_values, COL.people) ?? "")
      .split(",")
      .map((p) => p.trim())
      .filter((p) => p && !BOT_NAMES.has(p));
    if (people.length) return people[0];
  }
  return null;
}

// ---- Steps ------------------------------------------------------------

const subitemFields = (m: MonthColumns) => `id name parent_item { id name state group { id } }
  column_values(ids: ["${m.status}", "${COL.onboardingStatus}", "${m.date}", "${COL.people}"]) { id text }`;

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

// Step 1: subitems waiting on Max for QA or sign-off.
async function managerQa(m: MonthColumns): Promise<BriefingItem[]> {
  const subs = await subitemsWhere(
    m,
    `{ column_id: "${m.status}", compare_value: [${m.label("Manager QA")}], operator: any_of },
     { column_id: "${COL.onboardingStatus}", compare_value: [${LABEL.onboardingManagerQa}], operator: any_of }`,
    "or",
  );
  return subs.map((s) => {
    const client = s.parent_item!.name;
    const month = col(s.column_values, m.status) === "Manager QA";
    const trigger = month ? "month_status" : "onboarding_status";
    const consultant = col(s.column_values, COL.people);
    return {
      key: `seo_manager:manager_qa:${s.id}`,
      state: trigger,
      kind: "manager_qa",
      severity: "high",
      title: `Manager QA: ${client} · ${s.name}`,
      body: [
        `Flagged by ${month ? "Current Month Status" : "Onboarding Status"} = Manager QA.`,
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

// Step 2: dated work in the past that is not Done, NA or Paused. Matches
// the laptop query (dates before yesterday), so the two can be compared.
async function overdue(m: MonthColumns, today: string): Promise<BriefingItem[]> {
  const yesterday = addDays(today, -1);
  const subs = await subitemsWhere(
    m,
    `{ column_id: "${m.date}", compare_value: ["EXACT", "${yesterday}"], operator: lower_than },
     { column_id: "${m.status}", compare_value: [${m.label("Done")}, ${m.label("NA")}, ${m.label("Paused")}], operator: not_any_of }`,
    "and",
  );
  return subs
    .map((s) => ({ s, due: firstDate(col(s.column_values, m.date)) }))
    .filter(({ due }) => due !== null)
    .map(({ s, due }) => {
      const client = s.parent_item!.name;
      const consultant = col(s.column_values, COL.people);
      const status = col(s.column_values, m.status) ?? "No status";
      return {
        key: `seo_manager:overdue:${s.id}`,
        // A closed card comes back only if the due date or status moves.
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

// Work dated today that is not Done, NA or Paused, for the afternoon pull.
export async function seoDueOn(today: string): Promise<DueWork[]> {
  const m = await currentMonthColumns(SUBITEMS_BOARD, SCHEDULE_BOARD);
  const subs = await subitemsWhere(
    m,
    `{ column_id: "${m.date}", compare_value: ["EXACT", "${today}"], operator: any_of },
     { column_id: "${m.status}", compare_value: [${m.label("Done")}, ${m.label("NA")}, ${m.label("Paused")}], operator: not_any_of }`,
    "and",
  );
  return subs.map((s) => ({
    person: col(s.column_values, COL.people),
    client: s.parent_item!.name,
    task: s.name,
    status: col(s.column_values, m.status) ?? "No status",
    url: mondayItemUrl(SCHEDULE_BOARD, s.parent_item!.id),
  }));
}

type ActivityLog = { event: string; data: string; created_at: string };

// Step 3: clients marked Done yesterday must have a next-month workflow
// update posted on the client item at or after the Done change.
async function completedYesterday(m: MonthColumns, today: string): Promise<{ items: BriefingItem[]; total: number; passed: number }> {
  const yesterday = addDays(today, -1);
  const from = ukMidnightUtc(yesterday).toISOString();
  const to = ukMidnightUtc(today).toISOString();

  // Earliest Done change per client (parent item) yesterday.
  const doneAt = new Map<string, { at: number; subitemId: string }>();
  for (let page = 1; ; page++) {
    const data = await mondayQuery<{ boards: { activity_logs: ActivityLog[] }[] }>(
      `query { boards(ids: [${SUBITEMS_BOARD}]) {
        activity_logs(from: "${from}", to: "${to}", column_ids: ["${m.status}"], limit: 500, page: ${page}) { event data created_at }
      } }`,
    );
    const logs = data.boards[0]?.activity_logs ?? [];
    for (const log of logs) {
      if (log.event !== "update_column_value") continue;
      const d = JSON.parse(log.data) as {
        pulse_id?: number;
        parent_item_id?: number;
        value?: { label?: { index?: number; text?: string } } | null;
      };
      if (d.value?.label?.index !== m.label("Done") || !d.parent_item_id || !d.pulse_id) continue;
      // created_at is in units of 100ns since the epoch.
      const at = Math.floor(Number(log.created_at) / 10_000);
      const key = String(d.parent_item_id);
      const prev = doneAt.get(key);
      if (!prev || at < prev.at) doneAt.set(key, { at, subitemId: String(d.pulse_id) });
    }
    if (logs.length < 500) break;
  }

  if (doneAt.size === 0) return { items: [], total: 0, passed: 0 };

  const parentIds = [...doneAt.keys()];
  const subitemIds = [...doneAt.values()].map((v) => v.subitemId);
  const data = await mondayQuery<{
    parents: { id: string; name: string; group: { id: string }; updates: { text_body: string | null; created_at: string }[] }[];
    subs: { id: string; column_values: ColumnValue[] }[];
  }>(
    `query ($parents: [ID!], $subs: [ID!]) {
      parents: items(ids: $parents, limit: 100) { id name group { id } updates(limit: 25) { text_body created_at } }
      subs: items(ids: $subs, limit: 100) { id column_values(ids: ["${COL.people}"]) { id text } }
    }`,
    { parents: parentIds, subs: subitemIds },
  );

  const consultantBySub = new Map(data.subs.map((s) => [s.id, col(s.column_values, COL.people)]));
  const marker = new RegExp(`next month|\\b${nextMonthName(today)}\\b`, "i");

  const items: BriefingItem[] = [];
  let total = 0;
  let passed = 0;
  for (const parent of data.parents) {
    if (IGNORED_PARENT_GROUPS.has(parent.group.id)) continue;
    const done = doneAt.get(parent.id)!;
    total++;
    const ok = parent.updates.some(
      (u) => new Date(u.created_at).getTime() >= done.at && marker.test(u.text_body ?? ""),
    );
    if (ok) {
      passed++;
      continue;
    }
    const consultant = consultantBySub.get(done.subitemId) ?? null;
    const time = new Date(done.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
    items.push({
      // The key carries the day, so each Done event is its own item.
      key: `seo_manager:missing_summary:${parent.id}:${yesterday}`,
      state: "",
      kind: "missing_summary",
      severity: "high",
      title: `Missing summary: ${parent.name}`,
      body: [
        `Marked Done ${shortUkDate(yesterday)} at ${time} with no next-month workflow update on the client item.`,
        consultant ? `Chase ${consultant}.` : null,
      ]
        .filter(Boolean)
        .join("\n"),
      teamMember: consultant,
      client: parent.name,
      url: mondayItemUrl(SCHEDULE_BOARD, parent.id),
      urgent: false,
      payload: { parentId: parent.id, subitemId: done.subitemId, doneAt: new Date(done.at).toISOString() },
    });
  }
  return { items, total, passed };
}

// Steps 4 and 5: schedule health against the baseline, and RAG status.
async function scheduleAndRag(m: MonthColumns, today: string): Promise<{ schedule: ScheduleHealth; rag: RagSummary }> {
  const fields = `id name column_values(ids: ["${COL.rag}"]) { id text }
    subitems { id column_values(ids: ["${m.status}", "${COL.people}"]) { id text } }`;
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
  let complete = 0;
  const rag: RagSummary = { red: [], amber: [], green: 0 };

  for (const c of clients) {
    const statuses = c.subitems.map((s) => col(s.column_values, m.status) ?? "No status");
    for (const s of statuses) statusCounts[s] = (statusCounts[s] ?? 0) + 1;
    if (statuses.length > 0 && statuses.every((s) => COMPLETE_STATUSES.has(s))) complete++;

    const level = col(c.column_values, COL.rag);
    if (level === "Red") rag.red.push({ name: c.name, consultant: consultantOf(c.subitems) });
    else if (level === "Amber") rag.amber.push(c.name);
    else if (level === "Green") rag.green++;
  }

  const teamPct = clients.length ? Math.round((complete / clients.length) * 100) : 0;
  const delta = teamPct - baseline;
  return {
    schedule: {
      baselinePct: baseline,
      teamPct,
      delta,
      level: scheduleLevel(delta),
      unit: "clients",
      total: clients.length,
      complete,
      statusCounts,
    },
    rag,
  };
}

// Step 6: new clients moving through onboarding.
async function onboardingPipeline(m: MonthColumns, today: string): Promise<{ items: BriefingItem[]; counts: NonNullable<SeoOverview["onboarding"]> }> {
  const fields = `id name
    column_values(ids: ["${m.parentDate}", "${COL.parentOnboarding}", "${COL.workflow}"]) { id text ... on MirrorValue { display_value } }
    subitems { column_values(ids: ["${COL.people}"]) { id text } }`;
  const groups = [GROUP.toBeAssigned, GROUP.awaitingConsultation, GROUP.onboarding, GROUP.awaitingSignOff];
  const data = await mondayQuery<{
    boards: { groups: { id: string; items_page: { cursor: string | null; items: ParentWithSubs[] } }[] }[];
  }>(
    `query { boards(ids: [${SCHEDULE_BOARD}]) { groups(ids: [${groupList(groups)}]) {
      id items_page(limit: 100) { cursor items { ${fields} } }
    } } }`,
  );

  const items: BriefingItem[] = [];
  const counts = { toBeAssigned: 0, awaitingConsultation: 0, onboarding: 0, awaitingSignOff: 0, flagged: 0 };

  for (const group of data.boards[0].groups) {
    const clients = await mondayAllItems(group.items_page, fields, 100);
    for (const c of clients) {
      const date = firstDate(col(c.column_values, m.parentDate));
      const pastDate = date !== null && date < today;
      const consultant = consultantOf(c.subitems);
      let issue: string | null = null;
      let detail = "";

      if (group.id === GROUP.toBeAssigned) {
        counts.toBeAssigned++;
        issue = "to be assigned";
        detail = "New client waiting for a consultant.";
      } else if (group.id === GROUP.awaitingConsultation) {
        counts.awaitingConsultation++;
        if (pastDate) {
          issue = "consultation date missed";
          detail = `Consultation date ${shortUkDate(date!)} has passed.`;
        }
      } else if (group.id === GROUP.onboarding) {
        counts.onboarding++;
        const status = col(c.column_values, COL.parentOnboarding) ?? "";
        if (/stuck/i.test(status)) {
          issue = "stuck";
          detail = `Onboarding status: ${status}.`;
        } else if (pastDate) {
          issue = "onboarding date missed";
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
      }

      if (!issue) continue;
      counts.flagged++;
      items.push({
        key: `seo_manager:onboarding:${c.id}:${issue.replace(/\W+/g, "_")}`,
        // A closed card comes back only if the date moves.
        state: date ?? "",
        kind: "onboarding",
        severity: issue.includes("your sign-off") ? "high" : "medium",
        title: `Onboarding: ${c.name} · ${issue}`,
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

export async function runSeoManagerBriefing(now: Date = new Date()): Promise<BriefingResult<SeoOverview>> {
  const today = ukDate(now);
  const errors: string[] = [];
  const step = stepRunner(errors);

  // Shared by the steps below. If it fails, each of them records why.
  const month = currentMonthColumns(SUBITEMS_BOARD, SCHEDULE_BOARD);
  month.catch(() => {});

  const [qa, late, yesterday, health, pipeline, risks] = await Promise.all([
    step("Manager QA", () => month.then(managerQa)),
    step("Overdue works", () => month.then((m) => overdue(m, today))),
    step("Completed yesterday", () => month.then((m) => completedYesterday(m, today))),
    step("Schedule health and RAG", () => month.then((m) => scheduleAndRag(m, today))),
    step("Onboarding pipeline", () => month.then((m) => onboardingPipeline(m, today))),
    step("Risks and cases", () =>
      risksAndCases({ briefing: "seo_manager", facilitatorLabels: LABEL.facilitators, titlePrefix: "SEO" }),
    ),
  ]);

  const overview: SeoOverview = {
    runDate: today,
    managerQa: qa?.length ?? 0,
    overdue: late?.length ?? 0,
    overdueByConsultant: countBy((late ?? []).map((i) => i.teamMember)),
    completedYesterday: yesterday
      ? { total: yesterday.total, passed: yesterday.passed, missing: yesterday.items.length }
      : null,
    schedule: health?.schedule ?? null,
    rag: health?.rag ?? null,
    onboarding: pipeline?.counts ?? null,
    risks: risks?.counts ?? null,
    errors,
  };

  const items = [
    ...(qa ?? []),
    ...(late ?? []),
    ...(yesterday?.items ?? []),
    ...(pipeline?.items ?? []),
    ...(risks?.items ?? []),
  ];

  return { briefing: "seo_manager", runDate: today, overview, items, failed: errors.length === 6 };
}
