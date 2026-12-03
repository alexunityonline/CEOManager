"use client";

import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  archiveList,
  archiveTask,
  createList,
  createTask,
  parkTask,
  renameList,
  reorderList,
  reorderLists,
  reviewStaleTask,
  setTaskCompleted,
  updateTask,
  type PruneDecision,
} from "@/app/actions";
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
import { Switch } from "@/components/ui/switch";
import {
  BOARD_NAMES,
  FUTURE_IMPORTED_KEY,
  INBOX_KEY,
  STALE_DAYS,
  TODAY_KEY,
  type BoardData,
  type BoardKind,
  type BoardList,
  type Columns,
  type Task,
} from "@/lib/board";
import { AddListColumn, BoardColumn, COLUMN_PREFIX } from "./board-column";
import { ParkDialog } from "./park-dialog";
import { PasteDialog } from "./paste-dialog";
import { PruneDialog } from "./prune-dialog";
import { TaskCardView } from "./task-card";
import { TaskDialog, type TaskEdit } from "./task-dialog";

const TEMP_PREFIX = "temp-";

function findList(id: UniqueIdentifier, columns: Columns): string | null {
  const key = String(id);
  if (key.startsWith(COLUMN_PREFIX)) return key.slice(COLUMN_PREFIX.length);
  for (const [listId, tasks] of Object.entries(columns)) {
    if (tasks.some((t) => t.id === key)) return listId;
  }
  return null;
}

function sameOrder(a: Task[], b: Task[]) {
  return a.length === b.length && a.every((t, i) => t.id === b[i].id);
}

