// The adaptive map reader (Spine Pillar Standards, SEO maps tab; Build
// Spec v0.1, "Map reader and reconciliation").
//
// Every keyword sitemap board has its own layout, and monday.com column
// ids cannot be trusted (on most boards the column with id
// `tertiary_keywords` holds the page title). Columns are identified by
// title and content, status labels and groups by meaning, and each row is
// normalised into one standard map row.
//
// Pure functions only. The Claude step and the database writes live in
// map-pull.ts.
import { createHash } from "node:crypto";

export type ColumnRole =
  | "url"
  | "primary_keyword"
  | "secondary_keywords"
  | "search_volume"
  | "planned_title"
  | "planned_h1"
  | "planned_meta"
  | "status"
  | "notes"
  | "ignore";

export const COLUMN_ROLES: ColumnRole[] = [
  "url",
  "primary_keyword",
  "secondary_keywords",
  "search_volume",
  "planned_title",
  "planned_h1",
  "planned_meta",
  "status",
  "notes",
  "ignore",
];

export type StatusMeaning = "live" | "planned" | "retired" | "unknown";
export type GroupMeaning = "live" | "retired";
export type ClientType = "local_lead_gen" | "multi_location" | "ecommerce" | "service_shop" | "professional_ymyl";
export type PageType =
  | "home"
  | "service"
  | "location"
  | "category"
  | "product"
  | "sector"
  | "blog"
  | "case_study"
  | "team"
  | "about"
  | "contact"
  | "utility"
  | "other";

export const PAGE_TYPES: PageType[] = [
  "home", "service", "location", "category", "product", "sector", "blog",
  "case_study", "team", "about", "contact", "utility", "other",
];

export type BoardColumn = { id: string; title: string; type: string; settings_str?: string | null };
export type BoardItem = {
  id: string;
  name: string;
  group: { title: string } | null;
  column_values: { id: string; text: string | null }[];
};
export type Board = { id: string; name: string; columns: BoardColumn[]; groups: { title: string }[]; items: BoardItem[] };

export type ColumnRead = { title: string; role: ColumnRole; confidence: number };
export type Layout = {
  roles: Record<string, ColumnRead>;
  statusMeanings: Record<string, StatusMeaning>;
  groupMeanings: Record<string, GroupMeaning>;
  readBy: "claude" | "rules";
  needsConfirmation: boolean;
  notes: string[];
};

export type MapRow = {
  monday_item_id: number;
  group_title: string | null;
  url: string | null;
  primary_keyword: string | null;
  secondary_keywords: string[];
  search_volume: number | null;
  planned_title: string | null;
  planned_h1: string | null;
  planned_meta: string | null;
  page_type: PageType;
  location: string | null;
  money_page: boolean;
  row_state: "live" | "retired";
  status_label: string | null;
};

// Roles the Spine cannot work without. Under this confidence the layout
// is flagged for confirmation (spec: "Any role under 80% confidence").
export const CONFIDENCE_FLOOR = 0.8;
const KEY_ROLES: ColumnRole[] = ["url", "primary_keyword"];

// Column types that can hold map text, numbers or a status.
const TEXT_TYPES = new Set(["name", "text", "long_text"]);
const READABLE_TYPES = new Set(["name", "text", "long_text", "numbers", "status"]);

// ---- Cell values -------------------------------------------------------

const EMPTY = /^(n\/?a|-+|tbc|tbd|none|null)$/i;

export function clean(value: string | null | undefined): string | null {
  if (value == null) return null;
  const v = value.replace(/\s+/g, " ").trim().replace(/[,;]+$/, "").trim();
  return v && !EMPTY.test(v) ? v : null;
}

