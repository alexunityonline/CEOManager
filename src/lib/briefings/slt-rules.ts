// SLT Weekly Brief: the shapes stored on each run, and the fixed rules
// that turn board and sheet data into them. Pure functions with no I/O,
// so the page can import the types and the bundling rule, and the rules
// can be checked on their own.

import { addDays } from "@/lib/uk-time";

// ---- Dates --------------------------------------------------------------

// Monday of the week containing `ymd`.
export function mondayOf(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addDays(ymd, -((dow + 6) % 7));
}

// Whole days from `fromYmd` to `toYmd`.
export function daysBetween(fromYmd: string, toYmd: string): number {
  return Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / 86_400_000);
}

// "(raised 21 days ago)" or "(raised today)".
export function raisedText(ageDays: number): string {
  if (ageDays <= 0) return "(raised today)";
  return `(raised ${ageDays} day${ageDays === 1 ? "" : "s"} ago)`;
}

// ---- Stored shapes ------------------------------------------------------

export type RiskMarker = "SLT" | "NEW" | "UPDATED" | "STALE";

export type Stakeholder = "sales" | "design_dev" | "client_services" | "performance";

export const STAKEHOLDER_NAMES: Record<Stakeholder, string> = {
  sales: "For Head of Sales",
  design_dev: "For Head of Design & Development",
  client_services: "For Head of Client Services & Operations",
  performance: "For Performance team",
};

export type Risk = {
  id: string;
  board: "performance" | "client_services";
  url: string;
  name: string;
  client: string;
  // First linked item on the Consultants board, used to bundle duplicates.
  consultantId: string | null;
  createdOn: string;
  updatedAt: string;
  ageDays: number;
  impact: string | null;
  progress: string;
  facilitator: string | null;
  owner: string | null;
  labels: string[];
  deadline: string | null;
  markers: RiskMarker[];
  // Why the rules flagged it for SLT, e.g. "Notice given", "Open 42 days".
  sltReasons: string[];
  churn: boolean;
  lastCommentAt: string | null;
  // Filled by the AI step. Null when it did not run.
  latestUpdate: string | null;
  multiDepartment: string | null;
  stakeholder: Stakeholder;
};

export type Blocker = {
  id: string;
  kind: "onboarding" | "task" | "risk";
  client: string;
  title: string;
  status: string;
  deadline: string | null;
  owner: string | null;
  reason: string;
  url: string;
};

export type OnboardingSummary = {
  groups: { id: string; title: string; count: number; flagged: string[] }[];
  total: number;
  completedLastWeek: { id: string; name: string }[];
  churn: { id: string; name: string; status: string; source: "onboarding" | "risk"; url: string }[];
};

export type WeekAheadItem = {
  team: "paid" | "seo";
  id: string;
  client: string;
  task: string;
  date: string;
  owner: string | null;
  status: string | null;
  // The client has an open risk.
  riskClient: boolean;
  url: string;
};

export type Direction = "up" | "down" | "neutral";
export type MetricUnit = "count" | "hours" | "pct" | "gbp";

export type MetricRow = {
  label: string;
  unit: MetricUnit;
  good: Direction;
  latest: number | null;
  baseline: number | null;
  // Points for percentages, absolute otherwise.
  delta: number | null;
  // Relative move against the baseline, for the ±10% rule.
  relative: number | null;
  flagged: boolean;
  // Weeks averaged into the baseline (up to 12).
  weeks: number;
};

export type DepartmentBlock = {
  key: "ppc" | "seo" | "tasks";
  title: string;
  latestWeek: string | null;
  rows: MetricRow[];
  events: { week: string; marker: string }[];
  // Metrics blank on the latest row.
  missing: string[];
};

export type SltAi = {
  headline: string[];
  departmentReads: { ppc: string; seo: string; tasks: string };
  weekAhead: string[];
  discussionAsks: { ask: string; relatedItemIds: string[] }[];
};

// Everything one run produces. Stored as the payload of the
// `slt_update.overview` signal. A section is null when its source failed,
// and the page shows "(data unavailable)".
export type SltOverview = {
  version: 1;
  weekOf: string;
  runAt: string;
  trigger: "cron" | "manual";
  window: { from: string; to: string; weekAheadFrom: string; weekAheadTo: string };
  departments: DepartmentBlock[] | null;
  risks: Risk[] | null;
  // Open risk ids this run, so next week can tell which ones closed.
  riskSnapshot: string[] | null;
  // Null when there is no earlier week to compare against.
  closedRisks: { id: string; name: string; client: string }[] | null;
  onboarding: OnboardingSummary | null;
  blockers: Blocker[] | null;
  weekAhead: WeekAheadItem[] | null;
  ai: SltAi | null;
  aiError: string | null;
  hygiene: string[];
  errors: string[];
};

// ---- Risk rules ---------------------------------------------------------

export const NEW_DAYS = 7;
export const STALE_DAYS = 14;
export const SLT_AGE_DAYS = 30;

export function isTemplate(name: string): boolean {
  return /template/i.test(name);
}

export function isCompleted(progress: string | null): boolean {
  return /^(completed|deactivated)/i.test(progress ?? "");
}

// Commercial events that always go to the SLT.
const SLT_TRIGGERS: [RegExp, string][] = [
  [/cancel/i, "Cancellation"],
  [/notice given|\bnotice\b/i, "Notice given"],
  [/\bpaus(e|ed|ing)\b|suspension/i, "Pause of service"],
  [/deactivat/i, "Deactivation"],
  [/billing|invoice|unpaid|chasing payment|dispute|\bDD\b/i, "Billing or invoice dispute"],
];

