"use client";

import { AlertTriangle, ArrowRight } from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { startNudge } from "@/app/nudge-actions";
import type { RagLevel } from "@/lib/briefings/common";
import type { PaidOverview } from "@/lib/briefings/paid-manager";
import type { SeoOverview } from "@/lib/briefings/seo-manager";
import type { NudgeBriefing, SentNudge } from "@/lib/nudges";
import type { LatestBriefing, SltSummary } from "@/lib/tasks";
import { nudgeNames } from "@/lib/teams-link";
import { addDays, shortUkDate, ukDate, ukMidnightUtc } from "@/lib/uk-time";
import { cn } from "@/lib/utils";
import { NudgeDialog, type NudgeTarget } from "./nudge-dialog";
import { HeadingLink, SectionHeading } from "./section-heading";

export const LEVEL_TEXT: Record<RagLevel, string> = {
  green: "text-hud-ok",
  amber: "text-hud-amber",
  red: "text-hud-danger",
};

export const LEVEL_BG: Record<RagLevel, string> = {
  green: "bg-hud-ok",
  amber: "bg-hud-amber",
  red: "bg-hud-danger",
};

const ranAt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

// People listed by name. The rest are counted.
const PEOPLE_SHOWN = 5;

const sentTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });

type OverdueCount = { name: string; count: number };

type Chip = { name: string; value: number | null | undefined };

type Shared = { inboxCount: number; onOpenBoard: () => void; nudges: SentNudge[]; className?: string };

// Pulse of the SEO Manager briefing. The actionable half lands as cards
// in Inbox.
export function SeoPanel({ briefing, ...shared }: Shared & { briefing: LatestBriefing<SeoOverview> | null }) {
  const o = briefing?.overview;
  return (
    <PulsePanel
      id="seo-pulse"
      title="SEO"
      briefing="seo_manager"
      createdAt={briefing?.createdAt ?? null}
      overdueBy={o?.overdueByConsultant ?? null}
      errors={o?.errors ?? []}
      chips={[
        { name: "Overdue", value: o?.overdue },
        { name: "No summary", value: o?.completedYesterday?.missing },
        { name: "Onboarding", value: o?.onboarding?.flagged },
        { name: "Mgr QA", value: o?.managerQa },
      ]}
      {...shared}
    />
  );
}

// Pulse of the Paid Marketing Manager briefing.
export function PaidPanel({ briefing, ...shared }: Shared & { briefing: LatestBriefing<PaidOverview> | null }) {
  const o = briefing?.overview;
  return (
    <PulsePanel
      id="paid-pulse"
      title="Paid"
      briefing="paid_marketing_manager"
      createdAt={briefing?.createdAt ?? null}
      overdueBy={o?.overdueByConsultant ?? null}
      errors={o?.errors ?? []}
      chips={[
        { name: "Overdue", value: o?.overdue },
        { name: "New builds", value: o?.newBuilds?.flagged },
        { name: "Risks", value: o?.risks?.total },
        { name: "Lead QA", value: o?.leadershipQa },
      ]}
      {...shared}
    />
  );
}

type PanelProps = Shared & {
  id: string;
  title: string;
  briefing: NudgeBriefing;
  createdAt: string | null;
  overdueBy: OverdueCount[] | null;
  errors: string[];
  chips: Chip[];
};

