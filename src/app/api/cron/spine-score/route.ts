// Spine scoring run, daily after the pulls. Scheduled in vercel.json.
import { runScoring, spineCron } from "@/lib/spine/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = spineCron("spine-score", () => runScoring({ trigger: "cron" }));
