// Drafts a nudge by hand and prints it, without saving anything.
// Usage: npm run nudge -- <seo|paid> ["Full Name"]
// With no name it lists who is on the latest run's overdue list.
import "./env";
import { draftNudge, type NudgeBriefing } from "@/lib/nudges";
import { getLatestBriefing } from "@/lib/tasks";
import { teamsChatLink } from "@/lib/teams-link";

const BRIEFINGS: Record<string, NudgeBriefing> = { seo: "seo_manager", paid: "paid_marketing_manager" };

async function main() {
  const [team, name] = process.argv.slice(2);
  const briefing = BRIEFINGS[team];
  if (!briefing) {
    console.error('Usage: npm run nudge -- <seo|paid> ["Full Name"]');
    process.exit(1);
  }

  if (!name) {
    const latest = await getLatestBriefing<{ overdueByConsultant?: { name: string; count: number }[] }>(briefing);
    console.log(latest ? `Run ${latest.createdAt}` : "No briefing has run.");
    for (const p of latest?.overview.overdueByConsultant ?? []) console.log(`${String(p.count).padStart(3)}  ${p.name}`);
    return;
  }

  const draft = await draftNudge(briefing, name, { save: false });
  if ("error" in draft) {
    console.error(draft.error);
    process.exit(1);
  }
  const emails = draft.people.flatMap((p) => (p.email ? [p.email] : []));
  console.log(
    JSON.stringify(
      {
        recipient: draft.recipient,
        emailFound: draft.people.map((p) => ({ name: p.name, found: p.email !== null })),
        draftedBy: draft.draftedBy,
        items: draft.items.length,
        chars: draft.body.length,
        body: draft.body,
        linkChars: teamsChatLink(emails, draft.body).length,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
