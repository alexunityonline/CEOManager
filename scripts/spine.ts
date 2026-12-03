// Runs a Spine pull by hand, exactly as the cron job would.
// Usage: npm run spine -- map [--client <name>] [--dry-run] [--reread]
//        npm run spine -- crawl [--client <name>] [--force] [--minutes <n>]
//        npm run spine -- rankings [--client <name>]
//        npm run spine -- old-urls [--client <name>] [--force]
//        npm run spine -- score [--client <name>]
// map --dry-run reads and normalises but writes nothing to Supabase.
// map --reread forces the map layout to be read again.
// crawl --force starts a fresh crawl even if one ran this week.
// crawl --minutes gives a local run more time than the cron's four minutes.
import "./env";
import { runCrawlPull, runMapPull, runOldUrlsPull, runScoring, runSeRankingPull } from "@/lib/spine/run";

async function main() {
  const args = process.argv.slice(2);
  const [job] = args.filter((a) => !a.startsWith("--"));
  const clientAt = args.indexOf("--client");
  const client = clientAt >= 0 ? args[clientAt + 1] : undefined;
  const dryRun = args.includes("--dry-run");

  const minutesAt = args.indexOf("--minutes");
  const minutes = minutesAt >= 0 ? Number(args[minutesAt + 1]) : 4;

  let results: { status: string }[];
  if (job === "map") {
    results = await runMapPull({ client, dryRun, rereadLayout: args.includes("--reread") });
  } else if (job === "crawl") {
    results = await runCrawlPull({ client, force: args.includes("--force"), budgetMs: minutes * 60_000 });
  } else if (job === "rankings") {
    results = await runSeRankingPull({ client });
  } else if (job === "old-urls") {
    results = await runOldUrlsPull({ client, force: args.includes("--force") });
  } else if (job === "score") {
    results = await runScoring({ client });
  } else {
    console.error("Usage: npm run spine -- <map|crawl|rankings|old-urls|score> [--client <name>] [--dry-run] [--reread] [--force] [--minutes <n>]");
    process.exit(1);
  }
  console.log(JSON.stringify(results, null, 2));
  if (results.some((r) => r.status === "failed")) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
