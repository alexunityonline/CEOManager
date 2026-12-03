// Password gate shared by the proxy and the sign-in route.
//
// The cookie never holds the password. It holds an HMAC of a fixed string
// keyed with APP_PASSWORD, so changing the password signs everyone out.
// Stopgap until Supabase Auth replaces it (see CLAUDE.md decisions log).

import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "aios_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

function digest(key: string, value: string): Buffer {
  return createHmac("sha256", key).update(value).digest();
}

// Constant-time string comparison. Hashing both sides first means the
// lengths always match and the timing reveals nothing about the secret.
export function safeEqual(a: string, b: string): boolean {
  const key = "aios-compare";
  return timingSafeEqual(digest(key, a), digest(key, b));
}

export function sessionToken(password: string): string {
  return digest(password, "aios-session-v1").toString("base64url");
}

export function isValidSession(cookieValue: string | undefined, password: string): boolean {
  return Boolean(cookieValue) && safeEqual(cookieValue!, sessionToken(password));
}

// Only allow redirects back to a path on this site, never another domain.
export function safeNextPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return "/";
  }
  return value;
}