// One component for both boards. `kind` picks which lists show. Cards on
// the other board stay in state, so the dialog can move a card across.
export function Board({ initial, kind }: { initial: BoardData; kind: BoardKind }) {
  const router = useRouter();

  // Server data is the source of truth. Local state gives instant
  // feedback, then resets whenever the server sends a fresh board.
  const [synced, setSynced] = useState(initial);
  const [lists, setLists] = useState(initial.lists);
  const [columns, setColumns] = useState(initial.open);
  const [completed, setCompleted] = useState(initial.completed);
  if (initial !== synced) {
    setSynced(initial);
    setLists(initial.lists);
    setColumns(initial.open);
    setCompleted(initial.completed);
  }

  const [showCompleted, setShowCompleted] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const [archivingList, setArchivingList] = useState<BoardList | null>(null);
  const [parking, setParking] = useState<Task | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [renderedAt] = useState(() => Date.now());

  const visibleLists = lists.filter((l) => l.board === kind);
  const futureLists = lists.filter((l) => l.board === "future");
  const listNames = useMemo(() => Object.fromEntries(lists.map((l) => [l.id, l.name])), [lists]);

  // Where an archived custom list's cards go (see archive_list).
  const archiveTarget = (list: BoardList) => {
    const key = list.board === "future" ? FUTURE_IMPORTED_KEY : TODAY_KEY;
    return lists.find((l) => l.key === key)?.name ?? (list.board === "future" ? "Imported (to sort)" : "Today");
  };

  // Future cards untouched for 90 days, for the prune review. Cards with
  // a resurface date are scheduled, not forgotten, so they are left out.
  const staleCards = futureLists
    .flatMap((l) => columns[l.id] ?? [])
    .filter(
      (t) =>
        !t.id.startsWith(TEMP_PREFIX) &&
        !t.resurface_at &&
        renderedAt - Date.parse(t.last_touched_at) >= STALE_DAYS * 86_400_000,
    )
    .sort((a, b) => a.last_touched_at.localeCompare(b.last_touched_at));
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  const beforeDrag = useRef<Columns | null>(null);

  const clientNames = useMemo(
    () => Object.fromEntries(initial.clients.map((c) => [c.id, c.name])),
    [initial.clients],
  );

  // Open cards on either board, so a flagged card can name its lookalike.
  const openTitles = useMemo(
    () => Object.fromEntries(Object.values(columns).flatMap((ts) => ts.map((t) => [t.id, t.title]))),
    [columns],
  );

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // A short press-and-hold on touch, so scrolling the board still works.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // Space picks up and drops. Enter is left free to open a card.
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

  // Press N anywhere to jump to adding a card in Today.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "n" || e.metaKey || e.ctrlKey || e.altKey || editing) return;
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]")) return;
      const input = document.querySelector<HTMLInputElement>(`[data-quick-add="${TODAY_KEY}"]`);
      if (input) {
        e.preventDefault();
        input.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);

  function resync(message: string) {
    toast.error(message);
    router.refresh();
  }

  // Updates one list's cards in a Columns map.
  const withList = (c: Columns, listId: string, fn: (tasks: Task[]) => Task[]): Columns => ({
    ...c,
    [listId]: fn(c[listId] ?? []),
  });

  // ---- Cards ----------------------------------------------------------

  async function handleAdd(listId: string, title: string) {
    const tempId = `${TEMP_PREFIX}${crypto.randomUUID()}`;
    const optimistic: Task = {
      id: tempId,
      title,
      body: null,
      list_id: listId,
      labels: [],
      client_id: null,
      source: "web",
      briefing: null,
      team_member: null,
      seen_count: 1,
      resurface_at: null,
      effort: null,
      category: null,
      last_touched_at: new Date().toISOString(),
      resurfaced_at: null,
      tags: [],
      similar_task_id: null,
      due_date: null,
      position: Number.MAX_SAFE_INTEGER,
      created_at: new Date().toISOString(),
      completed_at: null,
    };
    setColumns((c) => withList(c, listId, (ts) => [...ts, optimistic]));

    const res = await createTask({ title, listId });
    if (!res.ok) {
      setColumns((c) => withList(c, listId, (ts) => ts.filter((t) => t.id !== tempId)));
      toast.error(res.error);
    }
  }

  async function handleToggleComplete(task: Task, done: boolean) {
    if (task.id.startsWith(TEMP_PREFIX)) return;

    if (done) {
      const updated = { ...task, completed_at: new Date().toISOString() };
      setColumns((c) => withList(c, task.list_id, (ts) => ts.filter((t) => t.id !== task.id)));
      setCompleted((c) => withList(c, task.list_id, (ts) => [updated, ...ts]));
      toast.success("Card completed", {
        action: { label: "Undo", onClick: () => handleToggleComplete(updated, false) },
      });
    } else {
      const reopened = { ...task, completed_at: null };
      setCompleted((c) => withList(c, task.list_id, (ts) => ts.filter((t) => t.id !== task.id)));
      setColumns((c) => withList(c, task.list_id, (ts) => [...ts, reopened]));
    }

    const res = await setTaskCompleted({ id: task.id, completed: done });
    if (!res.ok) resync(res.error);
  }

  async function handleSave(task: Task, edit: TaskEdit) {
    setEditing(null);
    const updated: Task = {
      ...task,
      title: edit.title,
      body: edit.body,
      list_id: edit.listId,
      labels: edit.labels,
      client_id: edit.clientId,
      effort: edit.effort,
      category: edit.category,
      resurface_at: edit.resurfaceAt,
      due_date: edit.dueDate,
    };
    const replace = (c: Columns) => {
      if (edit.listId === task.list_id) {
        return withList(c, task.list_id, (ts) => ts.map((t) => (t.id === task.id ? updated : t)));
      }
      const without = withList(c, task.list_id, (ts) => ts.filter((t) => t.id !== task.id));
      return withList(without, edit.listId, (ts) => [...ts, updated]);
    };
    if (task.completed_at) setCompleted(replace);
    else setColumns(replace);

    const res = await updateTask({ id: task.id, ...edit });
    if (!res.ok) resync(res.error);
  }

  async function handleArchiveTask(task: Task) {
    setEditing(null);
    const remove = (c: Columns) => withList(c, task.list_id, (ts) => ts.filter((t) => t.id !== task.id));
    setColumns(remove);
    setCompleted(remove);

    const res = await archiveTask({ id: task.id });
    if (res.ok) toast("Card archived");
    else resync(res.error);
  }

  function handleStartPark(task: Task) {
    setEditing(null);
    setParking(task);
  }

  async function handlePark(task: Task, listId: string, resurfaceAt: string | null) {
    setParking(null);
    const moved: Task = { ...task, list_id: listId, resurface_at: resurfaceAt, resurfaced_at: null };
    setColumns((c) =>
      withList(
        withList(c, task.list_id, (ts) => ts.filter((t) => t.id !== task.id)),
        listId,
        (ts) => [...ts, moved],
      ),
    );

    const res = await parkTask({ id: task.id, listId, resurfaceAt });
    if (!res.ok) return resync(res.error);
    toast(`Parked in ${listNames[listId] ?? "Future"}`);
  }

  async function handlePrune(task: Task, decision: PruneDecision, resurfaceAt: string | null) {
    const now = new Date().toISOString();
    setColumns((c) =>
      withList(c, task.list_id, (ts) =>
        decision === "archived"
          ? ts.filter((t) => t.id !== task.id)
          : ts.map((t) =>
              t.id !== task.id
                ? t
                : decision === "kept"
                  ? { ...t, last_touched_at: now }
                  : { ...t, resurface_at: resurfaceAt, last_touched_at: now },
            ),
      ),
    );

    const res = await reviewStaleTask({ id: task.id, decision, resurfaceAt });
    if (!res.ok) resync(res.error);
  }

  // ---- Lists ----------------------------------------------------------

  async function handleCreateList(name: string): Promise<boolean> {
    const res = await createList({ name, board: kind });
    if (!res.ok) toast.error(res.error);
    return res.ok;
  }

  async function handleRenameList(list: BoardList, name: string) {
    setLists((ls) => ls.map((l) => (l.id === list.id ? { ...l, name } : l)));
    const res = await renameList({ id: list.id, name });
    if (!res.ok) resync(res.error);
  }

  async function handleMoveList(list: BoardList, direction: -1 | 1) {
    // Order is per board, so only this board's lists are rewritten.
    const from = visibleLists.findIndex((l) => l.id === list.id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= visibleLists.length) return;
    const next = arrayMove(visibleLists, from, to);
    setLists([...lists.filter((l) => l.board !== kind), ...next]);
    const res = await reorderLists({ ids: next.map((l) => l.id) });
    if (!res.ok) resync(res.error);
  }

  async function confirmArchiveList() {
    const list = archivingList;
    setArchivingList(null);
    if (!list) return;
    const res = await archiveList({ id: list.id });
    if (!res.ok) return resync(res.error);
    const { moved } = res.data;
    toast(
      moved === 0
        ? `"${list.name}" archived`
        : `"${list.name}" archived. ${moved} ${moved === 1 ? "card" : "cards"} moved to ${archiveTarget(list)}.`,
    );
  }

  // ---- Dragging -------------------------------------------------------

  function handleDragStart(e: DragStartEvent) {
    beforeDrag.current = columns;
    setActiveId(e.active.id);
  }

  // Moving across lists happens live while dragging, so the gap opens
  // in the destination list under the pointer.
  function handleDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    setColumns((prev) => {
      const from = findList(active.id, prev);
      const to = findList(over.id, prev);
      if (!from || !to || from === to) return prev;

      const fromItems = prev[from] ?? [];
      const toItems = prev[to] ?? [];
      const activeIndex = fromItems.findIndex((t) => t.id === active.id);
      if (activeIndex < 0) return prev;

      let insertAt = toItems.length;
      if (!String(over.id).startsWith(COLUMN_PREFIX)) {
        const overIndex = toItems.findIndex((t) => t.id === over.id);
        const translated = active.rect.current.translated;
        const below = translated ? translated.top > over.rect.top + over.rect.height / 2 : false;
        if (overIndex >= 0) insertAt = overIndex + (below ? 1 : 0);
      }

      const moved = { ...fromItems[activeIndex], list_id: to };
      return {
        ...prev,
        [from]: fromItems.filter((t) => t.id !== active.id),
        [to]: [...toItems.slice(0, insertAt), moved, ...toItems.slice(insertAt)],
      };
    });
  }

  async function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveId(null);
    const before = beforeDrag.current;
    beforeDrag.current = null;
    if (!before) return;
    if (!over) {
      setColumns(before);
      return;
    }

    const listId = findList(active.id, columns);
    if (!listId) return;

    let items = columns[listId] ?? [];
    const oldIndex = items.findIndex((t) => t.id === active.id);
    const overIndex = String(over.id).startsWith(COLUMN_PREFIX)
      ? items.length - 1
      : items.findIndex((t) => t.id === over.id);
    if (oldIndex >= 0 && overIndex >= 0 && oldIndex !== overIndex) {
      items = arrayMove(items, oldIndex, overIndex);
      setColumns((c) => ({ ...c, [listId]: items }));
    }

    if (findList(active.id, before) === listId && sameOrder(before[listId] ?? [], items)) return;

    const ids = items.map((t) => t.id).filter((id) => !id.startsWith(TEMP_PREFIX));
    const res = await reorderList({ listId, ids });
    if (!res.ok) {
      setColumns(before);
      resync(res.error);
    }
  }

  function handleDragCancel() {
    setActiveId(null);
    if (beforeDrag.current) setColumns(beforeDrag.current);
    beforeDrag.current = null;
  }

  const activeTask = activeId
    ? Object.values(columns)
        .flat()
        .find((t) => t.id === activeId)
    : undefined;
  const openCount = visibleLists.reduce((n, l) => n + (columns[l.id]?.length ?? 0), 0);
  const archivingCount = archivingList
    ? (columns[archivingList.id]?.length ?? 0) + (completed[archivingList.id]?.length ?? 0)
    : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-hud-line px-4 py-2">
        <h1 className="hud-label text-hud-accent">
          {BOARD_NAMES[kind]} <span className="text-hud-faint">·</span>{" "}
          <span className="text-hud-muted tabular-nums">{openCount} open</span>
        </h1>
        <div className="flex items-center gap-3">
          {kind === "future" && staleCards.length > 0 && (
            <button
              type="button"
              onClick={() => setReviewing(true)}
              className="hud-label rounded-sm border border-hud-line px-1.5 py-0.5 text-[9px] text-hud-amber hover:border-hud-amber/60"
              title={`Future cards untouched for ${STALE_DAYS} days or more`}
            >
              Review {staleCards.length} stale
            </button>
          )}
          <div className="flex items-center gap-2">
          <Switch id="show-completed" checked={showCompleted} onCheckedChange={setShowCompleted} />
          <Label htmlFor="show-completed" className="hud-label text-[9px] font-normal">
            Show completed
          </Label>
          </div>
        </div>
      </div>

      <DndContext
        id="task-board"
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <main className="flex min-h-0 flex-1 snap-x snap-mandatory gap-3 overflow-x-auto p-3 sm:snap-none">
          {visibleLists.map((l, i) => (
            <BoardColumn
              key={l.id}
              list={l}
              isFirst={i === 0}
              isLast={i === visibleLists.length - 1}
              tasks={columns[l.id] ?? []}
              completed={completed[l.id] ?? []}
              showCompleted={showCompleted}
              clientNames={clientNames}
              openTitles={openTitles}
              onPaste={l.key === INBOX_KEY ? () => setPasting(true) : undefined}
              onAdd={handleAdd}
              onOpen={(t) => !t.id.startsWith(TEMP_PREFIX) && setEditing(t)}
              onToggleComplete={handleToggleComplete}
              onRename={handleRenameList}
              onMove={handleMoveList}
              onArchive={setArchivingList}
            />
          ))}
          <AddListColumn onCreate={handleCreateList} />
        </main>

        <DragOverlay>
          {activeTask ? (
            <TaskCardView
              task={activeTask}
              clientName={activeTask.client_id ? clientNames[activeTask.client_id] : undefined}
              className="hud-glow rotate-1 cursor-grabbing"
            />
          ) : null}
        </DragOverlay>
      </DndContext>

      <TaskDialog
        task={editing}
        lists={lists}
        clients={initial.clients}
        onClose={() => setEditing(null)}
        onSave={handleSave}
        onArchive={handleArchiveTask}
        onPark={handleStartPark}
      />

      <PasteDialog open={pasting} onClose={() => setPasting(false)} />

      <ParkDialog task={parking} lists={futureLists} onClose={() => setParking(null)} onPark={handlePark} />

      <PruneDialog
        open={reviewing}
        cards={staleCards}
        listNames={listNames}
        onClose={() => setReviewing(false)}
        onDecide={handlePrune}
      />

      <Dialog open={archivingList !== null} onOpenChange={(open) => !open && setArchivingList(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive &ldquo;{archivingList?.name}&rdquo;?</DialogTitle>
            <DialogDescription>
              {archivingCount === 0
                ? "The list is empty, so nothing moves."
                : `Its ${archivingCount} ${archivingCount === 1 ? "card moves" : "cards move"} to the bottom of ${archivingList ? archiveTarget(archivingList) : "Today"}.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setArchivingList(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmArchiveList}>
              Archive list
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
