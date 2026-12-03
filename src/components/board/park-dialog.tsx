"use client";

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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CATEGORIES, type BoardList, type Task } from "@/lib/board";
import { formatParkDate, parseParkDate } from "@/lib/park-date";
import { ukDate } from "@/lib/uk-time";

type Props = {
  task: Task | null;
  // Future lists only.
  lists: BoardList[];
  onClose: () => void;
  onPark: (task: Task, listId: string, resurfaceAt: string | null) => void;
};

// Sends a Day to Day card to Future, with an optional day to bring it
// back. "When" takes plain words: November, mid Nov, 12 Nov, next month.
export function ParkDialog({ task, lists, onClose, onPark }: Props) {
  return (
    <Dialog open={task !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {task && <ParkForm key={task.id} task={task} lists={lists} onClose={onClose} onPark={onPark} />}
      </DialogContent>
    </Dialog>
  );
}

function ParkForm({ task, lists, onClose, onPark }: Omit<Props, "task"> & { task: Task }) {
  // Start in the list matching the card's category, if it has one.
  const categoryKey = CATEGORIES.find((c) => c.id === task.category)?.listKey;
  const [listId, setListId] = useState(
    () => lists.find((l) => l.key === categoryKey)?.id ?? lists[0]?.id ?? "",
  );
  const [when, setWhen] = useState("");
  const date = when.trim() ? parseParkDate(when, ukDate()) : null;
  const unreadable = when.trim() !== "" && date === null;

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!listId || unreadable) return;
        onPark(task, listId, date);
      }}
    >
      <DialogHeader>
        <DialogTitle>Park in Future</DialogTitle>
        <DialogDescription className="break-words">{task.title}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-1.5">
        <Label>Future list</Label>
        <Select value={listId} onValueChange={setListId}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {lists.map((l) => (
              <SelectItem key={l.id} value={l.id}>
                {l.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="park-when">Back to Inbox</Label>
        <Input
          id="park-when"
          autoFocus
          value={when}
          maxLength={60}
          placeholder="November, 12 Nov, next month, or leave empty"
          onChange={(e) => setWhen(e.target.value)}
          aria-describedby="park-when-note"
          aria-invalid={unreadable}
        />
        <p id="park-when-note" className="text-xs text-muted-foreground" aria-live="polite">
          {date
            ? `Comes back ${formatParkDate(date)}.`
            : unreadable
              ? "Not a date I can read. Try November, 12 Nov or in 3 weeks."
              : "No date. It can come up in the morning suggestions."}
        </p>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!listId || unreadable}>
          Park
        </Button>
      </DialogFooter>
    </form>
  );
}
