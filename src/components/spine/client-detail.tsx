import { AlertTriangle, ExternalLink } from "lucide-react";
import Link from "next/link";
import { SectionHeading } from "@/components/hud/section-heading";
import type { PillarScore, SpineClientDetail, SpineIssue } from "@/lib/spine/queries";
import { cn } from "@/lib/utils";
import { RAG_CHIP, SEVERITY_CHIP } from "./shell";

export type Filters = {
  pillar: "technical" | "mapping" | "preflight" | null;
  severity: "critical" | "high" | "medium" | "low" | null;
  map: boolean;
};

const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short" });

const PILLAR_NAME = { preflight: "Pre-flight", technical: "Technical and indexation", mapping: "Mapping and location targeting" } as const;
const SOURCE_NAME: Record<string, string> = { map: "Map", crawl: "Crawl", se_ranking: "SE Ranking", scoring: "Scoring" };
const CATEGORY_NAME: Record<SpineIssue["category"], string> = {
  site_wrong: "Site",
  measurement: "Measurement",
  map_out_of_date: "Map out of date",
  map_wrong: "Map wrong",
  missing_from_map: "Missing from map",
};

function isSite(i: SpineIssue): boolean {
  return i.category === "site_wrong" || i.category === "measurement";
}

function href(base: string, f: Filters, patch: Partial<Filters>): string {
  const next = { ...f, ...patch };
  const p = new URLSearchParams();
  if (next.pillar) p.set("pillar", next.pillar);
  if (next.severity) p.set("severity", next.severity);
  if (next.map) p.set("map", "1");
  const s = p.toString();
  return s ? `${base}?${s}` : base;
}

function FilterChip({ active, to, children }: { active: boolean; to: string; children: React.ReactNode }) {
  return (
    <Link
      href={to}
      className={cn(
        "rounded-sm border px-2 py-0.5 font-display text-[10px] font-semibold tracking-[0.08em] uppercase transition-colors",
        active ? "border-hud-accent bg-hud-accent text-[var(--hud-accent-ink)]" : "border-hud-line text-hud-muted hover:text-hud-text",
      )}
    >
      {children}
    </Link>
  );
}

function Score({ name, s }: { name: string; s: PillarScore | undefined }) {
  return (
    <div className="hud-panel px-3 py-2">
      <div className="hud-label text-[9px]">{name}</div>
      {s ? (
        <div className="mt-1 flex items-baseline gap-2">
          <span className="hud-display text-2xl">{s.score}</span>
          <span className={cn("hud-chip rounded-sm px-1.5 py-0.5 text-[9px] uppercase tracking-wider", RAG_CHIP[s.rag])}>{s.rag}</span>
          {s.provisional && <span className="text-[10px] text-hud-amber">provisional</span>}
          <span className="ml-auto text-[10px] text-hud-faint">
            {s.checksRun} ran{s.checksCantRun ? `, ${s.checksCantRun} can't` : ""}
          </span>
        </div>
      ) : (
        <div className="mt-1 text-hud-faint">–</div>
      )}
    </div>
  );
}

