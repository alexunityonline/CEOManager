// Spine map pull, weekly. Scheduled in vercel.json.
import { runMapPull, spineCron } from "@/lib/spine/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = spineCron("spine-map", () => runMapPull({ trigger: "cron" }));
