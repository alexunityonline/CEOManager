"use client";

import { LayoutDashboard, Presentation, SquareKanban, Telescope } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Board } from "@/components/board/board";
import { AppMark, AppWordmark } from "@/components/brand/app-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import type { BoardData, Task } from "@/lib/board";
import type { PaidOverview } from "@/lib/briefings/paid-manager";
import type { SeoOverview } from "@/lib/briefings/seo-manager";
import type { DueTodayOverview } from "@/lib/due-today";
import type { DueMessage } from "@/lib/messages";
import type { SentNudge } from "@/lib/nudges";
import type { AgentQueueJob, LatestBriefing, SltSummary } from "@/lib/tasks";
import { cn } from "@/lib/utils";
import { Clock } from "./clock";
import { CommandView } from "./command-view";
import { FutureSuggestions } from "./future-suggestions";

export type View = "command" | "board" | "future";

// "Board" is Day to Day, the default board. Future has its own tab.
const VIEWS: { id: View; name: string; icon: typeof LayoutDashboard }[] = [
  { id: "command", name: "Overview", icon: LayoutDashboard },
  { id: "board", name: "Board", icon: SquareKanban },
  { id: "future", name: "Future", icon: Telescope },
];

type Props = {
  board: BoardData;
  suggestions: Task[];
  agentQueue: { jobs: AgentQueueJob[]; total: number } | null;
  seoBriefing: LatestBriefing<SeoOverview> | null;
  paidBriefing: LatestBriefing<PaidOverview> | null;
  sltSummary: SltSummary | null;
  nudges: SentNudge[];
  messages: DueMessage[];
  dueToday: LatestBriefing<DueTodayOverview> | null;
  initialView: View;
};

// A weekday briefing that has run within four days (covers a weekend) is live.
const BRIEFING_FRESH_MS = 4 * 86_400_000;

export function Dashboard({ board, suggestions, agentQueue, seoBriefing, paidBriefing, sltSummary, nudges, messages, dueToday, initialView }: Props) {
  const [view, setView] = useState<View>(initialView);

  function switchView(next: View) {
    setView(next);
    // Keep the view in the URL so a refresh lands in the same place.
    window.history.replaceState(null, "", next === "command" ? "/" : `?view=${next}`);
  }

  // The page only renders the dashboard once the board has loaded, so
  // Board and Database are connected here. Briefings are connected once
  // a briefing has run recently.
  const [renderedAt] = useState(() => Date.now());
  const briefingsLive = [seoBriefing, paidBriefing].some(
    (b) => b !== null && renderedAt - Date.parse(b.createdAt) < BRIEFING_FRESH_MS,
  );

  return (
    <div className="flex h-dvh flex-col bg-hud-bg">
      <header className="sticky top-0 z-20 border-b border-hud-line bg-hud-panel-2/95 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-[1376px] items-center gap-4 px-4 sm:px-6 lg:px-8">
          {/* Home is the overview. The wordmark is too wide for a phone header, so the mark stands in. */}
          <Link
            href="/"
            onClick={(e) => {
              e.preventDefault();
              switchView("command");
            }}
            className="inline-flex shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hud-accent"
          >
            <AppMark size={32} className="sm:hidden" />
            <span className="hidden sm:inline-flex">
              <AppWordmark height={22} />
            </span>
          </Link>

          <nav className="flex min-w-0 flex-1 items-center justify-center gap-1" aria-label="View">
            {VIEWS.map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                onClick={() => switchView(id)}
                className={cn(
                  "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors sm:px-3.5",
                  view === id
                    ? "bg-[color-mix(in_oklab,var(--hud-accent)_10%,transparent)] text-hud-accent"
                    : "text-hud-muted hover:bg-hud-panel hover:text-hud-text",
                )}
              >
                <Icon className="size-4" />
                <span className="hidden sm:inline">{name}</span>
              </button>
            ))}
            <Link
              href="/slt"
              className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-hud-muted transition-colors hover:bg-hud-panel hover:text-hud-text sm:px-3.5"
            >
              <Presentation className="size-4" />
              <span className="hidden sm:inline">SLT brief</span>
            </Link>
          </nav>

          <div className="flex shrink-0 items-center gap-3">
            <span
              className={cn("hidden items-center gap-1.5 text-xs text-hud-faint md:inline-flex")}
              title={briefingsLive ? "Briefings ran in the last four days" : "No recent briefing run"}
            >
              <span className={cn("inline-block size-2 rounded-full", briefingsLive ? "bg-hud-ok" : "bg-hud-faint")} aria-hidden="true" />
              {briefingsLive ? "Briefings live" : "Briefings not run yet"}
            </span>
            <Clock />
            <ThemeToggle />
          </div>
        </div>
      </header>

      {view === "command" ? (
        <CommandView
          board={board}
          agentQueue={agentQueue}
          seoBriefing={seoBriefing}
          paidBriefing={paidBriefing}
          sltSummary={sltSummary}
          nudges={nudges}
          messages={messages}
          dueToday={dueToday}
          onOpenBoard={() => switchView("board")}
        />
      ) : view === "future" ? (
        <>
          {/* The morning suggestions live with the cards they come from. */}
          {suggestions.length > 0 && (
            <FutureSuggestions
              className="px-4 pt-5 sm:px-6 lg:px-8"
              suggestions={suggestions}
              listNames={Object.fromEntries(board.lists.map((l) => [l.id, l.name]))}
            />
          )}
          {/* Keyed so switching boards starts clean rather than reusing drag state. */}
          <Board key={view} initial={board} kind="future" />
        </>
      ) : (
        <Board key={view} initial={board} kind="day_to_day" />
      )}
    </div>
  );
}
