import { NextResponse, type NextRequest } from "next/server";
import { safeEqual, safeNextPath, SESSION_COOKIE, SESSION_MAX_AGE, sessionToken } from "@/lib/auth/gate";

// Slows down anyone guessing passwords. Not a substitute for a long password.
const FAILURE_DELAY_MS = 1000;

export async function POST(request: NextRequest) {
  const form = await request.formData();
  const next = safeNextPath(form.get("next"));
  const attempt = form.get("password");
  const password = process.env.APP_PASSWORD;

  if (!password || typeof attempt !== "string" || !safeEqual(attempt, password)) {
    await new Promise((resolve) => setTimeout(resolve, FAILURE_DELAY_MS));
    const back = new URL("/login", request.url);
    back.searchParams.set("error", "1");
    if (next !== "/") back.searchParams.set("next", next);
    return NextResponse.redirect(back, 303);
  }

  const response = NextResponse.redirect(new URL(next, request.url), 303);
  response.cookies.set(SESSION_COOKIE, sessionToken(password), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  return response;
}
