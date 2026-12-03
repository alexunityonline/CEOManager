// Afternoon pull of work due today that is still open, weekdays.
// vercel.json fires at 13:00 and 14:00 UTC and the run itself keeps only
// the one in the 14:00 UK hour, so the list is ready by 15:00 in both BST
// and GMT. `?force=1` runs it now (the CRON_SECRET header is still required).
import { briefingCron } from "@/lib/briefings/cron";
import { runDueTodayScheduled } from "@/lib/due-today";
import { NUDGES_ENABLED, NUDGES_OFF_MESSAGE } from "@/lib/features";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Switched off in CEO Manager (src/lib/features.ts), and its crons are
// out of vercel.json, so this only answers a manual call.
export const GET = briefingCron("due-today", async (request) =>
  NUDGES_ENABLED
    ? runDueTodayScheduled({ force: request.nextUrl.searchParams.get("force") === "1" })
    : { skipped: NUDGES_OFF_MESSAGE },
);
