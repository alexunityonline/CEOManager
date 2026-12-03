"use client";

import { ArrowRight, Mic } from "lucide-react";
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
import type { OrbState } from "./orb";
import { OrbFooter, OrbStage } from "./orb-slot";
import { HeadingLink, SectionHeading } from "./section-heading";

// How long the orb shows "working" at minimum after a save, so it reads.
const WORKING_MIN_MS = 1200;
const PREVIEW_MS = 4000;

const SKILLS = ["SEO Map", "Google Ads Build", "Technical Audit", "QA Review"];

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

// Three columns on desktop: do (left), the core (centre), team pulse
// (right). Phones get one column, ordered by what Alex needs first.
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
  const [preview, setPreview] = useState<OrbState | null>(null);
  // Cards ticked off here disappear at once, then the refresh confirms.
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const previewTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const captureRef = useRef<HTMLInputElement>(null);

  const orbState: OrbState =
    preview ?? (saving ? "working" : focused && draft.trim() ? "listening" : "idle");

  useEffect(() => () => clearTimeout(previewTimer.current), []);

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

  function previewState(state: OrbState) {
    clearTimeout(previewTimer.current);
    setPreview(state);
    previewTimer.current = setTimeout(() => setPreview(null), PREVIEW_MS);
  }

  async function capture() {
    const title = draft.trim();
    if (!title || !today || saving) return;
    setSaving(true);
    setDraft("");
    const started = Date.now();
    const res = await createTask({ title, listId: today.id });
    const wait = WORKING_MIN_MS - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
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

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-clip">
      <div className="pointer-events-none absolute inset-x-[-25%] bottom-0 h-[70%] hud-floor" aria-hidden="true" />

      <div className="relative flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 lg:grid lg:grid-cols-[300px_minmax(0,1fr)_320px] lg:overflow-hidden xl:grid-cols-[340px_minmax(0,1fr)_340px]">
        {/* Left: what to do. On phones its sections are reordered. */}
        <div className="contents lg:flex lg:min-h-0 lg:flex-col lg:gap-6 lg:overflow-y-auto lg:pr-1">
          <NextMoves className="order-2 lg:order-none" moves={moves} />

          <section aria-labelledby="today-heading" className="order-3 lg:order-none">
            <SectionHeading
              id="today-heading"
              title="Today"
              detail={`${visibleToday.length} ${visibleToday.length === 1 ? "card" : "cards"}`}
              aside={
                <HeadingLink onClick={onOpenBoard}>
                  Open board <ArrowRight className="inline size-3" />
                </HeadingLink>
              }
            />
            {visibleToday.length === 0 ? (
              <p className="text-sm text-hud-muted">Today is clear. Capture something to get started.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {visibleToday.map((task) => {
                  const sub = [task.client_id && clientNames[task.client_id], task.team_member].filter(Boolean).join(" · ");
                  return (
                    <li
                      key={task.id}
                      className="flex items-start gap-2.5 rounded-sm border border-hud-line bg-hud-panel/70 px-3 py-2"
                    >
                      <input
                        type="checkbox"
                        onChange={() => void complete(task.id)}
                        aria-label={`Mark "${task.title}" done`}
                        className="mt-0.5 size-4 shrink-0 accent-[var(--hud-accent)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm leading-5 break-words">{task.title}</span>
                        {sub && <span className="block text-[11px] text-hud-muted">{sub}</span>}
                        {task.labels.length > 0 && (
                          <span className="mt-1 flex flex-wrap gap-1">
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

          <AgentQueue className="order-7 lg:order-none" queue={agentQueue} />
        </div>

        {/* Centre: the core. The orb and its corner readouts are desktop only. */}
        <div className="contents lg:flex lg:min-h-0 lg:flex-col lg:items-center lg:gap-4 lg:overflow-y-auto">
          <div className="hidden min-h-[340px] w-full max-w-[720px] flex-1 lg:block">
            <OrbStage state={orbState}>
              <KpiReadouts variant="corners" seo={seo} paid={paid} />
            </OrbStage>
          </div>

          <KpiReadouts variant="grid" seo={seo} paid={paid} className="order-4 lg:hidden" />

          <div className="order-1 w-full lg:order-none lg:max-w-[560px]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void capture();
              }}
            >
              <div
                className={cn(
                  "flex items-center gap-2 rounded-md border border-hud-line-strong bg-hud-panel/90 py-1.5 pr-1.5 pl-3.5 transition-shadow",
                  focused && "hud-glow",
                )}
              >
                <input
                  ref={captureRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  placeholder={today ? "Add a card to Today, press Enter" : "Today list not found"}
                  aria-label="Capture a card to Today"
                  maxLength={500}
                  disabled={!today}
                  className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-hud-faint md:text-sm"
                />
                <kbd className="hidden rounded-sm border border-hud-line-strong px-1.5 py-0.5 font-display text-[10px] text-hud-muted lg:inline">
                  N
                </kbd>
                {/* TODO(step 6): voice capture. Same createTask path as typing. */}
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="Voice capture · coming soon"
                  aria-label="Voice capture, coming soon"
                  className="flex size-10 cursor-not-allowed items-center justify-center rounded-sm border border-dashed border-hud-line-strong text-hud-faint"
                >
                  <Mic className="size-4" />
                </button>
              </div>
            </form>
            <p className="hud-label mt-2 text-center text-[9px]" aria-live="polite">
              {saving ? "Saving to Today" : "Lands at the bottom of Today"}
              <span className="text-hud-faint"> · voice coming soon</span>
            </p>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5" role="group" aria-label="Skills">
              {SKILLS.map((name) => (
                <button
                  key={name}
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="Coming soon"
                  className="hud-label min-h-7 cursor-not-allowed rounded-full border border-hud-line bg-hud-panel/70 px-3 text-[9px] text-hud-muted"
                >
                  {name}
                </button>
              ))}
              <span className="hud-sample">Coming soon</span>
            </div>
          </div>

          <div className="hidden lg:block">
            <OrbFooter state={orbState} onPreview={previewState} />
          </div>
        </div>

        {/* Right: team pulse and the SLT brief. */}
        <div className="contents lg:flex lg:min-h-0 lg:flex-col lg:gap-6 lg:overflow-y-auto lg:pl-1">
          {NUDGES_ENABLED && <MessagesPanel className="order-5 lg:order-none" messages={messages} />}
          <SeoPanel
            className="order-5 lg:order-none"
            briefing={seoBriefing}
            inboxCount={inboxFrom("seo_manager")}
            onOpenBoard={onOpenBoard}
            nudges={nudges}
          />
          <PaidPanel
            className="order-6 lg:order-none"
            briefing={paidBriefing}
            inboxCount={inboxFrom("paid_marketing_manager")}
            onOpenBoard={onOpenBoard}
            nudges={nudges}
          />
          {NUDGES_ENABLED && <DueTodayPanel className="order-6 lg:order-none" latest={dueToday} nudges={nudges} />}
          <SltPanel className="order-8 lg:order-none" summary={sltSummary} />
        </div>
      </div>
    </div>
  );
}
