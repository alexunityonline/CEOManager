"use client";

import { Archive, CalendarClock } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  BOARD_NAMES,
  CATEGORIES,
  EFFORTS,
  LABELS,
  type BoardKind,
  type BoardList,
  type CategoryId,
  type ClientOption,
  type EffortId,
  type LabelId,
  type Task,
} from "@/lib/board";
import { ukDate } from "@/lib/uk-time";
import { cn } from "@/lib/utils";

const NONE = "none";
const BOARDS: BoardKind[] = ["day_to_day", "future"];

export type TaskEdit = {
  title: string;
  body: string | null;
  listId: string;
  labels: LabelId[];
  clientId: string | null;
  effort: EffortId | null;
  category: CategoryId | null;
  resurfaceAt: string | null;
  dueDate: string | null;
};

type Props = {
  task: Task | null;
  lists: BoardList[];
  clients: ClientOption[];
  onClose: () => void;
  onSave: (task: Task, edit: TaskEdit) => void;
  onArchive: (task: Task) => void;
  onPark: (task: Task) => void;
};

export function TaskDialog({ task, lists, clients, onClose, onSave, onArchive, onPark }: Props) {
  return (
    <Dialog open={task !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
        // Put the cursor at the end of the title rather than selecting it,
        // so a stray keypress cannot wipe the title.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          const input = document.getElementById("task-title");
          if (input instanceof HTMLInputElement) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
          }
        }}
      >
        {task && (
          <TaskForm
            key={task.id}
            task={task}
            lists={lists}
            clients={clients}
            onSave={onSave}
            onArchive={onArchive}
            onPark={onPark}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function TaskForm({ task, lists, clients, onSave, onArchive, onPark, onClose }: Omit<Props, "task"> & { task: Task }) {
  const [title, setTitle] = useState(task.title);
  const [body, setBody] = useState(task.body ?? "");
  const [listId, setListId] = useState(task.list_id);
  const [labels, setLabels] = useState<LabelId[]>(task.labels);
  const [clientId, setClientId] = useState(task.client_id ?? NONE);
  const [effort, setEffort] = useState<string>(task.effort ?? NONE);
  const [category, setCategory] = useState<string>(task.category ?? NONE);
  const [resurfaceAt, setResurfaceAt] = useState(task.resurface_at ?? "");
  const [dueDate, setDueDate] = useState(task.due_date ?? "");

  const boardOf = (id: string) => lists.find((l) => l.id === id)?.board;
  const onFuture = boardOf(listId) === "future";
  // Parking is for open cards still on Day to Day.
  const canPark = !task.completed_at && boardOf(task.list_id) === "day_to_day";

  const added = new Date(task.created_at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  function toggleLabel(id: LabelId) {
    setLabels((current) => (current.includes(id) ? current.filter((l) => l !== id) : [...current, id]));
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        onSave(task, {
          title: title.trim(),
          body: body.trim() ? body : null,
          listId,
          labels,
          clientId: clientId === NONE ? null : clientId,
          effort: effort === NONE ? null : (effort as EffortId),
          category: category === NONE ? null : (category as CategoryId),
          resurfaceAt: onFuture && resurfaceAt ? resurfaceAt : null,
          dueDate: dueDate || null,
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>Edit card</DialogTitle>
        <DialogDescription>
          Added {added}
          {task.completed_at ? ", completed" : ""}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-1.5">
        <Label htmlFor="task-title">Title</Label>
        <Input id="task-title" value={title} maxLength={500} onChange={(e) => setTitle(e.target.value)} required />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="task-body">Notes</Label>
        <Textarea
          id="task-body"
          value={body}
          rows={4}
          maxLength={10000}
          placeholder="Anything worth remembering. Keep client detail light."
          onChange={(e) => setBody(e.target.value)}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label>List</Label>
          <Select value={listId} onValueChange={setListId}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BOARDS.map((b) => (
                <SelectGroup key={b}>
                  <SelectLabel>{BOARD_NAMES[b]}</SelectLabel>
                  {lists
                    .filter((l) => l.board === b)
                    .map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.name}
                      </SelectItem>
                    ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-1.5">
          <Label>Client</Label>
          <Select value={clientId} onValueChange={setClientId}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No client</SelectItem>
              {clients.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-1.5">
          <Label>Effort</Label>
          <Select value={effort} onValueChange={setEffort}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Not set</SelectItem>
              {EFFORTS.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-1.5">
          <Label>Category</Label>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Not set</SelectItem>
              {CATEGORIES.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="task-due">Due</Label>
        <Input
          id="task-due"
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className="w-full sm:w-48"
        />
      </div>

      {onFuture && (
        <div className="grid gap-1.5">
          <Label htmlFor="task-resurface">Back to Inbox on</Label>
          <Input
            id="task-resurface"
            type="date"
            value={resurfaceAt}
            min={ukDate()}
            onChange={(e) => setResurfaceAt(e.target.value)}
            className="w-full sm:w-48"
          />
          <p className="text-xs text-muted-foreground">
            Optional. With no date, the card can come up in the morning suggestions instead.
          </p>
        </div>
      )}

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-sm leading-none font-medium">Labels</legend>
        <div className="flex flex-wrap gap-1.5">
          {LABELS.map((l) => {
            const on = labels.includes(l.id);
            return (
              <button
                key={l.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggleLabel(l.id)}
                className={cn(
                  "rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                  on ? cn(l.className, "border-transparent") : "text-muted-foreground hover:bg-muted",
                )}
              >
                {l.name}
              </button>
            );
          })}
        </div>
        {labels.includes("unity_bot") && !task.labels.includes("unity_bot") && (
          <p className="text-xs text-muted-foreground">
            Saving queues a job for Unity bot. Nothing runs until you approve its plan.
          </p>
        )}
      </fieldset>

      <DialogFooter className="flex-row items-center justify-between sm:justify-between">
        <div className="flex gap-1">
          <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => onArchive(task)}>
            <Archive data-icon="inline-start" />
            Archive
          </Button>
          {canPark && (
            <Button
              type="button"
              variant="ghost"
              className="text-muted-foreground"
              title="Send to the Future board"
              onClick={() => onPark(task)}
            >
              <CalendarClock data-icon="inline-start" />
              Park
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Save</Button>
        </div>
      </DialogFooter>
    </form>
  );
}
