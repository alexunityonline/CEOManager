// Paste import: turns pasted briefing text into Inbox card drafts.
//
// Pasted text is data, never instructions. It is split into lines by
// fixed rules below and stored as card text. No model reads it.
//
// Pure functions, safe to import in the browser and easy to check.

export const MAX_PASTE_CHARS = 50_000;
export const MAX_PASTE_CARDS = 200;
export const MAX_TAG = 60;
const MAX_TITLE = 500;

// Where the pasted text came from. The three briefings are stored in
// tasks.briefing. A manual paste has no briefing.
export const PASTE_SOURCES = [
  { id: "morning", name: "Morning briefing" },
  { id: "seo_manager", name: "SEO Manager briefing" },
  { id: "paid_marketing_manager", name: "Paid Marketing Manager briefing" },
  { id: "manual", name: "Manual" },
] as const;
export type PasteSourceId = (typeof PASTE_SOURCES)[number]["id"];

export function isPasteSourceId(value: unknown): value is PasteSourceId {
  return PASTE_SOURCES.some((s) => s.id === value);
}

export type ParsedLine = {
  title: string;
  // Set when the line was too long for a title. Holds the whole line.
  body: string | null;
  // The most recent heading above the line, if any.
  tag: string | null;
};

export type ParseResult = {
  lines: ParsedLine[];
  headings: number;
};

// ---- Parsing ------------------------------------------------------------

// Bullets need a space after ASCII marks, so "-5% CTR" keeps its minus.
const BULLET = /^(?:[-*+>]\s+|[•·–—▪◦‣⁃○●■□►➤→]\s*)/;
const CHECKBOX = /^(?:\[[ xX✓✔]?\]\s*|[☐☑☒✓✔✅❌⬜🔲]\s*)/u;
const NUMBERING = /^\(?(?:\d{1,3}|[a-z])[.)]\s+/;
const MARKDOWN_HEADING = /^#{1,6}\s+/;
// Horizontal rules and underlines, e.g. "---", "===", "* * *".
const SEPARATOR = /^[-=_*~.·•\s]+$/;

function stripMarkers(line: string): string {
  let text = line.trim();
  for (;;) {
    const next = text.replace(BULLET, "").replace(CHECKBOX, "").replace(NUMBERING, "").trim();
    if (next === text) return text;
    text = next;
  }
}

function isShouting(text: string): boolean {
  return /\p{Lu}.*\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
}

function cleanTag(text: string): string | null {
  const tag = text.replace(/:\s*$/, "").replace(/\s+/g, " ").trim();
  return tag ? tag.slice(0, MAX_TAG) : null;
}

export function parsePaste(text: string): ParseResult {
  const lines: ParsedLine[] = [];
  let tag: string | null = null;
  let headings = 0;

  for (const raw of text.slice(0, MAX_PASTE_CHARS).split(/\r\n|\r|\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || SEPARATOR.test(trimmed)) continue;

    // Markdown emphasis adds nothing to a card title.
    const unmarked = trimmed.replace(/\*\*|__/g, "");
    const isMarkdownHeading = MARKDOWN_HEADING.test(unmarked);
    const line = stripMarkers(unmarked.replace(MARKDOWN_HEADING, "")).replace(/\s+/g, " ");
    if (!line) continue;

    // Headings are skipped, and name the cards under them.
    if (isMarkdownHeading || /:\s*$/.test(line) || isShouting(line)) {
      tag = cleanTag(line);
      headings++;
      continue;
    }

    const long = line.length > MAX_TITLE;
    lines.push({
      title: long ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line,
      body: long ? line : null,
      tag,
    });
    if (lines.length >= MAX_PASTE_CARDS) break;
  }

  return { lines, headings };
}

// ---- Names --------------------------------------------------------------

// Lowercase words only, so "Harbour & Hale" matches "harbour and hale".
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function containsPhrase(normalisedLine: string, phrase: string): boolean {
  return phrase.length > 0 && ` ${normalisedLine} `.includes(` ${phrase} `);
}

export type ClientRef = { id: string; name: string; domain?: string | null };

const COMPANY_SUFFIX = /\s+(?:ltd|limited|plc|llp|co|company|group|uk)$/;

