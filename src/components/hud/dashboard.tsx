"use client";

import { Activity, Orbit, SquareKanban, Telescope } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Board } from "@/components/board/board";
import { JeffMark, JeffWordmark } from "@/components/brand/jeff-logo";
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
const VIEWS: { id: View; name: string; icon: typeof Orbit }[] = [
  { id: "command", name: "Command", icon: Orbit },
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
  const status = [
    { name: "Board", ok: true },
    { name: "Database", ok: true },
    { name: "Briefings", ok: briefingsLive },
  ];

  return (
    <div className="flex h-dvh flex-col bg-hud-bg">
      <header className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-3 border-b border-hud-line px-4 py-3 lg:grid-cols-[1fr_auto_1fr]">
        <div className="min-w-0">
          {/* Home is the Command view. The wordmark is too wide for a phone header, so the orb stands in. */}
          <Link
            href="/"
            onClick={(e) => {
              e.preventDefault();
              switchView("command");
            }}
            className="inline-flex rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hud-accent"
          >
            <JeffMark size={28} className="sm:hidden" />
            <span className="hidden sm:inline-flex">
              <JeffWordmark height={24} />
            </span>
          </Link>
          <p className="hud-label mt-1 truncate text-[9px]">Performance command centre</p>
        </div>

        <div className="col-span-2 flex flex-col items-center gap-2 lg:col-span-1 lg:col-start-2 lg:row-start-1">
          <div className="flex rounded-sm border border-hud-line bg-hud-panel p-0.5" role="group" aria-label="View">
            {VIEWS.map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                onClick={() => switchView(id)}
                className={cn(
                  "flex items-center gap-1.5 rounded-[2px] px-3 py-1 font-display text-[12px] font-semibold tracking-[0.06em] uppercase transition-colors",
                  view === id
                    ? "bg-hud-accent text-[var(--hud-accent-ink)] shadow-[0_0_16px_-4px_var(--hud-glow)]"
                    : "text-hud-muted hover:text-hud-text",
                )}
              >
                <Icon className="size-3.5" />
                {name}
              </button>
            ))}
            {/* Spine has its own page: issues per client, not a view over the board. */}
            <Link
              href="/spine"
              className="flex items-center gap-1.5 rounded-[2px] px-3 py-1 font-display text-[12px] font-semibold tracking-[0.06em] uppercase text-hud-muted transition-colors hover:text-hud-text"
            >
              <Activity className="size-3.5" />
              Spine
            </Link>
          </div>
          <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1" aria-label="Status">
            {status.map((s) => (
              <li key={s.name} className="hud-label flex items-center gap-1.5 text-[9px]">
                <span
                  className={cn(
                    "inline-block size-1.5 rounded-full",
                    s.ok ? "bg-hud-ok shadow-[0_0_6px_var(--hud-ok)]" : "bg-hud-faint",
                  )}
                  aria-hidden="true"
                />
                {s.name} ·{" "}
                <span className={s.ok ? "text-hud-text" : "text-hud-faint"}>{s.ok ? "Connected" : "Not yet"}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="col-start-2 row-start-1 flex items-center justify-end gap-2 lg:col-start-3">
          <Clock />
          <ThemeToggle />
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
              className="border-b border-hud-line px-4 py-3"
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
