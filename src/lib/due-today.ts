// The afternoon pull: work dated today on the SEO schedule, the Paid
// schedule and the task management board that is still open, grouped by
// person, so Max can nudge each of them before the day ends.
//
// Fixed rules over monday.com data, no model. Each board is its own step,
// and a failed step is recorded while the rest still land. The result is
// one `due_today.overview` signal. It makes no Inbox cards: these are
// other people's tasks, and the action is a nudge, not a card.
//
// Board text is data only.
import "server-only";
import { stepRunner, tasksDueOn, type DueWork } from "@/lib/briefings/common";
import type { DeliveryReport } from "@/lib/briefings/deliver";
import { paidDueOn } from "@/lib/briefings/paid-manager";
import { seoDueOn } from "@/lib/briefings/seo-manager";
import { isMondayConfigured } from "@/lib/monday";
import { supabaseAdmin } from "@/lib/supabase/server";
import { ukDate } from "@/lib/uk-time";

export type DueTeam = "SEO" | "Paid" | "Tasks";

export type DueTodayItem = { team: DueTeam; client: string; task: string; status: string; url: string };

export type DueTodayOverview = {
  runDate: string;
  trigger: "cron" | "manual";
  total: number;
  // Most open work first. "Unassigned" holds work with nobody on it.
  people: { name: string; items: DueTodayItem[] }[];
  errors: string[];
};

// Hour of the UK day the pull runs in. vercel.json fires at 13:00 and
// 14:00 UTC and only the one in this UK hour runs, so the list is ready
// by 15:00 in both BST and GMT.
export const DUE_TODAY_UK_HOUR = 14;

function ukHour(date: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(date));
}

export async function computeDueToday(now = new Date(), trigger: "cron" | "manual" = "manual"): Promise<DueTodayOverview> {
  const today = ukDate(now);
  const errors: string[] = [];
  const step = stepRunner(errors);
  const [seo, paid, tasks] = await Promise.all([
    step("SEO schedule", () => seoDueOn(today)),
    step("Paid schedule", () => paidDueOn(today)),
    step("Task board", () => tasksDueOn(today)),
  ]);

  const byPerson = new Map<string, DueTodayItem[]>();
  const add = (team: DueTeam, work: DueWork[] | null) => {
    for (const w of work ?? []) {
      const name = w.person ?? "Unassigned";
      byPerson.set(name, [
        ...(byPerson.get(name) ?? []),
        { team, client: w.client, task: w.task, status: w.status, url: w.url },
      ]);
    }
  };
  add("SEO", seo);
  add("Paid", paid);
  add("Tasks", tasks);

  const people = [...byPerson]
    .map(([name, items]) => ({ name, items }))
    .sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
  return { runDate: today, trigger, total: people.reduce((n, p) => n + p.items.length, 0), people, errors };
}

// Pulls and saves. Used by the cron job, the Refresh button and the CLI.
export async function runDueToday(opts: { trigger?: "cron" | "manual"; now?: Date } = {}): Promise<DeliveryReport> {
  if (!isMondayConfigured()) throw new Error("MONDAY_API_TOKEN is not set.");
  const overview = await computeDueToday(opts.now, opts.trigger ?? "manual");
  const failed = overview.errors.length === 3;
  const { error } = await supabaseAdmin().from("signals").insert({
    source: "monday",
    type: "due_today.overview",
    severity: failed ? "high" : overview.errors.length ? "medium" : "info",
    title: `Due today · ${overview.runDate}`,
    body: failed
      ? "Every step failed. See payload.errors."
      : `${overview.total} open ${overview.total === 1 ? "task" : "tasks"} due today across ${overview.people.length} ${overview.people.length === 1 ? "person" : "people"}.`,
    payload: overview,
  });
  if (error) throw new Error(`Could not save the due today pull: ${error.message}`);
  return {
    briefing: "due_today",
    runDate: overview.runDate,
    signals: 1,
    created: 0,
    repeated: 0,
    suppressed: 0,
    errors: overview.errors,
  };
}

// Scheduled run. Skips unless it is the 14:00 UK hour and no scheduled
// pull has landed today, since Vercel can deliver twice.
export async function runDueTodayScheduled(
  opts: { force?: boolean; now?: Date } = {},
): Promise<DeliveryReport | { skipped: string }> {
  const now = opts.now ?? new Date();
  if (!opts.force) {
    if (ukHour(now) !== DUE_TODAY_UK_HOUR) {
      return { skipped: `UK hour is ${ukHour(now)}, the pull runs at ${DUE_TODAY_UK_HOUR}:00.` };
    }
    const { data } = await supabaseAdmin()
      .from("signals")
      .select("id")
      .eq("type", "due_today.overview")
      .eq("payload->>runDate", ukDate(now))
      .eq("payload->>trigger", "cron")
      .limit(1);
    if (data?.length) return { skipped: "Today's scheduled pull has already run." };
  }
  return runDueToday({ trigger: "cron", now });
}
