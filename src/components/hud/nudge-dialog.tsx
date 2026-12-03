"use client";

import { Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { discardNudge, markNudgeSent } from "@/app/nudge-actions";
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
import type { NudgeDraft } from "@/lib/nudges";
import { MAX_NUDGE_CHARS, nudgeDate, nudgeNames, teamsChatLink } from "@/lib/teams-link";
import { ukDate } from "@/lib/uk-time";

// Items listed in the dialog. The rest are counted.
const ITEMS_SHOWN = 6;

const DRAFTED_BY: Record<NudgeDraft["draftedBy"], string> = {
  claude: "Drafted by Claude",
  rules: "Drafted by rules, Claude was unavailable",
  template: "Your regular wording",
};

export type NudgeTarget = { name: string; draft: NudgeDraft | null };

type Props = {
  target: NudgeTarget | null;
  onClose: () => void;
  // The draft left the queue: opened in Teams or discarded.
  onDone: (name: string, outcome: "sent" | "discarded") => void;
};

// Max reads every nudge before it goes. "Open in Teams" opens a chat with
// the message typed in, and he sends it himself from there.
export function NudgeDialog({ target, onClose, onDone }: Props) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {target &&
          (target.draft ? (
            <NudgeForm key={target.draft.id} draft={target.draft} onDone={onDone} />
          ) : (
            <DialogHeader>
              <DialogTitle>{nudgeNames(target.name).join(" and ") || target.name}</DialogTitle>
              <DialogDescription aria-live="polite">Getting the message ready…</DialogDescription>
            </DialogHeader>
          ))}
      </DialogContent>
    </Dialog>
  );
}

function NudgeForm({ draft, onDone }: Pick<Props, "onDone"> & { draft: NudgeDraft }) {
  const [body, setBody] = useState(draft.body);
  const text = body.trim();
  const emails = draft.people.flatMap((p) => (p.email ? [p.email] : []));
  const noEmail = draft.people.filter((p) => !p.email).map((p) => p.name);
  const canOpen = text.length > 0 && noEmail.length === 0;
  // A group message has fixed wording and no items behind it.
  const group = draft.draftedBy === "template";

  // Not awaited before the link opens: a browser only lets a click open
  // a new tab while it is still handling that click.
  function sent() {
    onDone(draft.recipient, "sent");
    void markNudgeSent({ id: draft.id, body: text }).then((res) => {
      if (!res.ok) toast.error(res.error);
    });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast("Message copied");
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  }

  async function discard() {
    onDone(draft.recipient, "discarded");
    const res = await discardNudge({ id: draft.id });
    if (!res.ok) toast.error(res.error);
  }

  return (
    <div className="grid min-w-0 gap-4">
      <DialogHeader>
        <DialogTitle>
          {group ? `Message the ${draft.recipient}` : `Nudge ${draft.people.map((p) => p.name).join(" and ")}`}
        </DialogTitle>
        <DialogDescription>
          {DRAFTED_BY[draft.draftedBy]}. Nothing is sent until you press Enter in Teams.
        </DialogDescription>
      </DialogHeader>

      {group ? (
        <div className="min-w-0">
          <p className="hud-label mb-1 text-[9px]">
            Goes to · {draft.people.length} {draft.people.length === 1 ? "person" : "people"}
          </p>
          <p className="text-[12px] break-words text-hud-muted">{draft.people.map((p) => p.name).join(", ")}</p>
        </div>
      ) : (
        <NudgeItems draft={draft} />
      )}

      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor="nudge-body">Message</Label>
        <Textarea
          id="nudge-body"
          autoFocus
          rows={6}
          value={body}
          maxLength={MAX_NUDGE_CHARS}
          onChange={(e) => setBody(e.target.value)}
          aria-describedby="nudge-note"
        />
        <p id="nudge-note" className="text-xs text-muted-foreground" aria-live="polite">
          {noEmail.length > 0
            ? `No email found on monday.com for ${noEmail.join(" or ")}. Copy the message and paste it into Teams.`
            : group
              ? "Teams opens your group chat with exactly these people, or starts one if there is none. Line breaks are dropped."
              : "Line breaks are dropped when Teams opens, so keep it to one paragraph."}
        </p>
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => void discard()}>
          Discard
        </Button>
        <Button type="button" variant="outline" onClick={() => void copy()} disabled={!text}>
          <Copy /> Copy
        </Button>
        {canOpen ? (
          <Button asChild>
            <a href={teamsChatLink(emails, text)} target="_blank" rel="noreferrer" onClick={sent}>
              <ExternalLink /> Open in Teams
            </a>
          </Button>
        ) : (
          <Button type="button" disabled>
            <ExternalLink /> Open in Teams
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}

// The work behind a nudge: what is overdue, or what is still open today.
function NudgeItems({ draft }: { draft: NudgeDraft }) {
  const today = ukDate();
  const dueToday = draft.briefing === "due_today";
  const more = draft.items.length - ITEMS_SHOWN;
  return (
    <div className="min-w-0">
      <p className="hud-label mb-1 text-[9px]">
        {dueToday ? "Due today, still open" : "Overdue"} · {draft.items.length} {draft.items.length === 1 ? "item" : "items"}
      </p>
      <ul className="max-h-44 overflow-y-auto text-[12px]">
        {draft.items.slice(0, ITEMS_SHOWN).map((i, n) => (
          <li key={n} className="border-b border-hud-line py-1.5 last:border-b-0">
            <p className="font-medium break-words">{i.client}</p>
            <p className="flex justify-between gap-3 text-hud-muted">
              <span className="min-w-0 break-words">{i.task}</span>
              <span className="shrink-0 tabular-nums">
                {dueToday
                  ? i.status
                  : `Due ${nudgeDate(i.due, today)} · ${i.daysOverdue} ${i.daysOverdue === 1 ? "day" : "days"} late`}
              </span>
            </p>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="pt-1 text-[11px] text-hud-muted">+ {more} more</p>}
    </div>
  );
}
