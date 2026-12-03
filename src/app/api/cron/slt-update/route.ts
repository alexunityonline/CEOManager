// SLT Weekly Brief, Mondays. vercel.json fires at 06:00 and 07:00 UTC and
// the run itself keeps only the one in the 07:00 UK hour, so it lands
// once, before 08:00, in both BST and GMT. `?force=1` runs it now (the
// CRON_SECRET header is still required).
import { runSltUpdateScheduled } from "@/lib/briefings/run";
import { briefingCron } from "@/lib/briefings/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = briefingCron("slt-update", (request) =>
  runSltUpdateScheduled({ force: request.nextUrl.searchParams.get("force") === "1" }),
);
