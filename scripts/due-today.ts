// Runs the afternoon "due today" pull by hand.
// Usage: npm run due-today [-- --dry-run]
// --dry-run pulls and prints counts but writes nothing to Supabase.
import "./env";
import { computeDueToday, runDueToday } from "@/lib/due-today";

async function main() {
  if (process.argv.includes("--dry-run")) {
    const o = await computeDueToday();
    console.log(
      JSON.stringify(
        {
          runDate: o.runDate,
          total: o.total,
          errors: o.errors,
          people: o.people.map((p) => ({
            name: p.name,
            count: p.items.length,
            teams: [...new Set(p.items.map((i) => i.team))],
          })),
          sample: o.people[0]?.items.slice(0, 3) ?? [],
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log(JSON.stringify(await runDueToday(), null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
