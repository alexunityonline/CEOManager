// The eight sections of the SLT brief, plus the footer. Pure display:
// everything here reads one stored run. Colours come from the HUD tokens,
// which Meeting mode and print swap for a light palette.

import { useState } from "react";
import {
  bundleRisks,
  isGoodMove,
  isSlt,
  raisedText,
  STAKEHOLDER_NAMES,
  type Blocker,
  type DepartmentBlock,
  type MetricRow,
  type Risk,
  type RiskMarker,
  type SltOverview,
  type Stakeholder,
} from "@/lib/briefings/slt-rules";
import { shortUkDate } from "@/lib/uk-time";
import { cn } from "@/lib/utils";

const UNAVAILABLE = "(data unavailable)";

export function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  const id = `slt-s${n}`;
  return (
    <section aria-labelledby={id} className="slt-section">
      <div className="mb-3 flex items-center gap-3">
        <h2 id={id} className="hud-label shrink-0 text-hud-accent">
          {n}. {title}
        </h2>
        <span className="h-px flex-1 bg-hud-line" aria-hidden="true" />
      </div>
      {children}
    </section>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-hud-muted">{children}</p>;
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-sm leading-6 marker:text-hud-accent">
      {items.map((b, i) => (
        <li key={i}>{b}</li>
      ))}
    </ul>
  );
}

// ---- 1. Headline --------------------------------------------------------

export function Headline({ o }: { o: SltOverview }) {
  if (o.ai?.headline.length) return <Bullets items={o.ai.headline} />;
  const facts = [
    o.risks ? `${o.risks.length} open risks, ${o.risks.filter(isSlt).length} flagged for SLT by the rules.` : null,
    o.blockers ? `${o.blockers.length} blockers this week.` : null,
    o.onboarding ? `${o.onboarding.total} onboardings in flight, ${o.onboarding.completedLastWeek.length} completed last week.` : null,
  ].filter((f): f is string => f !== null);
  return (
    <div className="space-y-2">
      <Muted>AI summary unavailable{o.aiError ? `: ${o.aiError}` : "."} Rule-based facts only.</Muted>
      <Bullets items={facts} />
    </div>
  );
}

// ---- 2. Department performance -----------------------------------------

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });

function fmt(v: number | null, unit: MetricRow["unit"]): string {
  if (v === null) return "–";
  if (unit === "pct") return `${num.format(v)}%`;
  if (unit === "gbp") return gbp.format(v);
  return num.format(v);
}

function fmtDelta(r: MetricRow): string {
  if (r.delta === null) return "–";
  const sign = r.delta > 0 ? "+" : r.delta < 0 ? "−" : "";
  const abs = Math.abs(r.delta);
  if (r.unit === "pct") return `${sign}${num.format(abs)}pt`;
  if (r.unit === "gbp") return `${sign}${gbp.format(abs)}`;
  return `${sign}${num.format(abs)}`;
}

function Delta({ r }: { r: MetricRow }) {
  const good = isGoodMove(r);
  const arrow = r.delta === null || r.delta === 0 ? "" : r.delta > 0 ? "▲ " : "▼ ";
  return (
    <span
      className={cn("tabular-nums", good === true && "text-hud-ok", good === false && "text-hud-danger", good === null && "text-hud-muted")}
      title={good === null ? "No good direction set" : good ? "Moving the right way" : "Moving the wrong way"}
    >
      {arrow}
      {fmtDelta(r)}
    </span>
  );
}

