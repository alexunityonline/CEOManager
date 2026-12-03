import type { Metadata } from "next";
import { SpineClientList } from "@/components/spine/client-list";
import { SpineShell } from "@/components/spine/shell";
import { getSpineClients } from "@/lib/spine/queries";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Spine · JEFF" };
export const dynamic = "force-dynamic";

export default async function SpinePage() {
  if (!isSupabaseConfigured()) {
    return <p className="p-6 text-sm text-hud-muted">Supabase is not connected yet.</p>;
  }
  const clients = await getSpineClients();
  return (
    <SpineShell>
      <SpineClientList clients={clients} />
    </SpineShell>
  );
}
