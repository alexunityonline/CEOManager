"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { refreshDueToday, startMessage } from "@/app/nudge-actions";
import type { DueTodayOverview } from "@/lib/due-today";
import { nextMessage, type DueMessage } from "@/lib/messages";
import type { SentNudge } from "@/lib/nudges";
import type { LatestBriefing } from "@/lib/tasks";
import { ukDate } from "@/lib/uk-time";
import { cn } from "@/lib/utils";
import { OverdueByPerson } from "./briefing-panels";
import { NudgeDialog, type NudgeTarget } from "./nudge-dialog";
import { HeadingLink, SectionHeading } from "./section-heading";

const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });

const dayMonth = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
};

// Regular group messages that are due. Review opens the same dialog as a
// nudge, and Max sends it himself from Teams.
export function MessagesPanel({ messages, className }: { messages: DueMessage[]; className?: string }) {
  const [target, setTarget] = useState<NudgeTarget | null>(null);
  // Handled on this page, hidden at once. The refresh confirms it.
  const [handled, setHandled] = useState<string[]>([]);
  const due = messages.filter((m) => !handled.includes(`${m.kind}|${m.team}`));
  const next = due.length === 0 ? nextMessage(ukDate()) : null;

  async function review(m: DueMessage) {
    const name = `${m.title} · ${m.team}`;
    setTarget({ name, draft: null });
    const res = await startMessage({ kind: m.kind, team: m.team });
    setTarget((t) => (t?.name === name && t.draft === null ? (res.ok ? { name, draft: res.data } : null) : t));
    if (!res.ok) toast.error(res.error);
  }

  return (
    <section aria-labelledby="messages-heading" id="messages" className={cn("scroll-mt-4", className)}>
      <SectionHeading
        id="messages-heading"
        title="To send"
        detail={due.length > 0 ? `${due.length} due` : "group messages"}
      />
      {due.length === 0 ? (
        <p className="text-sm text-hud-muted">
          Nothing due.{next ? ` Next: ${next.title}, ${dayMonth(next.date)}.` : ""}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {due.map((m) => (
            <li
              key={`${m.kind}|${m.team}`}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5 rounded-sm border border-hud-amber/50 bg-hud-panel/70 py-2 pr-2 pl-3"
            >
              <span className="min-w-0">
                <span className="block text-sm leading-5 font-semibold break-words">
                  {m.title} <span className="font-normal text-hud-muted">· {m.team}</span>
                </span>
                <span className="block text-[13px] text-hud-muted">{m.reason}</span>
              </span>
              <button
                type="button"
                disabled={target !== null}
                onClick={() => void review(m)}
                aria-label={`Review the ${m.title} message to the ${m.team}`}
                className="min-h-8 rounded-lg border border-hud-line-strong bg-hud-panel-2 px-3 text-[13px] font-semibold text-hud-text transition-colors hover:border-hud-accent hover:text-hud-accent disabled:opacity-40"
              >
                Review
              </button>
            </li>
          ))}
        </ul>
      )}
      <NudgeDialog
        target={target}
        onClose={() => setTarget(null)}
        onDone={(_, outcome) => {
          const draft = target?.draft;
          if (draft) setHandled((h) => [...h, `${draft.briefing}|${draft.recipient}`]);
          setTarget(null);
          toast(outcome === "sent" ? "Opened in Teams. Press Enter there to send." : "Message dismissed for this month");
        }}
      />
    </section>
  );
}

// Work dated today that was still open at the afternoon pull, per person,
// each with a nudge.
export function DueTodayPanel({
  latest,
  nudges,
  className,
}: {
  latest: LatestBriefing<DueTodayOverview> | null;
  nudges: SentNudge[];
  className?: string;
}) {
  const [pulling, startPull] = useTransition();
  // A pull from an earlier day says nothing about today.
  const today = latest && latest.overview.runDate === ukDate() ? latest : null;
  const o = today?.overview;
  const nudged = new Map(
    nudges
      .filter((n) => n.briefing === "due_today" && today !== null && Date.parse(n.sentAt) >= Date.parse(today.createdAt))
      .map((n) => [n.recipient, n.sentAt]),
  );

  function refresh() {
    startPull(async () => {
      const res = await refreshDueToday();
      if (!res.ok) toast.error(res.error);
      else toast(res.data.errors ? "Pulled, but a board could not be read" : "Pulled from monday.com");
    });
  }

  return (
    <section aria-labelledby="due-today-heading" id="due-today" className={cn("scroll-mt-4", className)}>
      <SectionHeading
        id="due-today-heading"
        title="Due today"
        detail={today ? `as of ${time.format(new Date(today.createdAt))}` : "3pm check"}
        aside={
          <HeadingLink onClick={refresh}>
            <RefreshCw className={cn("mr-1 inline size-3", pulling && "animate-spin")} aria-hidden="true" />
            {pulling ? "Pulling" : "Refresh"}
          </HeadingLink>
        }
      />
      {!o ? (
        <p className="text-sm text-hud-muted">
          No pull yet today. It runs on weekdays between 14:00 and 15:00, or press Refresh.
        </p>
      ) : (
        <div className="hud-panel flex flex-col gap-3 p-3">
          <OverdueByPerson
            people={o.people.map((p) => ({ name: p.name, count: p.items.length }))}
            briefing="due_today"
            nudged={nudged}
            label={`Still open · ${o.total} ${o.total === 1 ? "task" : "tasks"}`}
            empty="Nothing left open. Everything due today is done."
            limit={12}
          />
          {o.errors.length > 0 && (
            <p className="flex items-start gap-1.5 text-[12px] text-hud-amber">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              Could not read: {o.errors.map((e) => e.split(":")[0]).join(", ")}.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
