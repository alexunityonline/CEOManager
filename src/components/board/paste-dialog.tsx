"use client";

import { Copy, UserRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { importPaste, previewPaste, type PasteDraft } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { MAX_PASTE_CARDS, MAX_PASTE_CHARS, PASTE_SOURCES, type PasteSourceId } from "@/lib/paste-import";
import { cn } from "@/lib/utils";

type Props = {
  open: boolean;
  onClose: () => void;
};

// Paste briefing text, check the cards it makes, then add them to Inbox.
// Interim route for the Morning briefing until Microsoft Graph is approved.
export function PasteDialog({ open, onClose }: Props) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {open && <PasteForm onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

type Preview = { cards: PasteDraft[]; headings: number; truncated: boolean };

function PasteForm({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState("");
  const [source, setSource] = useState<PasteSourceId>("morning");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [ticked, setTicked] = useState<boolean[]>([]);
  const [busy, setBusy] = useState(false);

  const chosen = preview ? preview.cards.filter((_, i) => ticked[i]) : [];

  async function readPaste() {
    setBusy(true);
    const res = await previewPaste({ text });
    setBusy(false);
    if (!res.ok) return toast.error(res.error);
    if (res.data.cards.length === 0) return toast.error("No card lines found. Headings alone do not make cards.");
    setPreview(res.data);
    setTicked(res.data.cards.map(() => true));
  }

  async function addCards() {
    setBusy(true);
    const res = await importPaste({
      source,
      cards: chosen.map(({ title, body, tag, clientId, teamMember }) => ({ title, body, tag, clientId, teamMember })),
    });
    setBusy(false);
    if (!res.ok) return toast.error(res.error);
    const { created, flagged } = res.data;
    toast.success(
      `Added ${created} ${created === 1 ? "card" : "cards"} to Inbox.` +
        (flagged ? ` ${flagged} ${flagged === 1 ? "looks" : "look"} like an open card.` : ""),
    );
    onClose();
  }

  const sourcePicker = (
    <div className="grid gap-1.5">
      <Label>Source</Label>
      <Select value={source} onValueChange={(v) => setSource(v as PasteSourceId)}>
        <SelectTrigger className="w-full sm:w-72">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PASTE_SOURCES.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  if (!preview) {
    return (
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() && !busy) readPaste();
        }}
      >
        <DialogHeader>
          <DialogTitle>Paste into Inbox</DialogTitle>
          <DialogDescription>
            Each line becomes a card. Bullets and numbering are removed. Headings (lines ending in a colon, or in
            capitals) are skipped and tag the cards under them.
          </DialogDescription>
        </DialogHeader>

        {sourcePicker}

        <div className="grid gap-1.5">
          <Label htmlFor="paste-text">Text</Label>
          <Textarea
            id="paste-text"
            autoFocus
            value={text}
            maxLength={MAX_PASTE_CHARS}
            onChange={(e) => setText(e.target.value)}
            placeholder={"PRIORITIES\n- Chase Kate on the content brief\n- Review ad copy for Northgate Joinery"}
            className="field-sizing-fixed h-[45dvh] min-h-48 resize-y font-sans text-sm"
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!text.trim() || busy}>
            {busy ? "Reading…" : "Preview cards"}
          </Button>
        </DialogFooter>
      </form>
    );
  }

  const allTicked = ticked.every(Boolean);

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Check the cards</DialogTitle>
        <DialogDescription>
          {preview.cards.length} {preview.cards.length === 1 ? "card" : "cards"} from {preview.headings}{" "}
          {preview.headings === 1 ? "heading" : "headings"}. Untick any you do not want.
          {preview.truncated && ` Only the first ${MAX_PASTE_CARDS} lines are shown.`}
        </DialogDescription>
      </DialogHeader>

      {sourcePicker}

      <div className="grid gap-1">
        <div className="flex items-center justify-between px-1">
          <span className="hud-label text-[9px]">
            {chosen.length} of {preview.cards.length} ticked
          </span>
          <Button variant="ghost" size="xs" onClick={() => setTicked(ticked.map(() => !allTicked))}>
            {allTicked ? "Untick all" : "Tick all"}
          </Button>
        </div>
        <ul className="grid max-h-[45dvh] gap-1 overflow-y-auto pr-1">
          {preview.cards.map((card, i) => (
            <li key={i}>
              <label
                className={cn(
                  "flex cursor-pointer gap-2 rounded-sm border border-hud-line bg-hud-panel-2 px-2.5 py-2",
                  !ticked[i] && "opacity-50",
                )}
              >
                <Checkbox
                  className="mt-0.5"
                  checked={ticked[i]}
                  onCheckedChange={(c) => setTicked((t) => t.map((v, j) => (j === i ? c === true : v)))}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm leading-5 break-words">{card.title}</span>
                  {(card.tag || card.clientName || card.teamMember || card.similar) && (
                    <span className="mt-1 flex flex-wrap items-center gap-1">
                      {card.tag && (
                        <span className="hud-label max-w-48 truncate rounded-sm border border-hud-line px-1 text-[9px]">
                          {card.tag}
                        </span>
                      )}
                      {card.clientName && <span className="text-[11px] text-hud-muted">{card.clientName}</span>}
                      {card.teamMember && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] text-hud-muted">
                          <UserRound className="size-3" aria-hidden="true" />
                          {card.teamMember}
                        </span>
                      )}
                      {card.similar && (
                        <span className="inline-flex min-w-0 items-center gap-0.5 text-[11px] text-hud-amber">
                          <Copy className="size-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            {card.similar.inPaste ? "Like an earlier line" : "Like open card"}: {card.similar.title}
                          </span>
                        </span>
                      )}
                    </span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <p className="px-1 text-xs text-muted-foreground">
          Cards like an open card are still added, with a flag.
        </p>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => setPreview(null)} disabled={busy}>
          Back
        </Button>
        <Button onClick={addCards} disabled={chosen.length === 0 || busy}>
          {busy ? "Adding…" : `Add ${chosen.length} ${chosen.length === 1 ? "card" : "cards"} to Inbox`}
        </Button>
      </DialogFooter>
    </div>
  );
}
