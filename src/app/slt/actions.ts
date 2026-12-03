"use server";

// Re-run now, from the SLT brief page. Runs the full brief exactly as the
// Monday job does, so it takes a minute or two. The page sets
// maxDuration, which Server Actions on it inherit.

import { revalidatePath } from "next/cache";
import { runSltUpdate } from "@/lib/briefings/run";
import type { ActionResult } from "@/app/actions";

export async function rerunSltBrief(): Promise<ActionResult<{ created: number; repeated: number; errors: number }>> {
  try {
    const report = await runSltUpdate({ trigger: "manual" });
    revalidatePath("/slt");
    revalidatePath("/");
    return { ok: true, data: { created: report.created, repeated: report.repeated, errors: report.errors.length } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "The brief could not run." };
  }
}
