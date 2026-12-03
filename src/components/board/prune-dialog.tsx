"use client";

import { useState } from "react";
import type { PruneDecision } from "@/app/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { STALE_DAYS, type Task } from "@/lib/board";
import { formatParkDate, parseParkDate } from "@/lib/park-date";
import { ukDate } from "@/lib/uk-time";

type Props = {
  open: boolean;
  cards: Task[];
  listNames: Record<string, string>;
  onClose: () => void;
  onDecide: (task: Task, decision: PruneDecision, resurfaceAt: string | null) => void;
};

// Future cards nobody has touched in 90 days. Each one is kept, given a
// day to come back, or archived.
export function PruneDialog({ open, cards, listNames, onClose, onDecide }: Props) {
  const [renderedAt] = useState(() => Date.now());

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Review stale Future cards</DialogTitle>
          <DialogDescription>
            Untouched for {STALE_DAYS} days or more. Keep, pick a day to bring back, or archive.
          </DialogDescription>
        </DialogHeader>
        {cards.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing to review. Every Future card has been touched recently.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {cards.map((card) => (
              <PruneRow
                key={card.id}
                card={card}
                listName={listNames[card.list_id] ?? ""}
                days={Math.floor((renderedAt - Date.parse(card.last_touched_at)) / 86_400_000)}
                onDecide={onDecide}
              />
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PruneRow({
  card,
  listName,
  days,
  onDecide,
}: {
  card: Task;
  listName: string;
  days: number;
  onDecide: Props["onDecide"];
}) {
  const [rescheduling, setRescheduling] = useState(false);
  const [when, setWhen] = useState("");
  const date = when.trim() ? parseParkDate(when, ukDate()) : null;

  return (
    <li className="rounded-sm border border-hud-line bg-hud-panel-2 p-2.5">
      <p className="text-sm leading-5 break-words">{card.title}</p>
      <p className="mt-0.5 text-[11px] text-hud-muted">
        {listName} · untouched {days} days
      </p>
      {rescheduling ? (
        <form
          className="mt-2 flex flex-wrap items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (date) onDecide(card, "rescheduled", date);
          }}
        >
          <Input
            autoFocus
            value={when}
            maxLength={60}
            placeholder="November, 12 Nov, in 3 weeks"
            aria-label={`When should ${card.title} come back?`}
            onChange={(e) => setWhen(e.target.value)}
            className="h-8 w-52 text-sm"
          />
          <Button type="submit" size="sm" disabled={!date}>
            {date ? `Back ${formatParkDate(date)}` : "Set date"}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setRescheduling(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" onClick={() => onDecide(card, "kept", null)}>
            Keep
          </Button>
          <Button size="sm" variant="outline" onClick={() => setRescheduling(true)}>
            Reschedule
          </Button>
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => onDecide(card, "archived", null)}>
            Archive
          </Button>
        </div>
      )}
    </li>
  );
}
