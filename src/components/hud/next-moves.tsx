"use client";

import type { PaidOverview } from "@/lib/briefings/paid-manager";
import type { SeoOverview } from "@/lib/briefings/seo-manager";
import type { Task } from "@/lib/board";
import type { DueTodayOverview } from "@/lib/due-today";
import type { DueMessage } from "@/lib/messages";
import { ukDate } from "@/lib/uk-time";
import type { AgentQueueJob } from "@/lib/tasks";
import { cn } from "@/lib/utils";
import { SectionHeading } from "./section-heading";

// How many moves the panel shows.
const MOVES_SHOWN = 4;

export type Move = {
  key: string;
  title: string;
  detail: string;
  cta: string;
  onAct: () => void;
};

type Input = {
  inboxCards: Task[];
  todayCards: Task[];
  agentJobs: AgentQueueJob[];
  seo: SeoOverview | null;
  paid: PaidOverview | null;
  messages: DueMessage[];
  dueToday: DueTodayOverview | null;
  onOpenBoard: () => void;
  onJump: (sectionId: string) => void;
};

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

// The person with the most overdue workflow, if it is more than one task.
function topOverdueOwner(o: SeoOverview | PaidOverview): string | null {
  // Paid keeps its list in team order, so find the highest count.
  const top = (o.overdueByConsultant ?? []).reduce<{ name: string; count: number } | null>(
    (best, p) => (!best || p.count > best.count ? p : best),
    null,
  );
  return top && top.count > 1 ? `${top.name} has ${top.count} of ${o.overdue} overdue` : null;
}

// Interim moves from fixed rules over real data, in a fixed order.
// TODO(step 11): replace with Claude ranking over signals, written to the
// `actions` table with a reason and score, and log every snooze and
// dismissal to `action_feedback`. Keep this as the fallback.
export function ruleMoves({
  inboxCards,
  todayCards,
  agentJobs,
  seo,
  paid,
  messages,
  dueToday,
  onOpenBoard,
  onJump,
}: Input): Move[] {
  const moves: Move[] = [];

  // Dated, so they go first: a reporting day message is no use tomorrow.
  if (messages.length > 0) {
    moves.push({
      key: "messages",
      title: `Send ${plural(messages.length, "group message")}`,
      detail: [...new Set(messages.map((m) => m.title))].join(" · "),
      cta: "Review",
      onAct: () => onJump("messages"),
    });
  }

  const planned = agentJobs.filter((j) => j.status === "planned").length;
  if (planned > 0) {
    moves.push({
      key: "agent-plans",
      title: `Approve ${plural(planned, "agent plan")}`,
      detail: "Plans back, waiting on you",
      cta: "Review",
      onAct: () => onJump("agent-queue"),
    });
  }

  if (inboxCards.length > 0) {
    const by = (b: string) => inboxCards.filter((t) => t.briefing === b).length;
    const other = inboxCards.length - by("seo_manager") - by("paid_marketing_manager");
    const parts = [
      by("seo_manager") && `SEO ${by("seo_manager")}`,
      by("paid_marketing_manager") && `Paid ${by("paid_marketing_manager")}`,
      other && `Other ${other}`,
    ].filter(Boolean);
    moves.push({
      key: "inbox",
      title: `Triage ${plural(inboxCards.length, "Inbox card")}`,
      detail: parts.join(" · "),
      cta: "Triage",
      onAct: onOpenBoard,
    });
  }

  // Only today's pull counts. Unassigned work has nobody to nudge.
  const stillOpen = dueToday?.runDate === ukDate() ? dueToday.people.filter((p) => p.name !== "Unassigned") : [];
  if (dueToday && stillOpen.length > 0) {
    moves.push({
      key: "due-today",
      title: `${plural(stillOpen.length, "person", "people")} with tasks still open today`,
      detail: `${plural(dueToday.total, "task")} due today, not done`,
      cta: "Nudge",
      onAct: () => onJump("due-today"),
    });
  }

  const urgent = todayCards.filter((t) => t.labels.includes("urgent")).length;
  if (urgent > 0) {
    moves.push({
      key: "urgent",
      title: `${plural(urgent, "urgent card")} in Today`,
      detail: "Marked urgent on the board",
      cta: "Open",
      onAct: onOpenBoard,
    });
  }

  for (const [name, o, section] of [
    ["SEO", seo, "seo-pulse"],
    ["Paid", paid, "paid-pulse"],
  ] as const) {
    const s = o?.schedule;
    if (!o || !s || s.level === "green") continue;
    moves.push({
      key: `${section}-schedule`,
      title: `${name} ${Math.abs(s.delta)}pp behind baseline`,
      detail: topOverdueOwner(o) ?? `${s.teamPct}% against a baseline of ${s.baselinePct}%`,
      cta: "View",
      onAct: () => onJump(section),
    });
  }

  const critical = (seo?.risks?.critical ?? 0) + (paid?.risks?.critical ?? 0);
  if (critical > 0) {
    moves.push({
      key: "critical-risks",
      title: `${plural(critical, "critical risk")} open`,
      detail: `SEO ${seo?.risks?.critical ?? 0} · Paid ${paid?.risks?.critical ?? 0}`,
      cta: "View",
      onAct: () => onJump(seo?.risks?.critical ? "seo-pulse" : "paid-pulse"),
    });
  }

  return moves.slice(0, MOVES_SHOWN);
}

export function NextMoves({ moves, className }: { moves: Move[]; className?: string }) {
  return (
    <section aria-labelledby="moves-heading" className={className}>
      <SectionHeading
        id="moves-heading"
        title="Next moves"
        detail="suggested from your board and briefings"
      />
      {moves.length === 0 ? (
        <p className="hud-panel px-5 py-4 text-sm text-hud-muted">Nothing pressing. Inbox is clear and the teams are on schedule.</p>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {moves.map((m, i) => (
            <li
              key={m.key}
              className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-hud-line bg-hud-panel-2 shadow-[var(--shadow-sm)] py-3 pr-3 pl-4"
            >
              <span className="hud-display flex size-7 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--hud-accent)_10%,transparent)] text-[13px] text-hud-accent">{i + 1}</span>
              <span className="min-w-0">
                <span className="block text-[15px] leading-6 font-semibold break-words">{m.title}</span>
                {m.detail && <span className="block text-[13px] text-hud-muted">{m.detail}</span>}
              </span>
              <button
                type="button"
                onClick={m.onAct}
                className={cn(
                  "min-h-8 rounded-lg border border-hud-line-strong bg-hud-panel-2 px-3 text-[13px] font-semibold text-hud-text transition-colors",
                  "hover:border-hud-accent hover:text-hud-accent",
                )}
              >
                {m.cta}
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