function DepartmentTable({ d, read }: { d: DepartmentBlock; read: string | null }) {
  return (
    <div className="min-w-0 rounded-sm border border-hud-line bg-hud-panel/70 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="hud-display text-base text-hud-text">{d.title}</h3>
        <span className="hud-label text-[9px]">{d.latestWeek ? `w/e ${shortUkDate(d.latestWeek)}` : "no weeks"}</span>
      </div>
      {read && <p className="mt-1 text-[13px] leading-5 text-hud-muted">{read}</p>}
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-left text-hud-faint">
              <th className="py-1 pr-2 font-normal">Metric</th>
              <th className="py-1 pr-2 text-right font-normal">Latest</th>
              <th className="py-1 pr-2 text-right font-normal">12-wk avg</th>
              <th className="py-1 text-right font-normal">Delta</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r) => (
              <tr key={r.label} className={cn("border-t border-hud-line", r.flagged && "font-semibold")}>
                <td className="py-1 pr-2">{r.label}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{fmt(r.latest, r.unit)}</td>
                <td className="py-1 pr-2 text-right tabular-nums text-hud-muted">{fmt(r.baseline, r.unit)}</td>
                <td className="py-1 text-right">
                  <Delta r={r} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.missing.length > 0 && (
        <p className="mt-2 text-[12px] text-hud-amber">Missing on the latest row: {d.missing.join(", ")}.</p>
      )}
      {d.events.length > 0 && (
        <p className="mt-1 text-[12px] text-hud-muted">
          Event markers: {d.events.map((e) => `${shortUkDate(e.week)} ${e.marker}`).join(", ")}.
        </p>
      )}
    </div>
  );
}

export function Departments({ o, meeting }: { o: SltOverview; meeting: boolean }) {
  if (!o.departments) return <Muted>{UNAVAILABLE}</Muted>;
  return (
    <>
      <div className={cn("grid gap-3", !meeting && "lg:grid-cols-3")}>
        {o.departments.map((d) => (
          <DepartmentTable key={d.key} d={d} read={o.ai?.departmentReads[d.key] ?? null} />
        ))}
      </div>
      <p className="mt-2 text-[11px] text-hud-faint">
        Bold rows moved 10% or more against the 12-week average. Green and red show whether the move is good. Grey has no set
        direction.
      </p>
    </>
  );
}

// ---- 3. Wins ------------------------------------------------------------

export function Wins({ o }: { o: SltOverview }) {
  const goodMoves = (o.departments ?? []).flatMap((d) =>
    d.rows.filter((r) => r.flagged && isGoodMove(r) === true).map((r) => `${d.title} ${r.label} ${fmtDelta(r)} against the 12-week average.`),
  );
  const done = o.onboarding?.completedLastWeek;
  return (
    <div className="space-y-3 text-sm">
      <div>
        <h3 className="hud-label mb-1 text-[9px]">Risks closed</h3>
        {o.closedRisks === null ? (
          <Muted>No earlier week stored yet, so closed risks start from next week&apos;s brief.</Muted>
        ) : o.closedRisks.length === 0 ? (
          <Muted>No risks closed last week.</Muted>
        ) : (
          <Bullets items={o.closedRisks.map((r) => (r.client && !r.name.startsWith(r.client) ? `${r.client}: ${r.name}` : r.name))} />
        )}
      </div>
      <div>
        <h3 className="hud-label mb-1 text-[9px]">Onboards completed</h3>
        {!done ? (
          <Muted>{UNAVAILABLE}</Muted>
        ) : done.length === 0 ? (
          <Muted>No onboards completed last week, by either the Onboarding Complete date or a move to Completed.</Muted>
        ) : (
          <Bullets items={done.map((d) => d.name)} />
        )}
      </div>
      {goodMoves.length > 0 && (
        <div>
          <h3 className="hud-label mb-1 text-[9px]">Metrics moving the right way</h3>
          <Bullets items={goodMoves} />
        </div>
      )}
    </div>
  );
}

// ---- 4. Risks -----------------------------------------------------------

const MARKER_CHIP: Record<RiskMarker, string> = {
  SLT: "chip-slt",
  NEW: "chip-new",
  UPDATED: "chip-updated",
  STALE: "chip-stale",
};

export function Pill({ kind, children }: { kind: string; children: React.ReactNode }) {
  return (
    <span className={cn("hud-chip inline-flex items-center rounded-[2px] px-1 font-display text-[9px] font-semibold tracking-[0.06em]", kind)}>
      {children}
    </span>
  );
}