function PulsePanel({
  id,
  title,
  briefing,
  createdAt,
  overdueBy,
  errors,
  chips,
  inboxCount,
  onOpenBoard,
  nudges,
  className,
}: PanelProps) {
  // Who has been nudged from this panel since its briefing last ran.
  const nudged = new Map(
    nudges
      .filter((n) => n.briefing === briefing && createdAt !== null && Date.parse(n.sentAt) >= Date.parse(createdAt))
      .map((n) => [n.recipient, n.sentAt]),
  );
  return (
    <section aria-labelledby={`${id}-heading`} id={id} className={cn("scroll-mt-4", className)}>
      <SectionHeading
        id={`${id}-heading`}
        title={title}
        detail={createdAt ? ranAt.format(new Date(createdAt)) : "manager briefing"}
        aside={
          createdAt && (
            <HeadingLink onClick={onOpenBoard}>
              {inboxCount} in Inbox · triage <ArrowRight className="inline size-3" />
            </HeadingLink>
          )
        }
      />
      {createdAt === null ? (
        <p className="text-sm text-hud-muted">
          No briefing yet. It runs on weekdays between 06:00 and 07:00 and lands its actions in Inbox.
        </p>
      ) : (
        <div className="hud-panel flex flex-col gap-3 p-3">
          <dl className="grid grid-cols-4 gap-1.5">
            {chips.map((c) => (
              <div key={c.name} className="rounded-sm bg-hud-panel-2 px-1 py-1.5 text-center">
                <dd className={cn("hud-display text-lg leading-none", (c.value ?? 0) > 0 ? "text-hud-text" : "text-hud-faint")}>
                  {c.value ?? "–"}
                </dd>
                <dt className="mt-1 text-[10px] leading-tight text-hud-muted">{c.name}</dt>
              </div>
            ))}
          </dl>

          {overdueBy && <OverdueByPerson people={overdueBy} briefing={briefing} nudged={nudged} />}

          {errors.length > 0 && (
            <p className="flex items-start gap-1.5 text-[12px] text-hud-amber">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              {errors.length === 1 ? "One step" : `${errors.length} steps`} failed on the last run:{" "}
              {errors.map((e) => e.split(":")[0]).join(", ")}.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

// Overdue workflow per person, most overdue first. Bars are relative to
// the person with the most. Nudge drafts a Teams message for Max to read
// and send himself.
export function OverdueByPerson({
  people,
  briefing,
  nudged,
  label = "Overdue workflow",
  empty = "Nothing overdue. Everyone is on schedule.",
  limit = PEOPLE_SHOWN,
}: {
  people: OverdueCount[];
  briefing: NudgeBriefing;
  nudged: Map<string, string>;
  label?: string;
  empty?: string;
  limit?: number;
}) {
  const [target, setTarget] = useState<NudgeTarget | null>(null);
  // Sent from this page, shown at once. The refresh brings the server's view.
  const [justSent, setJustSent] = useState<string[]>([]);

  // Paid stores its list in team order, so sort here.
  const sorted = [...people].sort((a, b) => b.count - a.count);
  const shown = sorted.slice(0, limit);
  const max = Math.max(...people.map((p) => p.count), 1);
  const more = people.length - shown.length;

  async function nudge(name: string) {
    setTarget({ name, draft: null });
    const res = await startNudge({ briefing, name });
    // Closed, or another person picked, while the draft was being written.
    setTarget((t) => (t?.name === name && t.draft === null ? (res.ok ? { name, draft: res.data } : null) : t));
    if (!res.ok) toast.error(res.error);
  }

  return (
    <div>
      <span className="hud-label text-[9px]">{label}</span>
      {people.length === 0 ? (
        <p className="pt-1.5 text-[12px] text-hud-muted">{empty}</p>
      ) : (
        <ul className="mt-1">
          {shown.map((p) => {
            const sentAt = nudged.get(p.name) ?? (justSent.includes(p.name) ? "now" : null);
            // Unassigned work, or work only Unity Bot holds.
            const nobody = nudgeNames(p.name).length === 0;
            return (
              <li
                key={p.name}
                className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2.5 border-b border-hud-line py-1.5 last:border-b-0"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[12px] font-medium" title={p.name}>
                    {p.name}
                  </span>
                  <span className="mt-1 block h-[3px] rounded-full bg-hud-line" aria-hidden="true">
                    <span className="block h-full rounded-full bg-hud-danger" style={{ width: `${(p.count / max) * 100}%` }} />
                  </span>
                </span>
                <span className="hud-display text-sm tabular-nums">{p.count}</span>
                <button
                  type="button"
                  disabled={nobody || target !== null}
                  onClick={() => void nudge(p.name)}
                  title={
                    nobody
                      ? "Nobody is assigned, so there is no one to nudge"
                      : sentAt
                        ? `Nudged ${sentAt === "now" ? "just now" : `at ${sentTime.format(new Date(sentAt))}`}. Click to draft another.`
                        : "CEO Manager drafts a Teams message for you to review"
                  }
                  aria-label={`Draft a nudge to ${p.name}${sentAt ? ", already nudged" : ""}`}
                  className={cn(
                    "hud-label min-h-7 min-w-14 rounded-sm border px-2 text-[9px] transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                    sentAt
                      ? "border-hud-line text-hud-faint hover:text-hud-text"
                      : "border-hud-line-strong text-hud-muted hover:border-hud-accent hover:text-hud-accent",
                  )}
                >
                  {sentAt ? "Nudged" : "Nudge"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {more > 0 && <p className="pt-1.5 text-[11px] text-hud-muted">+ {more} more</p>}
      <NudgeDialog
        target={target}
        onClose={() => setTarget(null)}
        onDone={(name, outcome) => {
          setTarget(null);
          if (outcome === "sent") {
            setJustSent((s) => [...s, name]);
            toast("Opened in Teams. Press Enter there to send.");
          } else {
            toast("Draft discarded");
          }
        }}
      />
    </div>
  );
}

// ---- SLT countdown ------------------------------------------------------

// The SLT brief runs on Mondays at 07:00 UK, ready for the 09:00 SLT.
const SLT_RUN_AFTER_MIDNIGHT_MS = 7 * 3_600_000;

// Next Monday 07:00 UK from `now`. Today counts if it is Monday before 07:00.
function nextSltRun(now: Date): { at: Date; date: string } {
  const today = ukDate(now);
  const [y, m, d] = today.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  let date = addDays(today, (8 - weekday) % 7);
  let at = new Date(ukMidnightUtc(date).getTime() + SLT_RUN_AFTER_MIDNIGHT_MS);
  if (at.getTime() <= now.getTime()) {
    date = addDays(date, 7);
    at = new Date(ukMidnightUtc(date).getTime() + SLT_RUN_AFTER_MIDNIGHT_MS);
  }
  return { at, date };
}

function countdown(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  return days > 0 ? `${days}d ${hours}h` : `${hours}h ${mins % 60}m`;
}

function subscribeMinutes(onTick: () => void) {
  const id = setInterval(onTick, 60_000);
  return () => clearInterval(id);
}
// Whole minutes, so the snapshot stays stable between ticks. The server
// renders no countdown. The real one arrives on hydration.
const getMinute = () => Math.floor(Date.now() / 60_000);
const getServerMinute = () => 0;

export function SltPanel({ summary, className }: { summary: SltSummary | null; className?: string }) {
  const minute = useSyncExternalStore(subscribeMinutes, getMinute, getServerMinute);
  const now = minute ? new Date(minute * 60_000) : null;
  const next = now ? nextSltRun(now) : null;

  return (
    <section aria-labelledby="slt-heading" className={className}>
      <SectionHeading
        id="slt-heading"
        title="SLT"
        detail="weekly brief"
        aside={
          <Link href="/slt" className="hud-label shrink-0 text-[9px] whitespace-nowrap hover:text-hud-accent">
            {summary ? `Week of ${shortUkDate(summary.weekOf)}` : "Open brief"} <ArrowRight className="inline size-3" />
          </Link>
        }
      />
      <div className="hud-panel flex items-center gap-3 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{next ? `Mon ${shortUkDate(next.date)}, 07:00` : "Monday, 07:00"}</p>
          <p className="text-[11px] text-hud-muted">Ready for the 09:00 SLT</p>
        </div>
        <span className="hud-display text-sm text-hud-accent uppercase tabular-nums">
          {next && now ? countdown(next.at.getTime() - now.getTime()) : "–"}
        </span>
      </div>
      {summary && summary.errors > 0 && (
        <p className="mt-2 flex items-start gap-1.5 text-[12px] text-hud-amber">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          {summary.errors === 1 ? "One source" : `${summary.errors} sources`} unavailable on the last run.
        </p>
      )}
    </section>
  );
}
