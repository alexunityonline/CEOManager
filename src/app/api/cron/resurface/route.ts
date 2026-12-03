// Future resurface job, daily. Scheduled in vercel.json at 04:30 UTC, so
// cards due today are in Inbox before the briefings add theirs.
//
// The proxy already requires `Authorization: Bearer <CRON_SECRET>` for
// /api/cron. The route checks again so it stays locked if the proxy
// matcher ever changes.
import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth/gate";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getOwnerId } from "@/lib/tasks";
import { ukDate } from "@/lib/uk-time";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(header, `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }

  const today = ukDate();
  const { data, error } = await supabaseAdmin().rpc("resurface_future_cards", {
    p_owner: await getOwnerId(),
    p_today: today,
  });
  if (error) {
    console.error("[cron:resurface]", error.message);
    return NextResponse.json({ error: "Resurface failed." }, { status: 500 });
  }
  return NextResponse.json({ today, resurfaced: Number(data) || 0 });
}
