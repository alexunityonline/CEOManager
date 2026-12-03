import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ClientDetail, type Filters } from "@/components/spine/client-detail";
import { SpineShell } from "@/components/spine/shell";
import { getSpineClientDetail } from "@/lib/spine/queries";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: PageProps<"/spine/[id]">): Promise<Metadata> {
  const { id } = await params;
  const detail = UUID.test(id) && isSupabaseConfigured() ? await getSpineClientDetail(id) : null;
  return { title: `${detail?.client.name ?? "Spine"} · Spine · JEFF` };
}

function one(v: string | string[] | undefined): string | undefined {
  return typeof v === "string" ? v : undefined;
}

export default async function SpineClientPage({ params, searchParams }: PageProps<"/spine/[id]">) {
  const { id } = await params;
  const q = await searchParams;
  if (!isSupabaseConfigured()) {
    return <p className="p-6 text-sm text-hud-muted">Supabase is not connected yet.</p>;
  }
  if (!UUID.test(id)) notFound();
  const detail = await getSpineClientDetail(id);
  if (!detail) notFound();

  const pillar = one(q.pillar);
  const severity = one(q.severity);
  const filters: Filters = {
    pillar: pillar === "technical" || pillar === "mapping" || pillar === "preflight" ? pillar : null,
    severity: severity === "critical" || severity === "high" || severity === "medium" || severity === "low" ? severity : null,
    map: one(q.map) === "1",
  };

  return (
    <SpineShell
      crumb={
        <>
          <span className="text-hud-faint">/</span>
          <Link href={`/spine/${id}`} className="hud-label text-[10px] text-hud-text hover:text-hud-accent">
            {detail.client.name}
          </Link>
        </>
      }
    >
      <ClientDetail detail={detail} filters={filters} />
    </SpineShell>
  );
}