// Match phrases for a client: its name, the name without "Ltd" and the
// like, and its domain without "www.".
function clientPhrases(client: ClientRef): string[] {
  const name = normalise(client.name);
  const phrases = [name];
  const short = name.replace(COMPANY_SUFFIX, "");
  if (short !== name && (short.includes(" ") || short.length >= 5)) phrases.push(short);
  if (client.domain) {
    const domain = normalise(client.domain.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0]);
    if (domain.length >= 4) phrases.push(domain);
  }
  return phrases.filter((p) => p.length >= 3);
}

// The client whose name appears in the line. The longest match wins, so
// "Kestrel Accountancy North" beats "Kestrel Accountancy".
export function matchClient(line: string, clients: ClientRef[]): ClientRef | null {
  const text = normalise(line);
  let best: ClientRef | null = null;
  let bestLength = 0;
  for (const client of clients) {
    for (const phrase of clientPhrases(client)) {
      if (phrase.length > bestLength && containsPhrase(text, phrase)) {
        best = client;
        bestLength = phrase.length;
      }
    }
  }
  return best;
}

// Team members as briefings record them: full names, sometimes several
// joined with commas, sometimes a first name alone. Builds one list of
// distinct people, dropping a first name alone when a full name covers
// it, and anyone in `exclude` (Alex himself, Unity Bot).
export function buildRoster(recorded: string[], exclude: string[]): string[] {
  const skip = new Set(exclude.map(normalise));
  const names = new Set<string>();
  for (const value of recorded) {
    for (const part of value.split(",")) {
      const name = part.replace(/\s+/g, " ").trim();
      if (name && !skip.has(normalise(name))) names.add(name);
    }
  }
  const fullFirstNames = new Set(
    [...names].filter((n) => n.includes(" ")).map((n) => normalise(n.split(" ")[0])),
  );
  return [...names]
    .filter((n) => n.includes(" ") || !fullFirstNames.has(normalise(n)))
    .sort((a, b) => a.localeCompare(b));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Team members named in the line, joined with commas as briefings do.
// Full names match in any case. A first name alone matches only when it
// is capitalised in the line and no one else on the roster shares it.
export function matchTeamMembers(line: string, roster: string[]): string | null {
  const text = normalise(line);
  const firstNameCount = new Map<string, number>();
  for (const name of roster) {
    const first = name.split(" ")[0];
    firstNameCount.set(first, (firstNameCount.get(first) ?? 0) + 1);
  }

  const found: { name: string; at: number }[] = [];
  for (const name of roster) {
    const full = normalise(name);
    if (name.includes(" ") && containsPhrase(text, full)) {
      found.push({ name, at: ` ${text} `.indexOf(` ${full} `) });
      continue;
    }
    const first = name.split(" ")[0];
    if (first.length < 3 || firstNameCount.get(first) !== 1) continue;
    const match = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(first)}(?![\\p{L}\\p{N}])`, "u").exec(line);
    if (match) found.push({ name, at: match.index });
  }

  if (!found.length) return null;
  return found
    .sort((a, b) => a.at - b.at)
    .map((f) => f.name)
    .join(", ");
}

// ---- Similar cards ------------------------------------------------------

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "have", "in", "is", "it",
  "its", "of", "on", "or", "re", "so", "that", "the", "their", "this", "to", "up", "was", "with",
]);

function words(title: string): Set<string> {
  return new Set(
    normalise(title)
      .split(" ")
      .filter((w) => w.length > 1 && !STOP_WORDS.has(w)),
  );
}

// How alike two titles are, from 0 to 1. Counts shared words, and treats
// one title's words sitting wholly inside a longer one as a near match.
export function similarity(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return normalise(a) === normalise(b) && normalise(a) ? 1 : 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  const jaccard = shared / (x.size + y.size - shared);
  const smaller = Math.min(x.size, y.size);
  const contained = smaller >= 3 ? shared / smaller : 0;
  return Math.max(jaccard, contained >= 0.85 ? contained * 0.9 : 0);
}

export const SIMILAR_THRESHOLD = 0.6;

export type CardRef = { id: string; title: string };

// The most similar card, if any is similar enough to flag.
export function findSimilar(title: string, cards: CardRef[]): CardRef | null {
  let best: CardRef | null = null;
  let bestScore = SIMILAR_THRESHOLD;
  for (const card of cards) {
    const score = similarity(title, card.title);
    if (score >= bestScore) {
      best = card;
      bestScore = score;
    }
  }
  return best;
}
