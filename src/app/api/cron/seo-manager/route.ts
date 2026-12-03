// SEO Manager briefing, weekdays. Scheduled in vercel.json.
import { runSeoManager } from "@/lib/briefings/run";
import { briefingCron } from "@/lib/briefings/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const GET = briefingCron("seo-manager", () => runSeoManager());