function RiskTable({ risks }: { risks: Risk[] }) {
  const bundles = bundleRisks(risks);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-[13px]">
        <thead>
          <tr className="text-left text-[11px] text-hud-faint">
            <th className="w-[16%] py-1 pr-3 font-normal">Client</th>
            <th className="w-[30%] py-1 pr-3 font-normal">Issue</th>
            <th className="w-[12%] py-1 pr-3 font-normal">Age</th>
            <th className="w-[10%] py-1 pr-3 font-normal">Owner</th>
            <th className="w-[10%] py-1 pr-3 font-normal">Status</th>
            <th className="py-1 font-normal">Latest update</th>
          </tr>
        </thead>
        <tbody>
          {bundles.flatMap((b) =>
            b.risks.map((r, i) => {
              const markers: RiskMarker[] = [...(isSlt(r) ? (["SLT"] as const) : []), ...r.markers];
              return (
                <tr key={r.id} className={cn("slt-row align-top", i === 0 && "border-t border-hud-line")}>
                  <td className="py-1.5 pr-3">
                    {i === 0 ? (
                      <>
                        <span className="font-medium">{b.client}</span>
                        {b.risks.length > 1 && <span className="block text-[11px] text-hud-amber">({b.risks.length} risks open)</span>}
                      </>
                    ) : (
                      <span className="text-hud-faint" aria-label="Same client">
                        ↳
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 pr-3">
                    <a href={r.url} target="_blank" rel="noreferrer" className="hover:text-hud-accent hover:underline">
                      {r.name}
                    </a>
                    {markers.length > 0 && (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {markers.map((m) => (
                          <Pill key={m} kind={MARKER_CHIP[m]}>
                            {m}
                          </Pill>
                        ))}
                      </span>
                    )}
                    {(r.sltReasons.length > 0 || r.multiDepartment) && (
                      <span className="mt-1 block text-[11px] text-hud-muted">
                        {[...r.sltReasons, r.multiDepartment].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 pr-3 text-[12px] text-hud-muted">{raisedText(r.ageDays)}</td>
                  <td className="py-1.5 pr-3 text-[12px]">{r.owner ?? "–"}</td>
                  <td className="py-1.5 pr-3 text-[12px]">
                    {r.progress}
                    {r.impact && <span className="block text-hud-faint">{r.impact}</span>}
                  </td>
                  <td className="py-1.5 text-[12px] leading-5 text-hud-muted">{r.latestUpdate ?? "–"}</td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Risks({ o }: { o: SltOverview }) {
  if (!o.risks) return <Muted>{UNAVAILABLE}</Muted>;
  if (o.risks.length === 0) return <Muted>No open risks in the risk groups.</Muted>;

  // A client goes to the SLT table if any of its risks does, so a bundle
  // is never split across the two.
  const bundles = bundleRisks(o.risks);
  const slt = bundles.filter((b) => b.risks.some(isSlt)).flatMap((b) => b.risks);
  const rest = bundles.filter((b) => !b.risks.some(isSlt));
  const byStakeholder = new Map<Stakeholder, Risk[]>();
  for (const b of rest) {
    const s = b.risks[0].stakeholder;
    byStakeholder.set(s, [...(byStakeholder.get(s) ?? []), ...b.risks]);
  }

  return (
    <div className="space-y-5">
      <div>
        <h3 className="hud-label mb-2 text-[9px]">4a. Needs SLT involvement · {slt.length}</h3>
        {slt.length ? <RiskTable risks={slt} /> : <Muted>None this week.</Muted>}
      </div>
      <div className="space-y-4">
        <h3 className="hud-label text-[9px]">4b. By stakeholder</h3>
        {byStakeholder.size === 0 && <Muted>Every open risk is in 4a.</Muted>}
        {(Object.keys(STAKEHOLDER_NAMES) as Stakeholder[])
          .filter((s) => byStakeholder.has(s))
          .map((s) => (
            <div key={s}>
              <h4 className="mb-1 text-[13px] font-medium">
                {STAKEHOLDER_NAMES[s]} <span className="text-hud-faint">· {byStakeholder.get(s)!.length}</span>
              </h4>
              <RiskTable risks={byStakeholder.get(s)!} />
            </div>
          ))}
      </div>
      {!o.ai && (
        <p className="text-[11px] text-hud-faint">
          AI step unavailable, so routing is by Facilitator and labels, and latest updates are blank.
        </p>
      )}
    </div>
  );
}

// ---- 5. Blockers --------------------------------------------------------

const BLOCKER_GROUPS: { kind: Blocker["kind"]; title: string }[] = [
  { kind: "onboarding", title: "Onboardings" },
  { kind: "risk", title: "Risks due by Sunday" },
  { kind: "task", title: "Tasks waiting and past deadline" },
];

const PREVIEW = 10;

function BlockerList({ items }: { items: Blocker[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, PREVIEW);
  return (
    <>
      <ul className="divide-y divide-hud-line text-[13px]">
        {shown.map((b) => (
          <li key={b.id} className="slt-row flex flex-wrap items-baseline gap-x-2 py-1.5">
            <a href={b.url} target="_blank" rel="noreferrer" className="font-medium hover:text-hud-accent hover:underline">
              {b.title}
            </a>
            <span className="text-hud-muted">{b.reason}</span>
            {b.owner && <span className="text-[12px] text-hud-faint">· {b.owner}</span>}
          </li>
        ))}
      </ul>
      {items.length > PREVIEW && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="slt-no-print hud-label mt-1 text-[9px] hover:text-hud-accent"
        >
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </>
  );
}

export function Blockers({ o }: { o: SltOverview }) {
  if (!o.blockers) return <Muted>{UNAVAILABLE}</Muted>;
  if (o.blockers.length === 0) return <Muted>Nothing blocking this week.</Muted>;
  return (
    <div className="space-y-4">
      {BLOCKER_GROUPS.map(({ kind, title }) => {
        const items = o.blockers!.filter((b) => b.kind === kind);
        if (kind === "task") items.sort((a, z) => (a.deadline ?? "").localeCompare(z.deadline ?? ""));
        return (
          <div key={kind}>
            <h3 className="hud-label mb-1 text-[9px]">
              {title} · {items.length}
            </h3>
            {items.length ? <BlockerList items={items} /> : <Muted>None.</Muted>}
          </div>
        );
      })}
    </div>
  );
}

// ---- 6. Onboarding and client numbers ----------------------------------

export function Onboarding({ o }: { o: SltOverview }) {
  const ob = o.onboarding;
  if (!ob) return <Muted>{UNAVAILABLE}</Muted>;
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-8">
        {ob.groups.map((g) => (
          <div key={g.id} className="rounded-sm border border-hud-line bg-hud-panel/70 px-2 py-2 text-center">
            <dd className={cn("hud-display text-2xl leading-none", g.count ? "text-hud-text" : "text-hud-faint")}>{g.count}</dd>
            <dt className="mt-1 text-[10px] leading-tight text-hud-muted">{g.title}</dt>
          </div>
        ))}
        <div className="rounded-sm border border-hud-accent/50 bg-hud-panel/70 px-2 py-2 text-center">
          <dd className="hud-display text-2xl leading-none text-hud-accent">{ob.total}</dd>
          <dt className="mt-1 text-[10px] leading-tight text-hud-muted">Total in flight</dt>
        </div>
      </dl>
      <div className="grid gap-4 text-sm md:grid-cols-2">
        <div>
          <h3 className="hud-label mb-1 text-[9px]">Completed last week · {ob.completedLastWeek.length}</h3>
          {ob.completedLastWeek.length ? (
            <Bullets items={ob.completedLastWeek.map((c) => c.name)} />
          ) : (
            <Muted>None. Neither the Onboarding Complete date nor a move to Completed shows one.</Muted>
          )}
        </div>
        <div>
          <h3 className="hud-label mb-1 text-[9px]">Churn and at risk · {ob.churn.length}</h3>
          {ob.churn.length ? (
            <ul className="space-y-1 text-[13px]">
              {ob.churn.map((c) => (
                <li key={`${c.source}:${c.id}`}>
                  <a href={c.url} target="_blank" rel="noreferrer" className="hover:text-hud-accent hover:underline">
                    {c.name}
                  </a>{" "}
                  <span className="text-hud-muted">
                    · {c.status}
                    {c.source === "risk" ? " (risk)" : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Muted>None flagged.</Muted>
          )}
        </div>
      </div>
    </div>
  );
}

// ---- 7. Week ahead ------------------------------------------------------

export function WeekAhead({ o }: { o: SltOverview }) {
  const items = o.weekAhead;
  return (
    <div className="space-y-3">
      {o.ai?.weekAhead.length ? (
        <Bullets items={o.ai.weekAhead} />
      ) : (
        <Muted>
          {items === null
            ? "Paid and SEO schedule data unavailable for this week. Confirm focus manually before the meeting."
            : "AI summary unavailable. The scheduled work is listed below."}
        </Muted>
      )}
      {items && (
        <details className="slt-no-print text-[13px]" open={!o.ai}>
          <summary className="hud-label cursor-pointer text-[9px] hover:text-hud-accent">
            Scheduled this week · {items.filter((i) => i.team === "paid").length} Paid, {items.filter((i) => i.team === "seo").length} SEO ·{" "}
            {items.filter((i) => i.riskClient).length} on open-risk clients
          </summary>
          <ul className="mt-2 divide-y divide-hud-line">
            {items.map((w) => (
              <li key={w.id} className="flex flex-wrap items-baseline gap-x-2 py-1">
                <span className="w-12 shrink-0 text-[12px] text-hud-faint tabular-nums">{shortUkDate(w.date)}</span>
                <Pill kind={w.team === "paid" ? "chip-updated" : "chip-new"}>{w.team.toUpperCase()}</Pill>
                <a href={w.url} target="_blank" rel="noreferrer" className="font-medium hover:text-hud-accent hover:underline">
                  {w.client}
                </a>
                <span className="text-hud-muted">{w.task}</span>
                {w.owner && <span className="text-[12px] text-hud-faint">· {w.owner}</span>}
                {w.riskClient && <Pill kind="chip-slt">OPEN RISK</Pill>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// ---- 8. Discussion asks -------------------------------------------------

export function Asks({ o }: { o: SltOverview }) {
  if (!o.ai) return <Muted>AI summary unavailable, so there are no drafted asks. Use the risks and blockers above.</Muted>;
  if (o.ai.discussionAsks.length === 0) return <Muted>No asks for the room this week.</Muted>;
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-6 marker:font-semibold marker:text-hud-accent">
      {o.ai.discussionAsks.map((a, i) => (
        <li key={i}>{a.ask}</li>
      ))}
    </ol>
  );
}

// ---- Footer -------------------------------------------------------------

const stamp = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function Footer({ o }: { o: SltOverview }) {
  return (
    <footer className="space-y-2 border-t border-hud-line pt-4 text-[12px] text-hud-muted">
      <p>
        Run {stamp.format(new Date(o.runAt))} ({o.trigger === "cron" ? "scheduled" : "re-run"}). Last week covers{" "}
        {stamp.format(new Date(o.window.from))} to {stamp.format(new Date(o.window.to))}. Week ahead{" "}
        {shortUkDate(o.window.weekAheadFrom)} to {shortUkDate(o.window.weekAheadTo)}.
      </p>
      {(o.errors.length > 0 || o.aiError) && (
        <p className="text-hud-amber">
          Failed on this run: {[...o.errors, ...(o.aiError ? [`AI step: ${o.aiError}`] : [])].join(" · ")}
        </p>
      )}
      <div>
        <h3 className="hud-label mb-1 text-[9px]">Data hygiene</h3>
        {o.hygiene.length ? (
          <ul className="list-disc space-y-0.5 pl-5">
            {o.hygiene.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        ) : (
          <p>No board or sheet quality issues found.</p>
        )}
      </div>
    </footer>
  );
}
