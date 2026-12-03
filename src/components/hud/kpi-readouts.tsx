import type { ScheduleHealth } from "@/lib/briefings/common";
import type { PaidOverview } from "@/lib/briefings/paid-manager";
import type { SeoOverview } from "@/lib/briefings/seo-manager";
import { cn } from "@/lib/utils";
import { LEVEL_BG, LEVEL_TEXT } from "./briefing-panels";

type Props = {
  seo: SeoOverview | null;
  paid: PaidOverview | null;
  // "corners" sits over the orb stage. "grid" is the phone layout.
  variant: "corners" | "grid";
  className?: string;
};

// Sum of two briefing counts. Unknown only if both are unknown.
function sum(a: number | null | undefined, b: number | null | undefined): number | null {
  return a == null && b == null ? null : (a ?? 0) + (b ?? 0);
}

function split(seo: number | null | undefined, paid: number | null | undefined): string {
  return `SEO ${seo ?? "–"} · Paid ${paid ?? "–"}`;
}

// The four headline numbers from the latest SEO and Paid briefings.
export function KpiReadouts({ seo, paid, variant, className }: Props) {
  const corners = variant === "corners";
  const criticalRisks = (seo?.risks?.critical ?? 0) + (paid?.risks?.critical ?? 0);

  const readouts = [
    <ScheduleReadout key="seo" label="SEO · on schedule" s={seo?.schedule ?? null} />,
    <ScheduleReadout key="paid" label="Paid · on schedule" s={paid?.schedule ?? null} alignRight={corners} />,
    <CountReadout
      key="overdue"
      label="Overdue"
      value={sum(seo?.overdue, paid?.overdue)}
      detail={split(seo?.overdue, paid?.overdue)}
    />,
    <CountReadout
      key="risks"
      label="Risks & cases"
      value={sum(seo?.risks?.total, paid?.risks?.total)}
      detail={criticalRisks > 0 ? `${split(seo?.risks?.total, paid?.risks?.total)} · ${criticalRisks} critical` : split(seo?.risks?.total, paid?.risks?.total)}
      danger={criticalRisks > 0}
      alignRight={corners}
    />,
  ];

  if (!corners) {
    return (
      <div className={cn("grid grid-cols-2 gap-4 lg:grid-cols-4", className)}>
        {readouts.map((r, i) => (
          <div key={i} className="hud-panel p-5">
            {r}
          </div>
        ))}
      </div>
    );
  }

  const spots = ["left-0 top-2", "right-0 top-2", "left-0 bottom-2", "right-0 bottom-2"];
  return (
    <div className={cn("pointer-events-none absolute inset-0 z-10", className)}>
      {readouts.map((r, i) => (
        <div key={i} className={cn("absolute w-36 xl:w-40", spots[i])}>
          {r}
        </div>
      ))}
    </div>
  );
}

function ScheduleReadout({ label, s, alignRight }: { label: string; s: ScheduleHealth | null; alignRight?: boolean }) {
  // Runs saved before `total` existed stored the client count as `clients`.
  const total = s ? (s.total ?? (s as ScheduleHealth & { clients?: number }).clients ?? 0) : 0;
  const delta = s && (
    <span className={cn("hud-display text-[13px]", LEVEL_TEXT[s.level])}>
      {s.delta > 0 ? "+" : ""}
      {s.delta}pp
    </span>
  );
  return (
    <div className={alignRight ? "text-right" : undefined}>
      <p className="hud-label">{label}</p>
      <p className={cn("flex items-baseline gap-1.5", alignRight && "justify-end")}>
        {alignRight && delta}
        <span className="hud-display text-[32px] leading-tight">{s ? `${s.teamPct}%` : "–"}</span>
        {!alignRight && delta}
      </p>
      {!s && <p className="mt-2 text-[13px] text-hud-faint">Waiting for the first briefing</p>}
      {s && (
        <>
          <div
            className="relative mt-2 h-1.5 rounded-full bg-hud-line"
            role="img"
            aria-label={`${s.teamPct}% complete against a baseline of ${s.baselinePct}%`}
          >
            <div className={cn("h-full rounded-full", LEVEL_BG[s.level])} style={{ width: `${Math.min(100, s.teamPct)}%` }} />
            <div
              className="absolute -top-1 h-3.5 w-0.5 rounded-full bg-hud-text"
              style={{ left: `${Math.min(100, s.baselinePct)}%` }}
              aria-hidden="true"
            />
          </div>
          <p className="mt-1 text-[13px] text-hud-muted tabular-nums">
            {s.complete}/{total} · base {s.baselinePct}%
          </p>
        </>
      )}
    </div>
  );
}

function CountReadout({
  label,
  value,
  detail,
  danger,
  alignRight,
}: {
  label: string;
  value: number | null;
  detail: string;
  danger?: boolean;
  alignRight?: boolean;
}) {
  return (
    <div className={alignRight ? "text-right" : undefined}>
      <p className="hud-label">{label}</p>
      <p className={cn("hud-display mt-1 text-[32px] leading-tight", danger && "text-hud-danger")}>{value ?? "–"}</p>
      <p className="mt-2 text-[13px] text-hud-muted">{detail}</p>
    </div>
  );
}
