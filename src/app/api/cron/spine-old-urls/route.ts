// Spine old URL pull for MIG-01, daily. Each client in its 90-day launch
// window is checked about once a week. Scheduled in vercel.json.
import { runOldUrlsPull, spineCron } from "@/lib/spine/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = spineCron("spine-old-urls", () => runOldUrlsPull({ trigger: "cron" }));