// Labels that mean the client is leaving or at risk of leaving.
const CHURN_LABELS = /cancellation|dd cancellation|cancelled dd|deactivation|notice given|business closure|liquidation/i;

export function riskMarkers(opts: {
  createdOn: string;
  updatedAt: string;
  today: string;
  windowFrom: string;
  statusChangedInWindow: boolean;
  commentedInWindow: boolean;
}): RiskMarker[] {
  const out: RiskMarker[] = [];
  if (daysBetween(opts.createdOn, opts.today) < NEW_DAYS) out.push("NEW");
  if (opts.statusChangedInWindow || opts.commentedInWindow) out.push("UPDATED");
  const updatedOn = opts.updatedAt.slice(0, 10);
  if (daysBetween(updatedOn, opts.today) > STALE_DAYS) out.push("STALE");
  return out;
}

export function sltReasons(r: { name: string; labels: string[]; progress: string; ageDays: number }): string[] {
  const text = [r.name, r.progress, ...r.labels].join(" | ");
  const reasons = SLT_TRIGGERS.filter(([re]) => re.test(text)).map(([, why]) => why);
  if (r.ageDays >= SLT_AGE_DAYS && !isCompleted(r.progress)) reasons.push(`Open ${r.ageDays} days`);
  return reasons;
}

export function isChurnRisk(labels: string[], name: string): boolean {
  return labels.some((l) => CHURN_LABELS.test(l)) || /notice given|cancellation|liquidation|business closure/i.test(name);
}

// Rule-based routing, used when the AI step is unavailable.
export function defaultStakeholder(r: { facilitator: string | null; labels: string[]; name: string }): Stakeholder {
  const f = r.facilitator ?? "";
  if (/dev|design/i.test(f)) return "design_dev";
  if (isChurnRisk(r.labels, r.name) || /upsell|commercial|quote/i.test(r.labels.join(" "))) return "sales";
  if (/am team|finance/i.test(f)) return "client_services";
  return "performance";
}

export function isSlt(r: Pick<Risk, "sltReasons" | "multiDepartment">): boolean {
  return r.sltReasons.length > 0 || r.multiDepartment !== null;
}

// ---- Bundling -----------------------------------------------------------

export type RiskBundle = { key: string; client: string; risks: Risk[]; ageDays: number };

// One entry per client, matched on the Consultants board link rather than
// the name. Risks without a link stay on their own. Oldest first.
export function bundleRisks(risks: Risk[]): RiskBundle[] {
  const map = new Map<string, RiskBundle>();
  for (const r of risks) {
    const key = r.consultantId ? `c:${r.consultantId}` : `r:${r.id}`;
    const b = map.get(key) ?? { key, client: r.client, risks: [], ageDays: 0 };
    b.risks.push(r);
    b.ageDays = Math.max(b.ageDays, r.ageDays);
    map.set(key, b);
  }
  const out = [...map.values()];
  for (const b of out) b.risks.sort((a, z) => z.ageDays - a.ageDays);
  return out.sort((a, z) => z.ageDays - a.ageDays);
}

// Risks open last week and not open now: moved out of the risk groups,
// or completed. Null when there is no earlier run to compare against.
export function closedSince(previous: string[] | null, currentOpen: string[]): string[] | null {
  if (!previous) return null;
  const now = new Set(currentOpen);
  return previous.filter((id) => !now.has(id));
}

// ---- Baselines ----------------------------------------------------------

export type MetricDef = { label: string; header: RegExp; unit: MetricUnit; good: Direction };

export const BASELINE_WEEKS = 12;
export const FLAG_RELATIVE = 0.1;

// Parses a formatted sheet cell: "£1,234.56", "17.04%", "12", "".
// Anything that is not a clean number is null.
export function parseCell(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const s = raw.replace(/[£,%\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

// "18/10/2024" or "7/11/2025" to YYYY-MM-DD.
export function parseSheetDate(raw: unknown): string | null {
  const m = String(raw ?? "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

function round(n: number, dp = 2): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

// Latest row against the average of the 12 rows before it. Blank cells
// are skipped. Row order in the sheet is the order of the weeks.
export function metricRow(def: MetricDef, values: (number | null)[]): MetricRow {
  const latest = values.length ? values[values.length - 1] : null;
  const prior = values
    .slice(Math.max(0, values.length - 1 - BASELINE_WEEKS), values.length - 1)
    .filter((v): v is number => v !== null);
  const baseline = prior.length ? round(prior.reduce((a, b) => a + b, 0) / prior.length) : null;
  const delta = latest !== null && baseline !== null ? round(latest - baseline) : null;
  const relative = delta !== null && baseline ? delta / Math.abs(baseline) : null;
  return {
    label: def.label,
    unit: def.unit,
    good: def.good,
    latest,
    baseline,
    delta,
    relative: relative === null ? null : round(relative, 4),
    flagged: relative !== null && Math.abs(relative) >= FLAG_RELATIVE,
    weeks: prior.length,
  };
}

// True when the move is in the good direction, false when bad, null when
// flat or the metric has no good direction.
export function isGoodMove(row: Pick<MetricRow, "delta" | "good">): boolean | null {
  if (row.delta === null || row.delta === 0 || row.good === "neutral") return null;
  return row.good === "up" ? row.delta > 0 : row.delta < 0;
}
