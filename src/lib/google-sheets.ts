// Server-only Google Sheets reader. Signs in as a service account that
// has been shared on the sheet as a Viewer. The key lives in
// GOOGLE_SERVICE_ACCOUNT_KEY and is never sent to the browser.
//
// Uses the service-account JWT flow directly with node:crypto, so no
// Google client library is needed for one read a week.
import "server-only";
import { createSign } from "node:crypto";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const TIMEOUT_MS = 30_000;

export class SheetsError extends Error {}

export function isSheetsConfigured(): boolean {
  return Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

async function accessToken(): Promise<string> {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  // Vercel and .env store the PEM on one line with literal \n.
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_KEY?.replace(/\\n/g, "\n");
  if (!email || !key) throw new SheetsError("GOOGLE_SERVICE_ACCOUNT_EMAIL or GOOGLE_SERVICE_ACCOUNT_KEY is not set.");

  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 600 }));
  let signature: string;
  try {
    signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(key, "base64url");
  } catch {
    // Never echo the key.
    throw new SheetsError("GOOGLE_SERVICE_ACCOUNT_KEY is not a valid private key.");
  }

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${signature}`,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new SheetsError(`Google sign-in failed (${res.status}). Check the service account key.`);
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw new SheetsError("Google sign-in returned no token.");
  return json.access_token;
}

// Reads several ranges in one call, as displayed in the sheet (so "£1,234"
// and "17.04%" arrive as text). Returns one row array per range.
export async function readRanges(spreadsheetId: string, ranges: string[]): Promise<string[][][]> {
  const token = await accessToken();
  const params = new URLSearchParams({ valueRenderOption: "FORMATTED_VALUE", majorDimension: "ROWS" });
  for (const r of ranges) params.append("ranges", r);

  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params}`,
    { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" },
  );
  if (res.status === 403) throw new SheetsError("No access to the sheet. Share it with the service account as a Viewer.");
  if (!res.ok) throw new SheetsError(`Google Sheets returned ${res.status}.`);
  const json = (await res.json()) as { valueRanges?: { values?: string[][] }[] };
  return (json.valueRanges ?? []).map((v) => v.values ?? []);
}
