"use client";

import { ArrowRight, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { createTask, setTaskCompleted } from "@/app/actions";
import { LabelChip } from "@/components/board/label-chip";
import { INBOX_KEY, TODAY_KEY, type BoardData } from "@/lib/board";
import type { PaidOverview } from "@/lib/briefings/paid-manager";
import type { SeoOverview } from "@/lib/briefings/seo-manager";
import type { DueTodayOverview } from "@/lib/due-today";
import type { DueMessage } from "@/lib/messages";
import type { SentNudge } from "@/lib/nudges";
import type { AgentQueueJob, LatestBriefing, SltSummary } from "@/lib/tasks";
import { cn } from "@/lib/utils";
import { AgentQueue } from "./agent-queue";
import { PaidPanel, SeoPanel, SltPanel } from "./briefing-panels";
import { KpiReadouts } from "./kpi-readouts";
import { DueTodayPanel, MessagesPanel } from "./message-panels";
import { NUDGES_ENABLED } from "@/lib/features";
import { NextMoves, ruleMoves } from "./next-moves";
import { HeadingLink, SectionHeading } from "./section-heading";


type Props = {
  board: BoardData;
  agentQueue: { jobs: AgentQueueJob[]; total: number } | null;
  seoBriefing: LatestBriefing<SeoOverview> | null;
  paidBriefing: LatestBriefing<PaidOverview> | null;
  sltSummary: SltSummary | null;
  nudges: SentNudge[];
  messages: DueMessage[];
  dueToday: LatestBriefing<DueTodayOverview> | null;
  onOpenBoard: () => void;
};

// Overview: welcome band, quick capture, the four headline numbers, then
// the day (left) and the briefings (right). One column on phones.
export function CommandView({ board, agentQueue, seoBriefing, paidBriefing, sltSummary, nudges, messages, dueToday, onOpenBoard }: Props) {
  const today = board.lists.find((l) => l.key === TODAY_KEY);
  const todayCards = today ? (board.open[today.id] ?? []) : [];
  const inbox = board.lists.find((l) => l.key === INBOX_KEY);
  const inboxCards = inbox ? (board.open[inbox.id] ?? []) : [];
  const inboxFrom = (briefing: string) => inboxCards.filter((t) => t.briefing === briefing).length;
  const clientNames = Object.fromEntries(board.clients.map((c) => [c.id, c.name]));
  const seo = seoBriefing?.overview ?? null;
  const paid = paidBriefing?.overview ?? null;

  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [saving, setSaving] = useState(false);
  // Cards ticked off here disappear at once, then the refresh confirms.
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const captureRef = useRef<HTMLInputElement>(null);

  // Press N anywhere to jump to the command bar, as on the board.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "n" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]")) return;
      e.preventDefault();
      captureRef.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function capture() {
    const title = draft.trim();
    if (!title || !today || saving) return;
    setSaving(true);
    setDraft("");
    const res = await createTask({ title, listId: today.id });
    setSaving(false);
    if (res.ok) {
      toast.success("Added to Today");
    } else {
      toast.error(res.error);
      setDraft((d) => d || title);
    }
  }

  async function complete(id: string) {
    setDoneIds((ids) => [...ids, id]);
    const res = await setTaskCompleted({ id, completed: true });
    if (res.ok) {
      toast("Marked done");
    } else {
      setDoneIds((ids) => ids.filter((x) => x !== id));
      toast.error(res.error);
    }
  }

  function jump(sectionId: string) {
    document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const visibleToday = todayCards.filter((t) => !doneIds.includes(t.id));
  const moves = ruleMoves({
    inboxCards,
    todayCards: visibleToday,
    agentJobs: agentQueue?.jobs ?? [],
    seo,
    paid,
    messages,
    dueToday: dueToday?.overview ?? null,
    onOpenBoard,
    onJump: jump,
  });

  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const awaitingPlans = agentQueue?.total ?? 0;
  const summary = [
    { label: "in Inbox", value: inboxCards.length },
    { label: "for today", value: visibleToday.length },
    { label: awaitingPlans === 1 ? "plan to approve" : "plans to approve", value: awaitingPlans },
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1376px] flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Welcome band, in the portal's hero style. */}
        <section className="relative overflow-hidden rounded-2xl bg-[var(--brand-ink)] px-6 py-7 text-white shadow-[var(--shadow-md)] sm:px-8">
          {/* eslint-disable-next-line @next/next/no-img-element -- decorative brand pattern */}
          <img
            src="/brand/unity-pattern-dark.jpg"
            alt=""
            aria-hidden="true"
            className="absolute top-0 right-0 hidden h-full w-[38%] object-cover object-left md:block"
          />
          <div
            className="absolute top-0 right-[38%] hidden h-full w-40 bg-gradient-to-r from-[var(--brand-ink)] to-transparent md:block"
            aria-hidden="true"
          />
          <div className="relative max-w-2xl">
            <p className="text-xs font-bold tracking-[0.08em] text-[var(--purple-200)] uppercase">
              {new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/London" }).format(new Date())}
            </p>
            <h1 className="mt-2 font-display text-3xl leading-tight font-extrabold tracking-tight sm:text-4xl">
              {greeting}, Alex
            </h1>
            <dl className="mt-5 flex flex-wrap gap-x-8 gap-y-3">
              {summary.map((s) => (
                <div key={s.label} className="flex items-baseline gap-2">
                  <dt className="sr-only">{s.label}</dt>
                  <dd className="font-display text-2xl font-bold tabular-nums">{s.value}</dd>
                  <span className="text-sm text-white/70" aria-hidden="true">{s.label}</span>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Quick capture. */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void capture();
          }}
          className="hud-panel p-2"
        >
          <div className={cn("flex items-center gap-2 rounded-lg pr-1 pl-3 transition-shadow", focused && "hud-glow")}>
            <Plus className="size-5 shrink-0 text-hud-accent" aria-hidden="true" />
            <input
              ref={captureRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder={today ? "Add a card to Today and press Enter" : "Today list not found"}
              aria-label="Capture a card to Today"
              maxLength={500}
              disabled={!today}
              className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-hud-faint"
            />
            <span className="hidden text-xs text-hud-faint sm:inline" aria-live="polite">
              {saving ? "Saving…" : "Press N from anywhere"}
            </span>
            <button
              type="submit"
              disabled={!today || saving || !draft.trim()}
              className="h-9 shrink-0 rounded-lg bg-hud-accent px-4 text-sm font-semibold text-[var(--hud-accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Add
            </button>
          </div>
        </form>

        <KpiReadouts variant="grid" seo={seo} paid={paid} />

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-7">
            <section aria-labelledby="today-heading">
              <SectionHeading
                id="today-heading"
                title="Today"
                detail={`${visibleToday.length} ${visibleToday.length === 1 ? "card" : "cards"}`}
                aside={
                  <HeadingLink onClick={onOpenBoard}>
                    Open board <ArrowRight className="inline size-3.5" />
                  </HeadingLink>
                }
              />
              {visibleToday.length === 0 ? (
                <p className="hud-panel px-5 py-4 text-sm text-hud-muted">Today is clear. Add something above to get started.</p>
              ) : (
                <ul className="hud-panel divide-y divide-hud-line overflow-hidden">
                  {visibleToday.map((task) => {
                    const sub = [task.client_id && clientNames[task.client_id], task.team_member].filter(Boolean).join(" · ");
                    return (
                      <li key={task.id} className="flex items-start gap-3 px-5 py-3.5 transition-colors hover:bg-hud-panel">
                        <input
                          type="checkbox"
                          onChange={() => void complete(task.id)}
                          aria-label={`Mark "${task.title}" done`}
                          className="mt-0.5 size-[18px] shrink-0 accent-[var(--hud-accent)]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] leading-6 font-semibold break-words">{task.title}</span>
                          {sub && <span className="block text-[13px] text-hud-muted">{sub}</span>}
                          {task.labels.length > 0 && (
                            <span className="mt-1.5 flex flex-wrap gap-1.5">
                              {task.labels.map((l) => (
                                <LabelChip key={l} id={l} />
                              ))}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <NextMoves moves={moves} />
            <AgentQueue queue={agentQueue} />
          </div>

          <div className="flex min-w-0 flex-col gap-6 lg:col-span-5">
            <SltPanel summary={sltSummary} />
            {NUDGES_ENABLED && <MessagesPanel messages={messages} />}
            <SeoPanel briefing={seoBriefing} inboxCount={inboxFrom("seo_manager")} onOpenBoard={onOpenBoard} nudges={nudges} />
            <PaidPanel
              briefing={paidBriefing}
              inboxCount={inboxFrom("paid_marketing_manager")}
              onOpenBoard={onOpenBoard}
              nudges={nudges}
            />
            {NUDGES_ENABLED && <DueTodayPanel latest={dueToday} nudges={nudges} />}
          </div>
        </div>
      </div>
    </div>
  );
}
