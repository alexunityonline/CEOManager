// Runs before every request. Next.js 16 renamed middleware to proxy.
//
// - Cron endpoints (/api/cron/*) need `Authorization: Bearer <CRON_SECRET>`.
//   Vercel Cron sends that header automatically when CRON_SECRET is set.
// - The Claude connector (/api/mcp) skips the password and checks
//   `Authorization: Bearer <JEFF_MCP_TOKEN>` in the route itself, so it
//   can log refused attempts. OAuth discovery paths get a plain 404, so
//   Claude never mistakes the sign-in page for an OAuth server.
// - Everything else, pages, API routes and Server Action POSTs, needs the
//   session cookie set by /api/login.
// - If a secret is missing the gate stays shut rather than falling open.

import { NextResponse, type NextRequest } from "next/server";
import { isValidSession, safeEqual, SESSION_COOKIE } from "@/lib/auth/gate";

const PUBLIC_PATHS = new Set(["/login", "/api/login"]);

function unauthorised(message: string, status = 401) {
  return NextResponse.json({ error: message }, { status });
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (pathname === "/api/cron" || pathname.startsWith("/api/cron/")) {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) return unauthorised("CRON_SECRET is not set", 503);
    const header = request.headers.get("authorization") ?? "";
    return safeEqual(header, `Bearer ${cronSecret}`) ? NextResponse.next() : unauthorised("Unauthorised");
  }

  if (pathname === "/api/mcp") return NextResponse.next();
  if (pathname.startsWith("/.well-known/")) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();

  const password = process.env.APP_PASSWORD;
  if (!password) return new NextResponse("APP_PASSWORD is not set. Add it to .env or the Vercel project settings.", { status: 503 });

  if (isValidSession(request.cookies.get(SESSION_COOKIE)?.value, password)) return NextResponse.next();

  // API calls and Server Action POSTs get a plain 401. Page visits go to sign in.
  if (pathname.startsWith("/api/") || request.method !== "GET") return unauthorised("Unauthorised");

  const loginUrl = new URL("/login", request.url);
  if (pathname !== "/") loginUrl.searchParams.set("next", pathname + search);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Everything except Next's own static files, the icons, the logo files and
  // the web manifest. The sign-in page shows the logo, and browsers fetch the
  // manifest without cookies, so these sit outside the gate.
  matcher: ["/((?!_next/static|_next/image|icons/|brand/|manifest.webmanifest).*)"],
};
