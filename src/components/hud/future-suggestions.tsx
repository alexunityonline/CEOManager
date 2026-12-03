"use client";

import { BellOff, CalendarPlus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { dismissSuggestion, snoozeSuggestion, takeSuggestion } from "@/app/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EFFORTS, type Task } from "@/lib/board";
import { cn } from "@/lib/utils";
import { SectionHeading } from "./section-heading";

// Quick picks for a dismissal reason. The log is what makes suggestions
// better later, so a reason is asked for but never required.
const REASONS = ["Not relevant any more", "Someone else has it", "Waiting on something", "Too big for now"];

type Props = {
  suggestions: Task[];
  listNames: Record<string, string>;
  className?: string;
};

// A few Future cards each morning: no resurface date, oldest touch first.
// Shown side by side above the Future board.
export function FutureSuggestions({ suggestions, listNames, className }: Props) {
  // Cards acted on here disappear at once. The server sends the next
  // suggestion on the refresh that follows.
  const [hidden, setHidden] = useState<string[]>([]);
  const [dismissing, setDismissing] = useState<Task | null>(null);
  const visible = suggestions.filter((t) => !hidden.includes(t.id));

  async function act(task: Task, run: () => Promise<{ ok: boolean; error?: string }>, done: string) {
    setHidden((h) => [...h, task.id]);
    const res = await run();
    if (res.ok) {
      toast(done);
    } else {
      setHidden((h) => h.filter((id) => id !== task.id));
      toast.error(res.error ?? "Something went wrong.");
    }
  }

  return (
    <section aria-labelledby="future-heading" className={className}>
      <SectionHeading id="future-heading" title="What else" detail="this morning" />
      {visible.length === 0 ? (
        <p className="text-sm text-hud-muted">Nothing waiting on Future without a date.</p>
      ) : (
        <ul className="grid gap-1.5 sm:grid-cols-3">
          {visible.map((task) => {
            const effort = task.effort ? EFFORTS.find((e) => e.id === task.effort)?.name : null;
            return (
              <li key={task.id} className="rounded-sm border border-hud-line bg-hud-panel/70 px-3 py-2">
                <p className="text-sm leading-5 break-words">{task.title}</p>
                <p className="mt-0.5 text-[11px] text-hud-muted">
                  {[listNames[task.list_id], effort].filter(Boolean).join(" · ")}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  <SuggestionButton
                    icon={CalendarPlus}
                    label="Today"
                    title="Move to the bottom of Today"
                    onClick={() => act(task, () => takeSuggestion({ id: task.id }), "Moved to Today")}
                  />
                  <SuggestionButton
                    icon={BellOff}
                    label="Snooze"
                    title="Not today. Goes to the back of the queue."
                    onClick={() => act(task, () => snoozeSuggestion({ id: task.id }), "Snoozed")}
                  />
                  <SuggestionButton
                    icon={X}
                    label="Dismiss"
                    title="Stop suggesting this until the card changes"
                    onClick={() => setDismissing(task)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <DismissDialog
        task={dismissing}
        onClose={() => setDismissing(null)}
        onDismiss={(task, reason) => {
          setDismissing(null);
          void act(task, () => dismissSuggestion({ id: task.id, reason }), "Dismissed");
        }}
      />
    </section>
  );
}

function SuggestionButton({
  icon: Icon,
  label,
  title,
  onClick,
}: {
  icon: typeof X;
  label: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="hud-label inline-flex items-center gap-1 rounded-sm border border-hud-line px-1.5 py-0.5 text-[9px] transition-colors hover:border-hud-accent/50 hover:text-hud-accent"
    >
      <Icon className="size-3" aria-hidden="true" />
      {label}
    </button>
  );
}

function DismissDialog({
  task,
  onClose,
  onDismiss,
}: {
  task: Task | null;
  onClose: () => void;
  onDismiss: (task: Task, reason: string | null) => void;
}) {
  return (
    <Dialog open={task !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {task && <DismissForm key={task.id} task={task} onClose={onClose} onDismiss={onDismiss} />}
      </DialogContent>
    </Dialog>
  );
}

function DismissForm({
  task,
  onClose,
  onDismiss,
}: {
  task: Task;
  onClose: () => void;
  onDismiss: (task: Task, reason: string | null) => void;
}) {
  const [reason, setReason] = useState("");

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onDismiss(task, reason.trim() || null);
      }}
    >
      <DialogHeader>
        <DialogTitle>Dismiss suggestion</DialogTitle>
        <DialogDescription className="break-words">
          {task.title}. It stays on Future and is not suggested again until you change it.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="dismiss-reason">Why? (optional)</Label>
        <div className="flex flex-wrap gap-1.5">
          {REASONS.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reason === r}
              onClick={() => setReason(r)}
              className={cn(
                "rounded-md border px-2 py-1 text-xs transition-colors",
                reason === r ? "border-hud-accent text-hud-accent" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {r}
            </button>
          ))}
        </div>
        <Textarea
          id="dismiss-reason"
          value={reason}
          rows={2}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit">Dismiss</Button>
      </DialogFooter>
    </form>
  );
}
