// Shared handler for briefing cron routes.
//
// The proxy already requires `Authorization: Bearer <CRON_SECRET>` for
// /api/cron. Routes check again so they stay locked if the proxy matcher
// ever changes.
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth/gate";
import type { DeliveryReport } from "./deliver";

// A run can return { skipped } when it decides not to run this time.
export function briefingCron(
  name: string,
  run: (request: NextRequest) => Promise<DeliveryReport | { skipped: string }>,
) {
  return async function GET(request: NextRequest) {
    const secret = process.env.CRON_SECRET;
    const header = request.headers.get("authorization") ?? "";
    if (!secret || !safeEqual(header, `Bearer ${secret}`)) {
      return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
    }

    try {
      const report = await run(request);
      if ("skipped" in report) return NextResponse.json(report);
      return NextResponse.json(report, { status: report.errors.length ? 207 : 200 });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Briefing failed.";
      console.error(`[cron:${name}]`, message);
      return NextResponse.json({ error: message }, { status: 500 });
    }
  };
}
