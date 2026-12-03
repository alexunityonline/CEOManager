import type { Metadata } from "next";
import { INBOX_KEY, type BoardData } from "@/lib/board";

export const APP_NAME = "CEO Manager";

// The particle orb favicon. Idle is the default. Alert (amber) shows while
// something is waiting on Alex, see waitingOnOwner below.
export function appIcons(state: "idle" | "alert"): Metadata["icons"] {
  const dir = `/icons/${state}`;
  return {
    icon: [
      { url: `${dir}/favicon.svg`, type: "image/svg+xml" },
      { url: `${dir}/favicon.ico`, sizes: "any" },
      { url: `${dir}/favicon-16x16.png`, sizes: "16x16", type: "image/png" },
      { url: `${dir}/favicon-32x32.png`, sizes: "32x32", type: "image/png" },
    ],
    apple: [{ url: `${dir}/apple-touch-icon.png`, sizes: "180x180" }],
  };
}

// Items waiting on Alex: the approval queue plus untriaged Inbox cards.
export function waitingOnOwner(board: BoardData, awaitingJobs: number | null): number {
  const inboxId = board.lists.find((l) => l.key === INBOX_KEY)?.id;
  const inboxCount = inboxId ? (board.open[inboxId]?.length ?? 0) : 0;
  return (awaitingJobs ?? 0) + inboxCount;
}
