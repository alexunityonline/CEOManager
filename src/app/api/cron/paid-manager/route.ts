// Paid Marketing Manager briefing, weekdays. Scheduled in vercel.json.
import { runPaidManager } from "@/lib/briefings/run";
import { briefingCron } from "@/lib/briefings/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const GET = briefingCron("paid-manager", () => runPaidManager());
