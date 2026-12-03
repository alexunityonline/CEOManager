"use server";

// Nudge drafting and review. Server Actions are reachable by direct POST,
// so every input is validated here. When auth arrives, each action also
// checks the signed-in user.

import { revalidatePath } from "next/cache";
import { NUDGES_ENABLED, NUDGES_OFF_MESSAGE } from "@/lib/features";
import { runDueToday } from "@/lib/due-today";
import {
  closeNudge,
  draftMessage,
  draftNudge,
  isMessageKind,
  isMessageTeam,
  isNudgeBriefing,
  type NudgeDraft,
} from "@/lib/nudges";
import { MAX_NUDGE_CHARS } from "@/lib/teams-link";
import type { ActionResult } from "./actions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

// Drafts a nudge for someone on a briefing's overdue list. The name must
// be on the latest run, so nothing typed here reaches Claude.
export async function startNudge(input: { briefing: string; name: string }): Promise<ActionResult<NudgeDraft>> {
  if (!NUDGES_ENABLED) return fail(NUDGES_OFF_MESSAGE);
  if (!isNudgeBriefing(input.briefing)) return fail("Unknown briefing.");
  if (typeof input.name !== "string" || !input.name.trim() || input.name.length > 300) return fail("Unknown person.");
  try {
    const draft = await draftNudge(input.briefing, input.name);
    return "error" in draft ? fail(draft.error) : { ok: true, data: draft };
  } catch (err) {
    console.error("[nudge:start]", err instanceof Error ? err.message : err);
    return fail("Could not draft the nudge.");
  }
}

// Opens a group message that is due, with its fixed wording, for review.
export async function startMessage(input: { kind: string; team: string }): Promise<ActionResult<NudgeDraft>> {
  if (!NUDGES_ENABLED) return fail(NUDGES_OFF_MESSAGE);
  if (!isMessageKind(input.kind) || !isMessageTeam(input.team)) return fail("Unknown message.");
  try {
    const draft = await draftMessage(input.kind, input.team);
    return "error" in draft ? fail(draft.error) : { ok: true, data: draft };
  } catch (err) {
    console.error("[message:start]", err instanceof Error ? err.message : err);
    return fail("Could not open the message.");
  }
}

// Pulls work due today from monday.com again, for the Refresh button.
export async function refreshDueToday(): Promise<ActionResult<{ errors: number }>> {
  if (!NUDGES_ENABLED) return fail(NUDGES_OFF_MESSAGE);
  try {
    const report = await runDueToday({ trigger: "manual" });
    revalidatePath("/");
    return { ok: true, data: { errors: report.errors.length } };
  } catch (err) {
    console.error("[due-today:refresh]", err instanceof Error ? err.message : err);
    return fail("Could not pull from monday.com.");
  }
}

// Alex opened the message in Teams. The wording he ended up with is kept.
export async function markNudgeSent(input: { id: string; body: string }): Promise<ActionResult> {
  if (!NUDGES_ENABLED) return fail(NUDGES_OFF_MESSAGE);
  if (typeof input.id !== "string" || !UUID.test(input.id)) return fail("Unknown nudge.");
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (!body || body.length > MAX_NUDGE_CHARS) return fail("The message is empty or too long.");
  if (!(await closeNudge(input.id, "sent", body))) return fail("That nudge is no longer a draft.");
  revalidatePath("/");
  return { ok: true, data: undefined };
}

export async function discardNudge(input: { id: string }): Promise<ActionResult> {
  if (typeof input.id !== "string" || !UUID.test(input.id)) return fail("Unknown nudge.");
  if (!(await closeNudge(input.id, "discarded", null))) return fail("That nudge is no longer a draft.");
  revalidatePath("/");
  return { ok: true, data: undefined };
}
