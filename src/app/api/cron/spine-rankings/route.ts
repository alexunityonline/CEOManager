// Spine SE Ranking pull, daily. Scheduled in vercel.json.
import { runSeRankingPull, spineCron } from "@/lib/spine/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = spineCron("spine-rankings", () => runSeRankingPull({ trigger: "cron" }));
