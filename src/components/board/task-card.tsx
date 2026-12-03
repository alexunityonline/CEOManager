"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CalendarCheck, CalendarClock, Copy, History, NotebookText, Repeat, Timer, UserRound } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { EFFORTS, type Task } from "@/lib/board";
import { BRIEFING_SHORT_NAMES } from "@/lib/briefings/names";
import { shortUkDate, ukDate } from "@/lib/uk-time";
import { cn } from "@/lib/utils";
import { LabelChip } from "./label-chip";

type CardProps = {
  task: Task;
  clientName?: string;
  // Title of the open card this one was flagged as similar to, if that
  // card is still open. The flag hides once the other card is closed.
  similarTitle?: string;
  onOpen?: (task: Task) => void;
  onToggleComplete?: (task: Task, completed: boolean) => void;
};

export function TaskCardView({
  task,
  clientName,
  similarTitle,
  onOpen,
  onToggleComplete,
  className,
  onKeyDown,
  ...rest
}: CardProps & Omit<React.ComponentProps<"div">, "onToggle">) {
  const done = Boolean(task.completed_at);
  const briefing = task.briefing ? (BRIEFING_SHORT_NAMES[task.briefing] ?? task.briefing) : null;
  const effort = task.effort ? EFFORTS.find((e) => e.id === task.effort)?.name : null;
  // Overdue is a "needs your attention" state, so it takes the amber.
  const overdue = !done && task.due_date !== null && task.due_date < ukDate();
  const fromClaude = task.source === "claude_mcp";
  const hasMeta =
    fromClaude ||
    task.labels.length > 0 ||
    clientName ||
    task.body ||
    briefing ||
    task.tags.length > 0 ||
    similarTitle ||
    task.team_member ||
    effort ||
    task.resurface_at ||
    task.resurfaced_at ||
    task.due_date;

  return (
    <div
      className={cn(
        "group flex gap-2.5 rounded-xl border border-hud-line bg-hud-panel-2 px-3 py-2.5 text-card-foreground shadow-[var(--shadow-sm)] transition-[border-color,box-shadow]",
        "hover:border-hud-accent/50 hover:shadow-[var(--shadow-md)] focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none",
        done && "opacity-60",
        className,
      )}
      onClick={() => onOpen?.(task)}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.key === "Enter" && e.target === e.currentTarget) onOpen?.(task);
      }}
      {...rest}
    >
      <Checkbox
        className="mt-0.5"
        checked={done}
        aria-label={done ? `Reopen ${task.title}` : `Mark ${task.title} complete`}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onCheckedChange={(checked) => onToggleComplete?.(task, checked === true)}
      />
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm leading-5 font-semibold break-words", done && "line-through")}>{task.title}</p>
        {hasMeta && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {task.resurfaced_at && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-hud-accent/10 px-2 text-[11px] font-semibold text-hud-accent"
                title="Came back from the Future board"
              >
                <History className="size-2.5" aria-hidden="true" />
                From Future
              </span>
            )}
            {fromClaude && (
              <span className="rounded-full bg-hud-panel px-2 text-[11px] font-semibold text-hud-muted" title="Added through the Claude connector">
                Claude
              </span>
            )}
            {briefing && (
              <span className="rounded-full bg-hud-panel px-2 text-[11px] font-semibold text-hud-muted" title={task.source === "paste" ? `Pasted from the ${briefing} briefing` : `From the ${briefing} briefing`}>
                {briefing}
              </span>
            )}
            {task.tags.map((tag) => (
              <span
                key={tag}
                className="max-w-40 truncate rounded-full bg-hud-panel px-2 text-[11px] font-semibold text-hud-muted"
                title={`Pasted under "${tag}"`}
              >
                {tag}
              </span>
            ))}
            {similarTitle && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-hud-amber/10 px-2 text-[11px] font-semibold text-hud-amber"
                title={`Looks like an open card: ${similarTitle}`}
              >
                <Copy className="size-2.5" aria-hidden="true" />
                Similar
              </span>
            )}
            {task.labels.map((l) => (
              <LabelChip key={l} id={l} />
            ))}
            {clientName && <span className="text-[13px] text-hud-muted">{clientName}</span>}
            {task.team_member && (
              <span className="inline-flex items-center gap-0.5 text-[13px] text-hud-muted">
                <UserRound className="size-3" aria-hidden="true" />
                {task.team_member}
              </span>
            )}
            {task.seen_count > 1 && (
              <span
                className="inline-flex items-center gap-0.5 text-[11px] text-hud-accent"
                title={`Raised by ${task.seen_count} briefing runs while this card was open`}
              >
                <Repeat className="size-3" aria-hidden="true" />
                {task.seen_count}×
              </span>
            )}
            {effort && (
              <span className="inline-flex items-center gap-0.5 text-[13px] text-hud-muted" title="Effort">
                <Timer className="size-3" aria-hidden="true" />
                {effort}
              </span>
            )}
            {task.due_date && (
              <span
                className={cn("inline-flex items-center gap-0.5 text-[11px]", overdue ? "text-hud-amber" : "text-hud-muted")}
                title={overdue ? "Overdue" : "Due"}
              >
                <CalendarCheck className="size-3" aria-hidden="true" />
                {overdue ? "Overdue " : "Due "}
                {shortUkDate(task.due_date)}
              </span>
            )}
            {task.resurface_at && (
              <span
                className="inline-flex items-center gap-0.5 text-[13px] text-hud-muted"
                title="Comes back to Inbox on this day"
              >
                <CalendarClock className="size-3" aria-hidden="true" />
                {shortUkDate(task.resurface_at)}
              </span>
            )}
            {task.body && (
              <NotebookText className="size-3 text-muted-foreground" aria-label="Has notes" />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function SortableTaskCard(props: CardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.task.id,
  });

  return (
    <TaskCardView
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("touch-manipulation", isDragging && "opacity-40")}
      {...attributes}
      {...listeners}
      {...props}
    />
  );
}
