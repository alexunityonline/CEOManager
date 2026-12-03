"use client";

import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Archive, ArrowLeft, ArrowRight, ClipboardPaste, Ellipsis, Pencil, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { MAX_LIST_NAME, TODAY_KEY, type BoardList, type Task } from "@/lib/board";
import { cn } from "@/lib/utils";
import { SortableTaskCard, TaskCardView } from "./task-card";

// Droppable ids for columns are prefixed so they never clash with card ids.
export const COLUMN_PREFIX = "list:";

type Props = {
  list: BoardList;
  isFirst: boolean;
  isLast: boolean;
  tasks: Task[];
  completed: Task[];
  showCompleted: boolean;
  clientNames: Record<string, string>;
  // Titles of open cards by id, to name the card a flagged card looks like.
  openTitles: Record<string, string>;
  // Inbox only: opens the paste import.
  onPaste?: () => void;
  onAdd: (listId: string, title: string) => void;
  onOpen: (task: Task) => void;
  onToggleComplete: (task: Task, completed: boolean) => void;
  onRename: (list: BoardList, name: string) => void;
  onMove: (list: BoardList, direction: -1 | 1) => void;
  onArchive: (list: BoardList) => void;
};

export function BoardColumn({
  list,
  isFirst,
  isLast,
  tasks,
  completed,
  showCompleted,
  clientNames,
  openTitles,
  onPaste,
  onAdd,
  onOpen,
  onToggleComplete,
  onRename,
  onMove,
  onArchive,
}: Props) {
  const { setNodeRef, isOver } = useDroppable({ id: `${COLUMN_PREFIX}${list.id}` });
  const [draft, setDraft] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(list.name);
  // Stops the menu handing focus back to its button, which would blur
  // the rename box the moment it appears.
  const renameChosen = useRef(false);

  function submit() {
    const title = draft.trim();
    if (!title) return;
    onAdd(list.id, title);
    setDraft("");
  }

  function finishRename() {
    const name = nameDraft.trim();
    setRenaming(false);
    if (name && name !== list.name) onRename(list, name);
    else setNameDraft(list.name);
  }

  return (
    <section
      aria-label={list.name}
      className="hud-panel flex max-h-full w-[85vw] shrink-0 snap-start flex-col sm:w-72 xl:w-auto xl:min-w-60 xl:flex-1"
    >
      <header className="flex items-center justify-between gap-1 pt-1.5 pr-1 pb-1 pl-3">
        {renaming ? (
          <Input
            autoFocus
            value={nameDraft}
            maxLength={MAX_LIST_NAME}
            aria-label="List name"
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={finishRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") finishRename();
              if (e.key === "Escape") {
                setNameDraft(list.name);
                setRenaming(false);
              }
            }}
            className="-ml-2 h-7 font-display text-[12px] font-semibold tracking-[0.06em] uppercase"
          />
        ) : (
          <h2
            className="min-w-0 truncate font-display text-[12px] font-semibold tracking-[0.08em] text-hud-text uppercase"
            onDoubleClick={() => {
              setNameDraft(list.name);
              setRenaming(true);
            }}
          >
            {list.name}
          </h2>
        )}
        <div className="flex shrink-0 items-center gap-0.5">
          {onPaste && (
            <Button variant="ghost" size="xs" onClick={onPaste} title="Paste briefing text as Inbox cards">
              <ClipboardPaste />
              Paste
            </Button>
          )}
          <span className="hud-display px-1 text-sm text-hud-accent">{tasks.length}</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label={`Options for ${list.name}`}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-44"
              onCloseAutoFocus={(e) => {
                if (renameChosen.current) {
                  e.preventDefault();
                  renameChosen.current = false;
                }
              }}
            >
              <DropdownMenuItem
                onSelect={() => {
                  renameChosen.current = true;
                  setNameDraft(list.name);
                  setRenaming(true);
                }}
              >
                <Pencil />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem disabled={isFirst} onSelect={() => onMove(list, -1)}>
                <ArrowLeft />
                Move left
              </DropdownMenuItem>
              <DropdownMenuItem disabled={isLast} onSelect={() => onMove(list, 1)}>
                <ArrowRight />
                Move right
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {list.key ? (
                <DropdownMenuItem disabled>
                  <Archive />
                  {list.key === TODAY_KEY ? "Today always stays" : "Built-in lists stay"}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem variant="destructive" onSelect={() => onArchive(list)}>
                  <Archive />
                  Archive list
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div
        ref={setNodeRef}
        className={cn(
          "flex min-h-12 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pb-1 transition-colors",
          isOver && "rounded-sm bg-hud-accent/5",
        )}
      >
        <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.map((task) => (
            <SortableTaskCard
              key={task.id}
              task={task}
              clientName={task.client_id ? clientNames[task.client_id] : undefined}
              similarTitle={task.similar_task_id ? openTitles[task.similar_task_id] : undefined}
              onOpen={onOpen}
              onToggleComplete={onToggleComplete}
            />
          ))}
        </SortableContext>

        {showCompleted && completed.length > 0 && (
          <div className="mt-2 flex flex-col gap-1.5">
            <p className="hud-label px-1 text-[9px]">Completed</p>
            {completed.map((task) => (
              <TaskCardView
                key={task.id}
                task={task}
                tabIndex={0}
                clientName={task.client_id ? clientNames[task.client_id] : undefined}
                onOpen={onOpen}
                onToggleComplete={onToggleComplete}
              />
            ))}
          </div>
        )}
      </div>

      <form
        className="px-2 pt-1 pb-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="relative">
          <Plus className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add a card"
            aria-label={`Add a card to ${list.name}`}
            data-quick-add={list.key ?? list.id}
            maxLength={500}
            className="h-8 border-transparent bg-transparent pl-7 text-sm shadow-none hover:bg-hud-bg/60 focus-visible:bg-hud-bg dark:bg-transparent"
          />
        </div>
      </form>
    </section>
  );
}

export function AddListColumn({ onCreate }: { onCreate: (name: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit() {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    const ok = await onCreate(trimmed);
    setSaving(false);
    if (ok) {
      setName("");
      setOpen(false);
    }
  }

  if (!open) {
    return (
      <Button
        variant="ghost"
        className="h-10 w-[85vw] shrink-0 snap-start justify-start border border-dashed border-hud-line font-display text-[12px] font-semibold tracking-[0.06em] text-hud-muted uppercase sm:w-60 xl:w-48"
        onClick={() => setOpen(true)}
      >
        <Plus data-icon="inline-start" />
        Add list
      </Button>
    );
  }

  return (
    <form
      className="hud-panel flex h-fit w-[85vw] shrink-0 snap-start flex-col gap-2 p-2 sm:w-60"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Input
        autoFocus
        value={name}
        maxLength={MAX_LIST_NAME}
        placeholder="List name"
        aria-label="New list name"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        className="h-8 text-sm"
      />
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" disabled={!name.trim() || saving}>
          {saving ? "Adding" : "Add list"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
