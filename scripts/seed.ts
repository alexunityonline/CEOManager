// Mock data for reviewing the board before the Trello migration.
//
//   npm run seed        adds (or resets) the mock clients and cards
//   npm run seed:clear  removes them again
//
// Every mock row has a fixed id starting 5eed, so clearing deletes
// exactly these rows and never touches real cards. Client names are
// invented, not real Unity Online clients.
import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "./env";

const db = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SECRET_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const id = (n: number) => `5eed0000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

const clients = [
  { id: id(101), name: "Harbour & Hale Dental", domain: "harbourhale.example", services: ["seo"] },
  { id: id(102), name: "Northgate Joinery", domain: "northgatejoinery.example", services: ["seo", "google_ads"] },
  { id: id(103), name: "Brightwell Pet Supplies", domain: "brightwellpets.example", services: ["google_ads", "meta"] },
  { id: id(104), name: "Kestrel Accountancy", domain: "kestrelaccounts.example", services: ["google_ads"] },
  { id: id(105), name: "Moorland Outdoor Co", domain: "moorlandoutdoor.example", services: ["seo", "google_ads", "meta"] },
];

const [harbour, northgate, brightwell, kestrel, moorland] = clients.map((c) => c.id);

type MockTask = { title: string; list: string; labels?: string[]; client?: string; body?: string };

const tasks: MockTask[] = [
  { list: "today", title: "Review Kestrel budget pacing before month end", labels: ["urgent"], client: kestrel },
  { list: "today", title: "Sign off October content plan", labels: ["partly_complete"], client: harbour, body: "Two briefs still need a target keyword." },
  { list: "today", title: "Prep 1:1 with Paid Marketing Manager" },
  { list: "today", title: "Pull TrueClicks high issues across Meta accounts", labels: ["unity_bot"] },

  { list: "tomorrow", title: "Draft Q4 performance summary", labels: ["partly_complete"], client: northgate },
  { list: "tomorrow", title: "Chase design on carousel creatives", client: brightwell },
  { list: "tomorrow", title: "Audit PMax asset groups", labels: ["unity_bot"], client: moorland },

  { list: "urgent", title: "Purchase conversions dropped on checkout", labels: ["urgent"], client: brightwell, body: "GA4 purchase events down since Monday. Check the GTM container version first." },
  { list: "urgent", title: "Reply to lead quality complaint", labels: ["urgent", "partly_complete"], client: kestrel },

  { list: "senior_leadership", title: "Resourcing plan for Q1 hires", labels: ["partly_complete"] },
  { list: "senior_leadership", title: "SLT slides: retention and upsell pipeline" },
  { list: "senior_leadership", title: "Propose AI OS pilot to leadership" },

  { list: "waiting_on_client", title: "Waiting on copy for new location pages", labels: ["waiting_on_client"], client: harbour },
  { list: "waiting_on_client", title: "Need Merchant Center access", labels: ["waiting_on_client"], client: moorland },
  { list: "waiting_on_client", title: "Awaiting sign-off on revised budget", labels: ["waiting_on_client", "partly_complete"], client: northgate },
];

const taskIds = tasks.map((_, i) => id(i + 1));

async function clear() {
  // Agent jobs for these cards go with them (on delete cascade).
  const t = await db.from("tasks").delete().in("id", taskIds);
  if (t.error) throw new Error(`Could not clear mock cards: ${t.error.message}`);
  const c = await db.from("clients").delete().in("id", clients.map((x) => x.id));
  if (c.error) throw new Error(`Could not clear mock clients: ${c.error.message}`);
}

async function seed() {
  const owner = await db.from("users").select("id").eq("role", "owner").limit(1).single();
  if (owner.error || !owner.data) throw new Error("No owner user. Run npm run db:push first.");

  const lists = await db.from("lists").select("id, key").eq("owner_id", owner.data.id).not("key", "is", null);
  if (lists.error || !lists.data?.length) throw new Error("No built-in lists. Run npm run db:push first.");
  const listIdByKey = Object.fromEntries(lists.data.map((l) => [l.key, l.id]));

  // Start clean so re-running resets the mock cards to their original state.
  await clear();

  const c = await db.from("clients").insert(clients);
  if (c.error) throw new Error(`Could not add mock clients: ${c.error.message}`);

  const perList: Record<string, number> = {};
  const rows = tasks.map((t, i) => {
    perList[t.list] = (perList[t.list] ?? 0) + 1;
    return {
      id: taskIds[i],
      owner_id: owner.data.id,
      title: t.title,
      body: t.body ?? null,
      list_id: listIdByKey[t.list],
      labels: t.labels ?? [],
      client_id: t.client ?? null,
      source: "web",
      position: perList[t.list] * 1000,
    };
  });

  const r = await db.from("tasks").insert(rows);
  if (r.error) throw new Error(`Could not add mock cards: ${r.error.message}`);
}

const mode = process.argv[2];
(mode === "clear" ? clear() : seed())
  .then(() => {
    console.log(
      mode === "clear"
        ? "Mock clients and cards removed."
        : `Added ${clients.length} mock clients and ${tasks.length} mock cards.`,
    );
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