function Issue({ i }: { i: SpineIssue }) {
  const site = isSite(i);
  return (
    <li className={cn("hud-panel px-3 py-2.5", !site && "opacity-80")}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-display text-[11px] font-semibold tracking-wide text-hud-accent">{i.checkId}</span>
        <span className="text-sm font-medium">{i.checkName}</span>
        <span className={cn("hud-chip rounded-sm px-1.5 py-0.5 text-[9px] uppercase tracking-wider", SEVERITY_CHIP[i.severity])}>{i.severity}</span>
        {!site && <span className="hud-chip chip-bot rounded-sm px-1.5 py-0.5 text-[9px] uppercase tracking-wider">{CATEGORY_NAME[i.category]}</span>}
        {Boolean(i.evidence.regression) && <span className="hud-chip chip-urgent rounded-sm px-1.5 py-0.5 text-[9px] uppercase tracking-wider">alarm</span>}
        <span className="ml-auto flex items-center gap-3 text-[10px] text-hud-faint tabular-nums">
          {i.priority != null && site && (
            <span title="Priority score: severity x reach x time factor x bonus">
              score <span className="text-hud-text">{i.priority}</span>
            </span>
          )}
          <span title="First seen">{day.format(new Date(i.firstSeenAt))}</span>
          <span title="Last seen">to {day.format(new Date(i.lastSeenAt))}</span>
          {i.consecutiveRuns > 1 && <span title="Consecutive runs">×{i.consecutiveRuns}</span>}
        </span>
      </div>
      {i.entityUrl ? (
        <a
          href={i.entityUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-1 inline-flex max-w-full items-center gap-1 truncate text-[12px] text-hud-info hover:underline"
        >
          <span className="truncate">{i.entityUrl}</span>
          <ExternalLink className="size-3 shrink-0" />
        </a>
      ) : (
        <div className="mt-1 text-[12px] text-hud-muted">{i.entityKey}</div>
      )}
      <dl className="mt-1.5 grid gap-x-4 gap-y-0.5 text-[12px] sm:grid-cols-[auto_1fr]">
        <dt className="text-hud-faint">Expected</dt>
        <dd className="text-hud-muted">{i.expected}</dd>
        <dt className="text-hud-faint">Found</dt>
        <dd className="break-words">{i.found}</dd>
        {i.action && site && (
          <>
            <dt className="text-hud-faint">Action</dt>
            <dd className="text-hud-muted">
              {i.action}
              {i.estHours != null && <span className="text-hud-faint"> · about {i.estHours < 1 ? `${Math.round(i.estHours * 60)} min` : `${i.estHours} h`}</span>}
            </dd>
          </>
        )}
      </dl>
    </li>
  );
}

export function ClientDetail({ detail, filters }: { detail: SpineClientDetail; filters: Filters }) {
  const base = `/spine/${detail.client.id}`;
  const failed = Object.entries(detail.pulls).filter(([, p]) => p.status === "failed");
  const cantRun = Object.entries(detail.cantRun);

  const visible = detail.open.filter(
    (i) => (filters.map || isSite(i)) && (!filters.pillar || i.pillar === filters.pillar) && (!filters.severity || i.severity === filters.severity),
  );
  const byPillar = (["preflight", "technical", "mapping"] as const)
    .map((p) => ({ pillar: p, issues: visible.filter((i) => i.pillar === p) }))
    .filter((g) => g.issues.length);
  const mapCount = detail.open.filter((i) => !isSite(i)).length;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="hud-display text-xl">{detail.client.name}</h1>
        <p className="text-[12px] text-hud-faint">
          {detail.client.domain} · {detail.client.clientType.replace(/_/g, " ")}
          {detail.client.goLiveDate && ` · live since ${day.format(new Date(detail.client.goLiveDate))}`}
          {detail.scoredAt && ` · scored ${when.format(new Date(detail.scoredAt))}`}
        </p>
      </div>

      {failed.length > 0 && (
        <div className="flex items-start gap-2 rounded-sm border border-hud-amber/50 bg-hud-amber/10 px-3 py-2 text-[12px]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-hud-amber" />
          <div>
            {failed.map(([source, p]) => (
              <p key={source}>
                <span className="font-medium text-hud-amber">{SOURCE_NAME[source] ?? source} failed</span> {when.format(new Date(p.at))}: {p.error ?? "no detail"}.{" "}
                <span className="text-hud-muted">The issues below are from the last good data.</span>
              </p>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <Score name="Technical and indexation" s={detail.pillars.technical} />
        <Score name="Mapping and location targeting" s={detail.pillars.mapping} />
      </div>

      {(cantRun.length > 0 || detail.layout?.needsConfirmation) && (
        <details className="text-[12px]">
          <summary className="cursor-pointer text-hud-muted hover:text-hud-text">
            {cantRun.length} check{cantRun.length === 1 ? "" : "s"} could not run
            {detail.layout?.needsConfirmation && ", and the map layout needs confirming"}
          </summary>
          <ul className="mt-1.5 space-y-0.5 pl-4 text-hud-muted">
            {cantRun.map(([id, reason]) => (
              <li key={id}>
                <span className="font-display text-[11px] font-semibold text-hud-faint">{id}</span> {reason}
              </li>
            ))}
            {detail.layout?.notes.map((n) => (
              <li key={n}>
                <span className="font-display text-[11px] font-semibold text-hud-faint">MAP</span> {n}
              </li>
            ))}
          </ul>
        </details>
      )}

      <section aria-labelledby="spine-issues">
        <SectionHeading id="spine-issues" title="Open issues" detail={`${visible.length} shown of ${detail.open.length}`} />
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          <FilterChip active={!filters.pillar} to={href(base, filters, { pillar: null })}>
            All pillars
          </FilterChip>
          {(["preflight", "technical", "mapping"] as const).map((p) => (
            <FilterChip key={p} active={filters.pillar === p} to={href(base, filters, { pillar: filters.pillar === p ? null : p })}>
              {PILLAR_NAME[p]}
            </FilterChip>
          ))}
          <span className="mx-1 h-4 w-px bg-hud-line" aria-hidden="true" />
          {(["critical", "high", "medium", "low"] as const).map((s) => (
            <FilterChip key={s} active={filters.severity === s} to={href(base, filters, { severity: filters.severity === s ? null : s })}>
              {s}
            </FilterChip>
          ))}
          <span className="mx-1 h-4 w-px bg-hud-line" aria-hidden="true" />
          <FilterChip active={filters.map} to={href(base, filters, { map: !filters.map })}>
            Map items ({mapCount})
          </FilterChip>
        </div>

        {byPillar.length === 0 ? (
          <p className="text-sm text-hud-muted">Nothing open matches these filters.</p>
        ) : (
          byPillar.map((g) => (
            <div key={g.pillar} className="mb-5">
              <h3 className="hud-label mb-2 text-[9px]">
                {PILLAR_NAME[g.pillar]} <span className="text-hud-faint">· {g.issues.length}</span>
              </h3>
              <ul className="space-y-1.5">
                {g.issues.map((i) => (
                  <Issue key={i.id} i={i} />
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      <details className="text-[12px]">
        <summary className="hud-label cursor-pointer text-[9px] hover:text-hud-text">
          Resolved in the last 7 days · {detail.resolved.length}
        </summary>
        {detail.resolved.length === 0 ? (
          <p className="mt-2 text-hud-faint">Nothing resolved yet. An issue moves here when its check passes on a later run.</p>
        ) : (
          <ul className="mt-2 space-y-1">
            {detail.resolved.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-2 text-hud-muted">
                <span className="font-display text-[11px] font-semibold text-hud-faint">{i.checkId}</span>
                <span className="truncate">{i.entityUrl ?? i.entityKey}</span>
                <span className="ml-auto text-hud-faint">resolved {i.resolvedAt && day.format(new Date(i.resolvedAt))}</span>
              </li>
            ))}
          </ul>
        )}
      </details>
    </div>
  );
}
