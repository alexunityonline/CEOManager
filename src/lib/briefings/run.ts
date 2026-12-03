// Runs a briefing end to end: pull from the source systems, then write
// signals and Inbox cards. Shared by the cron route and the CLI script.
import "server-only";
import { isMondayConfigured } from "@/lib/monday";
import { deliverBriefing, type DeliveryReport } from "./deliver";
import { runPaidManagerBriefing, type PaidOverview } from "./paid-manager";
import { runSeoManagerBriefing, type SeoOverview } from "./seo-manager";
import { mondayOf } from "./slt-rules";
import { runSltUpdateBriefing } from "./slt-update";
import type { Severity } from "./types";
import { supabaseAdmin } from "@/lib/supabase/server";
import { ukDate } from "@/lib/uk-time";

function seoHeadline(o: SeoOverview): string {
  const parts = [
    o.schedule ? `Schedule ${o.schedule.teamPct}% vs baseline ${o.schedule.baselinePct}%` : null,
    `${o.managerQa} in Manager QA`,
    `${o.overdue} overdue`,
    o.completedYesterday?.missing ? `${o.completedYesterday.missing} missing summaries` : null,
    o.onboarding?.flagged ? `${o.onboarding.flagged} onboarding flags` : null,
    o.risks ? `${o.risks.total} risks and cases` : null,
  ];
  return parts.filter(Boolean).join(", ") + ".";
}

export async function runSeoManager(now = new Date()): Promise<DeliveryReport> {
  if (!isMondayConfigured()) throw new Error("MONDAY_API_TOKEN is not set.");
  const result = await runSeoManagerBriefing(now);
  // Performance view only: signals and overview, no Inbox cards. The items
  // are overdue work for the Performance team and would flood Alex's board.
  return deliverBriefing(result, scheduleSeverity(result.overview), seoHeadline(result.overview), { cards: false });
}

function paidHeadline(o: PaidOverview): string {
  const parts = [
    o.schedule ? `Schedule ${o.schedule.teamPct}% vs baseline ${o.schedule.baselinePct}%` : null,
    `${o.leadershipQa} in Leadership QA`,
    `${o.overdue} overdue`,
    o.newBuilds?.flagged ? `${o.newBuilds.flagged} new build flags` : null,
    o.risks ? `${o.risks.total} risks and cases` : null,
  ];
  return parts.filter(Boolean).join(", ") + ".";
}

function scheduleSeverity(o: { errors: string[]; schedule: { level: string } | null }): Severity {
  if (o.errors.length > 0) return "medium";
  if (o.schedule?.level === "red") return "high";
  if (o.schedule?.level === "amber") return "medium";
  return "info";
}

export async function runPaidManager(now = new Date()): Promise<DeliveryReport> {
  if (!isMondayConfigured()) throw new Error("MONDAY_API_TOKEN is not set.");
  const result = await runPaidManagerBriefing(now);
  return deliverBriefing(result, scheduleSeverity(result.overview), paidHeadline(result.overview), { cards: false });
}

// ---- SLT Weekly Brief -------------------------------------------------

// Hour of the UK day the Monday brief runs in. vercel.json fires at 06:00
// and 07:00 UTC, and only the one that lands in this UK hour runs, so the
// brief is ready by 08:00 in both BST and GMT.
export const SLT_UK_HOUR = 7;

function ukHour(date: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(date));
}

// Absolute app URL for links in card text, when one is known.
function appUrl(): string | null {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel}` : null;
}

export type SkippedRun = { skipped: string };

// Scheduled run. Skips unless it is the Monday 07:00 UK hour and no
// scheduled run has landed for this week yet. `force` runs regardless.
export async function runSltUpdateScheduled(opts: { force?: boolean; now?: Date } = {}): Promise<DeliveryReport | SkippedRun> {
  const now = opts.now ?? new Date();
  if (!opts.force) {
    if (ukHour(now) !== SLT_UK_HOUR) return { skipped: `UK hour is ${ukHour(now)}, the brief runs at ${SLT_UK_HOUR}:00.` };
    const { data } = await supabaseAdmin()
      .from("signals")
      .select("id")
      .eq("type", "slt_update.overview")
      .eq("payload->>weekOf", mondayOf(ukDate(now)))
      .eq("payload->>trigger", "cron")
      .limit(1);
    if (data?.length) return { skipped: "This week's scheduled brief has already run." };
  }
  return runSltUpdate({ trigger: "cron", now });
}

// Manual run from the Re-run now button or the CLI.
export async function runSltUpdate(opts: { trigger?: "cron" | "manual"; now?: Date } = {}): Promise<DeliveryReport> {
  if (!isMondayConfigured()) throw new Error("MONDAY_API_TOKEN is not set.");
  const result = await runSltUpdateBriefing({ now: opts.now, trigger: opts.trigger ?? "manual", appUrl: appUrl() });
  const o = result.overview;
  const severity: Severity = o.errors.length || o.aiError ? "medium" : "info";
  const headline =
    o.ai?.headline[0] ??
    [
      o.risks ? `${o.risks.length} open risks` : null,
      o.blockers ? `${o.blockers.length} blockers` : null,
      o.onboarding ? `${o.onboarding.total} onboardings in flight` : null,
    ]
      .filter(Boolean)
      .join(", ") + ".";
  return deliverBriefing(result, severity, headline);
}
