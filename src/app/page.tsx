import type { Metadata } from "next";
import { cache } from "react";
import { Dashboard, type View } from "@/components/hud/dashboard";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import type { PaidOverview } from "@/lib/briefings/paid-manager";
import type { SeoOverview } from "@/lib/briefings/seo-manager";
import { APP_NAME, appIcons, waitingOnOwner } from "@/lib/app-icons";
import type { DueTodayOverview } from "@/lib/due-today";
import { NUDGES_ENABLED } from "@/lib/features";
import { getDueMessages, getRecentNudges } from "@/lib/nudges";
import { getAgentQueue, getAwaitingAgentJobCount, getBoard, getFutureSuggestions, getLatestBriefing, getLatestSltSummary } from "@/lib/tasks";

// Always read fresh from Supabase. The board is live data.
export const dynamic = "force-dynamic";

// Shared by the page and its metadata, so each query runs once per render.
const loadBoard = cache(getBoard);
const loadAwaitingJobs = cache(() => getAwaitingAgentJobCount().catch(() => null));
const loadDueMessages = cache(() => getDueMessages().catch(() => []));

// The tab shows the amber orb and "(3) CEO Manager" while something is waiting on
// Alex. Every Server Action revalidates "/", which re-renders this too, so it
// follows the board with no polling.
export async function generateMetadata(): Promise<Metadata> {
  if (!isSupabaseConfigured()) return {};
  const [board, awaitingJobs, messages] = await Promise.all([
    loadBoard().catch(() => null),
    loadAwaitingJobs(),
    NUDGES_ENABLED ? loadDueMessages() : Promise.resolve([]),
  ]);
  // Group messages due to send wait on Alex too (only when switched on).
  const count = (board ? waitingOnOwner(board, awaitingJobs) : 0) + messages.length;
  return count > 0 ? { title: `(${count}) ${APP_NAME}`, icons: appIcons("alert") } : {};
}

export default async function Home({ searchParams }: PageProps<"/">) {
  const { view } = await searchParams;
  const initialView: View = view === "board" || view === "future" ? view : "command";

  if (!isSupabaseConfigured()) {
    return (
      <SetupNotice title="Supabase is not connected yet">
        Copy <code>.env.example</code> to <code>.env</code>, fill in the three values, then restart{" "}
        <code>npm run dev</code>.
      </SetupNotice>
    );
  }

  const [result, suggestions, agentQueue, seoBriefing, paidBriefing, sltSummary, nudges, messages, dueToday] = await Promise.all([
    loadBoard().then(
      (board) => ({ ok: true as const, board }),
      (err: unknown) => ({ ok: false as const, message: err instanceof Error ? err.message : "Unknown error." }),
    ),
    // Side panels, so a failure shows an empty panel rather than no page.
    getFutureSuggestions().catch(() => []),
    getAgentQueue().catch(() => null),
    getLatestBriefing<SeoOverview>("seo_manager").catch(() => null),
    getLatestBriefing<PaidOverview>("paid_marketing_manager").catch(() => null),
    getLatestSltSummary().catch(() => null),
    getRecentNudges().catch(() => []),
    NUDGES_ENABLED ? loadDueMessages() : Promise.resolve([]),
    NUDGES_ENABLED ? getLatestBriefing<DueTodayOverview>("due_today").catch(() => null) : Promise.resolve(null),
  ]);

  if (!result.ok) {
    return (
      <SetupNotice title="Could not load the board">
        {result.message} If this is a fresh project, run <code>npm run db:push</code> to apply the migrations.
      </SetupNotice>
    );
  }

  return (
    <Dashboard
      board={result.board}
      suggestions={suggestions}
      agentQueue={agentQueue}
      seoBriefing={seoBriefing}
      paidBriefing={paidBriefing}
      sltSummary={sltSummary}
      nudges={nudges}
      messages={messages}
      dueToday={dueToday}
      initialView={initialView}
    />
  );
}

function SetupNotice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <div className="hud-panel max-w-md p-5 text-sm">
        <p className="hud-label mb-2">CEO Manager · Setup</p>
        <h1 className="mb-2 font-semibold">{title}</h1>
        <p className="text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:text-foreground">
          {children}
        </p>
      </div>
    </main>
  );
}
