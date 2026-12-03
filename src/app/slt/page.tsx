import type { Metadata } from "next";
import { SltBrief } from "@/components/slt/slt-brief";
import type { SltOverview } from "@/lib/briefings/slt-rules";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { getSltRun, getSltRuns } from "@/lib/tasks";

export const metadata: Metadata = { title: "SLT brief · JEFF" };

// Always read fresh. Re-run now runs the whole brief, so allow five minutes.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function SltPage({ searchParams }: PageProps<"/slt">) {
  const { run, week, mode } = await searchParams;
  if (!isSupabaseConfigured()) {
    return <p className="p-6 text-sm text-hud-muted">Supabase is not connected yet.</p>;
  }

  const runs = await getSltRuns();
  // ?run=<id> picks one run. ?week=<Monday> picks that week's latest run.
  const picked =
    (typeof run === "string" && UUID.test(run) && runs.find((r) => r.id === run)) ||
    (typeof week === "string" && DATE.test(week) && runs.find((r) => r.weekOf === week)) ||
    runs[0] ||
    null;
  const brief = picked ? await getSltRun<SltOverview>(picked.id) : null;

  return <SltBrief runs={runs} brief={brief} initialMeeting={mode === "meeting"} />;
}
