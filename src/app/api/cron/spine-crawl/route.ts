// Spine crawl, daily. Each client is crawled about once a week, and big
// sites carry on over several days. Scheduled in vercel.json.
import { runCrawlPull, spineCron } from "@/lib/spine/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = spineCron("spine-crawl", () => runCrawlPull({ trigger: "cron" }));
