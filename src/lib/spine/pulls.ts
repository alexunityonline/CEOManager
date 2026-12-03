// Spine clients and the pull log. Every source pull records a row in
// spine_pulls, so a failure is visible on screen and earlier data stays.
import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { ClientType } from "./map-reader";

export type SpineSource = "map" | "crawl" | "gsc" | "se_ranking" | "ga4" | "scoring" | "old_urls";

export type SpineClient = {
  id: string;
  name: string;
  domain: string;
  client_type: ClientType;
  map_board_id: number | null;
  gsc_property: string | null;
  ga4_property_id: string | null;
  se_ranking_project_id: number | null;
  go_live_date: string | null;
};

export async function activeSpineClients(nameFilter?: string): Promise<SpineClient[]> {
  const { data, error } = await supabaseAdmin()
    .from("spine_clients")
    .select("id, name, domain, client_type, map_board_id, gsc_property, ga4_property_id, se_ranking_project_id, go_live_date")
    .eq("active", true)
    .order("name");
  if (error) throw new Error(`Reading Spine clients failed: ${error.message}`);
  const clients = (data ?? []) as SpineClient[];
  if (!nameFilter) return clients;
  const needle = nameFilter.toLowerCase();
  return clients.filter((c) => c.name.toLowerCase().includes(needle));
}

export async function startPull(clientId: string, source: SpineSource, trigger: "cron" | "manual"): Promise<string> {
  const { data, error } = await supabaseAdmin()
    .from("spine_pulls")
    .insert({ spine_client_id: clientId, source, trigger })
    .select("id")
    .single();
  if (error || !data) throw new Error(`Starting the ${source} pull failed: ${error?.message ?? "no row"}`);
  return data.id as string;
}

export async function finishPull(
  pullId: string,
  status: "ok" | "failed",
  detail: { error?: string; stats?: Record<string, unknown> },
): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("spine_pulls")
    .update({ status, finished_at: new Date().toISOString(), error: detail.error ?? null, stats: detail.stats ?? {} })
    .eq("id", pullId);
  if (error) console.error(`[spine] Closing pull ${pullId} failed: ${error.message}`);
}
