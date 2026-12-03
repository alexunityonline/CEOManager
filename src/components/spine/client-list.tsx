import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { SectionHeading } from "@/components/hud/section-heading";
import type { SpineClientRow } from "@/lib/spine/queries";
import { cn } from "@/lib/utils";
import { RAG_CHIP, SEVERITY_CHIP } from "./shell";

const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const SOURCE_NAME: Record<string, string> = { map: "Map", crawl: "Crawl", se_ranking: "Ranks", scoring: "Scored" };

function RagChip({ rag, score, provisional }: { rag: "green" | "amber" | "red"; score: number; provisional: boolean }) {
  return (
    <span className={cn("hud-chip inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 font-display text-[11px] font-semibold tabular-nums", RAG_CHIP[rag])}>
      {score}
      <span className="text-[9px] uppercase tracking-wider opacity-80">{rag}</span>
      {provisional && (
        <span className="text-[9px] opacity-70" title="Over a third of this pillar's checks could not run">
          ?
        </span>
      )}
    </span>
  );
}

export function SpineClientList({ clients }: { clients: SpineClientRow[] }) {
  return (
    <section aria-labelledby="spine-clients">
      <SectionHeading id="spine-clients" title="Spine" detail={`${clients.length} test clients · worst first`} />
      <div className="hud-panel overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="hud-label text-left text-[9px]">
              <th className="px-3 py-2 font-semibold">Client</th>
              <th className="px-3 py-2 font-semibold">Overall</th>
              <th className="px-3 py-2 font-semibold">Technical</th>
              <th className="px-3 py-2 font-semibold">Mapping</th>
              <th className="px-3 py-2 font-semibold">Open issues</th>
              <th className="px-3 py-2 font-semibold">Map items</th>
              <th className="px-3 py-2 font-semibold">Last pulls</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((c) => (
              <tr key={c.id} className="border-t border-hud-line align-top hover:bg-hud-panel-2/60">
                <td className="px-3 py-2.5">
                  <Link href={`/spine/${c.id}`} className="font-medium hover:text-hud-accent">
                    {c.name}
                  </Link>
                  <div className="text-[11px] text-hud-faint">{c.domain}</div>
                </td>
                <td className="px-3 py-2.5">
                  {c.failedPulls.length ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-hud-amber" title={c.failedPulls.map((s) => c.pulls[s]?.error).filter(Boolean).join("\n")}>
                      <AlertTriangle className="size-3.5" />
                      {c.failedPulls.map((s) => SOURCE_NAME[s] ?? s).join(", ")} failed
                    </span>
                  ) : c.overall ? (
                    <RagChip {...c.overall} />
                  ) : (
                    <span className="text-hud-faint">–</span>
                  )}
                </td>
                {(["technical", "mapping"] as const).map((p) => (
                  <td key={p} className="px-3 py-2.5">
                    {c.pillars[p] ? (
                      <>
                        <RagChip {...c.pillars[p]!} />
                        {c.pillars[p]!.checksCantRun > 0 && (
                          <div className="mt-0.5 text-[10px] text-hud-faint">{c.pillars[p]!.checksCantRun} can&apos;t run</div>
                        )}
                      </>
                    ) : (
                      <span className="text-hud-faint">–</span>
                    )}
                  </td>
                ))}
                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {(["critical", "high", "medium", "low"] as const).map(
                      (s) =>
                        c.open[s] > 0 && (
                          <span key={s} className={cn("hud-chip rounded-sm px-1.5 py-0.5 text-[10px] tabular-nums", SEVERITY_CHIP[s])}>
                            {c.open[s]} {s}
                          </span>
                        ),
                    )}
                    {Object.values(c.open).every((n) => n === 0) && <span className="text-hud-faint">none</span>}
                  </div>
                </td>
                <td className="px-3 py-2.5 tabular-nums text-hud-muted">{c.mapItems || <span className="text-hud-faint">0</span>}</td>
                <td className="px-3 py-2.5">
                  <ul className="space-y-0.5 text-[11px]">
                    {(["map", "crawl", "se_ranking", "scoring"] as const).map((s) => {
                      const p = c.pulls[s];
                      return (
                        <li key={s} className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "inline-block size-1.5 rounded-full",
                              !p ? "bg-hud-faint" : p.status === "ok" ? "bg-hud-ok" : p.status === "failed" ? "bg-hud-danger" : "bg-hud-amber",
                            )}
                            aria-hidden="true"
                          />
                          <span className="text-hud-muted">{SOURCE_NAME[s]}</span>
                          <span className={p ? "text-hud-text" : "text-hud-faint"}>{p ? when.format(new Date(p.at)) : "never"}</span>
                        </li>
                      );
                    })}
                  </ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-hud-faint">
        Overall is the mean of the pillar scores with the worst RAG. Open issues count site problems and missing sources. Map items are suggested map
        updates and do not deduct.
      </p>
    </section>
  );
}
