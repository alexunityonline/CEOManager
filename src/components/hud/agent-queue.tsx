"use client";

import { Check, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { reviewAgentJob } from "@/app/actions";
import type { AgentQueueJob } from "@/lib/tasks";
import { cn } from "@/lib/utils";
import { SectionHeading } from "./section-heading";

type Props = {
  queue: { jobs: AgentQueueJob[]; total: number } | null;
  className?: string;
};

// Jobs waiting on Alex. He approves the plan, not the trigger, so only a
// planned job can be approved or rejected.
export function AgentQueue({ queue, className }: Props) {
  // Jobs decided here disappear at once. The refresh that follows the
  // action brings the server's view back.
  const [hidden, setHidden] = useState<string[]>([]);
  const jobs = queue?.jobs.filter((j) => !hidden.includes(j.id)) ?? [];
  const total = queue ? queue.total - (queue.jobs.length - jobs.length) : 0;
  const anyPlanned = jobs.some((j) => j.status === "planned");

  async function review(job: AgentQueueJob, decision: "approved" | "rejected") {
    setHidden((h) => [...h, job.id]);
    const res = await reviewAgentJob({ id: job.id, decision });
    if (res.ok) {
      toast(decision === "approved" ? "Plan approved" : "Plan rejected");
    } else {
      setHidden((h) => h.filter((id) => id !== job.id));
      toast.error(res.error);
    }
  }

  return (
    <section aria-labelledby="agent-queue-heading" id="agent-queue" className={cn("scroll-mt-4", className)}>
      <SectionHeading
        id="agent-queue-heading"
        title="Agent queue"
        detail={queue === null ? "unavailable" : `${total} awaiting`}
      />
      {queue === null ? (
        <p className="text-sm text-hud-muted">Could not load the agent queue.</p>
      ) : jobs.length === 0 ? (
        <p className="hud-panel px-5 py-4 text-sm text-hud-muted">Nothing waiting. Tag a card Unity bot to queue a job.</p>
      ) : (
        <>
          {!anyPlanned && (
            <p className="mb-2 flex items-center gap-2 text-[13px] text-hud-muted">
              <span className="hud-sample">Planning · coming soon</span>
              Jobs wait here until the agent writes a plan.
            </p>
          )}
          <ul className="flex flex-col gap-1.5">
            {jobs.map((job) => {
              const planned = job.status === "planned";
              return (
                <li
                  key={job.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl border border-hud-line bg-hud-panel-2 shadow-[var(--shadow-sm)] py-3 pr-3 pl-4"
                >
                  <div className="min-w-0">
                    <p className="hud-label text-hud-accent">{job.agent.replace(/_/g, " ")}</p>
                    <p className="text-sm leading-5 break-words">{job.taskTitle}</p>
                    <p className="text-[13px] text-hud-muted">{planned ? (job.planSummary ?? "Plan ready") : "No plan yet"}</p>
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      disabled={!planned}
                      onClick={() => void review(job, "rejected")}
                      aria-label={`Reject the plan for ${job.taskTitle}`}
                      title={planned ? "Reject plan" : "No plan to review yet"}
                      className="flex size-8 items-center justify-center rounded-lg border border-hud-line-strong text-hud-muted transition-colors hover:text-hud-text disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <X className="size-4" />
                    </button>
                    <button
                      type="button"
                      disabled={!planned}
                      onClick={() => void review(job, "approved")}
                      aria-label={`Approve the plan for ${job.taskTitle}`}
                      title={planned ? "Approve plan" : "No plan to approve yet"}
                      className="flex size-8 items-center justify-center rounded-lg bg-hud-accent text-[var(--hud-accent-ink)] transition-shadow hover:shadow-[0_0_16px_-4px_var(--hud-glow)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Check className="size-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {total > jobs.length && <p className="mt-1.5 text-[13px] text-hud-muted">+ {total - jobs.length} more waiting</p>}
        </>
      )}
    </section>
  );
}
