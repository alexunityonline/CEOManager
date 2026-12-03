"use client";

import { ArrowLeft, Presentation, Printer, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { rerunSltBrief } from "@/app/slt/actions";
import type { SltOverview } from "@/lib/briefings/slt-rules";
import type { SltRunRef } from "@/lib/tasks";
import { shortUkDate } from "@/lib/uk-time";
import { cn } from "@/lib/utils";
import { Asks, Blockers, Departments, Footer, Headline, Onboarding, Risks, Section, WeekAhead, Wins } from "./slt-sections";

type Props = {
  runs: SltRunRef[];
  brief: { id: string; createdAt: string; overview: SltOverview } | null;
  initialMeeting: boolean;
};

const runLabel = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function SltBrief({ runs, brief, initialMeeting }: Props) {
  const router = useRouter();
  const [meeting, setMeeting] = useState(initialMeeting);
  const [running, startRun] = useTransition();
  const o = brief?.overview ?? null;

  function toggleMeeting() {
    const next = !meeting;
    setMeeting(next);
    // Keep the mode in the URL so a refresh or a shared link keeps it.
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("mode", "meeting");
    else url.searchParams.delete("mode");
    window.history.replaceState(null, "", url);
  }

  function pickRun(id: string) {
    router.push(`/slt?run=${id}${meeting ? "&mode=meeting" : ""}`);
  }

  function rerun() {
    startRun(async () => {
      const toastId = toast.loading("Running the SLT brief. This takes a minute or two.");
      const res = await rerunSltBrief();
      if (!res.ok) {
        toast.error(res.error, { id: toastId });
        return;
      }
      const { created, repeated, errors } = res.data;
      toast.success(
        `Brief updated. ${created} new Inbox card${created === 1 ? "" : "s"}, ${repeated} already there${errors ? `, ${errors} step${errors === 1 ? "" : "s"} failed` : ""}.`,
        { id: toastId },
      );
      router.push(`/slt${meeting ? "?mode=meeting" : ""}`);
      router.refresh();
    });
  }

  return (
    <div className={cn("slt-brief min-h-dvh bg-hud-bg text-hud-text", meeting && "slt-meeting")}>
      <header className="slt-no-print sticky top-0 z-10 border-b border-hud-line bg-hud-bg/90 backdrop-blur">
        <div className={cn("mx-auto flex flex-wrap items-center gap-2 px-4 py-2", meeting ? "max-w-[900px]" : "max-w-6xl")}>
          <Link href="/" className="hud-label flex items-center gap-1 text-[10px] hover:text-hud-accent">
            <ArrowLeft className="size-3.5" />
            Command
          </Link>
          <span className="h-4 w-px bg-hud-line" aria-hidden="true" />
          <label className="flex min-w-0 items-center gap-2">
            <span className="sr-only">Week</span>
            <select
              value={brief?.id ?? ""}
              onChange={(e) => pickRun(e.target.value)}
              disabled={runs.length === 0}
              className="h-8 max-w-[62vw] min-w-0 rounded-sm border border-hud-line-strong bg-hud-panel px-2 text-[13px] text-hud-text sm:max-w-none"
            >
              {runs.length === 0 && <option value="">No runs yet</option>}
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  Week of {r.weekOf ? shortUkDate(r.weekOf) : "?"} · {runLabel.format(new Date(r.createdAt))}
                  {r.trigger === "cron" ? " · scheduled" : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="ml-auto flex items-center gap-1.5">
            <ToolbarButton onClick={rerun} disabled={running} pressed={undefined} icon={RefreshCw} spin={running}>
              {running ? "Running" : "Re-run now"}
            </ToolbarButton>
            <ToolbarButton onClick={toggleMeeting} pressed={meeting} icon={Presentation}>
              Meeting mode
            </ToolbarButton>
            <ToolbarButton onClick={() => window.print()} pressed={undefined} icon={Printer}>
              <span className="sr-only sm:not-sr-only">Print</span>
            </ToolbarButton>
          </div>
        </div>
      </header>

      <main className={cn("mx-auto space-y-8 px-4 py-6", meeting ? "max-w-[900px]" : "max-w-6xl")}>
        {!o ? (
          <div className="hud-panel p-5 text-sm text-hud-muted">
            No SLT brief yet. It runs every Monday at 07:00 and lands its blockers and asks in Inbox. Use Re-run now to make
            one.
          </div>
        ) : (
          <>
            <div>
              <p className="hud-label text-[10px] text-hud-accent">SLT weekly brief</p>
              <h1 className="hud-display mt-1 text-2xl sm:text-3xl">Week of {shortUkDate(o.weekOf)}</h1>
              <p className="mt-1 text-[13px] text-hud-muted">
                Monday 09:00 · CEO, Head of Sales, Head of Design &amp; Development, Head of Client Services &amp; Operations, Head
                of Performance
              </p>
            </div>
            <Section n={1} title="Headline">
              <Headline o={o} />
            </Section>
            <Section n={2} title="Department performance">
              <Departments o={o} meeting={meeting} />
            </Section>
            <Section n={3} title="Wins last week">
              <Wins o={o} />
            </Section>
            <Section n={4} title="Risks">
              <Risks o={o} />
            </Section>
            <Section n={5} title="Blockers this week">
              <Blockers o={o} />
            </Section>
            <Section n={6} title="Onboarding and client numbers">
              <Onboarding o={o} />
            </Section>
            <Section n={7} title="Week ahead">
              <WeekAhead o={o} />
            </Section>
            <Section n={8} title="Discussion asks">
              <Asks o={o} />
            </Section>
            <Footer o={o} />
          </>
        )}
      </main>
    </div>
  );
}

function ToolbarButton({
  onClick,
  disabled,
  pressed,
  icon: Icon,
  spin,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  pressed: boolean | undefined;
  icon: typeof RefreshCw;
  spin?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      className={cn(
        "flex h-8 items-center gap-1.5 rounded-sm border px-2 text-[12px] transition-colors disabled:opacity-60",
        pressed ? "border-hud-accent bg-hud-accent text-[var(--hud-accent-ink)]" : "border-hud-line-strong bg-hud-panel hover:border-hud-accent/60",
      )}
    >
      <Icon className={cn("size-3.5", spin && "animate-spin")} />
      {children}
    </button>
  );
}
