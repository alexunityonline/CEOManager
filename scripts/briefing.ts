// Runs a briefing by hand, exactly as the cron job would, and prints the
// delivery report. Usage: npm run briefing -- <seo-manager|paid-manager|slt-update> [--dry-run]
// --dry-run pulls and computes but writes nothing to Supabase.
import "./env";
import { runPaidManagerBriefing } from "@/lib/briefings/paid-manager";
import { runPaidManager, runSeoManager, runSltUpdate } from "@/lib/briefings/run";
import { runSeoManagerBriefing } from "@/lib/briefings/seo-manager";
import { runSltUpdateBriefing } from "@/lib/briefings/slt-update";

const BRIEFINGS = {
  "seo-manager": { compute: runSeoManagerBriefing, deliver: runSeoManager },
  "paid-manager": { compute: runPaidManagerBriefing, deliver: runPaidManager },
  "slt-update": { compute: () => runSltUpdateBriefing(), deliver: () => runSltUpdate() },
} as const;

async function main() {
  const [name] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const dryRun = process.argv.includes("--dry-run");
  if (!(name in BRIEFINGS)) {
    console.error("Usage: npm run briefing -- <seo-manager|paid-manager|slt-update> [--dry-run]");
    process.exit(1);
  }
  const briefing = BRIEFINGS[name as keyof typeof BRIEFINGS];

  if (dryRun) {
    const result = await briefing.compute();
    const byKind: Record<string, number> = {};
    for (const i of result.items) byKind[i.kind] = (byKind[i.kind] ?? 0) + 1;
    console.log(JSON.stringify({ overview: result.overview, cardsByKind: byKind, sample: result.items.slice(0, 5) }, null, 2));
    return;
  }

  console.log(JSON.stringify(await briefing.deliver(), null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
