// Afternoon pull of work due today that is still open, weekdays.
// vercel.json fires at 13:00 and 14:00 UTC and the run itself keeps only
// the one in the 14:00 UK hour, so the list is ready by 15:00 in both BST
// and GMT. `?force=1` runs it now (the CRON_SECRET header is still required).
import { briefingCron } from "@/lib/briefings/cron";
import { runDueTodayScheduled } from "@/lib/due-today";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const GET = briefingCron("due-today", (request) =>
  runDueTodayScheduled({ force: request.nextUrl.searchParams.get("force") === "1" }),
);