const URL_LIKE = /^(https?:\/\/[^\s]+|\/[^\s]*|(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?)$/i;

export function isUrlLike(value: string): boolean {
  return URL_LIKE.test(value.split(/\s+/)[0]) && value.split(/\s+/).length <= 2;
}

// Values of one column across all items. The item name stands in for the
// `name` column, which monday.com does not return as a column value.
export function columnValues(board: Board, columnId: string): (string | null)[] {
  return board.items.map((item) =>
    columnId === "name" ? clean(item.name) : clean(item.column_values.find((c) => c.id === columnId)?.text),
  );
}

function statusLabels(column: BoardColumn): string[] {
  try {
    const labels = (JSON.parse(column.settings_str ?? "{}") as { labels?: Record<string, string> }).labels ?? {};
    return [...new Set(Object.values(labels).map((l) => l.trim()).filter(Boolean))];
  } catch {
    return [];
  }
}

// Changes when columns are added, removed, renamed or retyped, or a status
// column's labels change. The layout is re-read only then.
export function columnSignature(board: Board): string {
  const parts = board.columns
    .map((c) => `${c.id}|${c.type}|${c.title}|${c.type === "status" ? statusLabels(c).sort().join(",") : ""}`)
    .sort();
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
}

// ---- Column profiles ---------------------------------------------------

export type ColumnProfile = {
  id: string;
  title: string;
  type: string;
  filled: number; // share of rows with a value
  urlShare: number; // of filled values
  titleLengthShare: number; // 30 to 70 characters
  metaLengthShare: number; // 100 to 170 characters
  numericShare: number;
  avgLength: number;
  samples: string[];
  labels: string[];
};

function share(values: string[], test: (v: string) => boolean): number {
  return values.length ? values.filter(test).length / values.length : 0;
}

export function profileColumns(board: Board, sampleSize = 30): ColumnProfile[] {
  return board.columns
    .filter((c) => READABLE_TYPES.has(c.type))
    .map((c) => {
      const all = columnValues(board, c.id);
      const values = all.filter((v): v is string => v != null);
      return {
        id: c.id,
        title: c.title.trim(),
        type: c.type,
        filled: all.length ? values.length / all.length : 0,
        urlShare: share(values, isUrlLike),
        titleLengthShare: share(values, (v) => v.length >= 30 && v.length <= 70),
        metaLengthShare: share(values, (v) => v.length >= 100 && v.length <= 170),
        numericShare: share(values, (v) => /^[\d,.]+$/.test(v)),
        avgLength: values.length ? values.reduce((n, v) => n + v.length, 0) / values.length : 0,
        samples: spread(values, sampleSize).map((v) => v.slice(0, 160)),
        labels: c.type === "status" ? statusLabels(c) : [],
      };
    });
}

// Evenly spaced samples, so a board sorted by section is represented.
function spread<T>(values: T[], n: number): T[] {
  if (values.length <= n) return values;
  const step = values.length / n;
  return Array.from({ length: n }, (_, i) => values[Math.floor(i * step)]);
}

// ---- Rule checks on a role (spec: "Check the result with rules") ------

// Returns null when the content fits the role, or the reason it does not.
export function contentCheck(role: ColumnRole, p: ColumnProfile): string | null {
  switch (role) {
    case "url":
      return p.urlShare >= 0.9 ? null : `only ${pct(p.urlShare)} of values are URLs or slugs`;
    case "planned_title":
      return p.titleLengthShare >= 0.5 ? null : `only ${pct(p.titleLengthShare)} of values are 30 to 70 characters`;
    case "planned_meta":
      return p.metaLengthShare >= 0.5 ? null : `only ${pct(p.metaLengthShare)} of values are 100 to 170 characters`;
    case "search_volume":
      return p.type === "numbers" || p.numericShare >= 0.9 ? null : "values are not numbers";
    case "primary_keyword":
    case "secondary_keywords":
      if (p.urlShare > 0.5) return "values look like URLs";
      return TEXT_TYPES.has(p.type) ? null : "not a text column";
    case "status":
      return p.type === "status" ? null : "not a status column";
    default:
      return null;
  }
}

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

// ---- Rules reader --------------------------------------------------------

const TITLE_HINTS: [ColumnRole, RegExp][] = [
  ["primary_keyword", /primary\s*keyword/i],
  ["secondary_keywords", /(secondary|tertiary)\s*keyword/i],
  ["planned_title", /(page|meta|seo)\s*title|^title$/i],
  ["planned_meta", /meta\s*desc/i],
  ["planned_h1", /^h1$|\bh1\b(?!.*length)/i],
  ["search_volume", /search\s*volume|^volume$/i],
  ["status", /^status$|mapping\s*approval/i],
  ["notes", /notes|suggestion/i],
];

// Reads the layout from column titles and content alone. Used when Claude
// is unavailable, and as the profile Claude's answer is checked against.
export function rulesLayout(profiles: ColumnProfile[]): Record<string, ColumnRead> {
  const roles: Record<string, ColumnRead> = {};
  for (const p of profiles) roles[p.id] = { title: p.title, role: "ignore", confidence: 0.9 };

  // URL: the text column whose values are URLs or slugs, whatever it is called.
  const urlCandidates = profiles
    .filter((p) => TEXT_TYPES.has(p.type) && p.filled >= 0.5)
    .sort((a, b) => b.urlShare * b.filled - a.urlShare * a.filled);
  const url = urlCandidates[0];
  if (url && url.urlShare > 0) roles[url.id] = { title: url.title, role: "url", confidence: round(url.urlShare) };

  let volumeTaken = false;
  for (const p of profiles) {
    if (p.id === url?.id) continue;
    const hint = TITLE_HINTS.find(([, re]) => re.test(p.title))?.[0];
    if (!hint || !typeFits(hint, p.type)) continue;
    // Several "Search Volume" columns sit beside each keyword column. The
    // first belongs to the primary keyword.
    if (hint === "search_volume") {
      if (volumeTaken) continue;
      volumeTaken = true;
    }
    if (hint === "primary_keyword" && Object.values(roles).some((r) => r.role === "primary_keyword")) continue;
    const problem = contentCheck(hint, p);
    roles[p.id] = { title: p.title, role: hint, confidence: problem ? 0.6 : 0.95 };
  }
  return roles;
}

// A title hint never overrides the column type: a status column called
// "H1-6 Hierarchy" is not the planned H1.
function typeFits(role: ColumnRole, type: string): boolean {
  if (role === "status") return type === "status";
  if (role === "search_volume") return type === "numbers" || TEXT_TYPES.has(type);
  return TEXT_TYPES.has(type);
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

// Applies the content checks to any layout (Claude's or the rules') and
// lowers the confidence of roles whose content does not fit.
export function checkLayout(
  roles: Record<string, ColumnRead>,
  profiles: ColumnProfile[],
): { roles: Record<string, ColumnRead>; notes: string[]; needsConfirmation: boolean } {
  const notes: string[] = [];
  const checked: Record<string, ColumnRead> = {};
  for (const [id, read] of Object.entries(roles)) {
    const p = profiles.find((x) => x.id === id);
    const problem = p ? contentCheck(read.role, p) : null;
    if (problem) notes.push(`"${read.title}" as ${read.role}: ${problem}.`);
    checked[id] = problem ? { ...read, confidence: Math.min(read.confidence, 0.5) } : read;
  }
  for (const role of KEY_ROLES) {
    const found = Object.values(checked).filter((r) => r.role === role);
    if (found.length === 0) notes.push(`No column found for ${role}.`);
    if (found.length > 1) notes.push(`${found.length} columns read as ${role}. The first is used.`);
  }
  const needsConfirmation = KEY_ROLES.some((role) => {
    const best = Math.max(0, ...Object.values(checked).filter((r) => r.role === role).map((r) => r.confidence));
    return best < CONFIDENCE_FLOOR;
  });
  return { roles: checked, notes, needsConfirmation };
}

// ---- Status labels and groups, by meaning --------------------------------

const RETIRED = /redirect|gone|removed|deleted|404|no ?-?index|canonicali[sz]ed|merge/i;
const LIVE = /implemented|live|done|indexable|adjusted/i;
const PLANNED = /pending|awaiting|scheduled|waiting|progress|required|approval|planned|priority|amend|discrepancy|approved/i;

export function statusMeaningByRules(label: string): StatusMeaning {
  if (RETIRED.test(label)) return "retired";
  // Planned before live, so "Waiting on Go Live" is planned.
  if (PLANNED.test(label)) return "planned";
  if (LIVE.test(label)) return "live";
  return "unknown";
}

// Groups named ARCHIVE, OLD, Redirecting, 404ing or Removed hold retired
// rows, kept only for the migration check.
const RETIRED_GROUP = /archive|\bold\b|redirect|404|removed|deleted/i;

export function groupMeaningByRules(title: string): GroupMeaning {
  return RETIRED_GROUP.test(title) ? "retired" : "live";
}

// ---- Rows -----------------------------------------------------------------

// The board's own origin, from its absolute URLs, so relative slugs
// resolve to the host the map was written for.
export function boardOrigin(urls: string[], domain: string): string {
  const counts = new Map<string, number>();
  for (const u of urls) {
    try {
      const { origin } = new URL(u);
      counts.set(origin, (counts.get(origin) ?? 0) + 1);
    } catch {
      // not absolute
    }
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return best ?? `https://${domain}`;
}

export function resolveUrl(raw: string | null, origin: string): string | null {
  if (!raw) return null;
  const first = raw.split(/\s+/)[0];
  if (!isUrlLike(first)) return null;
  try {
    if (first.startsWith("/")) return new URL(first, origin).toString();
    if (!/^https?:\/\//i.test(first)) return new URL(`https://${first}`).toString();
    return new URL(first).toString();
  } catch {
    return null;
  }
}

function splitKeywords(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(/[,\n;]+/)
    .map((k) => clean(k))
    .filter((k): k is string => k != null);
}

// Page type from the URL pattern and group name (rulebook, SEO maps tab).
// Ordered: the first match wins. Rows nothing matches stay "other".
const PAGE_TYPE_RULES: [PageType, RegExp][] = [
  ["utility", /privacy|cookie|terms|legal|disclaimer|sitemap|utility|footer|login|my-account|basket|cart|checkout|portal|careers|apprentice|vacanc|accessib|complaints|application-form/i],
  ["blog", /blog|news|article|insight|knowledge|info.?centre|guide|faq/i],
  ["case_study", /case.?stud|projects?\b|portfolio|testimonial|gallery/i],
  ["team", /our-team|\bteam\b|people|meet-the/i],
  // Before contact, so "Contact Us - Our Offices" rows are offices.
  ["location", /locations?\b|areas?-we|areas?\b|our-offices|offices?\b|branch/i],
  ["contact", /contact/i],
  ["product", /\/product\/|^products?$/i],
  ["category", /product-category|\/category\/|categor|collections?\b|product hubs|shop\b/i],
  ["sector", /sector|industr/i],
  ["about", /about/i],
  ["service", /service/i],
];

export function inferPageType(url: string | null, group: string | null): PageType {
  let path = "";
  try {
    path = url ? new URL(url).pathname : "";
  } catch {
    path = "";
  }
  if (url && (path === "/" || path === "")) return "home";
  if (group && /^home(page)?\b/i.test(group) && !path.replace(/\//g, "")) return "home";
  for (const [type, re] of PAGE_TYPE_RULES) {
    if (re.test(path) || (group && re.test(group))) return type;
  }
  return "other";
}

// Rulebook, "Money pages by client type". E-commerce products only count
// once GA4 revenue is pulled, so for now only categories do.
const MONEY_TYPES: Record<ClientType, PageType[]> = {
  local_lead_gen: ["home", "service", "location"],
  multi_location: ["location", "service"],
  ecommerce: ["category"],
  service_shop: ["service", "category"],
  professional_ymyl: ["service", "location", "team"],
};

export function isMoneyPage(clientType: ClientType, pageType: PageType): boolean {
  return MONEY_TYPES[clientType].includes(pageType);
}

function titleCase(s: string): string {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

// Location pages take their town from the last slug segment.
export function inferLocation(url: string | null, pageType: PageType): string | null {
  if (pageType !== "location" || !url) return null;
  try {
    const segments = new URL(url).pathname.split("/").filter(Boolean);
    const last = segments.at(-1);
    if (!last || /^(locations?|areas?|offices?|our-offices)$/i.test(last)) return null;
    return titleCase(decodeURIComponent(last).replace(/[-_]+/g, " ").trim());
  } catch {
    return null;
  }
}

export function normaliseRows(
  board: Board,
  layout: Layout,
  client: { domain: string; clientType: ClientType },
): MapRow[] {
  // Highest-confidence column per role. secondary_keywords may span
  // several columns (secondary and tertiary).
  const byRole = (role: ColumnRole) =>
    Object.entries(layout.roles)
      .filter(([, r]) => r.role === role)
      .sort((a, b) => b[1].confidence - a[1].confidence)
      .map(([id]) => id);
  const one = (role: ColumnRole) => byRole(role)[0];

  const value = (item: BoardItem, id: string | undefined) =>
    !id ? null : id === "name" ? clean(item.name) : clean(item.column_values.find((c) => c.id === id)?.text);

  const urlCol = one("url");
  const origin = boardOrigin(
    board.items.map((i) => value(i, urlCol)).filter((v): v is string => v != null),
    client.domain,
  );

  return board.items.map((item) => {
    const url = resolveUrl(value(item, urlCol), origin);
    const primaryRaw = splitKeywords(value(item, one("primary_keyword")));
    const secondary = [...primaryRaw.slice(1), ...byRole("secondary_keywords").flatMap((id) => splitKeywords(value(item, id)))];
    const volume = value(item, one("search_volume"));
    const statusLabel = value(item, one("status"));
    const group = item.group?.title ?? null;
    const retired =
      (group != null && (layout.groupMeanings[group] ?? groupMeaningByRules(group)) === "retired") ||
      (statusLabel != null && (layout.statusMeanings[statusLabel] ?? statusMeaningByRules(statusLabel)) === "retired");
    const pageType = inferPageType(url, group);
    return {
      monday_item_id: Number(item.id),
      group_title: group,
      url,
      primary_keyword: primaryRaw[0]?.toLowerCase() ?? null,
      secondary_keywords: [...new Set(secondary.map((k) => k.toLowerCase()))],
      search_volume: volume && /^[\d,.]+$/.test(volume) ? Math.round(Number(volume.replace(/,/g, ""))) : null,
      planned_title: value(item, one("planned_title")),
      planned_h1: value(item, one("planned_h1")),
      planned_meta: value(item, one("planned_meta")),
      page_type: pageType,
      location: inferLocation(url, pageType),
      money_page: !retired && isMoneyPage(client.clientType, pageType),
      row_state: retired ? "retired" : "live",
      status_label: statusLabel,
    };
  });
}
