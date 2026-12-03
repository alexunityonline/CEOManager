// Team members and their emails, copied from monday.com so a nudge can
// open a Teams chat with the right person. Briefings only carry names.
import "server-only";
import { isMondayConfigured, mondayQuery } from "@/lib/monday";
import { supabaseAdmin } from "@/lib/supabase/server";

// Re-read monday.com when the copy is older than this.
const STALE_MS = 7 * 86_400_000;
// A name that is not on monday.com must not trigger a sync on every click.
const RETRY_MS = 3_600_000;

type Row = { name: string; email: string; synced_at: string };

async function readMembers(): Promise<Row[]> {
  const { data, error } = await supabaseAdmin()
    .from("team_members")
    .select("name, email, synced_at")
    .eq("active", true)
    .order("monday_user_id");
  if (error) throw new Error(`Could not read team members: ${error.message}`);
  return (data ?? []) as Row[];
}

// Copies every active monday.com user (not guests) into team_members,
// with the monday.com teams they are on. Anyone monday.com no longer
// returns is marked inactive.
export async function syncTeamMembers(): Promise<number> {
  const data = await mondayQuery<{
    users: { id: string; name: string; email: string }[];
    teams: { name: string; users: { id: string }[] }[];
  }>(`query {
    users(limit: 1000, kind: non_guests) { id name email }
    teams { name users { id } }
  }`);
  const teamsOf = new Map<string, string[]>();
  for (const team of data.teams) {
    for (const u of team.users) teamsOf.set(String(u.id), [...(teamsOf.get(String(u.id)) ?? []), team.name.trim()]);
  }
  const now = new Date().toISOString();
  const rows = data.users
    .filter((u) => u.email && u.name)
    .map((u) => ({
      monday_user_id: String(u.id),
      name: u.name.trim(),
      email: u.email.trim().toLowerCase(),
      teams: teamsOf.get(String(u.id)) ?? [],
      active: true,
      synced_at: now,
    }));
  if (rows.length === 0) return 0;
  const db = supabaseAdmin();
  const { error } = await db.from("team_members").upsert(rows, { onConflict: "monday_user_id" });
  if (error) throw new Error(`Could not save team members: ${error.message}`);
  const { error: stale } = await db.from("team_members").update({ active: false }).lt("synced_at", now);
  if (stale) throw new Error(`Could not retire old team members: ${stale.message}`);
  return rows.length;
}

// Everyone on a monday.com team, by name. Syncs first when the copy is
// old or the team comes back empty.
export async function teamPeople(team: string): Promise<{ name: string; email: string }[]> {
  const read = async () => {
    const { data, error } = await supabaseAdmin()
      .from("team_members")
      .select("name, email, synced_at")
      .eq("active", true)
      .contains("teams", [team])
      .order("name")
      .order("monday_user_id");
    if (error) throw new Error(`Could not read the ${team}: ${error.message}`);
    return (data ?? []) as Row[];
  };
  let rows = await read();
  const newest = Math.max(0, ...rows.map((r) => Date.parse(r.synced_at)));
  if (isMondayConfigured() && (rows.length === 0 || Date.now() - newest > STALE_MS)) {
    try {
      await syncTeamMembers();
      rows = await read();
    } catch (err) {
      console.error("[team:sync]", err instanceof Error ? err.message : err);
    }
  }
  return rows.map((r) => ({ name: r.name, email: r.email }));
}

function lookup(rows: Row[], names: string[]): Map<string, string | null> {
  const byName = new Map<string, string[]>();
  const byFirst = new Map<string, string[]>();
  for (const r of rows) {
    const key = r.name.toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), r.email]);
    const first = key.split(/\s+/)[0];
    byFirst.set(first, [...(byFirst.get(first) ?? []), r.email]);
  }
  // Two people with the same name: no email, rather than the wrong chat.
  // The Paid board sometimes records a first name alone, which counts
  // only when one person has it.
  return new Map(
    names.map((n) => {
      const key = n.trim().toLowerCase();
      const emails = byName.get(key) ?? (key.includes(" ") ? [] : (byFirst.get(key) ?? []));
      return [n, emails.length === 1 ? emails[0] : null];
    }),
  );
}

// Email for each name, or null where there is no single match. Syncs from
// monday.com first when a name is missing or the copy is old.
export async function emailsFor(names: string[]): Promise<Map<string, string | null>> {
  let rows = await readMembers();
  let found = lookup(rows, names);

  const newest = Math.max(0, ...rows.map((r) => Date.parse(r.synced_at)));
  const age = Date.now() - newest;
  const missing = [...found.values()].some((e) => e === null);
  if (isMondayConfigured() && (age > STALE_MS || (missing && age > RETRY_MS))) {
    try {
      await syncTeamMembers();
      rows = await readMembers();
      found = lookup(rows, names);
    } catch (err) {
      // The nudge can still be drafted and copied without an email.
      console.error("[team:sync]", err instanceof Error ? err.message : err);
    }
  }
  return found;
}
