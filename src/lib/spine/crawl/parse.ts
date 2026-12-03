// Page, robots.txt and sitemap parsing for the Spine crawl. Pure
// functions, no I/O. Raw HTML only: nothing is rendered.
import { createHash } from "node:crypto";
import { parse } from "node-html-parser";

// ---- URLs ------------------------------------------------------------------

const ASSET = /\.(pdf|jpe?g|png|gif|webp|svg|avif|ico|css|js|json|xml|txt|zip|docx?|xlsx?|pptx?|mp4|mp3|mov|webm|woff2?|ttf|eot)$/i;

export function hostKey(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

// Absolute http(s) URL with no fragment, or null.
export function normaliseUrl(href: string, base?: string): string | null {
  try {
    const u = new URL(href.trim(), base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    u.hostname = u.hostname.toLowerCase();
    return u.toString();
  } catch {
    return null;
  }
}

// Loose identity for matching map, sitemap and crawl URLs: protocol,
// www and a trailing slash are ignored, the query is kept.
export function looseKey(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `${hostKey(u.hostname)}${path.toLowerCase()}${u.search}`;
  } catch {
    return url;
  }
}

export function isInternal(url: string, siteHost: string): boolean {
  try {
    return hostKey(new URL(url).hostname) === hostKey(siteHost);
  } catch {
    return false;
  }
}

// Assets, and Cloudflare's own paths such as the email obfuscation link
// on every page, which are not pages.
export function isAsset(url: string): boolean {
  try {
    const { pathname } = new URL(url);
    return ASSET.test(pathname) || pathname.startsWith("/cdn-cgi/");
  } catch {
    return false;
  }
}

export function hasParameters(url: string): boolean {
  try {
    return new URL(url).search.length > 1;
  } catch {
    return false;
  }
}

// ---- HTML --------------------------------------------------------------------

export type ParsedPage = {
  title: string | null;
  metaDescription: string | null;
  metaRobots: string | null;
  canonical: string | null;
  h1s: string[];
  links: string[]; // internal, absolute, de-duplicated, no assets
  wordCount: number;
  textBlocks: [string, number][];
};

function squash(s: string | null | undefined): string | null {
  const v = s?.replace(/\s+/g, " ").trim();
  return v ? v : null;
}

function words(s: string): number {
  return s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export function parsePage(html: string, pageUrl: string, siteHost: string): ParsedPage {
  const root = parse(html, { comment: false });
  const meta = (name: string) =>
    root
      .querySelectorAll("meta")
      .find((m) => (m.getAttribute("name") ?? "").toLowerCase() === name)
      ?.getAttribute("content") ?? null;

  const robots = [meta("robots"), meta("googlebot")].filter(Boolean).join(", ");
  const canonicalHref = root
    .querySelectorAll("link")
    .find((l) => (l.getAttribute("rel") ?? "").toLowerCase().split(/\s+/).includes("canonical"))
    ?.getAttribute("href");

  const links = new Set<string>();
  for (const a of root.querySelectorAll("a[href]")) {
    const url = normaliseUrl(a.getAttribute("href") ?? "", pageUrl);
    if (url && isInternal(url, siteHost) && !isAsset(url)) links.add(url);
  }

  const h1s = root
    .querySelectorAll("h1")
    .map((h) => squash(h.text))
    .filter((h): h is string => h != null);

  root.querySelectorAll("script, style, noscript, template, svg, iframe").forEach((n) => n.remove());
  const body = root.querySelector("body") ?? root;
  const blocks: [string, number][] = [];
  let wordCount = 0;
  for (const line of body.structuredText.split("\n")) {
    const text = line.replace(/\s+/g, " ").trim().toLowerCase();
    const n = words(text);
    if (n === 0) continue;
    wordCount += n;
    blocks.push([createHash("sha1").update(text).digest("hex").slice(0, 10), n]);
  }

  return {
    title: squash(root.querySelector("title")?.text),
    metaDescription: squash(meta("description")),
    metaRobots: squash(robots),
    canonical: canonicalHref ? normaliseUrl(canonicalHref, pageUrl) : null,
    h1s,
    links: [...links],
    wordCount,
    textBlocks: blocks,
  };
}

export function isNoindex(...directives: (string | null | undefined)[]): boolean {
  return directives.some((d) => d != null && /\b(noindex|none)\b/i.test(d));
}

// Bot protection pages (Cloudflare and similar), so a block is never
// mistaken for a broken site.
// A public page answering 403 or 429 is refusing the crawler, often only
// after the first few hundred requests, so both always count as blocked.
export function looksBlocked(status: number, headers: Headers, body: string): boolean {
  if (headers.get("cf-mitigated")) return true;
  if (status === 403 || status === 429) return true;
  if (status !== 503) return false;
  return /just a moment|attention required|captcha|challenge-platform|access denied|bot detection|incapsula|sucuri/i.test(body.slice(0, 20_000));
}

// ---- robots.txt ----------------------------------------------------------------

export type Robots = { rules: { allow: boolean; pattern: RegExp; length: number }[]; sitemaps: string[]; agent: string };

// Googlebot's group when there is one, otherwise "*", because TECH-01 asks
// whether Google may crawl the page.
export function parseRobots(text: string): Robots {
  const groups = new Map<string, { allow: boolean; path: string }[]>();
  const sitemaps: string[] = [];
  let agents: string[] = [];
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [, field, value] = m;
    const key = field.toLowerCase();
    if (key === "sitemap") {
      if (value) sitemaps.push(value.trim());
      continue;
    }
    if (key === "user-agent") {
      if (!lastWasAgent) agents = [];
      agents.push(value.trim().toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (key !== "allow" && key !== "disallow") continue;
    for (const a of agents) {
      const list = groups.get(a) ?? [];
      // An empty Disallow allows everything.
      if (value.trim() || key === "allow") list.push({ allow: key === "allow", path: value.trim() });
      groups.set(a, list);
    }
  }
  const agent = groups.has("googlebot") ? "googlebot" : "*";
  const rules = (groups.get(agent) ?? [])
    .filter((r) => r.path)
    .map((r) => ({
      allow: r.allow,
      length: r.path.length,
      pattern: new RegExp(
        "^" + r.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"),
      ),
    }));
  return { rules, sitemaps, agent };
}

// Longest matching rule wins, and Allow wins a tie.
export function robotsAllows(robots: Robots, url: string): boolean {
  let path: string;
  try {
    const u = new URL(url);
    path = u.pathname + u.search;
  } catch {
    return true;
  }
  let best: { allow: boolean; length: number } | null = null;
  for (const r of robots.rules) {
    if (!r.pattern.test(path)) continue;
    if (!best || r.length > best.length || (r.length === best.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

// ---- Sitemaps --------------------------------------------------------------------

export function parseSitemap(xml: string): { urls: string[]; sitemaps: string[] } {
  const locs = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) =>
    m[1].replace(/&amp;/g, "&").trim(),
  );
  return /<sitemapindex/i.test(xml) ? { urls: [], sitemaps: locs } : { urls: locs, sitemaps: [] };
}
