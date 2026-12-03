// Text helpers for the checks: keyword matching, title width, URL keys.
import { looseKey } from "../crawl/parse";

const STOP = new Set(["a", "an", "the", "and", "or", "of", "in", "for", "to", "with", "on", "at", "by", "from", "uk", "near", "me", "&"]);

export function tokens(s: string | null | undefined): string[] {
  return (s ?? "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);
}

function stem(t: string): string {
  return t.replace(/(ies|es|s)$/, (m) => (m === "ies" ? "i" : ""));
}

// A close variant: every meaningful word of the keyword appears in the
// text, allowing plurals ("installer" matches "installers").
export function containsKeyword(text: string | null | undefined, keyword: string | null | undefined): boolean {
  const need = tokens(keyword).filter((t) => !STOP.has(t)).map(stem);
  if (need.length === 0) return true;
  const have = new Set(tokens(text).map(stem));
  return need.every((n) => have.has(n) || [...have].some((h) => h.startsWith(n) && n.length >= 4));
}

// The head term of a keyword: its longest meaningful word, e.g.
// "accountants" in "chartered accountants ipswich".
export function headTerm(keyword: string): string {
  const words = tokens(keyword).filter((t) => !STOP.has(t));
  return words.sort((a, b) => b.length - a.length)[0] ?? keyword;
}

// Title without the brand suffix ("... | Volt Electrical"), for the
// width check. Brand is matched on the client name's first word.
export function stripBrand(title: string, clientName: string): string {
  const brand = tokens(clientName)[0];
  const parts = title.split(/\s[|–—:-]\s/);
  if (parts.length > 1 && brand && tokens(parts.at(-1)).includes(brand)) return parts.slice(0, -1).join(" | ");
  return title;
}

// Roughly 600px in Google's title font. Letters average about 9.3px.
export const TITLE_WIDTH_CHARS = 64;

export function isPaginated(url: string): boolean {
  return /\/page\/\d+|[?&]page=\d+|[?&]p=\d+|\/\d+\/?$/.test(url);
}

// Template proxy: the first path segment, so fails on the same section
// group together.
export function templateOf(url: string): string {
  try {
    const seg = new URL(url).pathname.split("/").filter(Boolean);
    return seg.length ? `/${seg[0]}/` : "/";
  } catch {
    return url;
  }
}

export { looseKey };

export function stripQuery(url: string): string {
  try {
    const u = new URL(url);
    u.search = "";
    return u.toString();
  } catch {
    return url;
  }
}

export function isBrandKeyword(keyword: string, clientName: string): boolean {
  const brand = tokens(clientName).filter((t) => !STOP.has(t) && !/^(co|ltd|limited|uk|group|pools?)$/.test(t));
  return brand.some((b) => tokens(keyword).some((k) => k === b || (k.length >= 4 && (k.startsWith(b) || b.startsWith(k)))));
}
